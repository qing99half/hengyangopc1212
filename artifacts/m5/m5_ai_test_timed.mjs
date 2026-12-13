// M5 AI 测试：注入可控时钟，真实走完到期核对/补记/核验/结果/资金去向。
import { createReadingServer } from './hengyangopc1212/app/server.mjs';

let fakeNow = new Date('2026-12-12T09:00:00+08:00');
const setNow = iso => { fakeNow = new Date(iso); };
const server = createReadingServer({ databasePath: ':memory:', now: () => fakeNow, ai: { apiKey: '', model: '' } });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const makeCookie = () => ({ value: '' });
async function call(cookie, method, path, body) {
  const headers = { Origin: BASE };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie.value) headers['Cookie'] = cookie.value;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) cookie.value = sc.split(';')[0];
  return { status: res.status, json: await res.json() };
}
function show(label, r) {
  const j = r.json || {};
  if (j.error) { console.log(`[${label}] ${r.status} ERROR ${j.error.code}: ${j.error.message}`); return j; }
  const ch = j.challenges?.[0];
  let x = '';
  if (ch) x = ` phase=${ch.phase} result=${ch.result} dest=${ch.destination} suggestion=${ch.assessment?.suggestion} rev=${ch.recordRevision}`;
  if (j.source) x += ` source=${j.source}`;
  console.log(`[${label}] ${r.status}${x}`);
  return j;
}

const owner = makeCookie(), sup = makeCookie(), rec = makeCookie();
for (const [c, u, n] of [[owner,'tim_owner','小赵'],[sup,'tim_sup','小林'],[rec,'tim_rec','阿敏']])
  show(`注册${n}`, await call(c,'POST','/api/register',{username:u,password:'reading123',displayName:n}));

// 在 12-12 当天先创建全部三个挑战（startDate 不能早于今天）
const base = {startDate:'2026-12-12',timeZone:'Asia/Shanghai',durationDays:7,targetDays:5,minutesPerDay:10};
const rulesA = {...base,book:'《置身事内》',supervisor:'friend',supervisorUsername:'tim_sup',recipientUsername:'tim_rec',amountCents:2000};
const rulesB = {...base,book:'《人类简史》',supervisor:'ai',supervisorUsername:'',recipientUsername:'',amountCents:0};
const rulesC = {...base,book:'《活着》',supervisor:'ai',supervisorUsername:'',recipientUsername:'',amountCents:0};
let jA = show('创建A好友+资金', await call(owner,'POST','/api/command',{type:'create',rules:rulesA}));
let jB = show('创建B AI无资金', await call(owner,'POST','/api/command',{type:'create',rules:rulesB}));
let jC = show('创建C AI无资金(超时归档用)', await call(owner,'POST','/api/command',{type:'create',rules:rulesC}));
const idA = jA.challenges.find(c=>c.rules.book.includes('置身事内')).id;
const idB = jB.challenges.find(c=>c.rules.book.includes('人类简史')).id;
const idC = jC.challenges.find(c=>c.rules.book.includes('活着')).id;

// A：两好友接受，发起人开始
for (const [c, role] of [[sup,'supervisor'],[rec,'recipient']]) {
  const d = await call(c,'GET','/api/dashboard');
  const m = d.json.messages.find(x=>x.id===idA && x.role===role);
  show(`${role}接受邀请`, await call(c,'POST','/api/command',{type:'accept-invite',id:idA,version:m.version,role}));
}
let d = await call(owner,'GET','/api/dashboard');
let chA = d.json.challenges.find(c=>c.id===idA);
show('A发起人开始', await call(owner,'POST','/api/command',{type:'start',id:idA,version:chA.version}));
// B、C：AI 直接开始
for (const [id, label] of [[idB,'B开始'],[idC,'C开始']]) {
  d = await call(owner,'GET','/api/dashboard');
  const ch = d.json.challenges.find(c=>c.id===id);
  show(label, await call(owner,'POST','/api/command',{type:'start',id,version:ch.version}));
}

// A 记录 3 天达标
for (const [date, minutes] of [['2026-12-12',12],['2026-12-13',15],['2026-12-14',10]]) {
  setNow(`${date}T21:00:00+08:00`);
  d = await call(owner,'GET','/api/dashboard'); chA = d.json.challenges.find(c=>c.id===idA);
  show(`A记录${date}=${minutes}`, await call(owner,'POST','/api/command',{type:'record',id:idA,version:chA.version,date,minutes,recordRevision:chA.recordRevision}));
}
// B 记录 3 天（用于 AI 说明回退）
for (const [date, minutes] of [['2026-12-12',20],['2026-12-13',20],['2026-12-14',20]]) {
  d = await call(owner,'GET','/api/dashboard'); const chB = d.json.challenges.find(c=>c.id===idB);
  show(`B记录${date}=${minutes}`, await call(owner,'POST','/api/command',{type:'record',id:idB,version:chB.version,date,minutes,recordRevision:chB.recordRevision}));
}

