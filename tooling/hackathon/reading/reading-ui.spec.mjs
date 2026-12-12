import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { challenge, commandFields, initialDay, password, registered, rules, startApp } from './fixtures.mjs';

const control = (page, name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('link', { name, exact: true }));
const field = (page, name) => page.getByLabel(new RegExp(`^${name}`));

function navigate(page, name) {
  return page.getByRole('navigation').getByText(name, { exact: true }).click();
}

async function login(page, origin, username) {
  await page.goto(origin);
  await field(page, '用户名').fill(username);
  await field(page, '密码').fill(password);
  await control(page, '登录').last().click();
  await expect(page.getByRole('navigation').getByText('今日', { exact: true })).toBeVisible();
}

async function checkAccessibility(page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.map(item => ({ id: item.id, elements: item.nodes.map(node => node.target) }))).toEqual([]);
  const { scroll, visible } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    visible: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(visible);
}

async function confirmDialog(page) {
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible()) await dialog.locator('button[value="proceed"]').click();
}

test('键盘可进入登录，接续位置与阅读分钟分别保存，浅色和深色可访问', async ({ page }, testInfo) => {
  const app = await startApp();
  try {
    const reader = await registered(app.origin, 'reader_ui');
    let item = challenge(await reader.command({ type: 'create', rules: rules({ book: '月亮与六便士' }) }));
    item = challenge(await reader.command({ type: 'start', ...commandFields(item) }), item.id);

    await page.goto(app.origin);
    await expect(field(page, '用户名')).toBeVisible();
    await checkAccessibility(page);
    for (let step = 0; step < 12; step += 1) {
      if (await field(page, '用户名').evaluate(element => element === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(field(page, '用户名')).toBeFocused();
    await page.keyboard.type('reader_ui');
    await field(page, '密码').fill(password);
    await field(page, '密码').press('Enter');
    await expect(page.getByText('月亮与六便士', { exact: true }).first()).toBeVisible();
    await checkAccessibility(page);
    await page.screenshot({ path: testInfo.outputPath('reading-today-light.png'), fullPage: true });

    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await checkAccessibility(page);
    await page.screenshot({ path: testInfo.outputPath('reading-today-dark.png'), fullPage: true });

    await control(page, '继续阅读').or(control(page, '开始阅读')).click();
    await page.getByLabel('阅读位置', { exact: true }).fill('第 42 页');
    await control(page, '保存阅读位置').click();
    await expect.poll(async () => challenge(await reader.dashboard(), item.id).bookmark).toBe('第 42 页');
    expect(challenge(await reader.dashboard(), item.id).records).toEqual({});
    await navigate(page, '今日');
    await control(page, '记录今天').click();
    await field(page, '累计分钟').fill('36');
    await control(page, '保存阅读分钟').click();
    await expect.poll(async () => challenge(await reader.dashboard(), item.id).records[initialDay]).toBe(36);
    await expect.poll(async () => challenge(await reader.dashboard(), item.id).assessment.completed).toBe(1);
    await expect(page.getByText('第 42 页', { exact: false }).first()).toBeVisible();
  } finally {
    await app.close();
  }
});

test('独立浏览器会话保持两个好友职责隔离，并从实际页面确认监督与结果', async ({ browser, context, page }) => {
  const app = await startApp();
  const friendOptions = browser.browserType().name() === 'chromium' && context.pages()[0]?.viewportSize()
    ? { viewport: context.pages()[0].viewportSize() } : {};
  const friendContext = await browser.newContext(friendOptions);
  const recipientContext = await browser.newContext(friendOptions);
  try {
    const reader = await registered(app.origin, 'reader_two');
    const reviewer = await registered(app.origin, 'friend_review');
    const recipient = await registered(app.origin, 'friend_money');
    const friend = await friendContext.newPage();
    const payee = await recipientContext.newPage();
    await login(page, app.origin, 'reader_two');
    await login(friend, app.origin, 'friend_review');
    await login(payee, app.origin, 'friend_money');

    const plan = rules({ book: '海边的卡夫卡', supervisor: 'friend', supervisorUsername: 'friend_review', recipientUsername: 'friend_money', amountCents: 2000 });
    let item = challenge(await reader.command({ type: 'create', rules: plan }));
    await friend.reload();
    await payee.reload();
    await navigate(friend, '消息');
    await navigate(payee, '消息');
    await friend.getByRole('link', { name: /邀请你监督挑战/ }).click();
    await payee.getByRole('link', { name: /邀请你作为约定收款人/ }).click();
    await expect(control(friend, '接受监督邀请')).toBeVisible();
    await expect(control(friend, '同意担任收款人')).toHaveCount(0);
    await expect(control(payee, '同意担任收款人')).toBeVisible();
    await expect(control(payee, '接受监督邀请')).toHaveCount(0);
    await control(friend, '接受监督邀请').click();
    await control(payee, '同意担任收款人').click();
    await expect.poll(async () => (await reviewer.dashboard()).messages[0].status).toBe('accepted');
    await expect.poll(async () => (await recipient.dashboard()).messages[0].status).toBe('accepted');

    item = challenge(await reader.command({ type: 'start', ...commandFields(item) }), item.id);
    item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: initialDay, minutes: 35 }), item.id);
    app.setDay('2026-12-14');
    item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: '2026-12-13', minutes: 0 }), item.id);
    item = challenge(await reader.command({ type: 'request-review', ...commandFields(item) }), item.id);
    await friend.reload();
    await payee.reload();
    await navigate(friend, '消息');
    await navigate(payee, '消息');
    await friend.getByRole('link', { name: /监督|核验/ }).last().click();
    await payee.getByRole('link', { name: /收款/ }).last().click();
    await expect(control(payee, '确认记录')).toHaveCount(0);
    await expect(control(payee, '提出异议')).toHaveCount(0);
    await expect(control(friend, '确认记录')).toBeVisible();
    await control(friend, '确认记录').click();
    await expect.poll(async () => challenge(await reader.dashboard(), item.id).supervision.status).toBe('approved');

    await page.reload();
    await navigate(page, '今日');
    await control(page, '核对结果').click();
    await control(page, '确认本轮结果').click();
    await confirmDialog(page);
    await expect.poll(async () => challenge(await reader.dashboard(), item.id).result).toBe('missed');
    for (const actor of [page, payee]) {
      await expect(actor.getByRole('button', { name: /^(支付|付款|收款验证|我已付款|确认收款)$/ })).toHaveCount(0);
    }
    await checkAccessibility(page);
  } finally {
    await Promise.all([friendContext.close(), recipientContext.close()]);
    await app.close();
  }
});

