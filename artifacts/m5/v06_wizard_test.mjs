// V0.6 前端验收：只验证 draftView 两段新增说明的显隐、报错不受影响、四条创建路径与 375px 布局。
// 不改后端代码；用真实 Chrome (CDP) 点页面。
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://127.0.0.1:4194';
const CDP = 'http://127.0.0.1:9333';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'v06owner' + SUF;
const friend = 'v06friend' + SUF;
const receiver = 'v06recv' + SUF;
const missing = 'v06missing' + SUF;

const SUP_REG = '对方需要先在本站注册';
const SUP_SWITCH = '还没有好友账号？可以先选平台 AI';
const REC_REG = '收款好友也要先注册';

let pass = 0;
function check(cond, label) {
  if (!cond) throw new Error('FAIL: ' + label);
  pass++;
  console.log('  PASS ' + label);
}

async function api(path, body) {
  const r = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

for (const [u, n] of [[owner, '小赵'], [friend, '阿敏'], [receiver, '小钱']]) {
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

const setField = (name, val) => `(()=>{const el=document.querySelector('[data-form="draft"] [name="${name}"]');if(!el)throw new Error('no field ${name}');el.disabled=false;el.value=${JSON.stringify(val)};el.dispatchEvent(new Event('input',{bubbles:true}));return el.value;})()`;
const clickRadio = (name, val) => `(()=>{const el=document.querySelector('[data-form="draft"] [name="${name}"][value="${val}"]');if(!el)throw new Error('no radio ${name}=${val}');el.click();return el.checked;})()`;
const submit = `(()=>{const f=document.querySelector('[data-form="draft"]');f.querySelector('button[type=submit]').click();return true;})()`;

// 说明文案的可见性 + 几何 + 归属容器
const hint = (text) => `(()=>{const e=[...document.querySelectorAll('[data-form="draft"] small,[data-form="draft"] p')].find(x=>x.textContent.includes(${JSON.stringify(text)}));if(!e)return {found:false};const r=e.getBoundingClientRect();return {found:true,visible:e.getClientRects().length>0,follow:e.closest('[data-follow]')?.dataset.follow??null,left:Math.round(r.left),top:Math.round(r.top),bottom:Math.round(r.bottom)};})()`;
const inputRect = (name) => `(()=>{const e=document.querySelector('[data-form="draft"] [name="${name}"]');if(!e)return null;const r=e.getBoundingClientRect();return {left:Math.round(r.left),top:Math.round(r.top),bottom:Math.round(r.bottom)};})()`;

async function newDraft() {
  await ev(`(()=>{localStorage.removeItem('fanye:'+state.user.username+':draft:new:');state.draft=null;go('new');return true;})()`);
  await waitFor(`state.draft?.step===0 && !!document.querySelector('[data-form="draft"]')`, 'draft step0');
}
async function fillStep0(book) {
  await ev(setField('book', book));
  await ev(`(()=>{const d=state.draft.rules;d.startDate=state.dashboard.today;d.timeZone='Asia/Shanghai';d.durationDays=7;d.targetDays=5;d.minutesPerDay=10;return true;})()`);
  await ev(submit);
}

// ============ A. 新增说明显隐 ============
console.log('\n=== A. 第2步/第3步说明显隐 ===');
await newDraft();
await fillStep0('V06书A');
await waitFor('state.draft?.step===1', 'step1');

// 默认平台 AI：两段监督说明都不应可见
let h = await ev(hint(SUP_REG));
check(h.found && !h.visible, '平台 AI 默认：注册说明不存在/不可见');
check(h.follow === 'supervisor', '注册说明归属 supervisor 跟随容器');
h = await ev(hint(SUP_SWITCH));
check(h.found && !h.visible, '平台 AI 默认：可先选 AI 说明不可见');

// 切好友监督：两段都出现
await ev(clickRadio('supervisor', 'friend'));
h = await ev(hint(SUP_REG));
check(h.visible, '选好友监督 → 出现注册说明');
h = await ev(hint(SUP_SWITCH));
check(h.visible, '选好友监督 → 出现「可先选平台 AI」说明');

// 切回平台 AI：两段都消失
await ev(clickRadio('supervisor', 'ai'));
h = await ev(hint(SUP_REG));
check(!h.visible, '切回平台 AI → 注册说明消失');
h = await ev(hint(SUP_SWITCH));
check(!h.visible, '切回平台 AI → 切换建议消失');

// 再选好友监督并填已注册好友，进入第3步
await ev(clickRadio('supervisor', 'friend'));
await ev(setField('supervisorUsername', friend));
await ev(submit);
await waitFor('state.draft?.step===2', 'step2');

// 默认不设资金：资金说明不可见
h = await ev(hint(REC_REG));
check(h.found && !h.visible, '不设资金默认：收款好友说明不可见');
check(h.follow === 'destinationChoice', '资金说明归属 destinationChoice 跟随容器');

// 选指定收款好友：出现
await ev(clickRadio('destinationChoice', 'friend'));
h = await ev(hint(REC_REG));
check(h.visible, '选指定收款好友 → 出现注册/不能同人说明');

// 切回不设资金：消失
await ev(clickRadio('destinationChoice', 'none'));
h = await ev(hint(REC_REG));
check(!h.visible, '切回不设资金 → 说明消失');

// 再选回来，确认恢复
await ev(clickRadio('destinationChoice', 'friend'));
h = await ev(hint(REC_REG));
check(h.visible, '再次选指定收款好友 → 说明恢复');

// ============ B. 报错不受影响 ============
console.log('\n=== B. invalid_friend / role_conflict 报错 ===');
// 先在第3步填好资金字段并回退到第1步改成未注册好友，触发 V0.4 行内错误
await ev(setField('recipientUsername', receiver));
await ev(setField('money', '20'));
await newDraft();
await fillStep0('V06书B');
await waitFor('state.draft?.step===1', 'step1 fresh');
await ev(clickRadio('supervisor', 'friend'));
await ev(setField('supervisorUsername', missing));
await ev(submit); // ->2
await waitFor('state.draft?.step===2', 'step2 b');
await ev(submit); // ->3
await waitFor('state.draft?.step===3', 'step3 b');
await ev(submit); // create -> invalid_friend
await waitFor('state.draftFieldError !== null || state.draft === null', 'invalid_friend');
const snap = await ev(`(()=>({step:state.draft?.step??null,error:document.querySelector('#supervisor-error')?.textContent??null,invalid:document.querySelector('[name=supervisorUsername]')?.getAttribute('aria-invalid')??null,described:document.querySelector('[name=supervisorUsername]')?.getAttribute('aria-describedby')??null}))()`);
console.log('  invalid_friend 状态:', JSON.stringify(snap));
check(snap.step === 1, 'invalid_friend 仍停在 step1');
check(snap.error === `@${missing} 还没有注册。请让对方先注册，再回来填用户名。`, 'V0.4 行内文案不变');
check(snap.invalid === 'true', 'aria-invalid 仍在');
check((snap.described || '').includes('supervisor-error'), 'aria-describedby 仍含 supervisor-error');
// 此时两段新说明应随好友监督仍可见（错误态未破坏显隐）
h = await ev(hint(SUP_REG));
check(h.visible, '报错态下注册说明仍正常显示');

// role_conflict：监督与收款同一人（前端校验），不应创建
await ev(setField('supervisorUsername', friend));
await ev(submit); // ->2
await waitFor('state.draft?.step===2', 'step2 conflict');
await ev(clickRadio('destinationChoice', 'friend'));
await ev(setField('recipientUsername', friend)); // 同一人
await ev(setField('money', '20'));
await ev(submit);
await delay(150);
const conflict = await ev(`(()=>({step:state.draft?.step??null,msg:document.querySelector('[data-form="draft"] .form-error')?.textContent??'',created:state.dashboard.challenges.some(c=>c.rules.book==='V06书B')}))()`);
console.log('  role_conflict 状态:', JSON.stringify(conflict));
check(conflict.step === 2 && conflict.msg.includes('不能是同一人'), 'role_conflict 仍在 step2 报错');
check(conflict.created === false, 'role_conflict 未创建挑战');

// ============ C. 四条创建路径回归 ============
console.log('\n=== C. 四条创建路径回归 ===');
// 1) AI 无资金
await newDraft();
await fillStep0('V06-AI无资金');
await waitFor('state.draft?.step===1', 's1');
await ev(clickRadio('supervisor', 'ai'));
await ev(submit); // ->2
await waitFor('state.draft?.step===2', 's2');
await ev(clickRadio('destinationChoice', 'none'));
await ev(submit); // ->3
await waitFor('state.draft?.step===3', 's3');
await ev(submit);
await waitFor('state.draft === null', 'AI 无资金创建');
check(await ev(`state.dashboard.challenges.some(c=>c.rules.supervisor==='ai'&&!c.rules.recipientUsername)`), '路径1 AI 无资金创建成功');

// 2) 好友监督（无资金）
await newDraft();
await fillStep0('V06-好友监督');
await waitFor('state.draft?.step===1', 's1');
await ev(clickRadio('supervisor', 'friend'));
await ev(setField('supervisorUsername', friend));
await ev(submit);
await waitFor('state.draft?.step===2', 's2');
await ev(clickRadio('destinationChoice', 'none'));
await ev(submit);
await waitFor('state.draft?.step===3', 's3');
await ev(submit);
await waitFor('state.draft === null', '好友监督创建');
check(await ev(`state.dashboard.challenges.some(c=>c.rules.supervisor==='friend'&&c.rules.supervisorUsername==='${friend}'&&!c.rules.recipientUsername)`), '路径2 好友监督创建成功');

// 3) 好友 + 资金
await newDraft();
await fillStep0('V06-好友加资金');
await waitFor('state.draft?.step===1', 's1');
await ev(clickRadio('supervisor', 'friend'));
await ev(setField('supervisorUsername', friend));
await ev(submit);
await waitFor('state.draft?.step===2', 's2');
await ev(clickRadio('destinationChoice', 'friend'));
await ev(setField('recipientUsername', receiver));
await ev(setField('money', '30'));
await ev(submit);
await waitFor('state.draft?.step===3', 's3');
await ev(submit);
await waitFor('state.draft === null', '好友+资金创建');
check(await ev(`state.dashboard.challenges.some(c=>c.rules.supervisorUsername==='${friend}'&&c.rules.recipientUsername==='${receiver}'&&c.rules.amountCents===3000)`), '路径3 好友+资金创建成功');

// 4) 修改规则
const target = await ev(`(()=>{const c=state.dashboard.challenges.find(c=>c.rules.book==='V06-AI无资金');return c?{id:c.id,version:c.version}:null;})()`);
await ev(`location.hash='#edit/${encodeURIComponent(target.id)}'`);
await waitFor(`state.draft?.mode==='edit' && state.draft?.step===0`, 'edit draft');
await ev(setField('book', 'V06-AI无资金-改'));
await ev(submit); await waitFor('state.draft?.step===1','edit s1');
await ev(clickRadio('supervisor', 'ai'));
await ev(submit); await waitFor('state.draft?.step===2','edit s2');
await ev(clickRadio('destinationChoice', 'none'));
await ev(submit); await waitFor('state.draft?.step===3','edit s3');
await ev(submit);
await waitFor('state.draft === null', 'revise success');
check(await ev(`state.dashboard.challenges.some(c=>c.id==='${target.id}'&&c.rules.book==='V06-AI无资金-改')`), '路径4 修改规则成功');

// ============ D. 375px 布局 ============
console.log('\n=== D. 375px 布局 ===');
await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false });
await newDraft();
await fillStep0('V06-窄屏');
await waitFor('state.draft?.step===1', 'narrow s1');
await ev(clickRadio('supervisor', 'friend'));
let r1 = await ev(hint(SUP_REG));
let r2 = await ev(hint(SUP_SWITCH));
let inp = await ev(inputRect('supervisorUsername'));
console.log('  监督说明:', JSON.stringify({r1, r2, inp}));
check(Math.abs(r1.left - inp.left) <= 1 && Math.abs(r2.left - inp.left) <= 1, '375px 两行监督说明与输入框左对齐');
check(r1.top >= inp.bottom - 1 && r2.top >= inp.bottom - 1, '375px 监督说明在输入框下方，不遮挡');
let ov = await ev(`(()=>{const c=document.querySelector('.card.panel-narrow');return {s:c.scrollWidth,c:c.clientWidth};})()`);
check(ov.s <= ov.c + 1, '375px 无横向溢出 ' + JSON.stringify(ov));

await ev(setField('supervisorUsername', friend));
await ev(submit); await waitFor('state.draft?.step===2','narrow s2');
await ev(clickRadio('destinationChoice', 'friend'));
let r3 = await ev(hint(REC_REG));
let inp2 = await ev(inputRect('money'));
console.log('  资金说明:', JSON.stringify({r3, inp2}));
check(r3.top >= inp2.bottom - 1, '375px 资金说明在金额输入框下方，不遮挡');
ov = await ev(`(()=>{const c=document.querySelector('.card.panel-narrow');return {s:c.scrollWidth,c:c.clientWidth};})()`);
check(ov.s <= ov.c + 1, '375px 资金步骤无横向溢出 ' + JSON.stringify(ov));
await send('Emulation.clearDeviceMetricsOverride');

console.log(`\n=== V0.6 全部验收通过（${pass} 项断言）===`);
ws.close();
process.exit(0);
