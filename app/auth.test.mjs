import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createAuth } from './auth.mjs';

test('normalizes usernames, hashes credentials and rotates expiring session tokens', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    let time = new Date('2026-12-12T10:00:00Z');
    const auth = createAuth(db, { now: () => time });
    const person = { username: ' YUE ', displayName: '小悦', password: 'testing-example' };
    const registered = await auth.register(person, {});
    const originalCookie = { cookie: registered.cookie.split(';')[0] };
    assert.deepEqual(auth.user(originalCookie), { username: 'yue', displayName: '小悦' });
    assert.equal(auth.userExists('yue'), true);
    assert.match(registered.cookie, /HttpOnly; SameSite=Strict/);
    const row = db.prepare('SELECT salt, password_hash FROM accounts WHERE username = ?').get('yue');
    assert.equal(row.salt.length, 16);
    assert.equal(row.password_hash.length, 32);
    await assert.rejects(() => auth.login({ ...person, password: 'not-the-password' }, {}), { code: 'login_failed' });
    const session = await auth.login(person, originalCookie);
    assert.equal(auth.user(originalCookie), null);
    const newCookie = { cookie: session.cookie.split(';')[0] };
    time = new Date('2026-12-20T10:00:00Z');
    assert.equal(auth.user(newCookie), null);
    assert.match(auth.logout(newCookie), /Max-Age=0/);
  } finally {
    db.close();
  }
});
