"use strict";

const root = document.querySelector("#app");
const notice = document.querySelector("#notice");
const dialog = document.querySelector("#confirmation");
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "long", day: "numeric", timeZone: "UTC",
});
const state = {
  user: null, dashboard: null, ready: false, startupError: "", busy: false,
  draft: null, draftFieldError: null, explanations: new Map(), lastSync: 0,
};
const symbols = {
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v17H6a2 2 0 0 1 0-4h13M4 5v13M8 7h7M8 10h5"/>',
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM9 21v-7h6v7"/>',
  flag: '<path d="M5 21V4m0 0c5-4 10 4 15 0v11c-5 4-10-4-15 0"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>',
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 13 4 4L19 7"/>',
};
const phaseText = {
  draft: "等待开始", expired: "开始日期已过", scheduled: "等待生效",
  active: "进行中", review: "待确认结果", closed: "已结束",
};
const resultText = { achieved: "已达成", missed: "未达成", unconfirmed: "结果未确认", ended: "已提前结束" };
const inviteText = { pending: "待接受", accepted: "已接受", declined: "已拒绝", withdrawn: "已退出" };
const destinationText = { confirmed: "去向已确认", attention: "去向待处理", unresolved: "去向未解决" };
const tabs = [["today", "今日", "home"], ["challenges", "挑战", "flag"], ["messages", "消息", "bell"], ["account", "我的", "user"]];

function escapeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function icon(name) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${symbols[name]}</svg>`;
}

function dayLabel(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) return "—";
  return dateFormat.format(new Date(`${date}T12:00:00Z`));
}

function dayList(start, end) {
  const finish = Date.parse(`${end}T00:00:00Z`);
  const first = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: Math.min(120, Math.max(0, (finish - first) / 864e5 + 1)) },
    (_, index) => new Date(first + index * 864e5).toISOString().slice(0, 10));
}

function amount(cents) {
  return `${(Number(cents) / 100).toFixed(Number(cents) % 100 ? 2 : 0)} 元`;
}

function action(name, type, id = "", extra = "", style = "secondary") {
  return `<button class="${style}" type="button" data-action="${type}" data-id="${escapeText(id)}"${extra}>${escapeText(name)}</button>`;
}

function link(name, destination, style = "secondary", symbol = "") {
  return `<a href="#${escapeText(destination)}" class="button ${style}">${symbol ? icon(symbol) : ""}${escapeText(name)}</a>`;
}

function brand() {
  return `<a class="brand" href="#today" aria-label="翻页首页"><span class="brand-mark">${icon("book")}</span><span>翻页</span></a>`;
}

function bookArt() {
  return '<div class="book-art" aria-hidden="true"><div class="paper"><span>阅读笔记</span></div></div>';
}

function storageKey(scope) {
  return `fanye:${state.user?.username ?? "guest"}:${scope}`;
}

function readLocal(scope, fallback = null) {
  try {
    const raw = localStorage.getItem(storageKey(scope));
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeLocal(scope, value) {
  try {
    if (value === null) localStorage.removeItem(storageKey(scope));
    else localStorage.setItem(storageKey(scope), JSON.stringify(value));
  } catch {
    // The visible form still retains input if local storage is unavailable.
  }
}

async function request(path, body) {
  const init = body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  };
  let response;
  try {
    response = await fetch(`/api/${path}`, init);
  } catch {
    throw new Error("网络连接不可用，输入已保留。请连网后重试。");
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || "请求没有完成，请重试。");
    error.status = response.status;
    error.code = payload.error?.code;
    throw error;
  }
  return payload;
}

async function sync() {
  state.dashboard = await request("dashboard");
  state.lastSync = Date.now();
}

function route() {
  try {
    return location.hash.slice(1).split("/").map(decodeURIComponent);
  } catch {
    return ["today"];
  }
}

function go(destination) {
  if (location.hash === `#${destination}`) render(true);
  else location.hash = destination;
}

function idPart(value) { return encodeURIComponent(String(value)); }
function challenge(id) { return state.dashboard?.challenges.find((item) => String(item.id) === String(id)); }
function message(id, role) { return state.dashboard?.messages.find((item) => String(item.id) === String(id) && item.role === role); }

function header(title, description = "", buttons = "") {
  return `<div class="page-header"><div><h1 tabindex="-1">${escapeText(title)}</h1>${description ? `<p class="muted">${escapeText(description)}</p>` : ""}</div>${buttons}</div>`;
}

function back(destination, text = "返回") {
  return `<a class="view-back" href="#${escapeText(destination)}">${icon("back")}${escapeText(text)}</a>`;
}

function row(title, meta, destination, status = "") {
  return `<li><a class="row-link" href="#${escapeText(destination)}"><span class="row-content"><span class="row-title">${escapeText(title)}</span>${meta ? `<span class="row-meta">${escapeText(meta)}</span>` : ""}</span>${status ? `<span class="status">${escapeText(status)}</span>` : ""}${icon("next")}</a></li>`;
}

function shell(body, tab) {
  const pending = state.dashboard.messages.filter((item) =>
    (item.status === "pending" && item.phase === "draft")
    || (item.status === "accepted" && item.role === "supervisor" && item.supervision?.status === "requested" && item.phase === "review")
  ).length;
  return `<div class="app-shell">
    <aside class="sidebar">
      ${brand()}
      <nav class="primary-nav" aria-label="主导航">${tabs.map(([id, name, glyph]) => `<a class="nav-link" href="#${id}"${id === tab ? ' aria-current="page"' : ""}>${icon(glyph)}<span class="nav-label">${name}</span>${id === "messages" && pending ? `<span class="nav-count" aria-hidden="true">${pending}</span><span class="sr-only">，${pending} 条待处理</span>` : ""}</a>`).join("")}</nav>
      <div class="sidebar-footer"><span class="avatar" aria-hidden="true">${escapeText(Array.from(state.user.displayName)[0])}</span><div><strong>${escapeText(state.user.displayName)}</strong><small class="muted">@${escapeText(state.user.username)}</small></div></div>
    </aside>
    <main id="main" class="workspace" tabindex="-1">
      <div class="toolbar"><span class="mobile-wordmark"><span class="bookmark-icon" aria-hidden="true"></span>翻页</span><span class="date">${dayLabel(state.dashboard.today)}</span></div>
      ${body}
    </main>
  </div>`;
}