test('从空白账号创建无好友挑战，用平台规则说明识别缺日并补记', async ({ page }) => {
  const app = await startApp();
  try {
    const reader = await registered(app.origin, 'reader_solo');
    await login(page, app.origin, 'reader_solo');
    await control(page, '创建阅读挑战').click();
    await page.getByLabel('书名', { exact: true }).fill('雪国');
    await page.getByLabel('开始日期', { exact: true }).fill(initialDay);
    await page.getByLabel('周期天数', { exact: true }).fill('2');
    await page.getByLabel('达标天数', { exact: true }).fill('2');
    await page.getByLabel('每日目标分钟', { exact: true }).fill('30');
    for (let step = 0; step < 3; step += 1) await control(page, '下一步').click();
    await control(page, '创建挑战').click();
    await confirmDialog(page);
    await expect.poll(async () => (await reader.dashboard()).challenges.length).toBe(1);
    await control(page, '开始挑战').click();
    await confirmDialog(page);
    await expect.poll(async () => challenge(await reader.dashboard()).phase).toBe('active');
    let item = challenge(await reader.dashboard());
    item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: initialDay, minutes: 35 }), item.id);
    app.setDay('2026-12-14');

    await page.reload();
    await navigate(page, '今日');
    await control(page, '核对结果').click();
    const explanationResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/ai');
    await page.getByRole('button', { name: /AI 说明|规则说明/ }).first().click();
    const explanation = await (await explanationResponse).json();
    expect(explanation.source).toBe('rules');
    await expect(page.getByText(explanation.text, { exact: true })).toBeVisible();
    await expect(control(page, '确认本轮结果')).toHaveCount(0);
    await control(page, '补记 2026-12-13').click();
    await field(page, '累计分钟').fill('33');
    await control(page, '保存阅读分钟').click();
    await expect.poll(async () => challenge(await reader.dashboard(), item.id).assessment.completed).toBe(2);
    if (!(await control(page, '确认本轮结果').isVisible())) await control(page, '核对结果').click();
    await control(page, '确认本轮结果').click();
    await confirmDialog(page);
    await expect.poll(async () => challenge(await reader.dashboard(), item.id).result).toBe('achieved');
  } finally {
    await app.close();
  }
});
