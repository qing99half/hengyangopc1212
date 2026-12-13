// V0.5 回归3：核对页点缺失日期跳来补记，保存后回到核对页（独立实例 + 演示日期）。
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs';
const ROOT = 'C:/Users/lxy/Desktop/第05组/hengyangopc1212';
const DB = 'C:/Users/lxy/Desktop/第05组/.reading-data/v05_review.sqlite';
const PORT = 4198, BASE = `http://127.0.0.1:${PORT}`, CDP = 'http://127.0.0.1:9334';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'v05review' + SUF;

for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB + s); } catch {} }
async function start(demo) {
  const env = { ...process.env, READING_PORT: String(PORT), READING_DATABASE: DB, READING_AI_API_KEY: '' };
  if (demo) env.READING_DEMO_TODAY = demo; else delete env.READING_DEMO_TODAY;
  const p = spawn('node', ['app/server.mjs'], { cwd: ROOT, env, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/'); if (r.ok) return p; } catch {}
    await delay(100);
  }
  throw new Error('server start timeout ' + demo);
}
async function stop(p) { p.kill(); await delay(600); }

let server = await start('2026-12-20');
const tab = await fetch(`${CDP}/json/new?${encodeURIComponent(BASE + '/')}`, { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
};
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function waitFor(expr, label, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ev(expr)) return; await delay(100); }
  throw new Error('timeout ' + label);
}
async function api(path, body) {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: body ? JSON.stringify(body) : undefined });
  return r.json().catch(() => ({}));
}
await waitFor('document.readyState === "complete"', 'load');
await api('/api/register', { username: owner, password: 'reading123', displayName: '补记测试' });
await ev(`(async()=>{await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${owner}',password:'reading123'})});location.reload();})()`);
await waitFor('document.readyState === "complete" && !!state.user', 'login A');
const cid = await ev(`(async()=>{
  const today=state.dashboard.today;
  const rules={book:'补记测试',startDate:today,timeZone:'Asia/Shanghai',durationDays:7,targetDays:5,minutesPerDay:10,supervisor:'ai',supervisorUsername:'',recipientUsername:'',amountCents:0};
  let r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'create',rules})});
  let j=await r.json(); const c=j.challenges[j.challenges.length-1];
  r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'start',id:c.id,version:c.version})});
  await sync(); return c.id;
})()`);
console.log('created', cid, '| today A =', await ev('state.dashboard.today'));

await stop(server);
server = await start('2026-12-27');
await ev('location.reload()');
await waitFor('document.readyState === "complete" && state.ready', 'reload B');
if (!(await ev('!!state.user'))) {
  await ev(`(async()=>{await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${owner}',password:'reading123'})});location.reload();})()`);
  await waitFor('document.readyState === "complete" && !!state.user', 'login B');
}
console.log('today B =', await ev('state.dashboard.today'));
await ev(`location.hash='#review/${cid}'`);
await waitFor('!!document.querySelector(\'a[href^="#reading/"][href$="/review"]\')', 'missing links');
const missing = await ev(`(()=>{const a=document.querySelector('a[href^="#reading/"][href$="/review"]');const href=a.getAttribute('href');a.click();return{href,text:a.textContent};})()`);
console.log('点击缺失日期:', JSON.stringify(missing));
await waitFor('!!document.querySelector(\'[data-form="reading"]\')', 'reading form');
const meta = await ev(`(()=>{const f=document.querySelector('[data-form="reading"]');return{date:f.dataset.date,ret:f.dataset.return,allowed:f.dataset.allowed};})()`);
console.log('跳到:', JSON.stringify(meta));
if (meta.ret !== `review/${cid}` || meta.allowed !== '1') throw new Error('FAIL: 跳转参数不对');
await ev(`(()=>{const f=document.querySelector('[data-form="reading"]');f.querySelector('[name=position]').value='第 9 页';f.querySelector('[name=position]').dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('[name=minutes]').value='0';f.querySelector('[name=minutes]').dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('button[type=submit]').click();return true;})()`);
await waitFor('state.busy===false && document.querySelector(\'#notice\').textContent.includes(\'0 分钟\')', 'review notice');
const result = await ev(`(()=>{const c=state.dashboard.challenges[0];return{hash:location.hash,notice:document.querySelector('#notice').textContent,records:c.records,bookmark:c.bookmark};})()`);
console.log('补记结果:', JSON.stringify(result));
if (result.hash !== `#review/${cid}`) throw new Error('FAIL: 未回核对页');
if (result.records[meta.date] !== 0) throw new Error('FAIL: 补记 0 未保存');
console.log('PASS 回归3');
await stop(server);
for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(DB + s); } catch {} }
ws.close(); process.exit(0);
