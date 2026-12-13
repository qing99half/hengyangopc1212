// V0.4 前端向导行为验收：用真实 Chrome (CDP) 点页面，不改后端代码。
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://127.0.0.1:4194';
const CDP = 'http://127.0.0.1:9333';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'v04owner' + SUF;
const friend = 'v04friend' + SUF;
const missing = 'v04missing' + SUF;

async function api(path, body) {
  const r = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

for (const [u, n] of [[owner, '小赵'], [friend, '阿敏']]) {
  const r = await api('/api/register', { username: u, password: 'reading123', displayName: n });
  console.log('register', u, r.status, r.json.error?.code || '');
}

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
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
}
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function waitFor(expr, label, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ev(expr)) return;
    await delay(80);
  }
  throw new Error('timeout waiting ' + label);
}

await waitFor('document.readyState === "complete"', 'page load');
await ev(`(async()=>{const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${owner}',password:'reading123'})});return r.status;})()`);
await ev('location.reload()');
await waitFor('document.readyState === "complete" && !!state.user', 'login');
console.log('login ok:', await ev('state.user.username'));

const setField = (name, val) => `(()=>{const el=document.querySelector('[data-form="draft"] [name="${name}"]');if(!el)throw new Error('no field ${name}');el.value=${JSON.stringify(val)};el.dispatchEvent(new Event('input',{bubbles:true}));return el.value;})()`;
const clickRadio = (name, val) => `(()=>{const el=document.querySelector('[data-form="draft"] [name="${name}"][value="${val}"]');if(!el)throw new Error('no radio');el.click();return el.checked;})()`;
const submit = `(()=>{const f=document.querySelector('[data-form="draft"]');f.querySelector('button[type=submit]').click();return true;})()`;

async function newDraft() { await ev('location.hash="#new"'); await waitFor('state.draft?.step===0 && !!document.querySelector(\'[data-form="draft"]\')', 'draft step0'); }
async function fillStep0(book) {
  await ev(setField('book', book));
  await ev(`(()=>{const d=state.draft.rules;d.startDate=state.dashboard.today;d.timeZone='Asia/Shanghai';d.durationDays=7;d.targetDays=5;d.minutesPerDay=10;return true;})()`);
  await ev(submit);
}
async function step1to2() { await waitFor('state.draft?.step===1', 'step1'); await ev(submit); }
async function step2to3() { await waitFor('state.draft?.step===2', 'step2'); await ev(submit); }

const snap = `(()=>({step:state.draft?.step??null,error:document.querySelector('#supervisor-error')?.textContent??null,invalid:document.querySelector('[name=supervisorUsername]')?.getAttribute('aria-invalid')??null,described:document.querySelector('[name=supervisorUsername]')?.getAttribute('aria-describedby')??null,friend:state.draft?.rules.supervisorUsername??null,draftNull:state.draft===null}))()`;

// ---------- 场景 1：未注册好友 → 停 step1 + 行内错误 ----------
console.log('\n=== 场景1 未注册好友 ===');
await newDraft();
await fillStep0('测试书A');
await waitFor('state.draft?.step===1', 'step1');
await ev(clickRadio('supervisor', 'friend'));
await ev(setField('supervisorUsername', missing));
await ev(submit); // 1 -> 2
await step2to3(); // 2 -> 3
await ev(submit); // 创建
await waitFor('state.draftFieldError !== null || state.draft === null', 'create fail');
console.log('失败后状态:', JSON.stringify(await ev(snap)));
const fail = await ev(snap);
if (fail.step !== 1) throw new Error('FAIL: 未停在 step1');
if (fail.error !== `@${missing} 还没有注册。请让对方先注册，再回来填用户名。`) throw new Error('FAIL: 行内文案不对');
if (fail.invalid !== 'true') throw new Error('FAIL: 缺 aria-invalid');
if (!fail.described?.includes('supervisor-error')) throw new Error('FAIL: 缺 aria-describedby');
console.log('PASS 场景1');

