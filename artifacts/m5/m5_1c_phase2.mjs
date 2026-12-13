// 1c 页面复核 · 阶段2：演示日期 2026-12-20（核对窗口）走核对页补 0 → 确认结果 全流程
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';

const BASE = 'http://127.0.0.1:4194';
const CDP = 'http://127.0.0.1:9333';
const st = JSON.parse(await readFile('C:/Users/lxy/Desktop/第05组/.m5_1c_state.json', 'utf8'));
const FULL = st.id;
const REVIEW_HASH = `#review/${FULL}`;

let pass = 0;
function check(cond, label) {
  if (!cond) throw new Error('FAIL: ' + label);
  pass++;
  console.log('  PASS ' + label);
}

// CDP 连接
const tab = await fetch(`${CDP}/json/new?${encodeURIComponent(BASE + '/')}`, { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}) => { const id = ++seq; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); }); };
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
const waitFor = async (expr, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return; await delay(80); } throw new Error('timeout: ' + expr); };
const bodyText = () => ev('document.body.innerText');
const challenge = () => ev(`JSON.parse(JSON.stringify(state.dashboard.challenges.find(c=>c.id==='${FULL}')))`);

await waitFor('document.readyState === "complete"');
await ev(`(async()=>{await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'${st.owner}',password:'reading123'})});location.reload();return 1;})()`);
await waitFor('document.readyState === "complete" && !!state.user && state.ready');
console.log('login as', await ev('state.user.username'));

// 打开核对页
await ev(`go('review/${FULL}');render(true);1`);
await delay(300);
if (!/核对本轮结果/.test(await bodyText())) throw new Error('review page not rendered');
let c = await challenge();
console.log('--- 核对页初始状态 ---');
console.log('  today =', await ev('state.dashboard.today'), '| phase =', c.phase, '| suggestion =', c.assessment?.suggestion);

// 步骤3：缺记录提示 + 确认按钮不可用
const pageText = await bodyText();
check(/还没有记录，补记或填 0 分钟后再确认/.test(pageText), '出现「还没有记录，补记或填 0 分钟后再确认」');
const missingDates = await ev(`[...document.querySelectorAll('.callout a[href^="#reading/"]')].map(a=>a.textContent.trim())`);
console.log('  提示中的缺失日期 =', JSON.stringify(missingDates));
check(missingDates.length === 6, '提示中列出 6 个缺失日期可点击');
const actions1 = await ev(`document.querySelector('.actions')?.innerText || ''`);
check(!/确认本轮结果/.test(actions1), '确认按钮此时不可用/不显示');

// 步骤4：依次把每个缺失日期补 0。提示链接消失后（suggestion=missed）改从「查看依据」列表点。
const toFill = (c.assessment?.missing ?? []).slice();
console.log('  需补记日期 =', JSON.stringify(toFill));
let hintGoneAt = null;
for (let i = 0; i < toFill.length; i++) {
  const date = toFill[i];
  const clicked = await ev(`(()=>{
    const hintA=[...document.querySelectorAll('.callout a[href^="#reading/"]')].find(a=>a.getAttribute('href').includes('${date}'));
    const listA=[...document.querySelectorAll('.records a[href^="#reading/"]')].find(a=>a.getAttribute('href').includes('${date}'));
    const a=hintA||listA; if(!a) return null; const h=a.getAttribute('href'); a.click(); return h;
  })()`);
  if (!clicked) throw new Error('补记 ' + date + '：找不到入口链接');
  const fromHint = await ev(`(()=>{const a=[...document.querySelectorAll('.callout a[href^="#reading/"]')].find(a=>a.getAttribute('href').includes('${date}'));return !!a;})()`).catch(()=>false);
  await delay(250);
  if (!(await ev(`!!document.querySelector('[data-form="reading"] [name="minutes"]')`))) throw new Error('补记 ' + date + '：阅读页未就绪 hash=' + await ev('location.hash'));
  await ev(`(()=>{const f=document.querySelector('[data-form="reading"]');const m=f.querySelector('[name="minutes"]');m.disabled=false;m.value='0';m.dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('button[type=submit]').click();return 1;})()`);
  await delay(250);
  if (await ev('location.hash') !== REVIEW_HASH) throw new Error('补记 ' + date + '：未自动回核对页 hash=' + await ev('location.hash'));
  c = await challenge();
  const hintNow = /还没有记录，补记或填 0 分钟后再确认/.test(await bodyText());
  console.log('  补记', date, '= 0 → missing=' + c.assessment?.missing?.length + ', suggestion=' + c.assessment?.suggestion + ', 提示' + (hintNow ? '仍在' : '已消失'));
  if (!hintNow && hintGoneAt === null) hintGoneAt = i + 1;
}

// 步骤5：提示消失 + 确认按钮出现 + 点击后结果变未达成
const afterText = await bodyText();
check(!/还没有记录，补记或填 0 分钟后再确认/.test(afterText), '补记后提示消失');
const actions2 = await ev(`document.querySelector('.actions')?.innerText || ''`);
check(/确认本轮结果/.test(actions2), '补记后确认按钮出现');
check(c.assessment?.suggestion === 'missed', '建议结果为未达成（missed）');
console.log('  （提示在第 ' + hintGoneAt + ' 次补记后按设计提前消失：此时 completed+missing < target，已可判定未达成）');

// 点确认 → 弹窗 → 确认
await ev(`(()=>{const b=document.querySelector('[data-action="confirm-result"]');if(!b)throw new Error('no confirm btn');b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));return 1;})()`);
await delay(350);
if (!(await ev(`document.querySelector('#confirmation').open === true`))) throw new Error('确认弹窗未打开');
await ev(`(()=>{document.querySelector('#confirm-button').click();return 1;})()`);
await delay(400);
if ((await ev(`state.dashboard.challenges.find(c=>c.id==='${FULL}').phase`)) !== 'closed') throw new Error('确认后未变 closed');
await delay(250);
const closed = await challenge();
const closedText = await bodyText();
console.log('--- 确认后状态 ---');
console.log('  phase =', closed.phase, '| result =', closed.result);
check(closed.result === 'missed', '确认后结果为未达成（missed）');
check(/未达成/.test(closedText), '结果页显示「未达成」');

// 步骤6：本挑战不设资金，去向卡不应出现「约定 X 元给 @××」
check(!/约定\s*[\d.]+\s*元给\s*@/.test(closedText), '无资金挑战：去向卡无「约定 X 元给 @××」');

try { await fetch(`${CDP}/json/close/${tab.id}`); } catch {}
console.log(`\n=== 1c REVIEW ${pass} 项断言全通过 ===`);
ws.close();
