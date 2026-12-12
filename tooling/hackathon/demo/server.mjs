import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolveIntent } from './intent.mjs';

const html = readFileSync(new URL('./index.html', import.meta.url));

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

export function createDemoServer() {
  return createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
      return;
    }
    if (request.method !== 'POST' || request.url !== '/api/intent') {
      sendJson(response, 404, { error: '没有找到对应的接口。' });
      return;
    }

    try {
      let body = '';
      for await (const chunk of request.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 2048) {
          sendJson(response, 413, { error: '输入过长。' });
          return;
        }
      }
      const { input, previous = '' } = JSON.parse(body);
      if (typeof input !== 'string' || !input.trim() || typeof previous !== 'string') {
        sendJson(response, 400, { error: '请填写有效的活动请求。' });
        return;
      }
      sendJson(response, 200, resolveIntent({ input, previous }));
    } catch {
      sendJson(response, 400, { error: '无法读取请求。' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.HACKATHON_PORT ?? '4182');
  createDemoServer().listen(port, '127.0.0.1', () => {
    console.log(`演示运行于 http://127.0.0.1:${port}`);
  });
}