function auth(register) {
  return `<main id="main" class="auth-page" tabindex="-1">
    <div class="auth-art"><h2>把手边的书读起来</h2><p class="muted">从上次停下的地方继续。</p>${bookArt()}</div>
    <section class="card auth-form-card stack" aria-labelledby="auth-heading">
      ${brand()}<h1 id="auth-heading" tabindex="-1">${register ? "注册" : "登录"}</h1>
      <form class="stack" data-form="${register ? "register" : "login"}">
        ${register ? '<label class="field">昵称<input name="displayName" autocomplete="nickname" required maxlength="48"></label>' : ""}
        <label class="field">用户名<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required pattern="[a-z0-9_]{3,24}" maxlength="24" aria-label="用户名" aria-describedby="username-hint"><small class="hint" id="username-hint">3–24 个小写字母、数字或下划线。</small></label>
        <label class="field">密码<input name="password" type="password" autocomplete="${register ? "new-password" : "current-password"}" minlength="8" required aria-label="密码" aria-describedby="password-hint"><small class="hint" id="password-hint">至少 8 个字符。</small></label>
        <p class="form-error error" role="alert"></p>
        <button class="primary" type="submit">${register ? "注册" : "登录"}</button>
      </form>
      <div class="auth-switch"><span class="muted">${register ? "已有账号？" : "还没有账号？"}</span><a href="#${register ? "login" : "register"}">${register ? "去登录" : "去注册"}</a></div>
    </section>
  </main>`;
}

function phaseBadge(item) {
  const text = resultText[item.result] ?? phaseText[item.phase];
  const attention = item.phase === "expired" || item.phase === "review" || item.result === "unconfirmed";
  return `<span class="status${attention ? " warn" : ""}">${escapeText(text)}</span>`;
}

function progress(item) {
  const { assessment, rules } = item;
  const qualified = new Set(assessment?.qualified ?? []);
  const days = dayList(rules.startDate, item.endDate);
  return `<section class="card stack" aria-labelledby="progress-title">
    <div class="progress-top"><h2 id="progress-title">本轮挑战</h2>${phaseBadge(item)}</div>
    <p class="progress-number">${assessment?.completed ?? 0}<span> / ${rules.targetDays} 天达标</span></p>
    ${days.length ? `<div class="mark-row" aria-hidden="true">${days.map((day) => `<span class="day-mark${qualified.has(day) ? " qualified" : Object.hasOwn(item.records ?? {}, day) ? " logged" : ""}"></span>`).join("")}</div>` : ""}
    <p class="small muted">${dayLabel(rules.startDate)}至${dayLabel(item.endDate)} · 每日至少 ${rules.minutesPerDay} 分钟</p>
    <a class="view-back" href="#challenge/${idPart(item.id)}">查看挑战 ${icon("next")}</a>
  </section>`;
}

function today() {
  const ongoing = state.dashboard.challenges.find((item) => item.phase !== "closed");
  const current = ongoing ?? state.dashboard.challenges[0];
  const active = current?.phase === "active";
  const reviewing = current?.phase === "review";
  const bookmark = current?.bookmark;
  const title = current ? current.rules.book : "从一本书开始";
  const helper = bookmark ? `上次读到${bookmark}` : current ? "还没有保存阅读位置" : "选择一本手边的书，定一个读得完的目标。";
  const currentId = current ? idPart(current.id) : "";
  let lead;
  if (reviewing) {
    lead = `${link("核对结果", `review/${currentId}`, "primary", "arrow")}${link("继续阅读", `reading/${currentId}`, "quiet")}`;
  } else if (current) {
    lead = `${link(bookmark ? pageContinueLabel(current) : "开始阅读", `reading/${currentId}`, "primary", "arrow")}${active ? link("记录今天", `reading/${currentId}/${current.today}`, "quiet") : ""}`;
  } else {
    lead = link("创建阅读挑战", "new", "primary", "plus");
  }
  const reminders = readLocal("reminders", true);
  const upcoming = !current || !reminders ? "" : current.phase === "draft"
    ? "还有好友或你的确认未完成。你可以先读书并保存位置。"
    : current.phase === "expired"
      ? "这轮挑战还没有开始。调整日期后再确认。"
      : current.phase === "scheduled"
        ? `挑战将在${dayLabel(current.rules.startDate)}生效。`
        : reviewing
          ? `可以补记并确认至${dayLabel(current.reviewThrough)}结束。` : "";
  const recent = state.dashboard.challenges.filter((item) => item.phase === "closed").slice(0, 4);
  const minuteValue = current?.records?.[current.today];
  return `${header("今日", "", current ? link("新建挑战", "new", "secondary", "plus") : "")}
    <div class="today-layout">
      <div class="today-main">
        <section class="hero" aria-labelledby="reading-title"><div class="hero-copy">
          <h2 id="reading-title">${escapeText(title)}</h2>
          <p class="read-location"><span class="bookmark-icon" aria-hidden="true"></span>${escapeText(helper)}</p>
          <div class="actions">${lead}</div>
        </div>${bookArt()}</section>
        ${upcoming ? `<div class="callout${current.phase === "expired" ? " warn" : ""}"><p>${escapeText(upcoming)}</p><a href="#challenge/${currentId}">查看下一步</a></div>` : ""}
        ${active ? `<section class="card stack-sm"><div class="section-head"><h2>今天的记录</h2><span class="chip">${dayLabel(current.today)}</span></div><p class="muted">${minuteValue === undefined ? "今天还没有阅读分钟记录。" : `已记录 ${minuteValue} 分钟${minuteValue >= current.rules.minutesPerDay ? "，今天已计入挑战。" : "。"}`}</p></section>` : ""}
      </div>
      <div class="today-side">
        ${current ? progress(current) : '<section class="card stack-sm"><h2>本轮挑战</h2><p class="muted">开始挑战后，这里会显示达标天数和截止日期。</p></section>'}
        <section class="card stack-sm"><div class="section-head"><h2>近期挑战</h2><a href="#challenges">查看全部</a></div>
          ${recent.length ? `<ul class="card-list">${recent.map((item) => row(item.rules.book, dayLabel(item.endDate), `challenge/${idPart(item.id)}`, resultText[item.result])).join("")}</ul>` : '<p class="empty-note">已结束的挑战会保留在这里。</p>'}
        </section>
      </div>
    </div>`;
}

function challenges() {
  function group(title, entries, empty) {
    return `<section class="card stack-sm"><h2>${title}</h2>${entries.length
      ? `<ul class="card-list">${entries.map((item) => row(item.rules.book,
        `${dayLabel(item.rules.startDate)}至${dayLabel(item.endDate)} · 已达标 ${item.assessment?.completed ?? 0} 天`,
        `challenge/${idPart(item.id)}`, resultText[item.result] ?? phaseText[item.phase])).join("")}</ul>`
      : `<p class="empty-note">${empty}</p>`}</section>`;
  }
  return `${header("挑战", "", link("新建挑战", "new", "primary", "plus"))}
    <div class="stack panel-narrow">
      ${group("当前", state.dashboard.challenges.filter((item) => item.phase !== "closed"), "还没有进行中的挑战。")}
      ${group("已结束", state.dashboard.challenges.filter((item) => item.phase === "closed"), "已结束的挑战会保留在这里。")}
    </div>`;
}

function facts(entries) {
  return `<dl class="fact-list">${entries.map(([label, value]) => `<div><dt>${escapeText(label)}</dt><dd>${escapeText(value)}</dd></div>`).join("")}</dl>`;
}

