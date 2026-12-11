"""Perf guard (2026-12-11): what the owner asked to watch instead of size.
Logged out, real pages, one fresh profile per run, a visible window (run under xvfb-run -s "-screen 0 1600x1000x24"
so frames are produced; a 640x480 screen leaves the window occluded and rAF at 1 Hz).
  python3 scripts/speed/perf-guard.py <extension dir> video|home <runs> <out.json>
Per run: extension main-thread script time from a CPU profile (extNoGateMs leaves out nav-gate.js, whose pass-through
wrapper is charged with B站's own native fetch/XHR time), long tasks and TBT in 0-12 s, CLS (no recent input),
bar hover / press (worst Event Timing duration, 0 = under 16 ms), AI mode open (pointerdown -> sheet shown -> next
frame; cold = first open, warm = second). Medians go to the summary. Compare builds with the same n back to back.
"""

import os, sys, json, time, tempfile, statistics
from playwright.sync_api import sync_playwright
ext, kind, n, outp = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
VIDEO='https://www.bilibili.com/zh-Hans/video/BV16KCLziEQr/' if os.environ.get('PERF_COOKIES') else 'https://www.bilibili.com/video/BV16KCLziEQr'  # the settled address: no redirect hops
INIT = """(()=>{const P=window.__perf={lt:[],cls:0,shifts:0,ev:[]};
try{new PerformanceObserver(l=>{for(const e of l.getEntries())P.lt.push([e.startTime,e.duration])}).observe({type:'longtask',buffered:true})}catch(e){}
try{new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput){P.cls+=e.value;P.shifts++}}).observe({type:'layout-shift',buffered:true})}catch(e){}
try{new PerformanceObserver(l=>{for(const e of l.getEntries())P.ev.push([e.name,e.duration,e.processingEnd-e.processingStart,e.startTime])}).observe({type:'event',durationThreshold:16,buffered:true})}catch(e){}
})()"""
def ready(page, cond, t=40):
    t0=time.time()
    while time.time()-t0<t:
        try:
            if page.evaluate(cond): return True
        except Exception: pass
        page.wait_for_timeout(500)
    return False
PAGE=[None]
def ev(js):
    for k in range(20):  # a first visit reloads the video page twice (4-9 s in each): the context goes away under us
        try: return PAGE[0].evaluate(js)
        except Exception as e:
            if k==19: raise
            PAGE[0].wait_for_timeout(1000)
def ext_time(profile):
    nodes={x['id']:x for x in profile['nodes']}
    dt={}
    samples=profile.get('samples',[]); deltas=profile.get('timeDeltas',[])
    for sid,d in zip(samples,deltas):
        dt[sid]=dt.get(sid,0)+min(d,1000)
    ext=0; total=0; byfile={}
    for sid,us in dt.items():
        nd=nodes[sid]; url=nd['callFrame'].get('url','')
        fn=nd['callFrame'].get('functionName','')
        if fn in ('(idle)','(program)','(garbage collector)','(root)'): continue
        total+=us
        if url.startswith('chrome-extension://'):
            ext+=us; f=url.split('/',3)[-1]; byfile[f]=byfile.get(f,0)+us
    return ext/1000, total/1000, (ext-byfile.get('src/nav-gate.js',0))/1000, sorted(((k,round(v/1000,1)) for k,v in byfile.items()),key=lambda x:-x[1])[:6]
def evmax(evs, names):
    v=[e[1] for e in evs if e[0] in names]
    return max(v) if v else 0
