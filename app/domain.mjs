import { randomUUID } from 'node:crypto';

const DEFAULT_ZONE = 'Asia/Shanghai';
// Challenges created before the friendship rule stay on version 1 and keep inviting by username.
const FRIENDSHIP_RULES_VERSION = 2;
const DAY_MS = 86_400_000;
const REVIEW_TIMEOUT_MS = 6 * 60 * 60 * 1000;
const MAX_DURATION = 366;
const MAX_CACHED_DAYS = 4096;
const ROLES = ['supervisor', 'recipient'];
const USERNAME = /^[a-z0-9_]{3,24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LAST_DISPLAYABLE_DAY = Date.parse('9999-12-31T00:00:00Z') / DAY_MS;

function fail(status, code, message) {
  throw Object.assign(new Error(message), { status, code });
}

function text(value, label, max, allowEmpty = false) {
  if (typeof value !== 'string') fail(400, 'invalid_input', label + '格式不正确。');
  const cleaned = value.trim().normalize('NFC');
  if ((!allowEmpty && !cleaned) || cleaned.length > max || /[\u0000-\u001f\u007f]/.test(cleaned)) {
    fail(400, 'invalid_input', label + '格式不正确。');
  }
  return cleaned;
}

function integer(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    fail(400, 'invalid_input', name + '须为 ' + min + ' 到 ' + max + ' 之间的整数。');
  }
  return value;
}

function dayIndex(value) {
  if (typeof value !== 'string' || !DATE.test(value)) fail(400, 'invalid_date', '请选择有效日期。');
  const ms = Date.parse(value + 'T00:00:00Z');
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    fail(400, 'invalid_date', '请选择有效日期。');
  }
  return ms / DAY_MS;
}

const dayLabels = new Map();

function isoDay(index) {
  let label = dayLabels.get(index);
  if (!label) {
    label = new Date(index * DAY_MS).toISOString().slice(0, 10);
    if (dayLabels.size >= MAX_CACHED_DAYS) dayLabels.delete(dayLabels.keys().next().value);
    dayLabels.set(index, label);
  }
  return label;
}

const owns = (object, key) => Object.hasOwn(object, key);

function assessment(row, rules, records) {
  const missing = [];
  const qualified = [];
  for (let offset = 0; offset < rules.durationDays; offset++) {
    const date = isoDay(row.start_day + offset);
    if (!owns(records, date)) missing.push(date);
    else if (records[date] >= rules.minutesPerDay) qualified.push(date);
  }
  const completed = qualified.length;
  const suggestion = completed >= rules.targetDays ? 'achieved'
    : completed + missing.length < rules.targetDays ? 'missed' : null;
  return { completed, missing, qualified, suggestion };
}

function phase(row, today) {
  if (row.result) return 'closed';
  if (!row.started_at) return today > row.start_day ? 'expired' : 'draft';
  if (today < row.start_day) return 'scheduled';
  if (today <= row.end_day) return 'active';
  if (today === row.end_day + 1) return 'review';
  return 'closed';
}

function result(row, currentPhase) {
  return row.result ?? (currentPhase === 'closed' ? 'unconfirmed' : null);
}

function currentSupervision(row) {
  if (!row.review_status) return null;
  return {
    status: row.review_status,
    revision: row.review_revision,
    ...(row.review_day && { day: row.review_day }),
    ...(row.review_note && { note: row.review_note }),
    ...(row.review_at && { requestedAt: row.review_at }),
  };
}

function publicRules(rules, role) {
  const { book, startDate, timeZone, durationDays, targetDays, minutesPerDay, recipientUsername, amountCents } = rules;
  const visible = { book, startDate, timeZone, durationDays, targetDays, minutesPerDay };
  return role === 'recipient' ? { ...visible, recipientUsername, amountCents } : visible;
}

const invitedUser = {
  supervisor: rules => rules.supervisor === 'friend' ? rules.supervisorUsername : '',
  recipient: rules => rules.recipientUsername,
};