function rulesFacts(rules) {
  return facts([
    ["书名", rules.book],
    ["开始日期", `${rules.startDate}（${rules.timeZone}）`],
    ["挑战目标", `${rules.durationDays} 天中达标 ${rules.targetDays} 天，每天至少 ${rules.minutesPerDay} 分钟`],
    ["监督者", rules.supervisor === "friend" ? `好友 @${rules.supervisorUsername}` : "平台 AI"],
    ["失败后去向", rules.recipientUsername ? `@${rules.recipientUsername} · ${amount(rules.amountCents)}（整轮）` : "不设资金"],
  ]);
}

function draftFor(kind, item) {
  const key = `draft:${kind}:${item?.id ?? ""}`;
  if (state.draft?.key === key) return state.draft;
  const saved = readLocal(key);
  if (saved && (kind !== "edit" || saved.version === item.version)) {
    state.draft = { ...saved, key };
  } else {
    const rules = kind === "edit"
      ? { ...item.rules }
      : {
        book: item?.rules.book ?? "", startDate: state.dashboard.today, timeZone: item?.rules.timeZone ?? "Asia/Shanghai",
        durationDays: item?.rules.durationDays ?? 7, targetDays: item?.rules.targetDays ?? 5,
        minutesPerDay: item?.rules.minutesPerDay ?? 10, supervisor: "ai", supervisorUsername: "",
        recipientUsername: "", amountCents: 0,
      };
    state.draft = {
      key, mode: kind, id: item?.id, version: kind === "edit" ? item.version : undefined,
      rules, step: 0, destinationChoice: rules.recipientUsername ? "friend" : "none",
    };
  }
  return state.draft;
}

function storeDraft() { if (state.draft) writeLocal(state.draft.key, state.draft); }

function draftView(kind, item) {
  const draft = draftFor(kind, item);
  const { rules, step } = draft;
  const edit = kind === "edit";
  const titles = ["目标与时间", "谁来监督", "失败后钱交给谁", "核对规则"];
  const heading = edit ? "修改挑战规则" : "新建挑战";
  let fields;
  if (step === 0) {
    const zones = new Set(["Asia/Shanghai", rules.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone, "UTC"]);
    fields = `<label class="field">书名<input name="book" value="${escapeText(rules.book)}" required maxlength="120" placeholder="例如：瓦尔登湖"></label>
    <div class="form-grid">
      <label class="field">开始日期<input name="startDate" type="date" min="${escapeText(state.dashboard.today)}" value="${escapeText(rules.startDate)}" required></label>
      <label class="field">时区<select name="timeZone">${Array.from(zones).filter(Boolean).map((zone) => `<option${zone === rules.timeZone ? " selected" : ""} value="${escapeText(zone)}">${zone === "Asia/Shanghai" ? "中国标准时间" : escapeText(zone)}</option>`).join("")}</select></label>
      <label class="field">周期天数<input name="durationDays" type="number" min="1" max="90" inputmode="numeric" value="${escapeText(rules.durationDays)}" required></label>
      <label class="field">达标天数<input name="targetDays" type="number" min="1" max="90" inputmode="numeric" value="${escapeText(rules.targetDays)}" required></label>
      <label class="field">每日目标分钟<input name="minutesPerDay" type="number" min="1" max="1440" inputmode="numeric" value="${escapeText(rules.minutesPerDay)}" required></label>
    </div>`;
  } else if (step === 1) {
    const friendError = state.draftFieldError?.key === draft.key ? state.draftFieldError : null;
    const describedBy = friendError ? "supervisor-hint supervisor-error" : "supervisor-hint";
    fields = `<fieldset class="choice-group"><legend class="sr-only">监督方式</legend>
      <label class="choice"><input type="radio" name="supervisor" value="friend"${rules.supervisor === "friend" ? " checked" : ""}><span><strong>好友监督</strong><small>好友在到期时核对你共享的每日汇总，可以指出有疑问的记录。</small></span></label>
      <label class="choice"><input type="radio" name="supervisor" aria-label="平台 AI 监督" value="ai"${rules.supervisor === "ai" ? " checked" : ""}><span><strong>平台 AI 监督</strong><small>按规则和你的自报记录核对；可只查看规则摘要，跳过生成说明。</small></span></label>
    </fieldset>
    <div data-follow="supervisor"${rules.supervisor === "friend" ? "" : " hidden"}>
      <label class="field">监督好友用户名<input name="supervisorUsername" value="${escapeText(rules.supervisorUsername)}" pattern="[a-z0-9_]{3,24}" maxlength="24" autocapitalize="none" spellcheck="false" aria-label="监督好友用户名" aria-describedby="${describedBy}"${friendError ? ' aria-invalid="true"' : ""}${rules.supervisor === "friend" ? " required" : " disabled"}><small class="hint" id="supervisor-hint">需使用已注册的用户名。好友接受后，由你确认开始。</small><small class="hint">对方需要先在本站注册。这里填的是用户名，不是昵称。</small><small class="hint">还没有好友账号？可以先选平台 AI，创建后仍可切换。</small>${friendError ? `<small class="hint error" id="supervisor-error" role="alert">${escapeText(friendError.message)}</small>` : ""}</label>
    </div>`;
  } else if (step === 2) {
    const withFunds = draft.destinationChoice === "friend";
    fields = `<fieldset class="choice-group"><legend class="sr-only">资金去向</legend>
      <label class="choice"><input type="radio" name="destinationChoice" value="none"${withFunds ? "" : " checked"}><span><strong>不设资金</strong><small>按阅读规则完成挑战。</small></span></label>
      <label class="choice"><input type="radio" name="destinationChoice" value="friend"${withFunds ? " checked" : ""}><span><strong>指定收款好友</strong><small>好友确认后，保留失败时的整轮金额和约定去向。</small></span></label>
    </fieldset>
    <div data-follow="destinationChoice"${withFunds ? "" : " hidden"}>
      <div class="form-grid">
        <label class="field">收款好友用户名<input name="recipientUsername" value="${escapeText(rules.recipientUsername)}" pattern="[a-z0-9_]{3,24}" maxlength="24" autocapitalize="none" spellcheck="false"${withFunds ? " required" : " disabled"}></label>
        <label class="field">整轮约定金额<input name="money" type="number" min="0.01" max="99999.99" step="0.01" inputmode="decimal" value="${rules.amountCents ? escapeText(rules.amountCents / 100) : ""}" aria-label="整轮约定金额" aria-describedby="money-hint"${withFunds ? " required" : " disabled"}><small class="hint" id="money-hint">单位：元。只记录约定。</small></label>
      </div>
      <p class="muted small">收款好友也要先注册，且不能和监督好友是同一个人。</p>
    </div>`;
  } else {
    fields = `${rulesFacts(rules)}<p class="muted small">${edit ? "保存后，受影响的好友同意需按更新后的规则重新取得。" : "创建后，请核对邀请，再从挑战详情选择开始。"}${rules.recipientUsername ? "收款人与监督者各自确认。此处仅保存钱款去向。" : ""}</p>`;
  }
  return `${back(edit ? `challenge/${idPart(item.id)}` : "challenges", "返回挑战")}
    ${header(heading, titles[step])}
    <div class="card panel-narrow">
      <ol class="steps" aria-label="创建进度">${titles.map((title, i) => `<li${i === step ? ' aria-current="step"' : ""}>${title}</li>`).join("")}</ol>
      <form class="stack" data-form="draft">
        ${fields}
        <p class="form-error error" role="alert"></p>
        <div class="actions">
          ${step ? action("上一步", "draft-back") : ""}
          <button class="primary" type="submit">${step === 3 ? edit ? "保存规则" : "创建挑战" : "下一步"}</button>
        </div>
      </form>
    </div>`;
}

