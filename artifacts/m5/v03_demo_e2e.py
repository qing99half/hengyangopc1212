import subprocess, os, time, json, urllib.request, urllib.error, tempfile, signal

ROOT="C:/Users/lxy/Desktop/第05组/hengyangopc1212"
import random as _r
SUFFIX=str(_r.randint(10000,99999))
DB="C:/Users/lxy/Desktop/第05组/.reading-data/v03_e2e_%s.sqlite"%SUFFIX
PORT=4196
BASE=f"http://127.0.0.1:{PORT}"

def start(demo):
    env=os.environ.copy()
    env.update(READING_PORT=str(PORT), READING_DATABASE=DB, READING_AI_API_KEY='')
    env.pop('READING_DEMO_TODAY',None)
    if demo: env['READING_DEMO_TODAY']=demo
    p=subprocess.Popen(["node","app/server.mjs"],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen(BASE+'/',timeout=1); return p
        except Exception:
            if p.poll() is not None: raise RuntimeError('server exited: '+p.stdout.read())
            time.sleep(.1)
    raise RuntimeError('server not up')

def stop(p):
    p.terminate()
    try: p.wait(timeout=5)
    except Exception: p.kill()

# 简单客户端：手动维护 cookie
COOKIE={}
def call(method,path,body=None):
    data=json.dumps(body).encode() if body is not None else None
    req=urllib.request.Request(BASE+path,data=data,method=method,headers={'Origin':BASE,'Content-Type':'application/json'})
    if COOKIE.get('v'): req.add_header('Cookie',COOKIE['v'])
    try: r=urllib.request.urlopen(req,timeout=5)
    except urllib.error.HTTPError as e: r=e
    sc=r.headers.get('Set-Cookie')
    if sc: COOKIE['v']=sc.split(';')[0]
    return r.status, json.loads(r.read().decode())

def show(label,status,obj):
    err=obj.get('error')
    note=''
    if isinstance(obj,dict) and 'today' in obj: note=f" today={obj['today']}"
    ch=(obj.get('challenges') or [{}])[0] if isinstance(obj,dict) else {}
    if ch: note+=f" phase={ch.get('phase')} result={ch.get('result')} reviewThrough={ch.get('reviewThrough')}"
    if err: note=f" ERROR {err.get('code')}: {err.get('message')}"
    print(f"[{label}] {status}{note}")
    return obj

print('=== 阶段1：演示日期 2026-12-20 启动 ===')
p=start('2026-12-20')
show('注册发起人',*call('POST','/api/register',{'username':'v03_owner'+SUFFIX,'password':'reading123','displayName':'小赵'}))
d=show('今日(演示日)',*call('GET','/api/dashboard'))
assert d.get('today')=='2026-12-20', d.get('today')
rules={'book':'《置身事内》','startDate':'2026-12-20','timeZone':'Asia/Shanghai','durationDays':7,'targetDays':5,'minutesPerDay':10,'supervisor':'ai','supervisorUsername':'','recipientUsername':'','amountCents':0}
j=show('创建挑战',*call('POST','/api/command',{'type':'create','rules':rules}))
cid=j['challenges'][0]['id']
ch=j['challenges'][0]
show('开始挑战',*call('POST','/api/command',{'type':'start','id':cid,'version':ch['version']}))
d=call('GET','/api/dashboard')[1]; ch=[c for c in d['challenges'] if c['id']==cid][0]
show('记 12-20 = 12分钟',*call('POST','/api/command',{'type':'record','id':cid,'version':ch['version'],'date':'2026-12-20','minutes':12,'recordRevision':ch['recordRevision']}))
stop(p)

print('=== 阶段2：切到 2026-12-27（结束后一日/核对窗口）重启 ===')
p=start('2026-12-27')
d=show('今日(切日期后)',*call('GET','/api/dashboard'))
# 旧会话跨 8 天可能过期，重新登录
if 'error' in d:
    print('  旧会话失效（预期），重新登录')
    show('重新登录',*call('POST','/api/login',{'username':'v03_owner'+SUFFIX,'password':'reading123'}))
    d=show('今日(重登后)',*call('GET','/api/dashboard'))
assert d.get('today')=='2026-12-27'
ch=[c for c in d['challenges'] if c['id']==cid][0]
print(f'  挑战 phase={ch["phase"]} result={ch.get("result")} reviewThrough={ch.get("reviewThrough")}')
assert ch['phase']=='review', ch['phase']
assert ch.get('result') is None, '核对页 result 应为 null（待确认）'
print('  ✓ 核对页出现「结果待确认」（result=null）')

# 补记缺失日期为 0 分钟（确保不足 5 天 → 未达成）
for date in ['2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-25','2026-12-26']:
    d=call('GET','/api/dashboard')[1]
    ch=[c for c in d['challenges'] if c['id']==cid][0]
    s,o=call('POST','/api/command',{'type':'record','id':cid,'version':ch['version'],'date':date,'minutes':0,'recordRevision':ch['recordRevision']})
    if s!=200: print(f'  补记{date} 返回{s}:',o.get('error'))
print('补记完成（其余天填 0，仅 12-20 达标 1 天）')

d=call('GET','/api/dashboard')[1]; ch=[c for c in d['challenges'] if c['id']==cid][0]
show('发起人确认结果',*call('POST','/api/command',{'type':'confirm-result','id':cid,'version':ch['version'],'recordRevision':ch['recordRevision']}))
d=show('结果页',*call('GET','/api/dashboard'))
ch=[c for c in d['challenges'] if c['id']==cid][0]
print(f'  最终 result={ch.get("result")} phase={ch.get("phase")}')
assert ch.get('result')=='missed', ch.get('result')
print('  ✓ 结果页显示「未达成」')
stop(p)
print('=== 完整跨日流程通过 ===')
