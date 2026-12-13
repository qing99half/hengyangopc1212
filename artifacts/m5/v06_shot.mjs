import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';

const BASE = 'http://127.0.0.1:4194';
const CDP = 'http://127.0.0.1:9333';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'v06shot' + SUF;
const friend = 'v06shotf' + SUF;
const receiver = 'v06shotr' + SUF;

async function api(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify(body) });
  return r.json();
}
for (const [u, n] of [[owner, '截图'], [friend, '监督'], [receiver, '收款']]) await api('/api/register', { username: u, password: 'reading123', displayName: n });

const tab = await fetch(`${CDP}/json/new?${encodeURIComponent(BASE + '/')}`, { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}) => { const id = ++seq; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); }); };
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expr, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await delay(80); } throw new Error('timeout ' + expr); };

await waitFor('document.readyState === "complete"');
await ev(`(async()=>{await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${owner}',password:'reading123'})});location.reload();return 1;})()`);
await waitFor('document.readyState === "complete" && !!state.user');
await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: false });

const setField = (n, v) => `(()=>{const e=document.querySelector('[data-form="draft"] [name="${n}"]');e.disabled=false;e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()`;
const radio = (n, v) => `(()=>{document.querySelector('[data-form="draft"] [name="${n}"][value="${v}"]').click();return 1;})()`;
const submit = `(()=>{document.querySelector('[data-form="draft"] button[type=submit]').click();return 1;})()`;

await ev(`(()=>{localStorage.removeItem('fanye:'+state.user.username+':draft:new:');state.draft=null;go('new');return 1;})()`);
await waitFor(`state.draft?.step===0`);
await ev(setField('book', '窄屏演示'));
await ev(`(()=>{const d=state.draft.rules;d.startDate=state.dashboard.today;d.timeZone='Asia/Shanghai';d.durationDays=7;d.targetDays=5;d.minutesPerDay=10;return 1;})()`);
await ev(submit); await waitFor('state.draft?.step===1');
await ev(radio('supervisor', 'friend'));
await ev(setField('supervisorUsername', friend));
await delay(200);
let shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
await writeFile('C:/Users/lxy/Desktop/第05组/v06_375_step2.png', Buffer.from(shot.data, 'base64'));
console.log('saved step2 screenshot');

await ev(submit); await waitFor('state.draft?.step===2');
await ev(radio('destinationChoice', 'friend'));
await ev(setField('recipientUsername', receiver));
await ev(setField('money', '50'));
await delay(200);
shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
await writeFile('C:/Users/lxy/Desktop/第05组/v06_375_step3.png', Buffer.from(shot.data, 'base64'));
console.log('saved step3 screenshot');

ws.close();
process.exit(0);