function invitations(item) {
  const { rules } = item;
  const values = [];
  if (rules.supervisor === "friend") values.push(["监督好友", `@${rules.supervisorUsername} · ${inviteText[item.invitations?.supervisor] ?? "待邀请"}`]);
  if (rules.recipientUsername) values.push(["收款好友", `@${rules.recipientUsername} · ${inviteText[item.invitations?.recipient] ?? "待邀请"}`]);
  return values.length ? facts(values) : '<p class="muted">这轮挑战无需邀请好友。</p>';
}

function switchAvailable(item) {
  if (!["scheduled", "active", "review"].includes(item.phase) || item.rules.supervisor !== "friend" || item.supervision?.status === "disputed") return false;
  if (item.invitations?.supervisor === "withdrawn") return true;
  const requestedAt = Date.parse(item.supervision?.requestedAt ?? "");
  return item.phase === "review" && item.supervision?.status === "requested"
    && Number.isFinite(requestedAt) && Date.now() - requestedAt >= 6 * 60 * 60 * 1000;
}

function destination(item) {
  if (!item.rules.recipientUsername) return "";
  const name = `@${item.rules.recipientUsername}`;
  const money = amount(item.rules.amountCents);
  const summary = item.destination
    ? destinationText[item.destination]
    : inviteText[item.invitations?.recipient] ?? "等待确认";
  let line;
  let tone = "muted small";
  if (item.result === "achieved") line = "本轮已达成，约定不生效。";
  else if (item.result === "missed") { line = `本轮未达成，约定 ${money} 给 ${escapeText(name)}。`; tone = ""; }
  else if (item.result === "ended") line = "本轮已提前结束，约定不触发。";
  else if (item.result === "unconfirmed") line = "结果未确认。";
  else if (item.phase === "review") line = `本轮结果待确认。若本轮未达成，约定 ${money} 给 ${escapeText(name)}。`;
  else line = `若本轮未达成，约定 ${money} 给 ${escapeText(name)}。`;
  return `<section class="card stack-sm"><div class="section-head"><h2>约定去向</h2><span class="status${item.destination === "attention" ? " warn" : ""}">${escapeText(summary)}</span></div>
    <p${tone ? ` class="${tone}"` : ""}>${line}</p>
    ${item.destination === "attention" ? `<p class="muted small">原约定保留。阅读结果可以独立完成。</p><div class="actions">${action("将去向标记为未解决", "close-destination", item.id)}</div>` : ""}
  </section>`;
}

function challengeView(item) {
  const id = idPart(item.id);
  const { rules, phase } = item;
  const cover = `reading/${id}`;
  let controls = "";
  let statusHelp = "";
  let note = "";
  if (phase === "draft" || phase === "expired") {
    const ready = (rules.supervisor !== "friend" || item.invitations?.supervisor === "accepted")
      && (!rules.recipientUsername || item.invitations?.recipient === "accepted");
    controls = `${phase === "draft" && ready ? action("开始挑战", "start", id, "", "primary") : ""}${link("修改规则", `edit/${id}`)}${link("开始阅读", cover, "quiet")}${action("取消草稿", "cancel-draft", id, "", "danger")}`;
    statusHelp = phase === "expired" ? "开始日期已经过去。调整日期后，再核对受影响的邀请。"
      : ready ? "核对规则与好友身份后可以开始。" : "等需要的好友接受后，由你选择开始。提前阅读的位置仍会保留。";
  } else if (phase === "review") {
    controls = `${link("核对本轮结果", `review/${id}`, "primary")}${link("继续阅读", cover, "quiet")}`;
    statusHelp = `在${dayLabel(item.reviewThrough)}结束前核对并确认结果（${rules.timeZone}）。`;
  } else if (phase === "closed") {
    controls = `${link("再发起一轮", `again/${id}`, "primary")}${link("查看本轮结果", `review/${id}`)}`;
    statusHelp = item.result === "ended" ? "阅读记录与原约定已保留。" : "";
    note = "再发起一轮会沿用书目、天数、达标天数和每日分钟；监督方式与资金约定需要重新选择。";
  } else {
    controls = `${link(item.bookmark ? pageContinueLabel(item) : "开始阅读", cover, "primary", "arrow")}${phase === "active" ? link("记录今天", `reading/${id}/${item.today}`) : ""}${action("提前结束", "end-early", id, "", "danger")}`;
    if (phase === "scheduled") statusHelp = `将在${dayLabel(rules.startDate)}开始。`;
  }
  if (switchAvailable(item)) controls += action("改用平台 AI", "switch-ai", item.id);
  return `${back("challenges", "返回挑战")}${header(rules.book, statusHelp, phaseBadge(item))}
    <div class="detail-layout">
      <div class="detail-main">
        <section class="card stack"><h2>挑战规则</h2>${rulesFacts(rules)}<div class="actions">${controls}</div>${note ? `<p class="muted small">${note}</p>` : ""}</section>
        <section class="card stack"><h2>阅读记录</h2>${recordList(item, phase === "active" ? "challenge" : "", false)}</section>
      </div>
      <div class="detail-side">
        ${progress(item)}
        ${["draft", "expired"].includes(phase) ? `<section class="card stack"><h2>好友邀请</h2>${invitations(item)}</section>` : ""}
        ${destination(item)}
      </div>
    </div>`;
}

function recordList(item, returnTo = "", includeMissing = true) {
  const source = item.records ?? {};
  const days = includeMissing ? dayList(item.rules.startDate, item.endDate)
    : Object.keys(source).sort().reverse();
  if (!days.length) return '<p class="muted">还没有阅读记录。</p>';
  return `<ul class="records">${days.map((date) => {
    const present = Object.hasOwn(source, date);
    const qualified = present && source[date] >= item.rules.minutesPerDay;
    const value = present ? `${source[date]} 分钟 · ${qualified ? "已达标" : "未达标"}`
      : date > item.today ? "未到日期" : "缺少记录";
    const edit = returnTo && date <= item.today;
    const label = present ? "修改" : "补记";
    return `<li><span>${dayLabel(date)}</span><span class="rec-actions"><span class="small${qualified ? "" : " muted"}">${value}</span>${edit ? `<a href="#reading/${idPart(item.id)}/${date}/${returnTo}" aria-label="${label} ${date}">${label}</a>` : ""}</span></li>`;
  }).join("")}</ul>`;
}