export function createDomain(db, { now = () => new Date(), userExists = () => true } = {}) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS reading_challenges (" +
    "id TEXT PRIMARY KEY, owner TEXT NOT NULL, version INTEGER NOT NULL, record_revision INTEGER NOT NULL DEFAULT 0, " +
    "rules_json TEXT NOT NULL, start_day INTEGER NOT NULL, end_day INTEGER NOT NULL, created_at TEXT NOT NULL, " +
    "started_at TEXT, result TEXT, destination TEXT, review_status TEXT, review_revision INTEGER, review_at TEXT, review_day TEXT, review_note TEXT, blocked_day TEXT);" +
    "CREATE INDEX IF NOT EXISTS reading_owner ON reading_challenges(owner, created_at DESC);" +
    "CREATE TABLE IF NOT EXISTS reading_invites (" +
    "sequence INTEGER PRIMARY KEY AUTOINCREMENT, challenge_id TEXT NOT NULL REFERENCES reading_challenges(id), " +
    "role TEXT NOT NULL, username TEXT NOT NULL, version INTEGER NOT NULL, status TEXT NOT NULL, active INTEGER NOT NULL, " +
    "rules_json TEXT NOT NULL, end_day INTEGER NOT NULL);" +
    "CREATE UNIQUE INDEX IF NOT EXISTS reading_active_invite ON reading_invites(challenge_id, role) WHERE active = 1;" +
    "CREATE INDEX IF NOT EXISTS reading_inbox ON reading_invites(username, sequence DESC);" +
    "CREATE TABLE IF NOT EXISTS reading_records (" +
    "challenge_id TEXT NOT NULL REFERENCES reading_challenges(id), day TEXT NOT NULL, minutes INTEGER NOT NULL, PRIMARY KEY(challenge_id, day));" +
    "CREATE TABLE IF NOT EXISTS reading_bookmarks (" +
    "owner TEXT NOT NULL, book TEXT NOT NULL, position TEXT NOT NULL, PRIMARY KEY(owner, book));" +
    "CREATE TABLE IF NOT EXISTS reading_review_events (" +
    "sequence INTEGER PRIMARY KEY AUTOINCREMENT, challenge_id TEXT NOT NULL REFERENCES reading_challenges(id), " +
    "status TEXT NOT NULL, revision INTEGER NOT NULL, date TEXT, note TEXT, at TEXT NOT NULL);" +
    "CREATE INDEX IF NOT EXISTS reading_review_history ON reading_review_events(challenge_id, sequence);" +
    "CREATE TABLE IF NOT EXISTS reading_friendships (" +
    "sequence INTEGER PRIMARY KEY AUTOINCREMENT, requester TEXT NOT NULL, addressee TEXT NOT NULL, " +
    "status TEXT NOT NULL, created_at TEXT NOT NULL, responded_at TEXT, UNIQUE(requester, addressee));" +
    "CREATE INDEX IF NOT EXISTS reading_friend_inbox ON reading_friendships(addressee, status, sequence DESC);" +
    "CREATE INDEX IF NOT EXISTS reading_friend_outbox ON reading_friendships(requester, status, sequence DESC);"
  );

  const sql = Object.fromEntries(Object.entries({
    ownerRows: 'SELECT * FROM reading_challenges WHERE owner = ? ORDER BY created_at DESC, rowid DESC',
    one: 'SELECT * FROM reading_challenges WHERE id = ?',
    oneOwned: 'SELECT * FROM reading_challenges WHERE id = ? AND owner = ?',
    ownedInvites: 'SELECT i.* FROM reading_invites i JOIN reading_challenges c ON c.id = i.challenge_id WHERE c.owner = ? AND i.active = 1',
    challengeInvites: 'SELECT * FROM reading_invites WHERE challenge_id = ? AND active = 1',
    inbox: 'SELECT i.*, c.owner, c.started_at, c.result, c.destination, c.record_revision, c.review_status, c.review_revision, c.review_at, c.review_day, c.review_note FROM reading_invites i JOIN reading_challenges c ON c.id = i.challenge_id WHERE i.username = ? ORDER BY i.sequence DESC',
    ownedRecords: 'SELECT r.* FROM reading_records r JOIN reading_challenges c ON c.id = r.challenge_id WHERE c.owner = ?',
    supervisedRecords: "SELECT r.* FROM reading_invites i JOIN reading_challenges c ON c.id = i.challenge_id JOIN reading_records r ON r.challenge_id = c.id WHERE i.username = ? AND i.active = 1 AND i.status = 'accepted' AND i.role = 'supervisor' AND c.started_at IS NOT NULL",
    records: 'SELECT day, minutes FROM reading_records WHERE challenge_id = ?',
    oneRecord: 'SELECT minutes FROM reading_records WHERE challenge_id = ? AND day = ?',
    bookmarks: 'SELECT book, position FROM reading_bookmarks WHERE owner = ?',
    bookmark: 'SELECT position FROM reading_bookmarks WHERE owner = ? AND book = ?',
    history: 'SELECT challenge_id, status, revision, date AS day, note, at FROM reading_review_events WHERE challenge_id = ? ORDER BY sequence',
    ownedHistory: 'SELECT e.challenge_id, e.status, e.revision, e.date AS day, e.note, e.at FROM reading_review_events e JOIN reading_challenges c ON c.id = e.challenge_id WHERE c.owner = ? ORDER BY e.sequence',
    friendRows: "SELECT requester, addressee, status, created_at AS createdAt, responded_at AS respondedAt FROM reading_friendships WHERE (requester = ? OR addressee = ?) AND status != 'removed' ORDER BY sequence DESC",
    friendPair: 'SELECT * FROM reading_friendships WHERE requester = ? AND addressee = ?',
    friendRequest: "INSERT INTO reading_friendships(requester, addressee, status, created_at) VALUES (?, ?, 'pending', ?)",
    friendRespond: 'UPDATE reading_friendships SET status = ?, responded_at = ? WHERE sequence = ?',
    create: 'INSERT INTO reading_challenges(id, owner, version, rules_json, start_day, end_day, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)',
    revise: 'UPDATE reading_challenges SET version = ?, rules_json = ?, start_day = ?, end_day = ? WHERE id = ?',
    invite: "INSERT INTO reading_invites(challenge_id, role, username, version, status, active, rules_json, end_day) VALUES (?, ?, ?, ?, 'pending', 1, ?, ?)",
    archiveInvite: "UPDATE reading_invites SET active = 0, status = 'withdrawn' WHERE sequence = ?",
    advanceInvite: 'UPDATE reading_invites SET version = ? WHERE sequence = ?',
    inviteStatus: 'UPDATE reading_invites SET status = ? WHERE sequence = ?',
    start: 'UPDATE reading_challenges SET started_at = ?, destination = ? WHERE id = ?',
    outcome: 'UPDATE reading_challenges SET result = ? WHERE id = ?',
    destination: 'UPDATE reading_challenges SET destination = ? WHERE id = ?',
    saveBookmark: 'INSERT INTO reading_bookmarks(owner, book, position) VALUES (?, ?, ?) ON CONFLICT(owner, book) DO UPDATE SET position = excluded.position',
    saveRecord: 'INSERT INTO reading_records(challenge_id, day, minutes) VALUES (?, ?, ?) ON CONFLICT(challenge_id, day) DO UPDATE SET minutes = excluded.minutes',
    recordRevision: 'UPDATE reading_challenges SET record_revision = record_revision + 1 WHERE id = ?',
    clearReview: 'UPDATE reading_challenges SET review_status = NULL, review_revision = NULL, review_at = NULL, review_day = NULL, review_note = NULL WHERE id = ?',
    requestReview: "UPDATE reading_challenges SET review_status = 'requested', review_revision = ?, review_at = ?, review_day = NULL, review_note = NULL WHERE id = ?",
    respondReview: 'UPDATE reading_challenges SET review_status = ?, review_day = ?, review_note = ?, blocked_day = ? WHERE id = ?',
    reviewEvent: 'INSERT INTO reading_review_events(challenge_id, status, revision, date, note, at) VALUES (?, ?, ?, ?, ?, ?)',
  }).map(([name, statement]) => [name, db.prepare(statement)]));

  const formatters = new Map();
  function formatter(timeZone) {
    let current = formatters.get(timeZone);
    if (!current) {
      try {
        current = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
      } catch {
        fail(400, 'invalid_timezone', '请选择有效时区。');
      }
      if (formatters.size >= 64) formatters.delete(formatters.keys().next().value);
      formatters.set(timeZone, current);
    }
    return current;
  }

  function clock() {
    const value = new Date(now());
    const instant = value.toISOString();
    const cache = new Map();
    function localDay(zone) {
      if (!cache.has(zone)) {
        const label = formatter(zone).format(value);
        cache.set(zone, { label, index: dayIndex(label) });
      }
      return cache.get(zone);
    }
    return { value, instant, localDay };
  }

  function friendOf(username) {
    const accepted = new Set();
    const incoming = [];
    const outgoing = [];
    for (const row of sql.friendRows.all(username, username)) {
      const other = row.requester === username ? row.addressee : row.requester;
      const entry = { username: other, status: row.status, createdAt: row.createdAt, respondedAt: row.respondedAt };
      if (row.status === 'accepted') accepted.add(other);
      if (row.status === 'pending' && row.addressee === username) incoming.push(entry);
      else if (row.status === 'pending') outgoing.push(entry);
    }
    return { accepted, incoming, outgoing };
  }

  function friendsOf(username) {
    const { accepted, incoming, outgoing } = friendOf(username);
    const friends = [...accepted].sort();
    return { friends, incoming, outgoing };
  }

  function requestFriend(actor, action, instant) {
    const name = text(action.username ?? '', '好友账号', 24);
    if (!USERNAME.test(name) || name === actor || !userExists(name)) {
      fail(400, 'invalid_friend', '请填写不同于自己的已注册账号。');
    }
    const { accepted } = friendOf(actor);
    if (accepted.has(name)) fail(409, 'already_friends', '你们已经是好友。');
    const forward = sql.friendPair.get(actor, name);
    const reverse = sql.friendPair.get(name, actor);
    if (forward?.status === 'pending' || reverse?.status === 'pending') {
      fail(409, 'friend_pending', '已有待处理的好友申请。');
    }
    if (forward?.status === 'blocked' || reverse?.status === 'blocked') {
      fail(409, 'friend_unavailable', '无法向这个账号发送好友申请。');
    }
    if (forward) sql.friendRespond.run('pending', null, forward.sequence);
    else sql.friendRequest.run(actor, name, instant.instant);
  }

  function respondFriend(actor, action, instant, next) {
    const name = text(action.username ?? '', '好友账号', 24);
    const request = sql.friendPair.get(name, actor);
    if (!request || request.status !== 'pending') fail(404, 'not_found', '找不到这条好友申请。');
    sql.friendRespond.run(next, instant.instant, request.sequence);
  }

  function removeFriend(actor, action, instant) {
    const name = text(action.username ?? '', '好友账号', 24);
    const forward = sql.friendPair.get(actor, name);
    const reverse = sql.friendPair.get(name, actor);
    const row = [forward, reverse].find(entry => entry?.status === 'accepted');
    if (!row) fail(404, 'not_found', '找不到这位好友。');
    sql.friendRespond.run('removed', instant.instant, row.sequence);
  }

  function validatedRules(raw, username, currentClock, requireFriendship = false) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(400, 'invalid_rules', '请填写挑战规则。');
    const book = text(raw.book, '书名', 120);
    const start = dayIndex(raw.startDate);
    const timeZone = text(raw.timeZone, '时区', 100);
    const startDate = raw.startDate;
    const today = currentClock.localDay(timeZone).index;
    if (start < today) fail(400, 'invalid_start', '开始日期不能早于今天。');
    const durationDays = integer(raw.durationDays, '挑战天数', 1, MAX_DURATION);
    if (start + durationDays > LAST_DISPLAYABLE_DAY) fail(400, 'invalid_date', '挑战结束日期超出范围。');
    const targetDays = integer(raw.targetDays, '达标天数', 1, durationDays);
    const minutesPerDay = integer(raw.minutesPerDay, '每日分钟', 1, 1440);
    const supervisor = raw.supervisor;
    if (supervisor !== 'ai' && supervisor !== 'friend') fail(400, 'invalid_supervisor', '请选择监督方式。');
    const supervisorUsername = text(raw.supervisorUsername ?? '', '监督好友账号', 24, true);
    const recipientUsername = text(raw.recipientUsername ?? '', '收款好友账号', 24, true);
    const amountCents = integer(raw.amountCents ?? 0, '约定金额（分）', 0, 999_999_999);
    if ((supervisor === 'friend') !== Boolean(supervisorUsername)) fail(400, 'invalid_supervisor', '请核对监督方式及好友账号。');
    if (Boolean(recipientUsername) !== (amountCents > 0)) fail(400, 'invalid_recipient', '约定金额和收款好友应一同填写。');
    if (supervisorUsername && supervisorUsername === recipientUsername) {
      fail(400, 'role_conflict', '监督好友与约定收款人须由不同的人担任。');
    }
    const friends = friendOf(username).accepted;
    for (const name of [supervisorUsername, recipientUsername]) {
      if (name && (!USERNAME.test(name) || name === username || !userExists(name))) {
        fail(400, 'invalid_friend', '请选择不同于自己的已注册好友账号。');
      }
      if (requireFriendship && raw.rulesVersion >= FRIENDSHIP_RULES_VERSION && name && !friends.has(name)) {
        fail(400, 'not_friends', '请先添加对方为好友，再邀请其参与挑战。');
      }
    }
    const rulesVersion = raw.rulesVersion >= FRIENDSHIP_RULES_VERSION ? FRIENDSHIP_RULES_VERSION : 1;
    return { book, startDate, timeZone, durationDays, targetDays, minutesPerDay, supervisor, supervisorUsername, recipientUsername, amountCents, rulesVersion };
  }

  const recordsFrom = rows => Object.fromEntries(rows.map(row => [row.day, row.minutes]));
  const inviteMap = rows => Object.fromEntries(rows.map(row => [row.role, row]));

  function group(rows, mapItem, makeContainer, add) {
    const grouped = new Map();
    for (const row of rows) {
      let bucket = grouped.get(row.challenge_id);
      if (!bucket) {
        bucket = makeContainer();
        grouped.set(row.challenge_id, bucket);
      }
      add(bucket, mapItem(row));
    }
    return grouped;
  }

  const recordGroup = rows => group(rows, row => row, () => ({}), (bucket, row) => { bucket[row.day] = row.minutes; });
  const inviteGroup = rows => group(rows, row => row, () => ({}), (bucket, row) => { bucket[row.role] = row; });
  const historyGroup = rows => group(rows, ({ status, revision, day, note, at }) => ({ status, revision, day, note, at }),
    () => [], (bucket, event) => bucket.push(event));

  function ownedPayload(row, rules, instant, records, invites, bookmark, reviewHistory) {
    const day = instant.localDay(rules.timeZone);
    const currentPhase = phase(row, day.index);
    return {
      id: row.id,
      version: row.version,
      recordRevision: row.record_revision,
      today: day.label,
      phase: currentPhase,
      rules,
      endDate: isoDay(row.end_day),
      reviewThrough: isoDay(row.end_day + 1),
      records,
      bookmark,
      assessment: assessment(row, rules, records),
      invitations: { supervisor: invites.supervisor?.status ?? null, recipient: invites.recipient?.status ?? null },
      supervision: currentSupervision(row),
      reviewHistory,
      destination: row.destination,
      result: result(row, currentPhase),
    };
  }

  function dashboardSnapshot(username) {
    const instant = clock();
    const owned = sql.ownerRows.all(username);
    const inbox = sql.inbox.all(username);
    const records = owned.length ? recordGroup(sql.ownedRecords.all(username)) : new Map();
    const invites = owned.length ? inviteGroup(sql.ownedInvites.all(username)) : new Map();
    const history = owned.length ? historyGroup(sql.ownedHistory.all(username)) : new Map();
    const bookmarks = owned.length ? new Map(sql.bookmarks.all(username).map(row => [row.book, row.position])) : new Map();
    const supervised = inbox.some(row => row.role === 'supervisor' && row.status === 'accepted' && row.active && row.started_at)
      ? recordGroup(sql.supervisedRecords.all(username)) : new Map();
    const challenges = owned.map(row => {
      // The canonical title also keys bookmarks across challenges for the same book.
      const rules = JSON.parse(row.rules_json);
      return ownedPayload(row, rules, instant, records.get(row.id) ?? {}, invites.get(row.id) ?? {},
        bookmarks.get(rules.book) ?? '', history.get(row.id) ?? []);
    });
    const messages = [];
    const seen = new Set();
    for (const row of inbox) {
      const key = row.challenge_id + ':' + row.role;
      if (seen.has(key)) continue;
      seen.add(key);
      const visible = JSON.parse(row.rules_json);
      const start = dayIndex(visible.startDate);
      const day = instant.localDay(visible.timeZone);
      const currentPhase = row.active ? phase({ ...row, start_day: start }, day.index) : 'expired';
      const canView = Boolean(row.active && row.started_at && row.status === 'accepted');
      const payload = {
        id: row.challenge_id,
        version: row.version,
        recordRevision: row.role === 'supervisor' && canView ? row.record_revision : 0,
        owner: row.owner,
        role: row.role,
        status: row.status,
        phase: currentPhase,
        book: visible.book,
        startDate: visible.startDate,
        endDate: isoDay(row.end_day),
        rules: visible,
        supervision: row.role === 'supervisor' && canView ? currentSupervision(row) : null,
      };
      if (row.role === 'supervisor' && canView) {
        const evidence = supervised.get(row.challenge_id) ?? {};
        payload.records = evidence;
        payload.assessment = assessment({ start_day: start }, visible, evidence);
      }
      if (row.role === 'recipient' && row.active && (canView || row.status === 'withdrawn')) {
        payload.destination = row.destination;
        if (canView) payload.result = result(row, currentPhase);
      }
      messages.push(payload);
    }
    return { today: instant.localDay(DEFAULT_ZONE).label, challenges, messages, ...friendsOf(username) };
  }

  function challengeSnapshot(username, id) {
    if (typeof id !== 'string') return null;
    const row = sql.oneOwned.get(id, username);
    if (!row) return null;
    const rules = JSON.parse(row.rules_json);
    return ownedPayload(row, rules, clock(), recordsFrom(sql.records.all(id)), inviteMap(sql.challengeInvites.all(id)),
      sql.bookmark.get(username, rules.book)?.position ?? '', historyGroup(sql.history.all(id)).get(id) ?? []);
  }

  function replaceInvites(id, version, rules, end, previous = {}, forceNew = false) {
    for (const role of ROLES) {
      const existing = previous[role];
      const username = invitedUser[role](rules);
      const visible = JSON.stringify(publicRules(rules, role));
      if (existing && username === existing.username && visible === existing.rules_json &&
          (!forceNew || existing.status === 'accepted' || existing.status === 'pending')) {
        sql.advanceInvite.run(version, existing.sequence);
      } else {
        if (existing) sql.archiveInvite.run(existing.sequence);
        if (username) sql.invite.run(id, role, username, version, visible, end);
      }
    }
  }

  const event = (row, status, instant, day = null, note = null) =>
    sql.reviewEvent.run(row.id, status, row.record_revision, day, note, instant.instant);

  function updateInvite(row, action, role, actor, currentPhase, invites, instant) {
    const invite = invites[role];
    if (!invite || invite.username !== actor) fail(404, 'not_found', '找不到这个邀请。');
    if (action.type === 'leave-role') {
      if (currentPhase === 'closed') fail(409, 'invalid_phase', '挑战已结束。');
      if (invite.status === 'withdrawn') return;
      if (invite.status !== 'accepted') fail(409, 'invite_inactive', '这项约定尚未接受。');
      sql.inviteStatus.run('withdrawn', invite.sequence);
      if (row.started_at && role === 'recipient') sql.destination.run('attention', row.id);
      if (row.started_at && role === 'supervisor') event(row, 'withdrawn', instant);
      return;
    }
    if (currentPhase !== 'draft') fail(409, 'invite_inactive', '邀请已失效，请联系发起人。');
    const next = action.type === 'accept-invite' ? 'accepted' : 'declined';
    if (invite.status === next) return;
    if (invite.status !== 'pending') fail(409, 'invite_inactive', '邀请已处理。');
    sql.inviteStatus.run(next, invite.sequence);
  }

  function requireRevision(row, action) {
    if (action.recordRevision !== row.record_revision) fail(409, 'stale_revision', '阅读记录已变化，请刷新后重新核对。');
  }

  function mutate(actor, action, instant) {
    if (!action || typeof action !== 'object' || Array.isArray(action)) fail(400, 'invalid_command', '请提交有效操作。');
    if (['request-friend', 'accept-friend', 'decline-friend', 'remove-friend'].includes(action.type)) {
      if (action.type === 'request-friend') requestFriend(actor, action, instant);
      else if (action.type === 'remove-friend') removeFriend(actor, action, instant);
      else respondFriend(actor, action, instant, action.type === 'accept-friend' ? 'accepted' : 'declined');
      return;
    }
    if (action.type === 'create') {
      const rules = validatedRules(action.rules, actor, instant, true);
      const start = dayIndex(rules.startDate);
      const end = start + rules.durationDays - 1;
      const id = randomUUID();
      sql.create.run(id, actor, JSON.stringify(rules), start, end, instant.instant);
      replaceInvites(id, 1, rules, end);
      return;
    }
    if (typeof action.id !== 'string' || action.id.length > 50) fail(400, 'invalid_id', '挑战编号不正确。');
    const row = sql.one.get(action.id);
    if (!row) fail(404, 'not_found', '找不到这个挑战。');
    const invites = inviteMap(sql.challengeInvites.all(row.id));
    const own = row.owner === actor;
    const member = ROLES.some(role => invites[role]?.username === actor);
    if (!own && !member) fail(404, 'not_found', '找不到这个挑战。');
    const rules = JSON.parse(row.rules_json);
    const day = instant.localDay(rules.timeZone);
    const currentPhase = phase(row, day.index);
    if (action.type === 'bookmark') {
      if (!own) fail(403, 'forbidden', '只有发起人可以修改书签。');
      const bookmark = text(action.position, '阅读位置', 160, true);
      sql.saveBookmark.run(actor, rules.book, bookmark);
      return;
    }
    if (action.version !== row.version) fail(409, 'stale_version', '挑战约定已更新，请查看新版本。');

    if (['accept-invite', 'decline-invite', 'leave-role'].includes(action.type)) {
      if (!ROLES.includes(action.role)) fail(400, 'invalid_role', '请选择有效角色。');
      updateInvite(row, action, action.role, actor, currentPhase, invites, instant);
      return;
    }

    if (action.type === 'accept-review' || action.type === 'dispute-review') {
      const supervisor = invites.supervisor;
      if (!row.started_at || supervisor?.username !== actor || supervisor.status !== 'accepted') {
        fail(403, 'forbidden', '只有已接受的监督好友可以核验。');
      }
      if (currentPhase !== 'review') fail(409, 'review_closed', '当前不在核验窗口。');
      requireRevision(row, action);
      if (row.review_status !== 'requested' || row.review_revision !== row.record_revision) {
        fail(409, 'not_requested', '发起人尚未请求核验这版记录。');
      }
      const disputed = action.type === 'dispute-review';
      const date = disputed ? action.date : null;
      if (disputed) {
        const index = dayIndex(date);
        if (index < row.start_day || index > row.end_day) fail(400, 'invalid_date', '请选择本轮挑战内的日期。');
      }
      const note = disputed ? text(action.note ?? '', '异议说明', 500, true) : null;
      sql.respondReview.run(disputed ? 'disputed' : 'approved', date, note, date, row.id);
      event(row, disputed ? 'disputed' : 'approved', instant, date, note);
      return;
    }

    if (!own) fail(403, 'forbidden', '只有发起人可以执行这个操作。');
    function requirePhase(...allowed) {
      if (!allowed.includes(currentPhase)) fail(409, 'invalid_phase', '挑战当前状态不支持这个操作。');
    }

    switch (action.type) {
      case 'revise': {
        requirePhase('draft', 'expired');
        const next = validatedRules(action.rules, actor, instant);
        const start = dayIndex(next.startDate);
        const end = start + next.durationDays - 1;
        sql.revise.run(row.version + 1, JSON.stringify(next), start, end, row.id);
        replaceInvites(row.id, row.version + 1, next, end, invites, true);
        break;
      }
      case 'start': {
        requirePhase('draft');
        for (const role of ROLES) {
          if (invitedUser[role](rules) && invites[role]?.status !== 'accepted') {
            fail(409, 'invite_pending', '请等待所需好友接受，再核对身份并确认开始。');
          }
        }
        sql.start.run(instant.instant, rules.recipientUsername ? 'confirmed' : null, row.id);
        break;
      }
      case 'cancel-draft':
        requirePhase('draft', 'expired');
        sql.outcome.run('ended', row.id);
        for (const invite of Object.values(invites)) sql.archiveInvite.run(invite.sequence);
        break;
      case 'record': {
        requirePhase('active', 'review');
        const index = dayIndex(action.date);
        if (index < row.start_day || index > row.end_day || index > day.index) {
          fail(400, 'invalid_date', '只能记录本轮挑战中已到达的日期。');
        }
        const minutes = integer(action.minutes, '当天累计分钟', 0, 1440);
        const prior = sql.oneRecord.get(row.id, action.date);
        if (prior?.minutes === minutes) break;
        requireRevision(row, action);
        sql.saveRecord.run(row.id, action.date, minutes);
        sql.recordRevision.run(row.id);
        if (row.review_status && (row.review_status !== 'disputed' || action.date === row.blocked_day)) {
          sql.clearReview.run(row.id);
        }
        break;
      }
      case 'request-review':
        requirePhase('review');
        requireRevision(row, action);
        if (rules.supervisor !== 'friend' || invites.supervisor?.status !== 'accepted') {
          fail(409, 'supervisor_unavailable', '没有已接受的监督好友。');
        }
        if (row.review_revision === row.record_revision && ['requested', 'approved'].includes(row.review_status)) break;
        if (row.review_status === 'disputed') fail(409, 'outstanding_dispute', '请先核对有异议的日期。');
        sql.requestReview.run(row.record_revision, instant.instant, row.id);
        event(row, 'requested', instant);
        break;
      case 'switch-ai': {
        requirePhase('draft', 'scheduled', 'active', 'review');
        const supervisor = invites.supervisor;
        const timedOut = currentPhase === 'review' && row.review_status === 'requested' &&
          instant.value.getTime() - Date.parse(row.review_at) >= REVIEW_TIMEOUT_MS;
        const left = supervisor?.status === 'withdrawn' || (currentPhase === 'draft' && supervisor?.status !== 'accepted');
        if (rules.supervisor !== 'friend' || (!left && !timedOut)) {
          fail(409, 'supervisor_available', '好友退出或在核验超时后才可改用平台监督。');
        }
        if (row.blocked_day) fail(409, 'outstanding_dispute', '好友已提出异议，请先处理有疑问的记录。');
        const revised = { ...rules, supervisor: 'ai', supervisorUsername: '' };
        sql.revise.run(row.version + 1, JSON.stringify(revised), row.start_day, row.end_day, row.id);
        replaceInvites(row.id, row.version + 1, revised, row.end_day, invites);
        sql.clearReview.run(row.id);
        event(row, 'switched_to_ai', instant);
        break;
      }
      case 'confirm-result': {
        requirePhase('review');
        requireRevision(row, action);
        if (rules.supervisor === 'friend' &&
            (row.review_status !== 'approved' || row.review_revision !== row.record_revision || invites.supervisor?.status !== 'accepted')) {
          fail(409, 'review_required', '请先完成好友核验。');
        }
        const evaluation = assessment(row, rules, recordsFrom(sql.records.all(row.id)));
        if (!evaluation.suggestion) fail(409, 'incomplete_records', '缺失的记录可能改变结果，请先补记。');
        sql.outcome.run(evaluation.suggestion, row.id);
        break;
      }
      case 'end-early':
        requirePhase('scheduled', 'active');
        sql.outcome.run('ended', row.id);
        break;
      case 'close-destination':
        requirePhase('closed');
        if (row.destination !== 'attention') fail(409, 'destination_unchanged', '没有待处理的资金去向。');
        sql.destination.run('unresolved', row.id);
        break;
      default:
        fail(400, 'invalid_command', '未知的操作。');
    }
  }

  function transaction(begin, operation) {
    db.exec(begin);
    try {
      const value = operation();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  function dashboard(username) {
    return transaction('BEGIN', () => dashboardSnapshot(username));
  }

  function getChallenge(username, id) {
    return transaction('BEGIN', () => challengeSnapshot(username, id));
  }

  function command(username, action) {
    transaction('BEGIN IMMEDIATE', () => mutate(username, action, clock()));
    return dashboard(username);
  }

  return { dashboard, getChallenge, command };
}