// ===== 到期次日 review =====
setNow('2026-12-19T09:00:00+08:00');
// session 有效期 7 天，跨天后重新登录三个账号
for (const [c, u] of [[owner,'tim_owner'],[sup,'tim_sup'],[rec,'tim_rec']])
  show(`重登${u}`, await call(c,'POST','/api/login',{username:u,password:'reading123'}));
d = await call(owner,'GET','/api/dashboard'); chA = d.json.challenges.find(c=>c.id===idA);
console.log('\n=== 到期核对页（A） ===');
console.log(` phase=${chA.phase} result=${chA.result} destination=${chA.destination}`);
console.log(` 资金侧栏显示约定去向 destination=${chA.destination}，整轮 result=${chA.result}（验收②：result 为 null 不算违反）`);

// 缺失补记：补 12-15~12-18 为每天 8 分钟（未达标，凑成明确的「未达成」）
for (const date of ['2026-12-15','2026-12-16','2026-12-17','2026-12-18']) {
  d = await call(owner,'GET','/api/dashboard'); chA = d.json.challenges.find(c=>c.id===idA);
  show(`A补记${date}=8`, await call(owner,'POST','/api/command',{type:'record',id:idA,version:chA.version,date,minutes:8,recordRevision:chA.recordRevision}));
}
d = await call(owner,'GET','/api/dashboard'); chA = d.json.challenges.find(c=>c.id===idA);
console.log(` 补记后 suggestion=${chA.assessment.suggestion} completed=${chA.assessment.completed}（应判定未达成 missed）`);

// 请求好友核验 -> 好友确认
show('A请求好友核验', await call(owner,'POST','/api/command',{type:'request-review',id:idA,version:chA.version,recordRevision:chA.recordRevision}));
d = await call(sup,'GET','/api/dashboard'); const sm = d.json.messages.find(x=>x.id===idA);
console.log('\n=== 监督好友视角 ===');
console.log(` 记录=${JSON.stringify(sm.records)} assessment=${JSON.stringify(sm.assessment)}`);
show('监督好友确认', await call(sup,'POST','/api/command',{type:'accept-review',id:idA,version:sm.version,recordRevision:sm.recordRevision}));
d = await call(rec,'GET','/api/dashboard'); const rm = d.json.messages.find(x=>x.id===idA);
console.log('=== 收款好友视角 ===');
console.log(` role=${rm.role} destination=${rm.destination} result=${rm.result} 可见字段=${JSON.stringify(Object.keys(rm.rules))}`);

// 发起人确认 -> 未达成结果页
d = await call(owner,'GET','/api/dashboard'); chA = d.json.challenges.find(c=>c.id===idA);
show('A发起人确认结果', await call(owner,'POST','/api/command',{type:'confirm-result',id:idA,version:chA.version,recordRevision:chA.recordRevision}));
d = await call(owner,'GET','/api/dashboard'); chA = d.json.challenges.find(c=>c.id===idA);
console.log('\n=== 结果页（A：已确认未达成+资金） ===');
console.log(` result=${chA.result} destination=${chA.destination} 金额=${chA.rules.amountCents}分 收款人=${chA.rules.recipientUsername}`);
console.log(` 侧栏展示：本轮未达成 · 约定20元给阿敏 · 去向已确认`);

// B：AI 说明回退 + 确认结果
d = await call(owner,'GET','/api/dashboard'); const chB = d.json.challenges.find(c=>c.id===idB);
const explain = show('B AI说明(无模型回退)', await call(owner,'POST','/api/ai',{id:idB}));
console.log(` 说明来源 source=${explain.source}（应为规则摘要 rules）`);
show('B发起人确认结果', await call(owner,'POST','/api/command',{type:'confirm-result',id:idB,version:chB.version,recordRevision:chB.recordRevision}));

// C：推进到结束+2天，未确认 -> 归档
setNow('2026-12-21T09:00:00+08:00');
d = await call(owner,'GET','/api/dashboard'); const chC = d.json.challenges.find(c=>c.id===idC);
console.log('\n=== C 超时归档 ===');
console.log(` phase=${chC.phase} result=${chC.result}（应为 unconfirmed）`);

server.close();
console.log('\nDONE');