function readingView(item, requested, returnTo = "") {
  const id = idPart(item.id);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(requested ?? "") ? requested : item.today;
  const allowed = ["active", "review"].includes(item.phase)
    && date >= item.rules.startDate && date <= item.endDate && date <= item.today;
  const returnPath = returnTo === "review" ? `review/${id}` : returnTo === "challenge" ? `challenge/${id}` : "today";
  const position = readLocal(`bookmark:${id}`, item.bookmark ?? "");
  const minutes = readLocal(`minutes:${id}:${date}`, item.records?.[date] ?? "");
  return `${back(returnPath)}${header(item.rules.book, date === item.today ? "今天的阅读" : `${dayLabel(date)}的阅读`)}
    <div class="stack panel-narrow">
      <form class="stack" data-form="reading" data-id="${id}" data-date="${date}" data-return="${returnPath}" data-allowed="${allowed ? "1" : "0"}">
        <section class="card stack">
          <h2>阅读位置</h2>${item.bookmark ? `<p class="read-location"><span class="bookmark-icon" aria-hidden="true"></span>上次读到${escapeText(item.bookmark)}</p>` : ""}
          <label class="field">阅读位置<input name="position" value="${escapeText(position)}" maxlength="160" placeholder="例如：第 24 页"></label>
        </section>
        <section class="card stack">
          <h2>阅读分钟</h2>
          <label class="field">累计分钟<input name="minutes" type="number" inputmode="numeric" min="0" max="1440" value="${escapeText(minutes)}" aria-label="累计分钟" aria-describedby="minutes-hint"${allowed ? "" : " disabled"}><small class="hint" id="minutes-hint">填写当天总分钟。满 ${item.rules.minutesPerDay} 分钟计入 1 个达标日。</small></label>
          ${allowed ? "" : '<p class="muted small">这个日期不在可记录的范围内。你仍可以保存阅读位置。</p>'}
        </section>
        <p class="form-error error" role="alert"></p>
        <div class="actions"><button class="primary" type="submit">保存</button></div>
      </form>
    </div>`;
}

function missingHint(item, id) {
  const missing = item.assessment?.missing ?? [];
  if (!missing.length) return "";
  const links = missing
    .map((date) => `<a href="#reading/${id}/${escapeText(date)}/review">${escapeText(date.slice(5))}</a>`)
    .join("、");
  return `<div class="callout"><p>${links} 还没有记录，补记或填 0 分钟后再确认。</p></div>`;
}

function pageContinueLabel(item) {
  const match = /第\s*(\d+)\s*页/.exec(item?.bookmark ?? "");
  return match ? `从第 ${match[1]} 页继续` : "继续阅读";
}

function reviewWaitHint(item) {
  if (item.phase !== "review" || item.rules.supervisor !== "friend") return "";
  const status = item.supervision?.status;
  if (status === "requested") {
    const requestedAt = Date.parse(item.supervision?.requestedAt ?? "");
    if (!Number.isFinite(requestedAt)) return "";
    const left = 6 * 60 * 60 * 1000 - (Date.now() - requestedAt);
    if (left <= 0) return '<div class="callout"><p>好友已超过 6 小时未响应，你可以改用平台 AI 核对。</p></div>';
    const hours = Math.max(1, Math.ceil(left / 36e5));
    return `<div class="callout"><p>已发送核验请求，等待好友核对。好友 6 小时内未响应，可改用平台 AI（约还需 ${hours} 小时）。</p></div>`;
  }
  if (!item.supervision) {
    const sent = Number(readLocal(`review:${item.id}:revision`, 0));
    if (sent && item.recordRevision > sent) {
      return '<div class="callout"><p>阅读记录已更新，之前的核验已失效。请重新发送核验。</p></div>';
    }
  }
  return "";
}

function reviewView(item) {
  const id = idPart(item.id);
  const { assessment, rules, supervision, phase } = item;
  const reviewing = phase === "review";
  const friend = rules.supervisor === "friend";
  const suggested = assessment?.suggestion;
  const label = resultText[item.result] ?? (suggested ? `建议${resultText[suggested]}` : "仍需补记");
  const stored = state.explanations.get(String(item.id));
  const explanation = stored?.revision === item.recordRevision ? stored : null;
  let controls = "";
  if (reviewing && friend) {
    if (!supervision || supervision.status === "disputed") controls += action("发送核验", "request-review", item.id, "", "secondary");
    if (supervision?.status === "approved" && suggested) controls += action("确认本轮结果", "confirm-result", item.id, "", "primary");
    if (switchAvailable(item)) controls += action("改用平台 AI", "switch-ai", item.id);
  } else if (reviewing) {
    if (suggested) controls += action("确认本轮结果", "confirm-result", item.id, "", "primary");
    controls += action("刷新 AI 说明", "explain", item.id);
  }
  const suggestionText = suggested === "achieved" ? "按已提交的记录，已达到本轮目标。"
    : suggested === "missed" ? "按已提交的记录，即使补齐缺少的日期，也达不到本轮目标。"
      : "有缺少的记录可能改变结果。请打开对应日期补记，未阅读可填 0 分钟。";
  const hint = reviewing && !suggested ? missingHint(item, id) : "";
  const friendStatus = { requested: "好友核验中", approved: "好友已核验", disputed: "好友提出异议" };
  return `${back(`challenge/${id}`, "返回挑战")}${header("核对本轮结果", item.rules.book, phaseBadge(item))}
    <div class="detail-layout">
      <div class="detail-main">
        <section class="card stack" aria-labelledby="conclusion-title">
          <div class="section-head"><h2 id="conclusion-title">${escapeText(label)}</h2><span class="chip">基于自报记录</span></div>
          <p>达标 ${assessment?.completed ?? 0} 天，目标 ${rules.targetDays} 天。</p>
          ${reviewing ? `<p class="muted">${hint ? "" : `${suggestionText} `}核对可进行至${dayLabel(item.reviewThrough)}结束（${escapeText(rules.timeZone)}）。</p>` : ""}
          ${friend && supervision ? `<div class="callout${supervision.status === "disputed" ? " warn" : ""}"><p>${friendStatus[supervision.status]}${supervision.day ? ` · ${dayLabel(supervision.day)}` : ""}</p>${supervision.note ? `<p>${escapeText(supervision.note)}</p>` : ""}</div>` : ""}
          ${reviewWaitHint(item)}
          ${hint}
          <div class="actions">${controls}</div>
          ${explanation ? `<div class="callout stack-sm"><strong>${explanation.source === "ai" ? "平台 AI 说明" : "规则摘要"}</strong><p>${escapeText(explanation.text)}</p></div>` : reviewing && !friend ? '<p class="muted small">固定规则给出建议，生成说明可选。你确认后才保存最终结果。</p>' : ""}
        </section>
        <section class="card stack"><div class="section-head"><h2>查看依据</h2><span class="small muted">每日目标 ${rules.minutesPerDay} 分钟</span></div>${recordList(item, reviewing ? "review" : "")}</section>
      </div>
      <div class="detail-side">${progress(item)}${destination(item)}</div>
    </div>`;
}

