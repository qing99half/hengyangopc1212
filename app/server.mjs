import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAuth, HttpError } from './auth.mjs';
import { createDomain } from './domain.mjs';
import { createExplainer } from './ai.mjs';

const bodyLimit = 24 * 1024;
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const commonHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const unauthenticated = () => new HttpError(401, 'login_required', '请登录后继续。');

function json(response, status, result, headers = {}) {
  response.writeHead(status, { ...commonHeaders, 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', ...headers });
  response.end(JSON.stringify(result));
}

function checkOrigin(request, secure) {
  const { origin, host } = request.headers;
  const scheme = secure ? 'https' : 'http';
  if (request.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== `${scheme}://${host}`)) {
    throw new HttpError(403, 'origin_mismatch', '请从应用内重新打开此页面。');
  }
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    request.resume();
    throw new HttpError(415, 'content_type', '此操作需要 JSON 格式。');
  }
  if (Number(request.headers['content-length']) > bodyLimit) {
    request.resume();
    throw new HttpError(413, 'payload_too_large', '提交内容过长。');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > bodyLimit) {
      request.resume();
      throw new HttpError(413, 'payload_too_large', '提交内容过长。');
    }
    chunks.push(chunk);
  }
  try {
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  } catch { /* Use the same response for malformed JSON and incorrect input shapes. */ }
  throw new HttpError(400, 'invalid_json', '提交内容格式有误。');
}

function createLimiter({ maximum, windowMs }) {
  const entries = new Map();
  return key => {
    const now = Date.now();
    if (entries.size >= 2048) {
      for (const [id, entry] of entries) if (entry.until <= now) entries.delete(id);
    }
    let entry = entries.get(key);
    if (!entry || entry.until <= now) {
      if (!entry && entries.size >= 2048) throw new HttpError(429, 'rate_limit', '请求太频繁，请稍后重试。');
      entry = { count: 0, until: now + windowMs };
      entries.set(key, entry);
    }
    if (entry.count >= maximum) throw new HttpError(429, 'rate_limit', '请求太频繁，请稍后重试。');
    entry.count += 1;
  };
}

