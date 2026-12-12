import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createDomain } from './domain.mjs';

function fixture(t, value = '2026-12-12T02:00:00Z') {
  const database = new DatabaseSync(':memory:');
  database.exec('PRAGMA foreign_keys = ON');
  t.after(() => database.close());
  const accounts = new Set(['reader', 'supervisor', 'recipient', 'unrelated', 'replacement']);
  const domain = createDomain(database, { now: () => new Date(value), userExists: name => accounts.has(name) });
  const defaults = {
    book: '夜航西飞', startDate: '2026-12-12', timeZone: 'Asia/Shanghai',
    durationDays: 7, targetDays: 5, minutesPerDay: 10,
    supervisor: 'ai', supervisorUsername: '', recipientUsername: '', amountCents: 0,
  };
  return {
    ...domain,
    rules: overrides => ({ ...defaults, ...overrides }),
    date: date => { value = date; },
    create: (overrides = {}) => domain.command('reader', { type: 'create', rules: { ...defaults, ...overrides } }).challenges[0],
    owned: () => domain.dashboard('reader').challenges[0],
    act(actor, type, challenge, fields = {}) {
      return domain.command(actor, {
        type, id: challenge.id, version: challenge.version, recordRevision: challenge.recordRevision, ...fields,
      });
    },
  };
}

const hasCode = code => error => error.code === code;

test('no-friend challenge starts explicitly and counts one accumulated total per day', t => {
  const app = fixture(t);
  const draft = app.create({ durationDays: 3, targetDays: 2, startDate: '2026-12-13' });
  app.act('reader', 'bookmark', draft, { position: '   第 24 页   ' });
  assert.equal(app.owned().bookmark, '第 24 页');
  assert.throws(() => app.act('reader', 'record', draft, { date: '2026-12-13', minutes: 10 }), hasCode('invalid_phase'));
  app.act('reader', 'start', draft);
  assert.equal(app.owned().phase, 'scheduled');
  app.date('2026-12-12T16:00:00Z');
  assert.equal(app.owned().phase, 'active');
  app.act('reader', 'record', draft, { date: '2026-12-13', minutes: 13 });
  app.act('reader', 'record', draft, { date: '2026-12-13', minutes: 13 });
  assert.equal(app.owned().recordRevision, 1);
  assert.throws(() => app.act('reader', 'record', draft, { date: '2026-12-13', minutes: 14 }), hasCode('stale_revision'));
  app.act('reader', 'record', app.owned(), { date: '2026-12-13', minutes: 20 });
  assert.equal(app.owned().assessment.completed, 1);
  assert.throws(() => app.act('reader', 'record', app.owned(), { date: '2026-12-15', minutes: 20 }), hasCode('invalid_date'));

  app.date('2026-12-15T16:00:00Z');
  assert.equal(app.owned().phase, 'review');
  assert.equal(app.owned().assessment.suggestion, null);
  assert.throws(() => app.act('reader', 'confirm-result', app.owned()), hasCode('incomplete_records'));
  app.act('reader', 'record', app.owned(), { date: '2026-12-14', minutes: 10 });
  assert.equal(app.owned().assessment.suggestion, 'achieved');
  app.act('reader', 'confirm-result', app.owned());
  assert.equal(app.owned().result, 'achieved');
  assert.deepEqual(app.getChallenge('reader', draft.id), app.owned());
  assert.equal(app.getChallenge('recipient', draft.id), null);

  const another = app.create({ startDate: '2026-12-17' });
  assert.equal(another.bookmark, '第 24 页');
  assert.equal(another.assessment.completed, 0);
});