function messageTitle(item) {
  return item.role === "supervisor" ? "邀请你监督挑战" : "邀请你作为约定收款人";
}

function messages() {
  const entries = state.dashboard.messages;
  const pending = (item) => (item.status === "pending" && item.phase === "draft")
    || (item.status === "accepted" && item.role === "supervisor" && item.phase === "review" && item.supervision?.status === "requested");
  const list = (items) => items.length ? `<ul class="card-list">${items.map((item) => row(
    messageTitle(item), `${item.book} · @${item.owner}`, `message/${idPart(item.id)}/${item.role}`,
    pending(item) && item.status !== "pending" ? "待核验" : inviteText[item.status] ?? phaseText[item.phase],
  )).join("")}</ul>` : '<p class="muted">这里暂时没有消息。</p>';
  return `${header("消息", "", action("刷新消息", "refresh"))}<div class="stack panel-narrow">
    <section class="card stack-sm"><h2>待处理</h2>${list(entries.filter(pending))}</section>
    <section class="card stack-sm"><h2>其他消息</h2>${list(entries.filter((item) => !pending(item)))}</section>
  </div>`;
}

function messageView(item) {
  const owner = `@${item.owner}`;
  const supervision = item.role === "supervisor";
  const role = ` data-role="${item.role}"`;
  const inviteOpen = item.phase === "draft" && item.status === "pending";
  const accepted = item.status === "accepted";
  const reviewOpen = supervision && accepted && item.phase === "review" && item.supervision?.status === "requested";
  const inviteActions = inviteOpen ? `<div class="actions">
    ${action(supervision ? "接受监督邀请" : "同意担任收款人", "accept-invite", item.id, role, "primary")}
    ${action("拒绝邀请", "decline-invite", item.id, role)}
  </div>` : "";
  const leave = accepted && (!supervision || item.phase !== "closed")
    ? action(supervision ? "退出监督" : "退出收款安排", "leave-role", item.id, role, "danger") : "";
  const summary = [
    ["发起人", owner],
    ["书名", item.book],
    ["挑战日期", `${dayLabel(item.startDate)}至${dayLabel(item.endDate)}`],
    ["达标条件", `${item.rules.targetDays} 天达到每日 ${item.rules.minutesPerDay} 分钟`],
  ];
  if (!supervision) {
    summary.push(["未达成时约定金额", amount(item.rules.amountCents)]);
    if (item.destination) summary.push(["约定状态", destinationText[item.destination]]);
    if (item.result) summary.push(["本轮结果", resultText[item.result]]);
  }
  const reason = reviewOpen
    ? `<details><summary>提出异议</summary>
      <form class="stack" data-form="dispute" data-id="${idPart(item.id)}" data-role="supervisor">
        <label class="field">有疑问的日期<select name="date" required><option value="">选择日期</option>${dayList(item.startDate, item.endDate).map((date) => `<option value="${date}">${dayLabel(date)}</option>`).join("")}</select></label>
        <label class="field">原因<textarea name="note" required maxlength="300"></textarea></label>
        <p class="form-error error" role="alert"></p>
        <div class="actions"><button class="secondary" type="submit">提交异议</button></div>
      </form>
    </details>` : "";
  const visibleRecords = supervision && item.records
    ? `<section class="card stack"><div class="section-head"><h2>共享阅读记录</h2><span class="chip">${item.assessment?.completed ?? 0} 天达标</span></div>
      ${recordList({ ...item, rules: { ...item.rules, startDate: item.startDate }, today: state.dashboard.today })}
      ${reviewOpen ? `<div class="actions">${action("确认记录", "accept-review", item.id, role, "primary")}</div>${reason}` : ""}
    </section>` : "";
  return `${back("messages", "返回消息")}${header(messageTitle(item), "", `<span class="status">${escapeText(inviteText[item.status] ?? phaseText[item.phase])}</span>`)}
    <div class="stack panel-narrow">
      <section class="card stack">
        ${facts(summary)}
        <p class="small muted">${supervision ? "监督者可以核对共享的每日阅读汇总，或指出有疑问的日期。" : "你只需确认约定去向。此处不收款，也不会显示逐日阅读。"} </p>
        ${inviteActions || (leave ? `<div class="actions">${leave}</div>` : "")}
      </section>
      ${visibleRecords}
    </div>`;
}

function account() {
  const enabled = readLocal("reminders", true);
  return `${header("我的")}
    <div class="stack panel-narrow">
      <section class="card stack"><h2>账号</h2>${facts([["昵称", state.user.displayName], ["用户名", `@${state.user.username}`]])}
        <div class="actions">${action("退出登录", "logout")}</div>
      </section>
      <section class="card stack"><h2>通知</h2>
        <label class="choice"><input type="checkbox" data-action="reminders" aria-label="在今日显示提醒"${enabled ? " checked" : ""}><span><strong>在「今日」显示提醒</strong><small>显示等待确认、到期与补记提示。消息仍可从「消息」查看。</small></span></label>
      </section>
      <section class="card stack-sm"><h2>数据与隐私</h2>
        <p class="muted">邀请按角色共享挑战信息。只有接受监督邀请并得到发起人确认的好友可查看每日阅读汇总。</p>
        <p class="muted">AI 说明只使用标准与固定核对结果；不会收到书名、书签、联系人、私密笔记或金额。</p>
      </section>
    </div>`;
}

function missingPage() {
  return `${header("这里没有内容")}<section class="card stack panel-narrow"><p class="muted">这个挑战或邀请可能已被移除，或无法用当前账号查看。</p><div class="actions">${link("返回今日", "today", "primary")}</div></section>`;
}

function render(focus = false) {
  const [page, id, detail, returnTo] = route();
  if (!state.ready) {
    root.innerHTML = `<main id="main" class="boot"><div class="stack-sm" role="status">${state.startupError ? `<p>${escapeText(state.startupError)}</p>${action("重新加载", "retry", "", "", "primary")}` : "<p>正在打开翻页…</p>"}</div></main>`;
    return;
  }
  if (!state.user) {
    root.innerHTML = auth(page === "register");
  } else {
    let body;
    let tab = "today";
    const item = challenge(id);
    if (page === "challenges") { body = challenges(); tab = "challenges"; }
    else if (page === "challenge") { body = item ? challengeView(item) : missingPage(); tab = "challenges"; }
    else if (page === "review") { body = item ? reviewView(item) : missingPage(); tab = "challenges"; }
    else if (page === "reading") { body = item ? readingView(item, detail, returnTo) : missingPage(); tab = returnTo ? "challenges" : "today"; }
    else if (page === "messages") { body = messages(); tab = "messages"; }
    else if (page === "message") {
      const selectedMessage = message(id, detail);
      body = selectedMessage ? messageView(selectedMessage) : missingPage();
      tab = "messages";
    } else if (page === "account") { body = account(); tab = "account"; }
    else if (page === "new" || page === "edit" || page === "again") {
      body = page === "new" || item ? draftView(page, item) : missingPage();
      tab = "challenges";
    } else { body = today(); }
    root.innerHTML = shell(body, tab);
  }
  if (focus) root.querySelector("h1")?.focus({ preventScroll: true });
}

