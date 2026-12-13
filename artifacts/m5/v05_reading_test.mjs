// V0.5 阅读页单表单验收：真实 Chrome CDP 点页面。
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://127.0.0.1:4194';
const CDP = 'http://127.0.0.1:9334';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'v05owner' + SUF;

async function api(path, body) {
  const r = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
const reg = await api('/api/register', { username: owner, password: 'reading123', displayName: '小赵' });
console.log('register', reg.status);

const tab = await fetch(`${CDP}/json/new?${encodeURIComponent(BASE + '/')}`, { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params }));
});
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function waitFor(expr, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ev(expr)) return; await delay(80); }
  throw new Error('timeout waiting ' + label);
}

await waitFor('document.readyState === "complete"', 'page load');
await ev(`(async()=>{await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${owner}',password:'reading123'})});location.reload();})()`);
await waitFor('document.readyState === "complete" && !!state.user', 'login');

// 用接口创建并启动一个 AI 监督挑战（UI 创建流程已在 V0.4 验过）
const cid = await ev(`(async()=>{
  const today=state.dashboard.today;
  const rules={book:'阅读页测试',startDate:today,timeZone:'Asia/Shanghai',durationDays:7,targetDays:5,minutesPerDay:10,supervisor:'ai',supervisorUsername:'',recipientUsername:'',amountCents:0};
  let r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'create',rules})});
  let j=await r.json(); const c=j.challenges[j.challenges.length-1];
  r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'start',id:c.id,version:c.version})});
  if(!r.ok) throw new Error('start failed '+JSON.stringify(await r.json()));
  await sync(); render(true); return c.id;
})()`);
console.log('challenge', cid, 'today', await ev('state.dashboard.today'));

const setField = (name, val) => `(()=>{const el=document.querySelector('[data-form="reading"] [name="${name}"]');if(!el)throw new Error('no field ${name}');el.value=${JSON.stringify(val)};el.dispatchEvent(new Event('input',{bubbles:true}));return el.value;})()`;
const submit = `(()=>{const f=document.querySelector('[data-form="reading"]');if(!f)throw new Error('no reading form');f.querySelector('button[type=submit]').click();return true;})()`;
const snap = `(()=>{const c=state.dashboard.challenges[0];return{bookmark:c.bookmark,records:c.records,completed:c.assessment?.completed??null,notice:document.querySelector('#notice').textContent,hash:location.hash};})()`;
async function openReading(date) {
  await ev(`location.hash='#reading/${cid}${date ? '/' + date : ''}'`);
  await waitFor('!!document.querySelector(\'[data-form="reading"]\')', 'reading form');
}
async function save(position, minutes, waitText) {
  await openReading();
  await ev(setField('position', position));
  await ev(setField('minutes', minutes === null ? '' : minutes));
  await ev(submit);
  await waitFor(`state.busy===false && document.querySelector('#notice').textContent.includes(${JSON.stringify(waitText)})`, 'notice ' + waitText);
  return await ev(snap);
}

console.log('\n=== A 页码24+分钟12 一次保存 ===');
let r = await save('第 24 页', '12', '已保存到第 24 页');
console.log(JSON.stringify(r));
if (!r.notice.includes('12 分钟')) throw new Error('FAIL: 提示缺分钟');
if (r.bookmark !== '第 24 页' || r.records[await ev('state.dashboard.today')] !== 12) throw new Error('FAIL: 两处未更新');
console.log('PASS A');

console.log('\n=== B 只填页码 ===');
r = await save('第 30 页', null, '已保存阅读位置');
console.log(JSON.stringify(r));
if (r.notice.includes('分钟')) throw new Error('FAIL: 只页码却提示分钟');
if (r.bookmark !== '第 30 页') throw new Error('FAIL: 书签未更新');
console.log('PASS B');

console.log('\n=== C 分钟填 0 ===');
r = await save('第 24 页', '0', '0 分钟');
console.log(JSON.stringify(r));
const today = await ev('state.dashboard.today');
if (r.records[today] !== 0) throw new Error('FAIL: 0 未保存');
console.log('PASS C');

console.log('\n=== D 分钟 6→10→12 只留一条 ===');
await save('第 24 页', '6', '6 分钟');
await save('第 24 页', '10', '10 分钟');
r = await save('第 24 页', '12', '12 分钟');
console.log(JSON.stringify(r));
if (Object.keys(r.records).length !== 1 || r.records[today] !== 12) throw new Error('FAIL: 记录未覆盖');
console.log('达标天数 completed =', r.completed, '(应为 1)');
console.log('PASS D');

console.log('\n=== 回归1 今日「继续阅读」一次点按 ===');
await ev('location.hash="#today"');
await waitFor('!!document.querySelector(\'a[href^="#reading/"]\')', 'today continue link');
const cont = await ev(`(()=>{const a=document.querySelector('a[href^="#reading/"]');const txt=a.textContent.trim();a.click();return txt;})()`);
await waitFor('!!document.querySelector(\'[data-form="reading"]\')', 'reading after continue');
const pos = await ev(`document.querySelector('[data-form="reading"] [name=position]').value`);
console.log('入口文案:', cont, '| 进入后页码:', pos);
if (!cont.includes('继续阅读') || pos !== '第 24 页') throw new Error('FAIL: 续读入口');
console.log('PASS 回归1');

console.log('\n=== E 未来日期只存书签 ===');
const future = new Date(Date.parse(today + 'T12:00:00Z') + 3 * 86400000).toISOString().slice(0, 10);
await openReading(future);
const stateFuture = await ev(`(()=>({disabled:document.querySelector('[data-form="reading"] [name=minutes]').disabled,note:document.body.textContent.includes('这个日期不在可记录的范围内'),allowed:document.querySelector('[data-form="reading"]').dataset.allowed}))()`);
console.log('未来日期状态:', JSON.stringify(stateFuture));
if (!stateFuture.disabled || !stateFuture.note || stateFuture.allowed !== '0') throw new Error('FAIL: 未来日期未禁用');
await ev(setField('position', '第 40 页'));
await ev(submit);
await waitFor(`state.busy===false && document.querySelector('#notice').textContent.includes('已保存阅读位置')`, 'future notice');
r = await ev(snap);
console.log(JSON.stringify(r));
if (r.bookmark !== '第 40 页' || Object.keys(r.records).length !== 1) throw new Error('FAIL: 未来日期发出 record');
console.log('PASS E');

console.log('\n=== 全部 V0.5 主流程验收通过 ===');
ws.close();
process.exit(0);