test('role-specific version changes preserve independent consent and private fields', t => {
  const app = fixture(t);
  const overrides = { supervisor: 'friend', supervisorUsername: 'supervisor', recipientUsername: 'recipient', amountCents: 2000 };
  const draft = app.create(overrides);
  assert.throws(() => app.act('reader', 'start', draft), hasCode('invite_pending'));
  assert.deepEqual(app.dashboard('unrelated').messages, []);
  assert.throws(() => app.act('unrelated', 'accept-invite', draft, { role: 'supervisor' }), hasCode('not_found'));
  app.act('supervisor', 'accept-invite', draft, { role: 'supervisor' });
  app.act('recipient', 'accept-invite', draft, { role: 'recipient' });

  app.act('reader', 'revise', draft, { rules: app.rules({ ...overrides, amountCents: 3000 }) });
  assert.deepEqual(app.owned().invitations, { supervisor: 'accepted', recipient: 'pending' });
  assert.throws(() => app.act('recipient', 'accept-invite', draft, { role: 'recipient' }), hasCode('stale_version'));

  app.act('reader', 'revise', app.owned(), { rules: app.rules({ ...overrides, minutesPerDay: 11 }) });
  const revised = app.owned();
  assert.deepEqual(revised.invitations, { supervisor: 'pending', recipient: 'pending' });
  app.act('supervisor', 'accept-invite', revised, { role: 'supervisor' });
  app.act('recipient', 'accept-invite', revised, { role: 'recipient' });
  assert.equal(app.dashboard('supervisor').messages[0].records, undefined, 'consent alone does not expose reading data before activation');

  app.act('reader', 'start', revised);
  app.act('reader', 'record', revised, { date: '2026-12-12', minutes: 12 });
  app.act('reader', 'bookmark', revised, { position: '个人位置' });
  const supervising = app.dashboard('supervisor').messages[0];
  assert.deepEqual(supervising.records, { '2026-12-12': 12 });
  assert.equal(supervising.rules.amountCents, undefined);
  assert.equal(supervising.rules.recipientUsername, undefined);
  assert.equal(supervising.bookmark, undefined);
  const receiving = app.dashboard('recipient').messages[0];
  assert.equal(receiving.rules.amountCents, 2000);
  assert.equal(receiving.rules.supervisorUsername, undefined);
  assert.equal(receiving.records, undefined);
  assert.equal(receiving.recordRevision, 0);
  assert.equal(receiving.assessment, undefined);
  assert.equal(receiving.bookmark, undefined);
  assert.equal(receiving.supervision, null);
  assert.throws(() => app.act('recipient', 'accept-review', revised), hasCode('forbidden'));
  assert.throws(() => app.act('reader', 'revise', revised, { rules: app.rules(overrides) }), hasCode('invalid_phase'));
});

test('withdrawn or expired invites cannot expose the current or a later version', t => {
  const app = fixture(t);
  const initial = app.create({ supervisor: 'friend', supervisorUsername: 'supervisor' });
  app.act('supervisor', 'decline-invite', initial, { role: 'supervisor' });
  assert.throws(() => app.act('supervisor', 'accept-invite', initial, { role: 'supervisor' }), hasCode('invite_inactive'));
  app.date('2026-12-13T02:00:00Z');
  assert.equal(app.owned().phase, 'expired');
  assert.throws(() => app.act('reader', 'start', initial), hasCode('invalid_phase'));
  app.act('reader', 'revise', initial, {
    rules: app.rules({ book: '私有新书', startDate: '2026-12-14', supervisor: 'friend', supervisorUsername: 'replacement' }),
  });
  const oldInvite = app.dashboard('supervisor').messages[0];
  assert.equal(oldInvite.status, 'withdrawn');
  assert.equal(oldInvite.phase, 'expired');
  assert.equal(oldInvite.book, initial.rules.book);
  assert.equal(oldInvite.records, undefined);
  assert.throws(() => app.act('supervisor', 'accept-invite', oldInvite, { role: 'supervisor' }), hasCode('not_found'));
});