function createStatic() {
  const assets = new Map();
  return async function serve(request, response, path) {
    const asset = path === '/' ? '/index.html' : path;
    const type = types[asset.slice(asset.lastIndexOf('.'))];
    if (!['GET', 'HEAD'].includes(request.method) || !/^\/[a-zA-Z0-9_-]+\.(html|css|js|svg)$/.test(asset) || !type) return false;
    let file = assets.get(asset);
    if (!file) {
      try {
        const content = await readFile(new URL(`./public${asset}`, import.meta.url));
        const etag = `"${createHash('sha256').update(content).digest('base64url')}"`;
        file = { content, etag };
        assets.set(asset, file);
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    }
    const headers = { ...commonHeaders, 'Content-Type': `${type}; charset=utf-8`, ETag: file.etag,
      'Cache-Control': 'no-cache' };
    if (request.headers['if-none-match'] === file.etag) {
      response.writeHead(304, headers).end();
    } else {
      response.writeHead(200, { ...headers, 'Content-Length': file.content.length })
        .end(request.method === 'HEAD' ? undefined : file.content);
    }
    return true;
  };
}

export function createReadingServer({
  databasePath = ':memory:',
  now = () => new Date(),
  secureCookies = false,
  ai = { apiKey: process.env.READING_AI_API_KEY, model: process.env.READING_AI_MODEL },
} = {}) {
  if (databasePath !== ':memory:') mkdirSync(dirname(resolve(databasePath)), { recursive: true });
  const db = new DatabaseSync(databasePath);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    const auth = createAuth(db, { now, secureCookies });
    const domain = createDomain(db, { now, userExists: auth.userExists });
    const explain = createExplainer(ai);
    const serveStatic = createStatic();
    const limitAuth = createLimiter({ maximum: 60, windowMs: 15 * 60 * 1000 });
    const limitAi = createLimiter({ maximum: 60, windowMs: 60 * 60 * 1000 });

    const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000, maxHeaderSize: 8192 }, async (request, response) => {
      try {
        const { pathname } = new URL(request.url, 'http://reading.local');
        const key = `${request.method} ${pathname}`;
        if (!pathname.startsWith('/api/')) {
          if (await serveStatic(request, response, pathname)) return;
          throw new HttpError(404, 'not_found', '找不到这个页面。');
        }
        if (request.method === 'POST') checkOrigin(request, secureCookies);
        if (key === 'GET /api/me') {
          json(response, 200, { user: auth.user(request.headers) });
          return;
        }
        if (key === 'POST /api/login' || key === 'POST /api/register') {
          limitAuth(request.socket.remoteAddress ?? 'local');
          const body = await readJson(request);
          const registration = key === 'POST /api/register';
          const result = await auth[registration ? 'register' : 'login'](body, request.headers);
          json(response, registration ? 201 : 200, { user: result.user }, { 'Set-Cookie': result.cookie });
          return;
        }
        if (key === 'POST /api/logout') {
          await readJson(request);
          json(response, 200, { ok: true }, { 'Set-Cookie': auth.logout(request.headers) });
          return;
        }
        if (!['GET /api/dashboard', 'POST /api/command', 'POST /api/ai'].includes(key)) {
          throw new HttpError(404, 'not_found', '找不到这个操作。');
        }
        const user = auth.user(request.headers);
        if (!user) throw unauthenticated();
        if (key === 'GET /api/dashboard') {
          json(response, 200, domain.dashboard(user.username));
          return;
        }
        const body = await readJson(request);
        if (key === 'POST /api/command') {
          json(response, 200, domain.command(user.username, body));
          return;
        }
        const findChallenge = () => domain.getChallenge(user.username, body.id);
        const challenge = findChallenge();
        if (!challenge) throw new HttpError(404, 'not_found', '找不到这个挑战。');
        if (challenge.rules.supervisor !== 'ai' || !['review', 'closed'].includes(challenge.phase)) {
          throw new HttpError(409, 'ai_unavailable', '平台说明在 AI 监督挑战进入核对后提供。');
        }
        limitAi(user.username);
        const answer = await explain(challenge);
        const latest = findChallenge();
        if (!latest || latest.recordRevision !== challenge.recordRevision || latest.version !== challenge.version) {
          throw new HttpError(409, 'stale_review', '阅读记录已更新，请重新查看本轮依据。');
        }
        json(response, 200, answer);
      } catch (error) {
        if (response.destroyed || response.headersSent) return;
        const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 499 ? error.status : 500;
        if (status === 500) console.error('Reading service:', error.code ?? error.name);
        json(response, status, { error: {
          code: status === 500 ? 'internal_error' : (error.code ?? 'invalid_request'),
          message: status === 500 ? '操作暂时无法完成，请稍后重试。' : error.message,
        } });
      }
    });
    server.on('close', () => db.close());
    return server;
  } catch (error) {
    db.close();
    throw error;
  }
}

function demoClock(value) {
  if (!value) return { now: () => new Date(), source: '真实' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`READING_DEMO_TODAY 格式非法：${value}（应为 YYYY-MM-DD）`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new Error(`READING_DEMO_TODAY 日期不存在：${value}`);
  }
  // Asia/Shanghai 12:00 即 UTC 04:00
  const fixed = Date.UTC(year, month - 1, day, 4, 0, 0);
  return { now: () => new Date(fixed), source: `演示 ${value}` };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const host = process.env.READING_HOST ?? '127.0.0.1';
  const secureCookies = process.env.READING_SECURE_COOKIES === '1';
  if (host !== '127.0.0.1' && host !== '::1' && !secureCookies) {
    throw new Error('Use a trusted HTTPS proxy and READING_SECURE_COOKIES=1 before binding a network interface.');
  }
  const port = Number(process.env.READING_PORT ?? 4194);
  const databasePath = process.env.READING_DATABASE ?? fileURLToPath(new URL('../.reading-data/app.sqlite', import.meta.url));
  const { now, source } = demoClock(process.env.READING_DEMO_TODAY);
  const server = createReadingServer({ databasePath, secureCookies, now });
  const close = () => server.close();
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  server.listen(port, host, () => console.log(`翻页 · http://${host.includes(':') ? `[${host}]` : host}:${server.address().port}\n日期来源：${source}`));
}