res=[]
with sync_playwright() as p:
    for i in range(n):
        ctx=p.chromium.launch_persistent_context(tempfile.mkdtemp(),channel='chromium',headless=False,args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}','--autoplay-policy=no-user-gesture-required','--mute-audio','--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-gpu-vsync','--disable-frame-rate-limit'],viewport={'width':1440,'height':900},locale='zh-CN')
        sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        sw.evaluate("()=>chrome.storage.sync.set({homeModeChosen:true,studioNoticeSeen:true})")
        page=ctx.pages[0]; PAGE[0]=page
        # PERF_COOKIES=<json from ctx.cookies() of a page that has been visited once>: a visitor's cookies skip the first-visit reload chain, so playback starts in one document
        if os.environ.get('PERF_COOKIES'): ctx.add_cookies(json.load(open(os.environ['PERF_COOKIES'])))
        page.add_init_script(INIT)
        page.goto('https://www.bilibili.com/robots.txt',wait_until='domcontentloaded',timeout=60000)
        cdp=ctx.new_cdp_session(page)
        cdp.send('Profiler.enable'); cdp.send('Profiler.setSamplingInterval',{'interval':250}); cdp.send('Profiler.start')
        url=VIDEO if kind=='video' else 'https://www.bilibili.com/'
        page.goto(url,wait_until='domcontentloaded',timeout=60000)
        page.wait_for_timeout(12000)
        prof=cdp.send('Profiler.stop')['profile']
        ext_ms,js_ms,ext_ng,top=ext_time(prof)
        P=ev("window.__perf")
        lt=[d for s,d in P['lt'] if s<12000]
        r={'run':i,'extScriptMs':round(ext_ms,1),'extNoGateMs':round(ext_ng,1),'played':ev("Math.round((document.querySelector('video')||{}).currentTime||0)"),'allScriptMs':round(js_ms,1),'longTasks':len(lt),'longTaskMs':round(sum(lt)),'tbt':round(sum(max(0,d-50) for d in lt)),'cls':round(P['cls'],4),'top':top}
        try:
            page.add_style_tag(content='.bili-mini-mask{display:none!important}')
        except Exception: pass
        ev("window.__perf.ev=[]")
        if kind=='video' and ready(page,"!!document.querySelector('.bpx-player-progress-wrap')",25):
            page.mouse.move(700,350); page.wait_for_timeout(600)
            b=ev("(()=>{const r=document.querySelector('.bpx-player-progress-wrap').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()")
            y=b[1]+b[3]/2
            page.mouse.move(b[0]+b[2]*.3,y,steps=4); page.wait_for_timeout(500)
            for f in (.35,.4,.45,.5): page.mouse.move(b[0]+b[2]*f,y,steps=3); page.wait_for_timeout(120)
            page.mouse.down(); page.wait_for_timeout(80); page.mouse.up(); page.wait_for_timeout(800)
            evs=ev("window.__perf.ev")
            r['barHoverMs']=evmax(evs,('pointerover','pointerenter','mouseover','pointermove','mousemove'))
            r['barPressMs']=evmax(evs,('pointerdown','mousedown','pointerup','mouseup','click'))
        # AI mode open (only if the capsule has the AI button)
        has=ev("(()=>{const h=document.getElementById('btr-quick-slot');const b=h&&h.shadowRoot&&h.shadowRoot.querySelector('.ai');if(!b)return null;const r=b.getBoundingClientRect();return r.width?[r.left+r.width/2,r.top+r.height/2]:null})()")
        r['frameMs']=round(ev("new Promise(res=>{const t=performance.now();requestAnimationFrame(()=>setTimeout(()=>res(performance.now()-t)))})"),1)
        if has:
            for k in ('aiOpenColdMs','aiOpenWarmMs'):
                ev("""(()=>{window.__aiT=null;let t0=0;addEventListener('pointerdown',e=>{t0=performance.now();const mo=new MutationObserver(()=>{const h=document.getElementById('btr-ai-mode');if(h&&!h.hidden){mo.disconnect();window.__aiM=performance.now()-t0;requestAnimationFrame(()=>setTimeout(()=>{window.__aiT=performance.now()-t0}))}});mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']})},{once:true,capture:true})})()""")
                ev("window.__perf.ev=[]")
                page.mouse.move(has[0],has[1]); page.wait_for_timeout(250); page.mouse.down(); page.mouse.up()
                page.wait_for_timeout(1200)
                r[k]=round(ev("window.__aiT")or -1,1); r[k+'_dom']=round(ev("window.__aiM||-1"),1)
                r[k.replace('Ms','EvMs')]=evmax(ev("window.__perf.ev"),('pointerdown','pointerup','click'))
                page.keyboard.press('Escape'); page.mouse.move(700,700); page.wait_for_timeout(600)
        res.append(r); print(json.dumps(r,ensure_ascii=False),flush=True)
        ctx.close()
def med(k):
    v=[r[k] for r in res if k in r and r[k] is not None and r[k]!=-1]
    return round(statistics.median(v),2) if v else None
keys=['extNoGateMs','played','extScriptMs','allScriptMs','longTasks','longTaskMs','tbt','cls','barHoverMs','barPressMs','aiOpenColdMs','aiOpenWarmMs','aiOpenColdEvMs','aiOpenWarmEvMs']
summ={k:med(k) for k in keys if med(k) is not None}
json.dump({'runs':res,'median':summ},open(outp,'w'),ensure_ascii=False,indent=1)
print('MEDIAN',json.dumps(summ))
