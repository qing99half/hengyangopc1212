import assert from 'node:assert/strict';
import { test } from 'node:test';
import { account, challenge, commandFields, initialDay, password, registered, rules, startApp } from './fixtures.mjs';

test('真正账号之间的监督与收款邀请互相隔离，改规则或改记录会使旧确认失效', async t => {
  const app = await startApp();
  t.after(app.close);
  const reader = await registered(app.origin, 'reader_ana');
  const reviewer = await registered(app.origin, 'reviewer_xiang');
  const recipient = await registered(app.origin, 'recipient_bo');
  const observer = await registered(app.origin, 'other_guest');
  const plan = rules({
    supervisor: 'friend', supervisorUsername: 'reviewer_xiang',
    recipientUsername: 'recipient_bo', amountCents: 2000,
  });

  await reader.refused('command', { type: 'create', rules: { ...plan, recipientUsername: 'reviewer_xiang' } });
  let item = challenge(await reader.command({ type: 'create', rules: plan }));
  const id = item.id;
  assert.equal(item.phase, 'draft');
  let reviewMessage = (await reviewer.dashboard()).messages.find(message => message.id === id);
  let recipientMessage = (await recipient.dashboard()).messages.find(message => message.id === id);
  assert.equal(reviewMessage.role, 'supervisor');
  assert.equal(recipientMessage.role, 'recipient');
  assert.equal(Object.hasOwn(reviewMessage.rules, 'amountCents'), false);
  assert.equal(Object.hasOwn(reviewMessage.rules, 'recipientUsername'), false);
  assert.equal(Object.hasOwn(reviewMessage, 'records'), false);
  assert.equal(Object.hasOwn(recipientMessage.rules, 'supervisorUsername'), false);
  assert.equal((await observer.dashboard()).messages.length, 0);
  await reader.refused('command', { type: 'start', ...commandFields(item) });
  await observer.refused('command', { type: 'accept-invite', id, version: item.version, role: 'supervisor' });
  await recipient.refused('command', { type: 'accept-invite', id, version: item.version, role: 'supervisor' });
  await reviewer.command({ type: 'accept-invite', id, version: item.version, role: 'supervisor' });
  await recipient.command({ type: 'accept-invite', id, version: item.version, role: 'recipient' });

  const oldVersion = item.version;
  item = challenge(await reader.command({ type: 'revise', id, version: oldVersion, rules: { ...plan, minutesPerDay: 25, amountCents: 4000 } }), id);
  assert.ok(item.version > oldVersion);
  await reviewer.refused('command', { type: 'accept-invite', id, version: oldVersion, role: 'supervisor' });
  await reader.refused('command', { type: 'start', ...commandFields(item) });
  await reviewer.command({ type: 'accept-invite', id, version: item.version, role: 'supervisor' });
  await recipient.command({ type: 'accept-invite', id, version: item.version, role: 'recipient' });
  item = challenge(await reader.command({ type: 'start', ...commandFields(item) }), id);
  assert.equal(item.phase, 'active');
  assert.equal(item.destination, 'confirmed');

  item = challenge(await reader.command({ type: 'bookmark', id, position: '私人位置 42 页' }), id);
  assert.deepEqual(item.records, {});
  item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: initialDay, minutes: 30 }), id);
  app.setDay('2026-12-13');
  item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: '2026-12-13', minutes: 0 }), id);

  reviewMessage = (await reviewer.dashboard()).messages.find(message => message.id === id);
  recipientMessage = (await recipient.dashboard()).messages.find(message => message.id === id);
  assert.deepEqual(reviewMessage.records, { '2026-12-12': 30, '2026-12-13': 0 });
  assert.equal(Object.hasOwn(reviewMessage, 'bookmark'), false);
  assert.equal(Object.hasOwn(recipientMessage, 'records'), false);
  assert.equal(Object.hasOwn(recipientMessage, 'assessment'), false);
  assert.equal(Object.hasOwn(recipientMessage, 'bookmark'), false);
  assert.equal(recipientMessage.rules.amountCents, 4000);

  app.setDay('2026-12-14');
  assert.equal(challenge(await reader.dashboard(), id).phase, 'review');
  const reviewFields = commandFields(item);
  item = challenge(await reader.command({ type: 'request-review', ...reviewFields }), id);
  await recipient.refused('command', { type: 'accept-review', ...reviewFields });
  await reviewer.command({ type: 'dispute-review', ...reviewFields, date: '2026-12-13', note: '请核对当天的记录。' });
  await reader.refused('command', { type: 'switch-ai', id, version: item.version });
  await reader.refused('command', { type: 'confirm-result', ...reviewFields });
  item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: '2026-12-13', minutes: 35 }), id);
  assert.equal(item.assessment.completed, 2);
  await reviewer.refused('command', { type: 'accept-review', ...reviewFields });
  item = challenge(await reader.command({ type: 'request-review', ...commandFields(item) }), id);
  await reviewer.command({ type: 'accept-review', ...commandFields(item) });
  item = challenge(await reader.command({ type: 'confirm-result', ...commandFields(item) }), id);
  assert.equal(item.result, 'achieved');
  assert.equal(item.phase, 'closed');
  await reader.refused('command', { type: 'pay', id, amountCents: 4000 });
});

