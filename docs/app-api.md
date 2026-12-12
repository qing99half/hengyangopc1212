# 翻页 · 本地软件接口约定

所有 API 使用 JSON。成功返回下列对象。失败返回 `{error: {code, message}}`。

| Route | Request | Response |
|---|---|---|
| GET /api/me | Session cookie | `{user: {username, displayName} | null}` |
| POST /api/register | `{username, displayName, password}` | `{user}` and session cookie |
| POST /api/login | `{username, password}` | `{user}` and session cookie |
| POST /api/logout | `{}` | `{ok:true}` |
| GET /api/dashboard | Session cookie | `{today, challenges, messages}` |
| POST /api/command | `{type, ...fields}` | Updated `{today, challenges, messages}` for the caller |
| POST /api/ai | `{id}`, challenge owner only | `{source:"ai" | "rules", text, revision}` |

Passwords have at least 8 characters. Username is 3–24 lower-case Latin letters, digits or underscores. Invitations go to existing accounts by username. Each account has its own Messages page; no role simulation or outbound messaging is involved.

## Dashboard shape

- `today`: `YYYY-MM-DD` in Asia/Shanghai for form defaults. Individual challenges return their own `today` for their saved time zone.
- `challenges[]`: owned challenges, most recent first. A challenge returns `{id, version, recordRevision, today, phase, rules, endDate, reviewThrough, records, bookmark, assessment, invitations, supervision, destination, result}`.
- `rules`: `{book, startDate, timeZone, durationDays, targetDays, minutesPerDay, supervisor:"ai"|"friend", supervisorUsername:"", recipientUsername:"", amountCents:0}`. Username fields are empty unless selected. Record dates are formatted as `YYYY-MM-DD`.
- `phase`: `draft | expired | scheduled | active | review | closed`. Result: `null | achieved | missed | unconfirmed | ended`.
- `records`: object mapping dates to integer accumulated minutes. `bookmark`: string or empty. `assessment`: `{completed, missing:[date], qualified:[date], suggestion:null|"achieved"|"missed"}`. A null suggestion means missing dates could change the outcome.
- `invitations`: `{supervisor:null|"pending"|"accepted"|"declined"|"withdrawn", recipient:null|"pending"|"accepted"|"declined"|"withdrawn"}`. `supervision`: `null` or `{status:"requested"|"approved"|"disputed", revision, day?, note?, requestedAt?}`. `destination`: `null | confirmed | attention | unresolved`.
- `messages[]`: `{id, version, recordRevision, owner, role:"supervisor"|"recipient", status, phase, book, startDate, endDate, rules, supervision, records?, assessment?, destination?, result?}`. Sender identity and role are clear. `rules` is filtered: no funds or recipient fields go to supervisor; no reading records, bookmarks, supervisor details or progress go to recipient. Records only visible to accepted supervisor after activation. Status follows invite state.

## Commands

| type | fields besides type |
|---|---|
| create | rules |
| revise | id, version, rules |
| start / cancel-draft | id, version |
| accept-invite / decline-invite / leave-role | id, version, role |
| bookmark | id, position |
| record | id, version, date, minutes, recordRevision |
| request-review / accept-review / confirm-result | id, version, recordRevision |
| dispute-review | id, version, recordRevision, date, note |
| switch-ai / end-early / close-destination | id, version |

`start` is an explicit owner confirmation even in the AI / no-funds case. Editing data on a record invalidates the prior review. The deadline is the full calendar day after the end of the challenge, in its saved time zone. Friends who have not responded within 6 hours of a review request may be replaced with platform review if the window is still open and no dispute is outstanding.

## Server/domain boundary

`createDomain(db, {now=()=>new Date(), userExists=username=>true})` exports `dashboard(username)` and `command(username, action)` synchronously. Commands either return the updated dashboard or throw an error with `status` and optional `code`. Server uses the caller's own dashboard to authorize the AI route and sends only the assessment codes and the minimum rule thresholds to the provider. The external model supplies explanation emphasis. The fixed rule result and text facts come from the app.
