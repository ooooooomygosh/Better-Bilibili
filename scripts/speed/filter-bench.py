"""Offline browser CPU benchmark for the homepage's rule engine.

Use an isolated Playwright Chromium and the current checkout. P50 / P95 are
across alternating, warmed runs. One match unit is a 36-card batch, one
import unit merges the entire stated dictionary. These are not page times.
"""

import argparse
import json
import math
from pathlib import Path
import statistics
import subprocess
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SOURCE = "extension/src/filter-core.js"

SETUP = r"""
() => {
  const seq = (n, fn) => Array.from({length:n}, (_, i) => fn(i));
  const stems = '新番 手办 预告 预售 手机 体育 开箱 摄影 随拍 美食 线下 专栏 演唱会 生放送 赛事 测评 排位 访谈 电脑 出行 模型 国创 新游 投稿 器材 速通 片段 更新 低价 赛事 热门 情报 抽奖 发布会 动画 自制 剪辑 后期 高光 吐槽 全集 限时 促销 原创'.split(' ');
  const suffix = '教学 制作 活动 推荐 精选 盘点 开场 快报 直播 复盘 剧透 体验 福利 指南 展示'.split(' ');
  const words = seq(500,i=>stems[i%stems.length] + suffix[Math.floor(i/stems.length)] + (i%stems.length===29 ? '集锦':''));
  const up = seq(192,i=>'uid:'+(10200+i)+':创作频道'+i);
  const dictionary = {filterKeywords:words.slice(0,288),filterUps:up};
  const titles = ['在海边拍下日出的那一刻，等待了整整六小时', '十分钟和你一起认识这座城市的老街坊',
    '【制作日记】从画分镜到剧场版上映的一年', '我们搭了一台小巧的工作站，能带得动四路 4K 剪辑吗？',
    '朋友的手艺到底怎样？跟我回家试吃吧', '在冬天来临之前，一起再爬一次山',
    '如果你也想做一台无刷小车｜硬件篇', '那些年的经典配乐，电吉他 Cover',
    '从一杯手冲说起，风味有什么不同', '雨中的老校区 | 4K ULTRA HD'];
  const cards = seq(36 * 24,i=>({title:titles[i%titles.length] + ' ' + (i%8 ? i+1 : words[(i*79)%500]),
    mid:10100+i%400,author:'影像工作室'+(i%43),seconds:20 + (i*211)%3000,viewCount:10+i*200,
    pubdate:1700000000+i,tags:['记录','旅途'],bvid:'BV'+String(i).padStart(10,'0')}));
  const configs = {
    empty: {},
    commonPrefix: {filterKeywords:seq(500,i=>'在海边拍下日出'+String(i).padStart(3,'0'))},
    mixedRegex: {filterKeywords:seq(300,i=>i%10?'在海边拍下日出'+i:'/第'+i+'集/')},

    duration: {filterDurationMin:60, filterDurationMax:2400},
    small: {filterKeywords:['开箱','教学','日记','/第\\d+集/','抽奖','开服'],filterUps:['uid:10172']},
    large: {filterKeywords:words,filterAllowKeywords:['番外','/第\\d+期/']},
    mixed: {filterKeywords:words.slice(0,160),filterUps:up,filterViewsMin:1000, filterTags:['活动'],filterAllowUps:['uid:10110']},
  };
  const actions = {
    merge480: f=>() => f.importData({filterKeywords:['开服','抽奖'],filterUps:['uid:10223']},dictionary),
    compile500: f=>() => f.compile(configs.large),
  };
  window.results = {};
  window.check = (a,b) => {
    const same = (x,y) => {if(JSON.stringify(x)!==JSON.stringify(y)) throw Error('Reference mismatch');};
    const settings = actions.merge480(a)();
    same(settings,actions.merge480(b)());
    for(const [key,s] of Object.entries(configs)){
      const left=a.compile(s),right=b.compile(s);
      if(key==='large' && left.size!==500) throw Error('unexpected rule count '+left.size);
      same(left,right);
      for (const c of cards){same(left.match(c),right.match(c));same(left.allows(c),right.allows(c));}
      actions[key] = f=>{
        const m=f.compile(s);
        return () => {
          let n=0;
          for(const c of cards) {
            const hit=m.match(c);
            if(hit) n+=hit.value.toString().length;
          }
          return n;
        };
      };
    }
    return Object.keys(actions);
  };
  window.measure = (name,rounds,millis)=>{
    const batch = name in configs ? cards.length/36 : 1;
    const fn = window.filters.map(f=>actions[name](f));
    const run = (k,count)=>{
      const test=fn[k];
      let sum=0;
      const start = performance.now();
      for(let i=0;i<count;i++){
        const result=test();
        sum += typeof result === 'number' ? result : result.added ?? result.size;
      }
      const dt=performance.now()-start;
      if(!Number.isFinite(sum)) throw Error('Invalid result');
      return [dt,sum];
    };
    const counts=fn.map((_,k)=>{
      let n=1;
      for(let i=0;i<10;i++){
        const [dt]=run(k,n);
        if(dt>millis*.55) break;
        n*=dt<.1 ? 8 : Math.min(8,Math.ceil(millis/dt));
      }
      return n;
    });
    const data=fn.map(()=>[]);
    const passes=fn.map(()=>[]);
    for(let i=0;i<rounds+3;i++){
      for(const k of (i%2 ? [0,1] : [1,0])){
        const [dt,sum] = run(k,counts[k]);
        if(i>=3) {
          data[k].push(dt/counts[k]/batch);
          passes[k].push(sum/counts[k]);
        }
      }
    }
    if(JSON.stringify(passes[0])!==JSON.stringify(passes[1])) throw Error('Run mismatch '+name);
    return {data,counts,units:batch};
  };
}
"""


def run(page, old, now, args):
    page.evaluate("window.filters=[]")
    for source in (old, now):
        page.add_script_tag(content=source)
        page.evaluate("window.filters.push(window.__BTR_FILTER_CORE__)")
    page.evaluate(SETUP)
    keys = page.evaluate("window.check(...window.filters)")
    report = {}
    print("Milliseconds per 36 cards or per whole import / compile, p50 and p95")
    for key in keys:
        samples = page.evaluate(
            "([key,n,t])=>window.measure(key,n,t)", [key, args.rounds, args.ms]
        )
        stats = [
            (statistics.median(a), sorted(a)[math.ceil(len(a) * 0.95) - 1])
            for a in samples["data"]
        ]
        before, after = stats
        print(
            f"{key:14} {before[0]:9.6f} {before[1]:9.6f}  ->  {after[0]:9.6f} {after[1]:9.6f}  {before[0] / after[0]:6.2f}x",
            flush=True,
        )
        report[key] = {**samples, "ms": stats}
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="v3.2.0")
    parser.add_argument("--now", type=Path, default=ROOT / SOURCE)
    parser.add_argument("--rounds", type=int, default=21)
    parser.add_argument("--ms", type=int, default=14)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.rounds < 3 or args.ms < 3:
        parser.error("Choose at least three rounds and 3 ms.")
    old = subprocess.check_output(
        ["git", "show", f"{args.base}:{SOURCE}"], cwd=ROOT, text=True
    )
    now = args.now.read_text()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chromium", headless=True)
        ctx = browser.new_context(offline=True)
        print("Chromium", browser.version)
        result = run(ctx.new_page(), old, now, args)
        if args.out:
            args.out.write_text(
                json.dumps(
                    {"chromium": browser.version, "base": args.base, "samples": result}
                )
            )
        ctx.close()
        browser.close()


if __name__ == "__main__":
    main()
