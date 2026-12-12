import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const parameters = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const sessionName = 'fanye';
const emptySalt = Buffer.alloc(16);
const emptyHash = Buffer.alloc(32);

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function identify(input) {
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  const { password } = input;
  if (!/^[a-z0-9_]{3,24}$/.test(username) || typeof password !== 'string' ||
      password.length < 8 || Buffer.byteLength(password, 'utf8') > 256) {
    throw new HttpError(400, 'invalid_credentials', '用户名使用 3–24 位字母、数字或下划线，密码至少 8 个字符。');
  }
  return { username, password };
}

export function createAuth(db, { now = () => new Date(), secureCookies = false } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      username TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      salt BLOB NOT NULL,
      password_hash BLOB NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      hash BLOB PRIMARY KEY,
      username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  `);
  const account = db.prepare('SELECT username, display_name, salt, password_hash FROM accounts WHERE username = ?');
  const exists = db.prepare('SELECT 1 FROM accounts WHERE username = ?');
  const addAccount = db.prepare('INSERT OR IGNORE INTO accounts VALUES (?, ?, ?, ?)');
  const addSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
  const expireSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const revokeSession = db.prepare('DELETE FROM sessions WHERE hash = ?');
  const sessionAccount = db.prepare(`
    SELECT a.username, a.display_name
    FROM sessions s JOIN accounts a USING (username)
    WHERE s.hash = ? AND s.expires_at > ?
  `);
  let outstanding = 0;

  async function hashPassword(password, salt) {
    if (outstanding >= 4) throw new HttpError(429, 'busy', '目前登录请求较多，请稍后重试。');
    outstanding += 1;
    try {
      return await derive(password, salt, 32, parameters);
    } finally {
      outstanding -= 1;
    }
  }

  function tokenHash(headers) {
    const cookie = headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith(`${sessionName}=`));
    const token = cookie?.slice(sessionName.length + 1);
    return /^[a-f0-9]{64}$/.test(token ?? '') ? digest(token) : null;
  }

  const cookie = (token, age) =>
    `${sessionName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secureCookies ? '; Secure' : ''}`;

  function publicUser(row) {
    return row ? { username: row.username, displayName: row.display_name } : null;
  }

  function issueSession(username, displayName, previous) {
    const token = randomBytes(32).toString('hex');
    const time = now().getTime();
    expireSessions.run(time);
    if (previous) revokeSession.run(previous);
    addSession.run(digest(token), username, time + sessionLifetime);
    return { user: { username, displayName }, cookie: cookie(token, sessionLifetime / 1000) };
  }

  return {
    userExists: username => Boolean(exists.get(username)),
    user(headers) {
      const hash = tokenHash(headers);
      return hash ? publicUser(sessionAccount.get(hash, now().getTime())) : null;
    },
    async register(input, headers) {
      const { username, password } = identify(input);
      const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
      if ([...displayName].length < 1 || [...displayName].length > 30 || /\p{Cc}/u.test(displayName)) {
        throw new HttpError(400, 'invalid_name', '请填写 1–30 个字符的昵称。');
      }
      const salt = randomBytes(16);
      const hash = await hashPassword(password, salt);
      if (!addAccount.run(username, displayName, salt, hash).changes) {
        throw new HttpError(409, 'username_taken', '这个用户名已被使用，请换一个。');
      }
      return issueSession(username, displayName, tokenHash(headers));
    },
    async login(input, headers) {
      const { username, password } = identify(input);
      const person = account.get(username);
      const hash = await hashPassword(password, person?.salt ?? emptySalt);
      if (!timingSafeEqual(hash, person?.password_hash ?? emptyHash) || !person) {
        throw new HttpError(401, 'login_failed', '用户名或密码不正确。');
      }
      return issueSession(person.username, person.display_name, tokenHash(headers));
    },
    logout(headers) {
      const hash = tokenHash(headers);
      if (hash) revokeSession.run(hash);
      return cookie('', 0);
    },
  };
}
