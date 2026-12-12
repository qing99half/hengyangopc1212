import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('键盘提交并在追问后显示确认摘要', async ({ page }) => {
  await page.goto('/');
  const field = page.getByRole('textbox', { name: '你想怎么调整活动？' });
  const button = page.getByRole('button', { name: '检查请求' });
  await page.keyboard.press('Tab');
  await expect(field).toBeFocused();
  await field.fill('帮我把周五活动改期');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toHaveText('请补充想改到什么时段。');
  await expect(field).toBeFocused();
  await field.fill('晚上');
  await button.click();
  await expect(page.getByRole('status')).toHaveText('请确认将周五活动改到晚上。');
});

test('请求失败后保留输入并允许重试', async ({ page }) => {
  await page.route('**/api/intent', (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto('/');
  const field = page.getByRole('textbox');
  const button = page.getByRole('button');
  await field.fill('取消周五活动');
  await button.click();
  await expect(page.getByRole('status')).toContainText('输入已保留');
  await expect(field).toHaveValue('取消周五活动');
  await button.click();
  await expect(page.getByRole('status')).toHaveText('请确认取消周五活动。');
});

test('页面通过 axe 扫描且没有横向溢出', async ({ page }) => {
  await page.goto('/');
  const report = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(report.violations).toEqual([]);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize().width);
});