let toastTimer;
function announce(text, error = false) {
  notice.textContent = text;
  notice.classList.toggle("error", error);
  notice.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notice.hidden = true; }, error ? 9000 : 4000);
}

function ask(title, description, verb, destructive = false) {
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = description;
  const button = dialog.querySelector("#confirm-button");
  button.textContent = verb;
  button.classList.toggle("danger", destructive);
  button.classList.toggle("primary", !destructive);
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "proceed"), { once: true });
    dialog.showModal();
  });
}

async function initialize() {
  state.ready = false;
  state.startupError = "";
  render();
  try {
    const { user } = await request("me");
    if (user) await sync();
    state.user = user;
    state.ready = true;
  } catch (error) {
    state.startupError = error.message;
  }
  render(true);
}

async function operate(target, work) {
  if (state.busy) return;
  state.busy = true;
  if (target) target.disabled = true;
  const errorField = target?.closest("form")?.querySelector(".form-error");
  if (errorField) errorField.textContent = "";
  try {
    await work();
  } catch (error) {
    if (error.status === 401 && state.user) {
      state.user = null;
      state.dashboard = null;
      state.explanations.clear();
      state.draft = null;
      go("login");
      announce("登录已失效。重新登录后仍可找回草稿。", true);
    } else if (errorField && errorField.isConnected) {
      errorField.textContent = error.message;
    } else {
      announce(error.message, true);
    }
  } finally {
    state.busy = false;
    if (target?.isConnected) target.disabled = false;
  }
}

async function command(type, fields) {
  state.dashboard = await request("command", { type, ...fields });
  state.lastSync = Date.now();
}

function collectDraft(form) {
  const draft = state.draft;
  const fields = Object.fromEntries(new FormData(form));
  const { rules, step } = draft;
  if (step === 0) {
    for (const name of ["book", "startDate", "timeZone"]) rules[name] = fields[name]?.trim() ?? "";
    for (const name of ["durationDays", "targetDays", "minutesPerDay"]) rules[name] = Number(fields[name]);
  } else if (step === 1) {
    rules.supervisor = fields.supervisor;
    rules.supervisorUsername = fields.supervisor === "friend" ? (fields.supervisorUsername ?? "").trim() : "";
  } else if (step === 2) {
    draft.destinationChoice = fields.destinationChoice;
    rules.recipientUsername = fields.destinationChoice === "friend" ? (fields.recipientUsername ?? "").trim() : "";
    rules.amountCents = fields.destinationChoice === "friend" ? Math.round(Number(fields.money) * 100) : 0;
  }
  storeDraft();
}

function clearFriendFieldError(control) {
  if (!state.draftFieldError) return;
  state.draftFieldError = null;
  if (!control) return;
  control.removeAttribute("aria-invalid");
  const described = (control.getAttribute("aria-describedby") || "")
    .split(/\s+/).filter((name) => name && name !== "supervisor-error").join(" ");
  if (described) control.setAttribute("aria-describedby", described);
  else control.removeAttribute("aria-describedby");
  control.form?.querySelector("#supervisor-error")?.remove();
}

function validateDraft(draft) {
  const { rules, step } = draft;
  if (step === 0 && !rules.book.trim()) throw new Error("请填写书名。");
  if (step === 0 && rules.targetDays > rules.durationDays) throw new Error("达标天数不能超过挑战周期。");
  if (step === 1 && rules.supervisorUsername === state.user.username) throw new Error("监督者需要使用另一个账号。");
  if (step === 2 && rules.recipientUsername === state.user.username) throw new Error("收款好友需要使用另一个账号。");
  if (step === 2 && rules.recipientUsername && rules.recipientUsername === rules.supervisorUsername) {
    throw new Error("监督好友与收款好友不能是同一人。");
  }
}

root.addEventListener("change", (event) => {
  const control = event.target;
  if (control.dataset.action === "reminders") {
    writeLocal("reminders", control.checked);
    announce("提醒偏好已保存。");
    return;
  }
  if (control.matches('input[type="radio"]')) {
    const follow = control.form?.querySelector(`[data-follow="${control.name}"]`);
    if (follow) {
      const dependent = control.value === "friend";
      follow.hidden = !dependent;
      follow.querySelectorAll("input").forEach((field) => {
        field.disabled = !dependent;
        field.required = dependent;
      });
    }
  }
  if (control.form?.dataset.form === "draft" && control.name === "supervisor") {
    clearFriendFieldError(control.form.querySelector('[name="supervisorUsername"]'));
  }
  if (control.form?.dataset.form === "draft") collectDraft(control.form);
});

root.addEventListener("input", (event) => {
  const control = event.target;
  const form = control.form;
  if (!form) return;
  if (form.dataset.form === "draft" && !control.matches('input[type="radio"]')) collectDraft(form);
  if (form.dataset.form === "draft" && control.name === "supervisorUsername") clearFriendFieldError(control);
  if (form.dataset.form === "reading") {
    if (control.name === "position") writeLocal(`bookmark:${form.dataset.id}`, control.value);
    if (control.name === "minutes") writeLocal(`minutes:${form.dataset.id}:${form.dataset.date}`, control.value);
  }
});