test('review revisions and specific unresolved disputes cannot be bypassed', t => {
  const app = fixture(t);
  const draft = app.create({ durationDays: 2, targetDays: 2, supervisor: 'friend', supervisorUsername: 'supervisor' });
  app.act('supervisor', 'accept-invite', draft, { role: 'supervisor' });
  app.act('reader', 'start', draft);
  app.act('reader', 'record', draft, { date: '2026-12-12', minutes: 10 });
  app.date('2026-12-13T02:00:00Z');
  app.act('reader', 'record', app.owned(), { date: '2026-12-13', minutes: 10 });
  app.date('2026-12-14T02:00:00Z');
  const firstReview = app.owned();
  app.act('reader', 'request-review', firstReview);
  app.act('supervisor', 'accept-review', firstReview);
  app.act('reader', 'record', firstReview, { date: '2026-12-13', minutes: 11 });
  assert.equal(app.owned().supervision, null);
  assert.throws(() => app.act('reader', 'confirm-result', firstReview), hasCode('stale_revision'));
  assert.throws(() => app.act('reader', 'confirm-result', app.owned()), hasCode('review_required'));
  app.act('reader', 'request-review', app.owned());
  app.act('supervisor', 'dispute-review', app.owned(), { date: '2026-12-12', note: '请核对当天分钟。' });
  app.act('reader', 'record', app.owned(), { date: '2026-12-13', minutes: 12 });
  assert.equal(app.owned().supervision.status, 'disputed');
  assert.throws(() => app.act('reader', 'request-review', app.owned()), hasCode('outstanding_dispute'));
  app.act('reader', 'record', app.owned(), { date: '2026-12-12', minutes: 12 });
  assert.equal(app.owned().supervision, null);
  assert.equal(app.owned().reviewHistory.find(event => event.status === 'disputed').note, '请核对当天分钟。');
  app.act('reader', 'request-review', app.owned());
  app.date('2026-12-14T08:00:00Z');
  assert.throws(() => app.act('reader', 'switch-ai', app.owned()), hasCode('outstanding_dispute'));
  app.act('supervisor', 'accept-review', app.owned());
  app.act('reader', 'confirm-result', app.owned());
  assert.equal(app.owned().result, 'achieved');
});

test('after six review hours AI can take over without changing a confirmed destination', t => {
  const app = fixture(t);
  const draft = app.create({ durationDays: 1, targetDays: 1,
    supervisor: 'friend', supervisorUsername: 'supervisor', recipientUsername: 'recipient', amountCents: 2000 });
  app.act('supervisor', 'accept-invite', draft, { role: 'supervisor' });
  app.act('recipient', 'accept-invite', draft, { role: 'recipient' });
  app.act('reader', 'start', draft);
  app.act('reader', 'record', draft, { date: '2026-12-12', minutes: 0 });
  app.date('2026-12-13T00:00:00Z');
  app.act('reader', 'request-review', app.owned());
  app.date('2026-12-13T05:59:59Z');
  assert.throws(() => app.act('reader', 'switch-ai', app.owned()), hasCode('supervisor_available'));
  app.date('2026-12-13T06:00:00Z');
  app.act('reader', 'switch-ai', app.owned());
  assert.equal(app.owned().rules.supervisor, 'ai');
  assert.equal(app.owned().rules.recipientUsername, 'recipient');
  assert.equal(app.owned().rules.amountCents, 2000);
  assert.equal(app.owned().destination, 'confirmed');
  assert.equal(app.dashboard('supervisor').messages[0].status, 'withdrawn');
  assert.equal(app.dashboard('supervisor').messages[0].records, undefined);
  app.act('reader', 'confirm-result', app.owned());
  assert.equal(app.owned().result, 'missed');
  assert.equal(app.dashboard('recipient').messages[0].result, 'missed');
});

test('withdrawal keeps the original recipient in history and resolves separately from reading', t => {
  const app = fixture(t);
  const draft = app.create({ durationDays: 1, targetDays: 1, recipientUsername: 'recipient', amountCents: 2000 });
  app.act('recipient', 'accept-invite', draft, { role: 'recipient' });
  app.act('reader', 'start', draft);
  app.act('recipient', 'leave-role', draft, { role: 'recipient' });
  assert.equal(app.owned().destination, 'attention');
  assert.throws(() => app.act('reader', 'close-destination', app.owned()), hasCode('invalid_phase'));
  app.act('reader', 'end-early', app.owned());
  assert.equal(app.owned().result, 'ended');
  app.act('reader', 'close-destination', app.owned());
  assert.equal(app.owned().result, 'ended');
  assert.equal(app.owned().destination, 'unresolved');
  assert.equal(app.owned().rules.recipientUsername, 'recipient');
  assert.equal(app.dashboard('recipient').messages[0].result, undefined);
});

