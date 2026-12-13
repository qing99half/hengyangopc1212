# -*- coding: utf-8 -*-
"""M5 AI 测试：对本地 4194 服务发真实 HTTP 请求，走查三个验收任务中今天可触发的部分。"""
import json, urllib.request, urllib.error, http.cookiejar, datetime, sys

BASE = "http://127.0.0.1:4194"
TODAY = datetime.date.today().isoformat()
results = []

def make_opener():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

def call(opener, method, path, body=None, label=""):
    data = json.dumps(body).encode('utf-8') if body is not None else None
    headers = {'Origin': BASE}
    if data is not None:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        resp = opener.open(req, timeout=10)
        raw = resp.read().decode('utf-8')
        status = resp.status
    except urllib.error.HTTPError as e:
        raw = e.read().decode('utf-8')
        status = e.code
    try:
        parsed = json.loads(raw)
    except Exception:
        parsed = raw[:120]
    results.append((label, status, parsed))
    print(f"[{label}] {method} {path} -> {status}")
    return status, parsed

def brief(obj, keys):
    return {k: obj.get(k) for k in keys if isinstance(obj, dict) and k in obj}

# ---- 0. 服务健康 ----
op = make_opener()
call(op, 'GET', '/api/me', label='健康检查')

# ---- 1. 先注册 3 个账号：好友先注册，再建挑战 ----
accounts = [('super05', '小林'), ('payee05', '阿敏'), ('owner05', '小赵')]
for name, nick in accounts:
    call(make_opener(), 'POST', '/api/register',
         {'username': name, 'password': 'reading123', 'displayName': nick},
         label=f'注册 {name}({nick})')

# ---- 2. 任务1：AI 监督 + 不设资金，创建 -> 开始 -> 书签 -> 分钟 6/10/12 ----
owner = make_opener()
call(owner, 'POST', '/api/login', {'username': 'owner05', 'password': 'reading123'}, label='登录 owner05')
_, dash = call(owner, 'GET', '/api/dashboard', label='owner 初始面板')

rules_ai = {
    'book': '《活着》', 'startDate': TODAY, 'timeZone': 'Asia/Shanghai',
    'durationDays': 7, 'targetDays': 5, 'minutesPerDay': 10,
    'supervisor': 'ai', 'supervisorUsername': '', 'recipientUsername': '', 'amountCents': 0,
}
_, dash = call(owner, 'POST', '/api/command', {'type': 'create', 'rules': rules_ai}, label='任务1-创建AI挑战')
ch = [c for c in dash['challenges'] if c['rules']['supervisor'] == 'ai'][0]
cid = ch['id']; print('  AI挑战 id=', cid, 'version=', ch['version'], 'recordRevision=', ch['recordRevision'])

_, dash = call(owner, 'POST', '/api/command', {'type': 'start', 'id': cid, 'version': ch['version']}, label='任务1-开始挑战')
ch = [c for c in dash['challenges'] if c['id'] == cid][0]

_, dash = call(owner, 'POST', '/api/command', {'type': 'bookmark', 'id': cid, 'position': '第24页'}, label='任务1-保存书签第24页')
ch = [c for c in dash['challenges'] if c['id'] == cid][0]
print('  保存后 bookmark =', ch.get('bookmark'))

# 退出重开：重新登录，再读面板，验证书签持久化
owner2 = make_opener()
call(owner2, 'POST', '/api/login', {'username': 'owner05', 'password': 'reading123'}, label='任务1-退出重开重新登录')
_, dash2 = call(owner2, 'GET', '/api/dashboard', label='任务1-重开后面板')
ch2 = [c for c in dash2['challenges'] if c['id'] == cid][0]
print('  重开后 bookmark =', ch2.get('bookmark'))

# 分钟 6 -> 10 -> 12，每次取最新的 version/recordRevision
for minutes in [6, 10, 12]:
    _, d = call(owner2, 'GET', '/api/dashboard', label=f'任务1-取 revision(改前{minutes})')
    cur = [c for c in d['challenges'] if c['id'] == cid][0]
    _, d = call(owner2, 'POST', '/api/command',
                {'type': 'record', 'id': cid, 'version': cur['version'],
                 'date': TODAY, 'minutes': minutes, 'recordRevision': cur['recordRevision']},
                label=f'任务1-记录今天{minutes}分钟')
    cur = [c for c in d['challenges'] if c['id'] == cid][0]
    print('  当前 records =', cur.get('records'), '| completed =', cur['assessment']['completed'])

# ---- 3. 任务2 好友路径：创建好友监督+资金挑战 -> 两位好友在消息接受 -> 发起人 start ----
_, dash = call(owner2, 'POST', '/api/command', {
    'type': 'create',
    'rules': {
        'book': '《置身事内》', 'startDate': TODAY, 'timeZone': 'Asia/Shanghai',
        'durationDays': 7, 'targetDays': 5, 'minutesPerDay': 10,
        'supervisor': 'friend', 'supervisorUsername': 'super05',
        'recipientUsername': 'payee05', 'amountCents': 2000,
    }}, label='任务2-创建好友监督+资金挑战')
friend_ch = [c for c in dash['challenges'] if c['rules']['supervisor'] == 'friend'][0]
fid = friend_ch['id']; print('  好友挑战 id=', fid)

for who in ['super05', 'payee05']:
    o = make_opener()
    call(o, 'POST', '/api/login', {'username': who, 'password': 'reading123'}, label=f'登录 {who}')
    _, d = call(o, 'GET', '/api/dashboard', label=f'{who}-消息面板')
    msgs = [m for m in d['messages'] if m['id'] == fid]
    print(f'  {who} 收到消息:', [(m['role'], m['status'], m['phase']) for m in msgs])
    for m in msgs:
        call(o, 'POST', '/api/command',
             {'type': 'accept-invite', 'id': fid, 'version': m['version'], 'role': m['role']},
             label=f'{who}-接受{m["role"]}邀请')

_, d = call(owner2, 'GET', '/api/dashboard', label='任务2-发起人核对邀请状态')
fch = [c for c in d['challenges'] if c['id'] == fid][0]
print('  邀请状态:', fch.get('invitations'), '| result:', fch.get('result'))
_, d = call(owner2, 'POST', '/api/command', {'type': 'start', 'id': fid, 'version': fch['version']}, label='任务2-身份核对后开始')
fch = [c for c in d['challenges'] if c['id'] == fid][0]
print('  开始后 phase:', fch.get('phase'), '| destination:', fch.get('destination'))

print('\n=== 关键结果汇总 ===')
for label, status, parsed in results:
    if isinstance(parsed, dict) and 'error' in parsed:
        print(f'ERR {label}: {parsed["error"]}')
