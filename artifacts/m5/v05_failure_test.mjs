// V0.5 失败分支：拦截第二条命令，验证「页码已保存，分钟未保存」不假报成功。
import { setTimeout as delay } from 'node:timers/promises';
const BASE = 'http://127.0.0.1:4194', CDP = 'http://127.0.0.1:9334';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'v05fail' + SUF;
const reg = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify({ username: owner, password: 'reading123', displayName: '失败测试' }) });
console.log('register', reg.status);

const tab = await fetch(`${CDP}/json/new?${encodeURIComponent(BASE + '/')}`, { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0, pausedCount = 0;
const pending = new Map();
let onPaused = null;
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.method === 'Fetch.requestPaused' && onPaused) onPaused(m.params);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id); pending.delete(m.id);
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function waitFor(expr, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ev(expr)) return; await delay(80); }
  throw new Error('timeout ' + label);
}
await waitFor('document.readyState === "complete"', 'load');
await ev(`(async()=>{await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${owner}',password:'reading123'})});location.reload();})()`);
await waitFor('document.readyState === "complete" && !!state.user', 'login');
const cid = await ev(`(async()=>{
  const today=state.dashboard.today;
  const rules={book:'失败分支测试',startDate:today,timeZone:'Asia/Shanghai',durationDays:7,targetDays:5,minutesPerDay:10,supervisor:'ai',supervisorUsername:'',recipientUsername:'',amountCents:0};
  let r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'create',rules})});
  let j=await r.json(); const c=j.challenges[j.challenges.length-1];
  r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'start',id:c.id,version:c.version})});
  await sync(); render(true); return c.id;
})()`);

await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/command', requestStage: 'Request' }] });
pausedCount = 0;
onPaused = async ({ requestId, request }) => {
  pausedCount += 1;
  if (pausedCount === 2) {
    await send('Fetch.fulfillRequest', {
      requestId, responseCode: 409,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify({ error: { code: 'stale_revision', message: '记录已更新，请重试。' } })).toString('base64'),
    });
  } else {
    await send('Fetch.continueRequest', { requestId });
  }
};
await ev(`location.hash='#reading/${cid}'`);
await waitFor('!!document.querySelector(\'[data-form="reading"]\')', 'reading form');
await ev(`(()=>{const f=document.querySelector('[data-form="reading"]');f.querySelector('[name=position]').value='第 55 页';f.querySelector('[name=position]').dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('[name=minutes]').value='9';f.querySelector('[name=minutes]').dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('button[type=submit]').click();return true;})()`);
await waitFor('state.busy===false && document.querySelector(\'#notice\').textContent.includes(\'分钟未保存\')', 'partial notice');
const result = await ev(`(()=>{const c=state.dashboard.challenges[0];return{notice:document.querySelector('#notice').textContent,bookmark:c.bookmark,records:c.records,formError:document.querySelector('[data-form="reading"] .form-error')?.textContent??null,hash:location.hash};})()`);
console.log('失败分支结果:', JSON.stringify(result));
if (!result.notice.includes('页码已保存，分钟未保存')) throw new Error('FAIL: 分半说明不对');
if (result.bookmark !== '第 55 页') throw new Error('FAIL: 书签未保存');
if (Object.keys(result.records).length) throw new Error('FAIL: 假报分钟成功');
await send('Fetch.disable');
onPaused = null;
console.log('PASS 失败分支');
ws.close(); process.exit(0);
