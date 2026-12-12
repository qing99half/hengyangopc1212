import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReadingServer } from '../../../app/server.mjs';

export const initialDay = '2026-12-12';
export const password = 'verified-test-password';

export async function startApp() {
  const directory = await mkdtemp(join(tmpdir(), 'reading-verification-'));
  let time = new Date(`${initialDay}T10:00:00+08:00`);
  const server = createReadingServer({
    databasePath: join(directory, 'verification.sqlite'),
    now: () => time,
    ai: {},
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    setDay(day, hour = '10:00:00') {
      time = new Date(`${day}T${hour}+08:00`);
    },
    async close() {
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export function account(origin) {
  let cookie;
  async function request(route, input) {
    const headers = cookie ? { cookie } : {};
    const options = { headers };
    if (input !== undefined) {
      headers.origin = origin;
      headers['content-type'] = 'application/json';
      options.method = 'POST';
      options.body = JSON.stringify(input);
    }
    const response = await fetch(`${origin}/api/${route}`, options);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    return { status: response.status, data: await response.json() };
  }
  async function ok(route, input) {
    const { status, data } = await request(route, input);
    assert.ok(status >= 200 && status < 300, `${route}: ${status} ${JSON.stringify(data)}`);
    return data;
  }
  async function refused(route, input) {
    const { status, data } = await request(route, input);
    assert.ok(status >= 400 && status < 500, `${route}: ${status} ${JSON.stringify(data)}`);
    assert.equal(typeof data.error?.message, 'string');
    return data.error;
  }
  return { request, ok, refused, command: input => ok('command', input), dashboard: () => ok('dashboard') };
}

export async function registered(origin, username, displayName = username) {
  const client = account(origin);
  const { user } = await client.ok('register', { username, displayName, password });
  assert.equal(user.username, username);
  return client;
}

export function rules(overrides = {}) {
  return {
    book: '夜航西飞', startDate: initialDay, timeZone: 'Asia/Shanghai',
    durationDays: 2, targetDays: 2, minutesPerDay: 30,
    supervisor: 'ai', supervisorUsername: '', recipientUsername: '', amountCents: 0,
    ...overrides,
  };
}

export function challenge(dashboard, id) {
  const found = id ? dashboard.challenges.find(item => item.id === id) : dashboard.challenges[0];
  assert.ok(found, `Expected owned challenge ${id ?? 'in dashboard'}`);
  return found;
}

export function commandFields(item) {
  return { id: item.id, version: item.version, recordRevision: item.recordRevision };
}