test('平台监督缺失日期保留为待确认，补记后规则摘要可完成整轮', async t => {
  const app = await startApp();
  t.after(app.close);
  const reader = await registered(app.origin, 'reader_ben');
  const plan = rules({ durationDays: 4 });
  let item = challenge(await reader.command({ type: 'create', rules: plan }));
  const id = item.id;
  item = challenge(await reader.command({ type: 'start', ...commandFields(item) }), id);
  item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: initialDay, minutes: 32 }), id);
  item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: initialDay, minutes: 35 }), id);
  assert.equal(item.assessment.completed, 1);
  assert.equal(item.records[initialDay], 35);
  for (const date of ['2026-12-13', '2026-12-14']) {
    app.setDay(date);
    item = challenge(await reader.command({ type: 'record', ...commandFields(item), date, minutes: 20 }), id);
  }

  app.setDay('2026-12-16');
  item = challenge(await reader.dashboard(), id);
  assert.equal(item.phase, 'review');
  assert.deepEqual(item.assessment.missing, ['2026-12-15']);
  assert.equal(item.assessment.suggestion, null);
  const previousFields = commandFields(item);
  await reader.refused('command', { type: 'confirm-result', ...previousFields });
  const explanation = await reader.ok('ai', { id });
  assert.equal(explanation.source, 'rules');
  assert.equal(explanation.revision, item.recordRevision);
  assert.ok(explanation.text.length > 0);
  item = challenge(await reader.command({ type: 'record', ...previousFields, date: '2026-12-15', minutes: 31 }), id);
  assert.equal(item.assessment.suggestion, 'achieved');
  assert.deepEqual(item.assessment.qualified, [initialDay, '2026-12-15']);
  await reader.refused('command', { type: 'confirm-result', ...previousFields });
  item = challenge(await reader.command({ type: 'confirm-result', ...commandFields(item) }), id);
  assert.equal(item.result, 'achieved');
  assert.equal(item.destination, null);
});

test('同期的两次保存使用记录版本，失效的会话不能继续读取挑战', async t => {
  const app = await startApp();
  t.after(app.close);
  const firstTab = await registered(app.origin, 'reader_race');
  const secondTab = account(app.origin);
  await secondTab.ok('login', { username: 'reader_race', password });
  let item = challenge(await firstTab.command({ type: 'create', rules: rules() }));
  const id = item.id;
  item = challenge(await firstTab.command({ type: 'start', ...commandFields(item) }), id);
  const fields = { type: 'record', ...commandFields(item), date: initialDay };
  const attempts = await Promise.all([
    firstTab.request('command', { ...fields, minutes: 30 }),
    secondTab.request('command', { ...fields, minutes: 31 }),
  ]);
  assert.equal(attempts.filter(({ status }) => status >= 200 && status < 300).length, 1);
  assert.equal(attempts.filter(({ status }) => status >= 400 && status < 500).length, 1);
  item = challenge(await firstTab.dashboard(), id);
  assert.equal(item.assessment.completed, 1);
  assert.equal(Object.keys(item.records).length, 1);
  await secondTab.ok('logout', {});
  await secondTab.refused('dashboard');
  assert.equal((await secondTab.ok('me')).user, null);
  assert.equal((await firstTab.ok('me')).user.username, 'reader_race');
});

test('监督好友超时可切换平台，收款人退出后原约定仍保留在历史', async t => {
  const app = await startApp();
  t.after(app.close);
  const reader = await registered(app.origin, 'reader_waits');
  const reviewer = await registered(app.origin, 'reviewer_waits');
  const recipient = await registered(app.origin, 'recipient_waits');
  const plan = rules({ supervisor: 'friend', supervisorUsername: 'reviewer_waits', recipientUsername: 'recipient_waits', amountCents: 1200 });
  let item = challenge(await reader.command({ type: 'create', rules: plan }));
  const id = item.id;
  await reviewer.command({ type: 'accept-invite', id, version: item.version, role: 'supervisor' });
  await recipient.command({ type: 'accept-invite', id, version: item.version, role: 'recipient' });
  item = challenge(await reader.command({ type: 'start', ...commandFields(item) }), id);
  await recipient.command({ type: 'leave-role', id, version: item.version, role: 'recipient' });
  item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: initialDay, minutes: 0 }), id);
  app.setDay('2026-12-14');
  item = challenge(await reader.command({ type: 'record', ...commandFields(item), date: '2026-12-13', minutes: 0 }), id);
  item = challenge(await reader.command({ type: 'request-review', ...commandFields(item) }), id);
  app.setDay('2026-12-14', '15:59:59');
  await reader.refused('command', { type: 'switch-ai', id, version: item.version });
  app.setDay('2026-12-14', '16:00:00');
  item = challenge(await reader.command({ type: 'switch-ai', id, version: item.version }), id);
  assert.equal(item.rules.supervisor, 'ai');
  assert.equal(item.rules.recipientUsername, 'recipient_waits');
  assert.equal(item.rules.amountCents, 1200);
  assert.equal(item.destination, 'attention');
  const oldMessage = (await reviewer.dashboard()).messages.find(message => message.id === id);
  if (oldMessage) assert.equal(Object.hasOwn(oldMessage, 'records'), false);
  item = challenge(await reader.command({ type: 'confirm-result', ...commandFields(item) }), id);
  assert.equal(item.result, 'missed');
  assert.equal(item.destination, 'attention');
  item = challenge(await reader.command({ type: 'close-destination', id, version: item.version }), id);
  assert.equal(item.result, 'missed');
  assert.equal(item.destination, 'unresolved');
  assert.equal(item.rules.recipientUsername, 'recipient_waits');
});