root.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  const mode = form.dataset.form;
  const fields = Object.fromEntries(new FormData(form));
  void operate(event.submitter ?? form.querySelector("button[type=submit]"), async () => {
    if (mode === "login" || mode === "register") {
      const { user } = await request(mode, fields);
      await sync();
      state.user = user;
      go("today");
    } else if (mode === "draft") {
      collectDraft(form);
      const draft = state.draft;
      validateDraft(draft);
      if (draft.step < 3) {
        state.draftFieldError = null;
        draft.step += 1;
        storeDraft();
        render(true);
        return;
      }
      const previousIds = new Set(state.dashboard.challenges.map((item) => String(item.id)));
      const edit = draft.mode === "edit";
      try {
        await command(edit ? "revise" : "create", edit
          ? { id: draft.id, version: draft.version, rules: draft.rules } : { rules: draft.rules });
      } catch (error) {
        if (error.code === "invalid_friend" && !edit && draft.rules.supervisorUsername) {
          draft.step = 1;
          state.draftFieldError = {
            key: draft.key,
            message: `@${draft.rules.supervisorUsername} 还没有注册。请让对方先注册，再回来填用户名。`,
          };
          storeDraft();
          render(true);
          return;
        }
        throw error;
      }
      state.draftFieldError = null;
      writeLocal(draft.key, null);
      state.draft = null;
      const id = edit ? draft.id : state.dashboard.challenges.find((item) => !previousIds.has(String(item.id)))?.id;
      go(id === undefined ? "challenges" : `challenge/${idPart(id)}`);
      announce(edit ? "挑战规则已保存。" : "挑战已创建。");
    } else if (mode === "reading") {
      const id = form.dataset.id;
      const date = form.dataset.date;
      const allowed = form.dataset.allowed === "1";
      const position = (fields.position ?? "").trim();
      const rawMinutes = String(fields.minutes ?? "").trim();
      const hasMinutes = allowed && rawMinutes !== "";
      const errorField = form.querySelector(".form-error");
      if (!position && !hasMinutes) {
        if (errorField) errorField.textContent = "请填写阅读位置或累计分钟。";
        return;
      }
      let savedPosition = false;
      let savedMinutes = false;
      let minutes = 0;
      try {
        if (position) {
          const current = challenge(id);
          await command("bookmark", { id: current.id, position });
          savedPosition = true;
          writeLocal(`bookmark:${id}`, null);
        }
        if (hasMinutes) {
          minutes = Number(rawMinutes);
          const current = challenge(id);
          await command("record", {
            id: current.id, version: current.version, date,
            minutes, recordRevision: current.recordRevision,
          });
          savedMinutes = true;
          writeLocal(`minutes:${id}:${date}`, null);
        }
      } catch (error) {
        const partial = savedPosition
          ? "页码已保存，分钟未保存。"
          : savedMinutes ? "页码未保存，分钟已保存。" : "页码未保存，分钟未保存。";
        render();
        const retryError = root.querySelector('[data-form="reading"] .form-error');
        if (retryError) retryError.textContent = `${partial}${error.message ? `（${error.message}）` : ""}`;
        announce(partial, true);
        return;
      }
      const when = date === challenge(id)?.today ? "今天" : dayLabel(date);
      const message = savedPosition && savedMinutes
        ? `已保存到${position} · ${when} ${minutes} 分钟`
        : savedPosition ? "已保存阅读位置" : `已保存${when} ${minutes} 分钟`;
      go(form.dataset.return || "today");
      announce(message);
    } else if (mode === "dispute") {
      const item = message(form.dataset.id, "supervisor");
      await command("dispute-review", { id: item.id, version: item.version, recordRevision: item.recordRevision, date: fields.date, note: fields.note.trim() });
      render(true);
      announce("已提出异议，发起人可以查看。");
    }
  });
});

const confirmations = {
  "start": ["开始挑战", "请核对挑战规则，以及所选好友的身份与确认状态。", "确认开始", false],
  "cancel-draft": ["取消草稿", "草稿和未处理的好友邀请将移除。", "取消草稿", true],
  "end-early": ["提前结束", "挑战将标记为已提前结束。阅读记录与原约定会保留。", "提前结束", true],
  "confirm-result": ["确认本轮结果", "确认后，将保存这轮的阅读结果与核对依据。", "确认结果", false],
  "switch-ai": ["改用平台 AI", "AI 按你的阅读记录和固定规则核对。好友将无法查看新增记录。原目标和资金去向仍保留。", "确认切换", false],
  "close-destination": ["将去向标记为未解决", "保留原约定对象和阅读结果。", "标记未解决", false],
  "leave-role": ["退出邀请角色", "退出后，发起人将看到状态变化。", "确认退出", true],
};
const commandLabels = {
  start: "挑战已确认开始。", "cancel-draft": "草稿已取消。", "end-early": "挑战已提前结束。",
  "confirm-result": "本轮结果已确认。", "switch-ai": "已切换至平台 AI 核对。",
  "close-destination": "去向已标记为未解决。", "leave-role": "已退出。",
  "accept-invite": "已接受邀请。", "decline-invite": "已拒绝邀请。",
  "request-review": "已发送好友核验。", "accept-review": "已确认阅读记录。",
};

root.addEventListener("click", (event) => {
  const trigger = event.target.closest("button[data-action]");
  if (!trigger) return;
  const type = trigger.dataset.action;
  if (type === "retry") { void initialize(); return; }
  if (type === "draft-back") {
    collectDraft(trigger.form);
    state.draft.step -= 1;
    storeDraft();
    render(true);
    return;
  }
  void operate(trigger, async () => {
    if (type === "logout") {
      await request("logout", {});
      state.user = null;
      state.dashboard = null;
      state.draft = null;
      state.explanations.clear();
      go("login");
      return;
    }
    if (type === "refresh") {
      await sync();
      render(true);
      announce("已刷新消息。");
      return;
    }
    const { id, role } = trigger.dataset;
    const item = role ? message(id, role) : challenge(id);
    if (!item) throw new Error("这项挑战已经更新，请刷新页面。");
    if (type === "explain") {
      const explanation = await request("ai", { id: item.id });
      state.explanations.set(String(item.id), explanation);
      render();
      root.querySelector('[data-action="explain"]')?.focus();
      announce(explanation.source === "ai" ? "AI 说明已更新。" : "已显示规则摘要。");
      return;
    }
    const confirmation = confirmations[type];
    if (confirmation && !await ask(...confirmation)) return;
    const fields = { id: item.id, version: item.version };
    if (role) fields.role = role;
    if (["confirm-result", "accept-review", "request-review"].includes(type)) fields.recordRevision = item.recordRevision;
    await command(type, fields);
    if (type === "request-review") writeLocal(`review:${item.id}:revision`, item.recordRevision);
    if (type === "cancel-draft") go("challenges");
    else if (type === "confirm-result") go(`challenge/${idPart(item.id)}`);
    else render(true);
    announce(commandLabels[type]);
  });
});

function refreshAfterNavigation() {
  if (!state.user || state.busy || Date.now() - state.lastSync < 4000) return;
  const [page] = route();
  if (!["today", "", "challenges", "messages", "account", "challenge", "review"].includes(page)) return;
  const initial = location.hash;
  const previousSync = state.lastSync;
  void request("dashboard").then((dashboard) => {
    if (state.lastSync !== previousSync || state.busy || !state.user) return;
    state.dashboard = dashboard;
    state.lastSync = Date.now();
    if (location.hash === initial && !dialog.open) {
      const focus = document.activeElement;
      if (!focus || focus === document.body || focus.matches("#main h1")) render(true);
    }
  }).catch(() => {
    // Explicit actions show errors without replacing an already usable view.
  });
}

window.addEventListener("hashchange", () => {
  if (location.hash === "#main") return;
  render(true);
  window.scrollTo(0, 0);
  refreshAfterNavigation();
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshAfterNavigation(); });
document.querySelector(".skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  root.querySelector("#main")?.focus();
});
void initialize();