// ---------- 场景 2：改成已注册好友 → 输入清错 + 创建成功 ----------
console.log('\n=== 场景2 改成已注册好友 ===');
await ev(setField('supervisorUsername', friend));
const cleared = await ev(snap);
console.log('改输入后:', JSON.stringify(cleared));
if (cleared.error !== null || cleared.invalid !== null) throw new Error('FAIL: 改输入后错误态未清');
await ev(submit); // 1 -> 2
await step2to3();
await ev(submit); // 创建
await waitFor('state.draft === null', 'create success');
const ok = await ev(`state.dashboard.challenges.some(c=>c.rules.supervisorUsername==='${friend}')`);
console.log('创建成功且好友监督:', ok);
if (!ok) throw new Error('FAIL: 未创建成功');
console.log('PASS 场景2');

// ---------- 场景 3：平台 AI 无资金 ----------
console.log('\n=== 场景3 平台 AI 无资金 ===');
await newDraft();
await fillStep0('测试书B');
await waitFor('state.draft?.step===1', 'step1');
if (!(await ev(`document.querySelector('[name=supervisor][value=ai]').checked`))) await ev(clickRadio('supervisor', 'ai'));
await ev(submit); await step2to3(); await ev(submit);
await waitFor('state.draft === null', 'AI create success');
const aiOk = await ev(`state.dashboard.challenges.some(c=>c.rules.supervisor==='ai' && !c.rules.recipientUsername)`);
console.log('AI 无资金创建成功:', aiOk);
if (!aiOk) throw new Error('FAIL: AI 路径受影响');
console.log('PASS 场景3');

// ---------- 场景 4：好友 + 资金 ----------
console.log('\n=== 场景4 好友+资金 ===');
await newDraft();
await fillStep0('测试书C');
await waitFor('state.draft?.step===1', 'step1');
await ev(clickRadio('supervisor', 'friend'));
await ev(setField('supervisorUsername', friend));
await ev(submit); // 1->2
await waitFor('state.draft?.step===2', 'step2');
await ev(clickRadio('destinationChoice', 'friend'));
await ev(setField('recipientUsername', friend + '2')); // 不同账号：先注册
await api('/api/register', { username: friend + '2', password: 'reading123', displayName: '收款' });
await ev(setField('money', '20'));
await ev(submit);
await waitFor('state.draft?.step===3', 'step3');
await ev(submit);
await waitFor('state.draft === null', 'funds create success');
const fundsOk = await ev(`state.dashboard.challenges.some(c=>c.rules.recipientUsername==='${friend}2' && c.rules.amountCents===2000)`);
console.log('好友+资金创建成功:', fundsOk);
if (!fundsOk) throw new Error('FAIL: 资金路径受影响');
console.log('PASS 场景4');

// ---------- 场景 5：修改规则（edit）不受影响 ----------
console.log('\n=== 场景5 修改规则 ===');
const target = await ev(`(()=>{const c=state.dashboard.challenges.find(c=>c.rules.book==='测试书A');return c?{id:c.id,version:c.version}:null;})()`);
await ev(`location.hash='#edit/${encodeURIComponent(target.id)}'`);
await waitFor(`state.draft?.mode==='edit' && state.draft?.step===0`, 'edit draft');
await ev(setField('book', '测试书A-改'));
await ev(submit); await step1to2(); await step2to3(); await ev(submit);
await waitFor('state.draft === null', 'revise success');
const editOk = await ev(`state.dashboard.challenges.some(c=>c.id==='${target.id}' && c.rules.book==='测试书A-改')`);
console.log('修改规则成功:', editOk);
if (!editOk) throw new Error('FAIL: 修改规则受影响');
console.log('PASS 场景5');

console.log('\n=== 全部 V0.4 前端验收场景通过 ===');
ws.close();
process.exit(0);