test('review window follows the saved time zone, including a daylight saving clock change', t => {
  const app = fixture(t, '2026-03-07T17:00:00Z');
  const draft = app.create({ startDate: '2026-03-07', timeZone: 'America/New_York', durationDays: 1, targetDays: 1 });
  app.act('reader', 'start', draft);
  app.date('2026-03-08T04:59:59Z');
  assert.equal(app.owned().phase, 'active');
  app.date('2026-03-08T05:00:00Z');
  assert.equal(app.owned().phase, 'review');
  assert.equal(app.owned().reviewThrough, '2026-03-08');
  app.date('2026-03-09T03:59:59Z');
  assert.equal(app.owned().phase, 'review');
  app.date('2026-03-09T04:00:00Z');
  assert.equal(app.owned().phase, 'closed');
  assert.equal(app.owned().result, 'unconfirmed');
  assert.throws(() => app.act('reader', 'confirm-result', app.owned()), hasCode('invalid_phase'));
});

test('invalid rules fail without partial writes', t => {
  const app = fixture(t);
  assert.throws(() => app.create({ supervisor: 'friend', supervisorUsername: 'recipient', recipientUsername: 'recipient', amountCents: 100 }), hasCode('role_conflict'));
  assert.throws(() => app.create({ supervisor: 'friend', supervisorUsername: 'nonexistent' }), hasCode('invalid_friend'));
  assert.throws(() => app.create({ startDate: '2027-02-30' }), hasCode('invalid_date'));
  assert.throws(() => app.create({ timeZone: 'Not_A_Zone' }), hasCode('invalid_timezone'));
  assert.throws(() => app.create({ durationDays: 3, targetDays: 4 }), hasCode('invalid_input'));
  assert.deepEqual(app.dashboard('reader').challenges, []);
  assert.deepEqual(app.dashboard('recipient').messages, []);
});

test('friendship is mutual and only friends can join a new challenge', t => {
  const app = fixture(t);
  const current = { rulesVersion: 2 };
  assert.throws(() => app.create({ ...current, supervisor: 'friend', supervisorUsername: 'supervisor' }), hasCode('not_friends'));
  assert.deepEqual(app.dashboard('reader').challenges, []);

  app.command('reader', { type: 'request-friend', username: 'supervisor' });
  assert.throws(() => app.command('reader', { type: 'request-friend', username: 'supervisor' }), hasCode('friend_pending'));
  assert.throws(() => app.command('supervisor', { type: 'request-friend', username: 'reader' }), hasCode('friend_pending'));
  assert.deepEqual(app.dashboard('supervisor').incoming.map(entry => entry.username), ['reader']);
  app.command('supervisor', { type: 'decline-friend', username: 'reader' });
  assert.deepEqual(app.dashboard('reader').friends, []);

  app.command('reader', { type: 'request-friend', username: 'supervisor' });
  app.command('supervisor', { type: 'accept-friend', username: 'reader' });
  assert.deepEqual(app.dashboard('reader').friends, ['supervisor']);
  assert.deepEqual(app.dashboard('supervisor').friends, ['reader']);
  assert.throws(() => app.command('reader', { type: 'request-friend', username: 'supervisor' }), hasCode('already_friends'));

  const draft = app.create({ ...current, supervisor: 'friend', supervisorUsername: 'supervisor' });
  assert.equal(draft.rules.rulesVersion, 2);
  app.act('supervisor', 'accept-invite', draft, { role: 'supervisor' });
  app.command('reader', { type: 'remove-friend', username: 'supervisor' });
  assert.deepEqual(app.dashboard('reader').friends, []);
  app.act('reader', 'start', draft);
  assert.equal(app.owned().phase, 'active');

  assert.throws(() => app.command('reader', { type: 'request-friend', username: 'reader' }), hasCode('invalid_friend'));
  assert.throws(() => app.command('reader', { type: 'request-friend', username: 'nonexistent' }), hasCode('invalid_friend'));
  assert.throws(() => app.command('reader', { type: 'accept-friend', username: 'recipient' }), hasCode('not_found'));
});
