// 1c 页面复核 · 阶段1（纯 HTTP，显式 cookie）：演示日期 2026-12-13 建挑战 + 开始 + 今天记 12 分钟
import { writeFile } from 'node:fs/promises';
const BASE = 'http://127.0.0.1:4194';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'm5one' + SUF;
let cookie = '';

async function call(path, body) {
  const r = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = r.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const data = await r.json();
  if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(data)}`);
  return data;
}

await call('/api/register', { username: owner, password: 'reading123', displayName: '1c复核' });
await call('/api/login', { username: owner, password: 'reading123' });
let dash = await call('/api/dashboard');
const today = dash.today;
console.log('today =', today);

// create：7天/达标5天/每天10分钟/平台AI/不设资金
const created = await call('/api/command', { type: 'create', rules: {
  book: '1c复核书', startDate: today, timeZone: 'Asia/Shanghai', durationDays: 7,
  targetDays: 5, minutesPerDay: 10, supervisor: 'ai', supervisorUsername: '',
  recipientUsername: '', amountCents: 0,
} });
dash = await call('/api/dashboard');
const item = dash.challenges.find(c => c.rules.book === '1c复核书');
console.log('challenge:', JSON.stringify({ id: item.id, phase: item.phase, start: item.rules.startDate, end: item.endDate, reviewThrough: item.reviewThrough }));

// start
await call('/api/command', { type: 'start', id: item.id, version: item.version });
dash = await call('/api/dashboard');
let cur = dash.challenges.find(c => c.id === item.id);
console.log('after start phase =', cur.phase);

// record today 12min
await call('/api/command', { type: 'record', id: item.id, version: cur.version, date: today, minutes: 12, recordRevision: cur.recordRevision });
dash = await call('/api/dashboard');
cur = dash.challenges.find(c => c.id === item.id);
console.log('after record:', JSON.stringify({ records: cur.records, revision: cur.recordRevision, assessment: cur.assessment }));
if (!cur.records || !Object.hasOwn(cur.records, today)) throw new Error('today record missing');

await writeFile('C:/Users/lxy/Desktop/第05组/.m5_1c_state.json', JSON.stringify({
  owner, cookie, id: item.id, today, start: item.rules.startDate, end: item.endDate,
  reviewThrough: item.reviewThrough,
}, null, 2));
console.log('PHASE1 OK; wrote .m5_1c_state.json');
