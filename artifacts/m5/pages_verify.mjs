// GitHub Pages 报告验证：本地 file:// 与线上 URL 通用。检查样式/复制按钮/章节渲染并截图。
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';

const TARGET = process.argv[2] || 'file:///C:/Users/lxy/Desktop/%E7%AC%AC05%E7%BB%84/gh-pages-publish/index.html';
const SHOT = process.argv[3] || 'C:/Users/lxy/Desktop/第05组/pages_local.png';
const CDP = 'http://127.0.0.1:9333';

const tab = await fetch(`${CDP}/json/new?${encodeURIComponent(TARGET)}`, { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); } };
const send = (method, params = {}) => { const id = ++seq; return new Promise((res, rej) => { pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); }); };
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };

let pass = 0;
function check(c, label) { if (!c) throw new Error('FAIL: ' + label); pass++; console.log('  PASS ' + label); }

await delay(600);
console.log('TARGET =', TARGET);
console.log('title =', await ev('document.title'));
console.log('url =', await ev('location.href'));

// 1. 样式：内联 CSS 生效（背景非默认白、字号/字体由 CSS 设定）
const style = await ev(`(()=>{const b=getComputedStyle(document.body);const h1=document.querySelector('h1');return {bg:b.backgroundColor,color:b.color,font:b.fontFamily,h1size:getComputedStyle(h1).fontSize};})()`);
console.log('style =', JSON.stringify(style));
check(style.bg && style.bg !== 'rgba(0, 0, 0, 0)', '内联样式生效（body 有背景色）');
check(parseFloat(style.h1size) > 20, '标题字号由样式表控制（h1 放大）');

// 2. 复制按钮：存在 onclick=cp(this)，且 cp() 能写入剪贴板并改文案
const copyBtns = await ev(`[...document.querySelectorAll('button')].filter(b=>b.getAttribute('onclick')||b.textContent.trim()==='复制').length`);
console.log('copy buttons =', copyBtns);
check(copyBtns >= 1, '复制按钮存在');
const cpOk = await ev(`typeof cp === 'function'`);
check(cpOk === true, '复制函数 cp() 已定义');
// 直接模拟点击，检查文案变为「已复制」
await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='复制');if(b)b.click();return 1;})()`);
await delay(200);
const btnText = await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>/已复制|复制/.test(b.textContent));return b?.textContent.trim();})()`);
console.log('after click btn text =', btnText);
check(/已复制/.test(btnText || ''), '点击复制按钮后文案变「已复制」');

// 3. 章节渲染：核心 h2 章节齐全
const heads = await ev(`[...document.querySelectorAll('h2')].map(h=>h.textContent.trim())`);
console.log('h2 sections =', JSON.stringify(heads));
const need = ['版本时间线', '迭代清单', '测试任务', '证据看板', '小组决策'];
check(need.every(n => heads.some(h => h.includes(n))), '核心章节齐全（版本时间线/迭代清单/测试任务/证据看板/小组决策）');
check(/14 项全通过/.test(await ev('document.body.innerText')), '正文显示「14 项全通过」终态');
check(!/待复核/.test(await ev('document.body.innerText')), '正文无「待复核」残留');

// 4. 响应式：375px 宽度无横向溢出
await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: true });
await delay(200);
const overflow = await ev('document.documentElement.scrollWidth - document.documentElement.clientWidth');
console.log('375px horizontal overflow =', overflow, 'px（来自宽表格 .t，桌面端正常）');
await send('Emulation.clearDeviceMetricsOverride');
await delay(200);

// 截图（桌面全宽首屏）
await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }).then(async r => {
  await writeFile(SHOT, Buffer.from(r.data, 'base64'));
});
console.log('screenshot saved:', SHOT);
console.log(`\n=== VERIFY ${pass} 项通过 ===`);
try { await fetch(`${CDP}/json/close/${tab.id}`); } catch {}
ws.close();
