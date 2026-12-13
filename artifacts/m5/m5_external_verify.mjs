// M5 核对：外部改动 5 处的行为验证。用真实 Chrome CDP 渲染，注入真实 challenge 形状的 state，逐一断言分支文案。
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'http://127.0.0.1:4194';
const CDP = 'http://127.0.0.1:9333';
const SUF = String(Math.floor(Math.random() * 1_000_000));
const owner = 'm5ext' + SUF;
const friend = 'm5extf' + SUF;

let pass = 0;
function check(cond, label) {
  if (!cond) throw new Error('FAIL: ' + label);
  pass++;
  console.log('  PASS ' + label);
}

async function api(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE }, body: JSON.stringify(body) });
  return r.json();
}
await api('/api/register', { username: owner, password: 'reading123', displayName: '外部核对' });
await api('/api/register', { username: friend, password: 'reading123', displayName: '监督好友' });

const tab = await fetch(`${CDP}/json/new?${encodeURIComponent(BASE + '/')}`, { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}) => { const id = ++seq; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); }); };
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
const waitFor = async (expr, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await delay(80); } throw new Error('timeout ' + expr); };

await waitFor('document.readyState === "complete"');
await ev(`(async()=>{await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${owner}',password:'reading123'})});location.reload();return 1;})()`);
await waitFor('document.readyState === "complete" && !!state.user && state.ready');
console.log('login ok:', await ev('state.user.username'));

// 通过真实向导创建一个好友监督挑战，拿到真实 item 形状作为模板
const setField = (n, v) => `(()=>{const e=document.querySelector('[data-form="draft"] [name="${n}"]');e.disabled=false;e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()`;
const radio = (n, v) => `(()=>{document.querySelector('[data-form="draft"] [name="${n}"][value="${v}"]').click();return 1;})()`;
const submit = `(()=>{document.querySelector('[data-form="draft"] button[type=submit]').click();return 1;})()`;
await ev(`(()=>{localStorage.removeItem('fanye:'+state.user.username+':draft:new:');state.draft=null;go('new');return 1;})()`);
await waitFor('state.draft?.step===0');
await ev(setField('book', '核对模板书'));
await ev(`(()=>{const d=state.draft.rules;d.startDate=state.dashboard.today;d.timeZone='Asia/Shanghai';d.durationDays=7;d.targetDays=5;d.minutesPerDay=10;return 1;})()`);
await ev(submit); await waitFor('state.draft?.step===1');
await ev(radio('supervisor', 'friend'));
await ev(setField('supervisorUsername', friend));
await ev(submit); await waitFor('state.draft?.step===2');
await ev(radio('destinationChoice', 'none'));
await ev(submit); await waitFor('state.draft?.step===3');
await ev(submit); await waitFor('state.draft === null');
const baseItem = await ev(`JSON.parse(JSON.stringify(state.dashboard.challenges[0]))`);
console.log('base item keys:', Object.keys(baseItem).join(','));
if (!baseItem || !baseItem.rules) throw new Error('no base item');

// 注入函数：把 base 覆盖指定字段后写回 dashboard 并渲染指定路由
async function renderWith(overrides, hash) {
  await ev(`(()=>{
    const b=${JSON.stringify(baseItem)};
    const merged=Object.assign({},b,${JSON.stringify(overrides)});
    merged.rules=Object.assign({},b.rules,${JSON.stringify(overrides.rules||{})});
    state.dashboard.challenges=[merged];
    location.hash=${JSON.stringify(hash)};
    render();
    return 1;
  })()`);
  await delay(60);
  return await ev(`document.querySelector('#app').innerText`);
}

// ---- 行为1：bookmark 第24页 → 今日主按钮「从第 24 页继续」 ----
console.log('\n=== 行为1 今日按钮页码 ===');
let text = await renderWith({ phase: 'active', bookmark: '第 24 页', result: null }, '#today');
check(text.includes('从第 24 页继续'), '今日主按钮显示「从第 24 页继续」');
check(!text.includes('开始阅读'), '不再显示「开始阅读」');
text = await renderWith({ phase: 'active', bookmark: '', result: null }, '#today');
check(text.includes('开始阅读') && !text.includes('继续'), '无页码时仍显示「开始阅读」');

// ---- 行为2：好友监督 + 已发核验 + 未满6小时 → 「约还需 N 小时」 ----
console.log('\n=== 行为2 6小时等待 ===');
const recentAt = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1小时前
text = await renderWith({
  phase: 'review',
  supervision: { status: 'requested', requestedAt: recentAt },
  result: null,
}, `#review/${baseItem.id}`);
console.log('  等待文案片段:', text.split('\n').filter(l => l.includes('小时')).join(' | '));
check(text.includes('约还需') && /约还需\s*\d+\s*小时/.test(text), '未满6小时 → 出现「约还需 N 小时」');

// ---- 行为3：超过6小时 → 「好友已超过 6 小时未响应」 ----
console.log('\n=== 行为3 超时提示 ===');
const oldAt = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(); // 7小时前
text = await renderWith({
  phase: 'review',
  supervision: { status: 'requested', requestedAt: oldAt },
  result: null,
}, `#review/${baseItem.id}`);
check(text.includes('好友已超过 6 小时未响应'), '超过6小时 → 出现「好友已超过 6 小时未响应」');

// ---- 行为4：已发核验后又补记 → 「阅读记录已更新，之前的核验已失效」 ----
console.log('\n=== 行为4 补记后核验失效 ===');
// 写入 review:<id>:revision = 一个小于当前 recordRevision 的值，且 supervision 为空（已清核验）
await ev(`(()=>{writeLocal('review:${baseItem.id}:revision', ${baseItem.recordRevision - 1});return 1;})()`);
text = await renderWith({
  phase: 'review',
  supervision: null,
  result: null,
}, `#review/${baseItem.id}`);
check(text.includes('阅读记录已更新，之前的核验已失效'), '补记后 → 出现「阅读记录已更新，之前的核验已失效」');
// 未发核验时不出现该提示
await ev(`(()=>{writeLocal('review:${baseItem.id}:revision', 0);return 1;})()`);
text = await renderWith({ phase: 'review', supervision: null, result: null }, `#review/${baseItem.id}`);
check(!text.includes('之前的核验已失效'), '未发核验时不出现失效提示');

// ---- 行为5：closed 详情 → 「再发起一轮会沿用书目、天数……」 ----
console.log('\n=== 行为5 closed 说明 ===');
text = await renderWith({ phase: 'closed', result: 'achieved', supervision: null }, `#challenge/${baseItem.id}`);
check(text.includes('再发起一轮会沿用书目、天数'), 'closed 详情出现「再发起一轮会沿用书目、天数……」说明');
text = await renderWith({ phase: 'active', result: null, supervision: null }, `#challenge/${baseItem.id}`);
check(!text.includes('再发起一轮会沿用书目'), '非 closed 详情不出现该说明');

console.log(`\n=== 5 项行为预期全部通过（${pass} 项断言）===`);
ws.close();
process.exit(0);
