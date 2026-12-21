/*
 * WebGL2 super-resolution layer for the universal player.
 *
 * EASU / RCAS are ported from AMD FidelityFX Super Resolution 1.0, via the WebGL port
 * web-fsr (https://github.com/Hajime-san/web-fsr), itself based on goingdigital's Shadertoy.
 *   Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
 *   Copyright (c) 2023 Hajime-san
 * The anime line pass follows Anime4K v0.9 (https://github.com/bloc97/Anime4K).
 *   Copyright (c) 2019 bloc97
 * Both are released under the MIT License:
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy
 *   of this software and associated documentation files (the "Software"), to deal
 *   in the Software without restriction, including without limitation the rights
 *   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 *   copies of the Software, and to permit persons to whom the Software is
 *   furnished to do so, subject to the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included in all
 *   copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 *   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 *   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 *   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 *   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 *   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 *   SOFTWARE.
 */
(function () {
  'use strict';
  if (globalThis.__BTR_VP_SR__) return;
  const core = globalThis.__BTR_VP_SR_CORE__;

  const MSG = {
    ok: '画面增强已开启。',
    tainted: '这个视频来自其他网站，浏览器不允许读取画面，超分不可用。已换成轻量锐化。',
    unsupported: '这个浏览器不支持 WebGL2，超分不可用。已换成轻量锐化。',
    lost: '显卡暂时中断，正在恢复超分。',
    fallback: '超分无法继续运行，已换成轻量锐化。'
  };
  const EASE = 'linear(0,0.079,0.236,0.403,0.551,0.671,0.764,0.833,0.883,0.919,0.945,0.962,0.974,0.983,0.988,0.992,0.995,0.997,0.998,0.998,1)';
  const FONT = '-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
  const CSS = `
.vp-sr-root{position:absolute;inset:0;overflow:hidden;pointer-events:none;contain:strict}
.vp-sr-canvas{position:absolute;left:0;top:0;display:block;pointer-events:none;filter:var(--vp-bright,none)}
.vp-sr-split{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;opacity:0;visibility:hidden;
  transform:translate3d(0,calc(8px * var(--travel,1)),0);
  transition:opacity var(--d-exit,160ms) var(--exit,ease-in),transform var(--d-exit,160ms) var(--exit,ease-in),visibility 0s linear var(--d-exit,160ms)}
.vp-sr-split.vp-sr-on{opacity:1;visibility:visible;transform:none;
  transition:opacity var(--d-fade,200ms) var(--fade,${EASE}),transform var(--d-soft,420ms) var(--soft,${EASE}),visibility 0s linear 0s}
.vp-sr-handle{position:absolute;left:0;top:0;bottom:0;width:0;will-change:transform}
.vp-sr-line{position:absolute;top:0;bottom:0;left:-1px;width:2px;background:#f4f3f0;box-shadow:0 0 0 .5px rgba(23,25,34,.36)}
.vp-sr-hit{position:absolute;top:0;bottom:0;left:-8px;width:16px;pointer-events:auto;cursor:ew-resize;touch-action:none}
.vp-sr-grip{position:absolute;top:50%;left:-14px;width:28px;height:28px;margin-top:-14px;box-sizing:border-box;
  border-radius:50%;background:#f4f3f0;border:1px solid rgba(23,25,34,.28);pointer-events:auto;cursor:ew-resize;touch-action:none}
.vp-sr-grip::before,.vp-sr-grip::after{content:"";position:absolute;top:8px;width:1px;height:10px;background:#171922;opacity:.62}
.vp-sr-grip::before{left:10px}.vp-sr-grip::after{left:15px}
/* 原画 / 超分: small ink chips, opaque enough to read over a white sky or a black night */
.vp-sr-tag{position:absolute;top:12px;padding:0 8px;height:22px;border-radius:6px;background:rgba(16,17,21,.84);color:#fff;
  box-shadow:0 0 0 .5px rgba(255,255,255,.22),0 1px 4px rgba(0,0,0,.35);
  font:500 12px/22px ${FONT};white-space:nowrap;letter-spacing:.02em;user-select:none;-webkit-user-select:none}
.vp-sr-tag-l{right:12px}.vp-sr-tag-r{left:12px}
@media (prefers-reduced-motion:reduce){
  .vp-sr-split,.vp-sr-split.vp-sr-on{transform:none;transition:opacity 120ms linear,visibility 0s linear 120ms}
  .vp-sr-split.vp-sr-on{transition:opacity 120ms linear,visibility 0s linear 0s}
}`;

  // ---------- shaders ----------
  const VS = `#version 300 es
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}`;

  // Every pass works in image space (y down, pixel centres at +0.5); only the canvas pass flips.
  const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
out vec4 o;
uniform vec2 uOut;uniform float uFlip;
uniform sampler2D uSrc;uniform vec4 uSrcRect;uniform vec2 uSrcSize;
uniform sampler2D uImg;
vec2 pix(){vec2 f=gl_FragCoord.xy;return vec2(f.x,mix(f.y,uOut.y-f.y,uFlip));}
float luma(vec3 c){return (c.r+c.r+c.g+c.g+c.g+c.b)/6.0;}
vec3 plain(vec2 p){return texture(uSrc,(uSrcRect.xy+p/uOut*uSrcRect.zw)/uSrcSize).rgb;}
vec4 ld(ivec2 q){return texelFetch(uImg,clamp(q,ivec2(0),ivec2(uOut)-1),0);}
`;

  // FSR1 EASU without textureGather (absent in WebGL2); 12 taps, Lanczos-2 approximation.
  const EASU = `
uniform vec4 uCon0,uCon1,uCon2,uCon3;
vec3 cf(vec2 p){return texture(uSrc,p).rgb;}
void tapF(inout vec3 aC,inout float aW,vec2 off,vec2 dir,vec2 len,float lob,float clp,vec3 c){
  vec2 v=vec2(dot(off,dir),dot(off,vec2(-dir.y,dir.x)));v*=len;
  float d2=min(dot(v,v),clp);
  float wB=.4*d2-1.;float wA=lob*d2-1.;wB*=wB;wA*=wA;wB=1.5625*wB-.5625;
  float w=wB*wA;aC+=c*w;aW+=w;}
void setF(inout vec2 dir,inout float len,float w,float lA,float lB,float lC,float lD,float lE){
  float lenX=max(abs(lD-lC),abs(lC-lB));float dirX=lD-lB;dir.x+=dirX*w;
  lenX=clamp(abs(dirX)/max(lenX,1e-6),0.,1.);lenX*=lenX;len+=lenX*w;
  float lenY=max(abs(lE-lC),abs(lC-lA));float dirY=lE-lA;dir.y+=dirY*w;
  lenY=clamp(abs(dirY)/max(lenY,1e-6),0.,1.);lenY*=lenY;len+=lenY*w;}
float L2(vec3 c){return c.g+.5*(c.r+c.b);}
vec3 easu(vec2 ip){
  vec2 pp=ip*uCon0.xy+uCon0.zw;vec2 fp=floor(pp);pp-=fp;
  vec2 p0=fp*uCon1.xy+uCon1.zw;vec2 p1=p0+uCon2.xy;vec2 p2=p0+uCon2.zw;vec2 p3=p0+uCon3.xy;
  vec4 off=vec4(-.5,.5,-.5,.5)*uCon1.xxyy;
  vec3 bC=cf(p0+off.xw);float bL=L2(bC);vec3 cC=cf(p0+off.yw);float cL=L2(cC);
  vec3 iC=cf(p1+off.xw);float iL=L2(iC);vec3 jC=cf(p1+off.yw);float jL=L2(jC);
  vec3 fC=cf(p1+off.yz);float fL=L2(fC);vec3 eC=cf(p1+off.xz);float eL=L2(eC);
  vec3 kC=cf(p2+off.xw);float kL=L2(kC);vec3 lC=cf(p2+off.yw);float lL=L2(lC);
  vec3 hC=cf(p2+off.yz);float hL=L2(hC);vec3 gC=cf(p2+off.xz);float gL=L2(gC);
  vec3 oC=cf(p3+off.yz);float oL=L2(oC);vec3 nC=cf(p3+off.xz);float nL=L2(nC);
  vec2 dir=vec2(0);float len=0.;
  setF(dir,len,(1.-pp.x)*(1.-pp.y),bL,eL,fL,gL,jL);
  setF(dir,len,pp.x*(1.-pp.y),cL,fL,gL,hL,kL);
  setF(dir,len,(1.-pp.x)*pp.y,fL,iL,jL,kL,nL);
  setF(dir,len,pp.x*pp.y,gL,jL,kL,lL,oL);
  vec2 dir2=dir*dir;float dirR=dir2.x+dir2.y;bool zro=dirR<(1.0/32768.0);
  dirR=inversesqrt(max(dirR,1e-12));dirR=zro?1.0:dirR;dir.x=zro?1.0:dir.x;dir*=dirR;
  len=len*.5;len*=len;
  float stretch=dot(dir,dir)/max(abs(dir.x),abs(dir.y));
  vec2 len2=vec2(1.+(stretch-1.)*len,1.-.5*len);
  float lob=.5-.29*len;float clp=1./lob;
  vec3 min4=min(min(fC,gC),min(jC,kC));vec3 max4=max(max(fC,gC),max(jC,kC));
  vec3 aC=vec3(0);float aW=0.;
  tapF(aC,aW,vec2(0,-1)-pp,dir,len2,lob,clp,bC);tapF(aC,aW,vec2(1,-1)-pp,dir,len2,lob,clp,cC);
  tapF(aC,aW,vec2(-1,1)-pp,dir,len2,lob,clp,iC);tapF(aC,aW,vec2(0,1)-pp,dir,len2,lob,clp,jC);
  tapF(aC,aW,vec2(0,0)-pp,dir,len2,lob,clp,fC);tapF(aC,aW,vec2(-1,0)-pp,dir,len2,lob,clp,eC);
  tapF(aC,aW,vec2(1,1)-pp,dir,len2,lob,clp,kC);tapF(aC,aW,vec2(2,1)-pp,dir,len2,lob,clp,lC);
  tapF(aC,aW,vec2(2,0)-pp,dir,len2,lob,clp,hC);tapF(aC,aW,vec2(1,0)-pp,dir,len2,lob,clp,gC);
  tapF(aC,aW,vec2(1,2)-pp,dir,len2,lob,clp,oC);tapF(aC,aW,vec2(0,2)-pp,dir,len2,lob,clp,nC);
  return min(max4,max(min4,aC/aW));}
`;

  const FS_UP_EASU = HEAD + EASU + `
void main(){vec3 c=easu(floor(pix()));o=vec4(c,luma(c));}`;
  const FS_UP_BIL = HEAD + `
void main(){vec3 c=plain(pix());o=vec4(c,luma(c));}`;

  // Split: left of uSplit shows the plain bilinear picture for comparison.
  const SPLIT = `if(p.x<uSplit){o=vec4(plain(p),1.0);return;}`;

  // FSR1 RCAS with the 1.0.2 limiter fixes (centre in min/max) and noise damping for video.
  const FS_RCAS = HEAD + `
uniform float uCon;uniform float uSplit;
void main(){vec2 p=pix();${SPLIT}
  ivec2 ip=ivec2(p);
  vec3 b=ld(ip+ivec2(0,-1)).rgb;vec3 d=ld(ip+ivec2(-1,0)).rgb;vec3 e=ld(ip).rgb;
  vec3 f=ld(ip+ivec2(1,0)).rgb;vec3 h=ld(ip+ivec2(0,1)).rgb;
  float bL=b.g+.5*(b.b+b.r);float dL=d.g+.5*(d.b+d.r);float eL=e.g+.5*(e.b+e.r);
  float fL=f.g+.5*(f.b+f.r);float hL=h.g+.5*(h.b+h.r);
  float nz=.25*(bL+dL+fL+hL)-eL;
  float rng=max(max(bL,dL),max(eL,max(fL,hL)))-min(min(bL,dL),min(eL,min(fL,hL)));
  nz=clamp(abs(nz)/max(rng,1e-5),0.,1.);nz=1.-.5*nz;
  vec3 mn4=min(min(b,d),min(f,h));vec3 mx4=max(max(b,d),max(f,h));
  vec3 hitMin=min(mn4,e)/max(4.*mx4,vec3(1e-5));
  vec3 hitMax=(1.-max(mx4,e))/min(4.*mn4-4.,vec3(-1e-5));
  vec3 lobeRGB=max(-hitMin,hitMax);
  float lobe=max(-.1875,min(max(lobeRGB.r,max(lobeRGB.g,lobeRGB.b)),0.))*uCon;
  lobe*=nz;
  o=vec4(clamp((lobe*(b+d+h+f)+e)/(4.*lobe+1.),0.,1.),1.0);}`;

  // Anime4K v0.9: luma rides in alpha between passes.
  const A4K_NB = `
  ivec2 ip=ivec2(p);
  vec4 cc=ld(ip);vec4 t=ld(ip+ivec2(0,-1));vec4 tl=ld(ip+ivec2(-1,-1));vec4 tr=ld(ip+ivec2(1,-1));
  vec4 l=ld(ip+ivec2(-1,0));vec4 r=ld(ip+ivec2(1,0));
  vec4 b=ld(ip+ivec2(0,1));vec4 bl=ld(ip+ivec2(-1,1));vec4 br=ld(ip+ivec2(1,1));`;
  const A4K_FN = `
uniform float uStr;
float mn3(vec4 a,vec4 b,vec4 c){return min(min(a.a,b.a),c.a);}
float mx3(vec4 a,vec4 b,vec4 c){return max(max(a.a,b.a),c.a);}`;

  const FS_PUSH = HEAD + A4K_FN + `
vec4 big(vec4 cc,vec4 lc,vec4 a,vec4 b,vec4 c){vec4 n=cc*(1.-uStr)+((a+b+c)/3.)*uStr;return n.a>lc.a?n:lc;}
void main(){vec2 p=pix();${A4K_NB}
  vec4 lc=cc;float md;float ml;
  md=mx3(br,b,bl);ml=mn3(tl,t,tr);
  if(ml>cc.a&&ml>md){lc=big(cc,lc,tl,t,tr);}else{md=mx3(tl,t,tr);ml=mn3(br,b,bl);if(ml>cc.a&&ml>md)lc=big(cc,lc,br,b,bl);}
  md=mx3(cc,l,b);ml=mn3(r,t,tr);
  if(ml>md){lc=big(cc,lc,r,t,tr);}else{md=mx3(cc,r,t);ml=mn3(bl,l,b);if(ml>md)lc=big(cc,lc,bl,l,b);}
  md=mx3(l,tl,bl);ml=mn3(r,br,tr);
  if(ml>cc.a&&ml>md){lc=big(cc,lc,r,br,tr);}else{md=mx3(r,br,tr);ml=mn3(l,tl,bl);if(ml>cc.a&&ml>md)lc=big(cc,lc,l,tl,bl);}
  md=mx3(cc,l,t);ml=mn3(r,br,b);
  if(ml>md){lc=big(cc,lc,r,br,b);}else{md=mx3(cc,r,b);ml=mn3(t,l,tl);if(ml>md)lc=big(cc,lc,t,l,tl);}
  o=lc;}`;

  const FS_GRAD = HEAD + `
void main(){vec2 p=pix();${A4K_NB}
  float xg=-tl.a+tr.a-l.a-l.a+r.a+r.a-bl.a+br.a;
  float yg=-tl.a-t.a-t.a-tr.a+bl.a+b.a+b.a+br.a;
  o=vec4(cc.rgb,1.-clamp(sqrt(xg*xg+yg*yg),0.,1.));}`;

  const FS_PUSHGRAD = HEAD + A4K_FN + `
uniform float uSplit;
vec4 avg(vec4 cc,vec4 a,vec4 b,vec4 c){return vec4((cc*(1.-uStr)+((a+b+c)/3.)*uStr).rgb,1.);}
vec4 run(vec2 p){${A4K_NB}
  float md;float ml;
  md=mx3(br,b,bl);ml=mn3(tl,t,tr);if(ml>cc.a&&ml>md)return avg(cc,tl,t,tr);
  md=mx3(tl,t,tr);ml=mn3(br,b,bl);if(ml>cc.a&&ml>md)return avg(cc,br,b,bl);
  md=mx3(cc,l,b);ml=mn3(r,t,tr);if(ml>md)return avg(cc,r,t,tr);
  md=mx3(cc,r,t);ml=mn3(bl,l,b);if(ml>md)return avg(cc,bl,l,b);
  md=mx3(l,tl,bl);ml=mn3(r,br,tr);if(ml>cc.a&&ml>md)return avg(cc,r,br,tr);
  md=mx3(r,br,tr);ml=mn3(l,tl,bl);if(ml>cc.a&&ml>md)return avg(cc,l,tl,bl);
  md=mx3(cc,l,t);ml=mn3(r,br,b);if(ml>md)return avg(cc,r,br,b);
  md=mx3(cc,r,b);ml=mn3(t,l,tl);if(ml>md)return avg(cc,t,l,tl);
  return vec4(cc.rgb,1.);}
void main(){vec2 p=pix();${SPLIT}o=run(p);}`;

  const PROGRAMS = {
    upEasu: FS_UP_EASU, upBil: FS_UP_BIL, rcas: FS_RCAS, push: FS_PUSH, grad: FS_GRAD, pushGrad: FS_PUSHGRAD
  };
  const UNIFORMS = ['uOut', 'uFlip', 'uSrcRect', 'uSrcSize', 'uCon0', 'uCon1', 'uCon2', 'uCon3', 'uCon', 'uSplit', 'uStr'];

  let supportCache = null;
  function supported() {
    if (supportCache !== null) return supportCache;
    if (!core) return (supportCache = false);
    try {
      const c = document.createElement('canvas');
      const g = c.getContext('webgl2');
      supportCache = !!g;
      const lc = g && g.getExtension('WEBGL_lose_context');
      if (lc) lc.loseContext();
    } catch (_) { supportCache = false; }
    return supportCache;
  }

  // One <style> per shadow root, ref-counted so destroy() can take it away again.
  const styleRefs = new WeakMap();
  function addStyle(root) {
    let ref = styleRefs.get(root);
    if (!ref) {
      const el = document.createElement('style');
      el.setAttribute('data-vp-sr', '');
      el.textContent = CSS;
      (root.nodeType === 9 ? (root.head || root.documentElement) : root).appendChild(el);
      ref = {el, n: 0};
      styleRefs.set(root, ref);
    }
    ref.n++;
  }
  function dropStyle(root) {
    const ref = styleRefs.get(root);
    if (!ref || --ref.n > 0) return;
    ref.el.remove();
    styleRefs.delete(root);
  }

  const SVGNS = 'http://www.w3.org/2000/svg';
  const CSS_KERNEL = {soft: 0.14, std: 0.22, sharp: 0.32, fast: 0.22};

  function create(video, host, opts) {
    opts = opts || {};
    let mode = core.normMode(opts.mode);
    let level = core.normLevel(opts.level);
    let split = core.normSplit(opts.split);
    const onState = typeof opts.onState === 'function' ? opts.onState : null;
    const root = host.getRootNode();

    let destroyed = false, tainted = false, lost = false, fallback = null, stateKind = '';
    let gl = null, canvas = null, timer = null, lostTimer = 0;
    let progs = null, vao = null, srcTex = null, texA = null, texB = null, fbA = null, fbB = null;
    let texW = 0, texH = 0, tgtW = 0, tgtH = 0, tgtBW = 0, tgtBH = 0, fitW = 0, fitH = 0;
    let outW = 0, outH = 0, region = null, cssBox = null;
    const srcRect = new Float32Array(4);
    const px1 = new Uint8Array(4);
    const con = [new Float32Array(4), new Float32Array(4), new Float32Array(4), new Float32Array(4)];
    let useEasu = false;
    let loopHandle = 0, loopKind = 0, renderSoonHandle = 0, lastTime = -1, visible = true, shown = false;
    let frames = 0, fps = 0, fpsN = 0, fpsT0 = 0, lastFrameT = 0, gpuMs = 0, cpuMs = 0;
    const queries = [], qBusy = [];
    let qHead = 0, qCount = 0;
    let svg = null, feConv = null, savedFilter = null, savedPrio = '';

    function emit(kind, message) {
      stateKind = kind;
      if (onState) { try { onState({kind, message}); } catch (_) { /* caller bug must not stop rendering */ } }
    }

    // ---------- DOM ----------
    addStyle(root);
    const wrap = document.createElement('div');
    wrap.className = 'vp-sr-root';
    const splitEl = document.createElement('div');
    splitEl.className = 'vp-sr-split';
    const handle = document.createElement('div');
    handle.className = 'vp-sr-handle';
    handle.innerHTML = '<div class="vp-sr-line"></div><div class="vp-sr-hit"></div><div class="vp-sr-grip"></div>' +
      '<span class="vp-sr-tag vp-sr-tag-l">原画</span><span class="vp-sr-tag vp-sr-tag-r">超分</span>';
    splitEl.appendChild(handle);
    wrap.appendChild(splitEl);
    host.appendChild(wrap);

    function placeHandle() {
      if (!region || split === null) return;
      handle.style.transform = 'translate3d(' + (split * region.dst.w).toFixed(2) + 'px,0,0)';
    }
    function showSplit(on) {
      if (on && !splitEl.classList.contains('vp-sr-on')) {
        placeHandle();
        void splitEl.offsetWidth; // commit the start state so the entrance transition runs
        splitEl.classList.add('vp-sr-on');
      } else if (!on) splitEl.classList.remove('vp-sr-on');
    }

    let drag = null;
    function onDown(e) {
      if (split === null || !region) return;
      e.preventDefault(); e.stopPropagation();
      drag = {id: e.pointerId, left: splitEl.getBoundingClientRect().left, w: splitEl.getBoundingClientRect().width || region.dst.w};
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* pointer already gone */ }
      onMove(e);
    }
    function onMove(e) {
      if (!drag || e.pointerId !== drag.id) return;
      e.preventDefault(); e.stopPropagation();
      split = Math.min(1, Math.max(0, (e.clientX - drag.left) / drag.w));
      placeHandle();
      renderIfIdle();
    }
    function onUp(e) {
      if (!drag || e.pointerId !== drag.id) return;
      e.stopPropagation();
      drag = null;
    }
    for (const el of handle.querySelectorAll('.vp-sr-hit,.vp-sr-grip')) {
      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
      el.addEventListener('click', ev => ev.stopPropagation());
    }

    // ---------- CSS fallback ----------
    function kernel() {
      const k = CSS_KERNEL[level] || CSS_KERNEL.std;
      return '0 ' + -k + ' 0 ' + -k + ' ' + (1 + 4 * k) + ' ' + -k + ' 0 ' + -k + ' 0';
    }
    function applyCss(kind, message) {
      fallback = 'css';
      if (!svg) {
        const id = 'vp-sr-fb-' + Math.random().toString(36).slice(2, 10);
        svg = document.createElementNS(SVGNS, 'svg');
        svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none');
        const filter = document.createElementNS(SVGNS, 'filter');
        filter.setAttribute('id', id);
        filter.setAttribute('color-interpolation-filters', 'sRGB');
        feConv = document.createElementNS(SVGNS, 'feConvolveMatrix');
        feConv.setAttribute('order', '3');
        feConv.setAttribute('preserveAlpha', 'true');
        feConv.setAttribute('edgeMode', 'duplicate');
        feConv.setAttribute('kernelMatrix', kernel());
        filter.appendChild(feConv);
        svg.appendChild(filter);
        // url(#id) resolves in the video's own tree scope.
        const vr = video.getRootNode();
        (vr && vr.nodeType === 11 ? vr : (document.body || document.documentElement)).appendChild(svg);
        savedFilter = video.style.getPropertyValue('filter');
        savedPrio = video.style.getPropertyPriority('filter');
        let base = '';
        try { const f = getComputedStyle(video).filter; if (f && f !== 'none') base = f + ' '; } catch (_) { /* detached */ }
        video.style.setProperty('filter', base + 'url("#' + id + '")', 'important');
      }
      emit(kind, message);
    }
    function removeCss() {
      if (!svg) return;
      svg.remove(); svg = null; feConv = null;
      if (savedFilter) video.style.setProperty('filter', savedFilter, savedPrio);
      else video.style.removeProperty('filter');
      savedFilter = null;
      fallback = null;
    }

    // ---------- GL setup ----------
    function compile(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        const log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error('vp-sr shader: ' + log);
      }
      return s;
    }
    function link(fs) {
      const p = gl.createProgram();
      const v = compile(gl.VERTEX_SHADER, VS), f = compile(gl.FRAGMENT_SHADER, fs);
      gl.attachShader(p, v); gl.attachShader(p, f);
      gl.linkProgram(p);
      gl.deleteShader(v); gl.deleteShader(f);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('vp-sr link: ' + gl.getProgramInfoLog(p));
      const u = {};
      for (const n of UNIFORMS) u[n] = gl.getUniformLocation(p, n);
      gl.useProgram(p);
      const s0 = gl.getUniformLocation(p, 'uSrc'), s1 = gl.getUniformLocation(p, 'uImg');
      if (s0) gl.uniform1i(s0, 0);
      if (s1) gl.uniform1i(s1, 1);
      return {p, u};
    }
    function prog(name) {
      if (!progs[name]) progs[name] = link(PROGRAMS[name]);
      return progs[name];
    }
    function makeTex(filter) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }

    function buildGL() {
      canvas = document.createElement('canvas');
      canvas.className = 'vp-sr-canvas';
      canvas.style.visibility = 'hidden';
      canvas.addEventListener('webglcontextlost', onLost);
      canvas.addEventListener('webglcontextrestored', onRestored);
      wrap.insertBefore(canvas, splitEl);
      gl = canvas.getContext('webgl2', {
        alpha: false, antialias: false, depth: false, stencil: false,
        premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance'
      });
      if (!gl) return false;
      return initResources();
    }
    function initResources() {
      try {
        progs = {};
        prog('upEasu'); prog('upBil'); prog('rcas');
        if (mode === 'anime') { prog('push'); prog('grad'); prog('pushGrad'); }
      } catch (_) {
        return false;
      }
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
      srcTex = makeTex(gl.LINEAR);
      texA = makeTex(gl.NEAREST); texB = makeTex(gl.NEAREST);
      fbA = gl.createFramebuffer(); fbB = gl.createFramebuffer();
      texW = texH = tgtW = tgtH = tgtBW = tgtBH = 0;
      timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      queries.length = 0; qBusy.length = 0; qHead = qCount = 0;
      if (timer) for (let i = 0; i < 4; i++) { queries.push(gl.createQuery()); qBusy.push(false); }
      return true;
    }
    function teardownGL() {
      stopLoop();
      if (canvas) {
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
        if (gl && !gl.isContextLost()) {
          const lc = gl.getExtension('WEBGL_lose_context');
          if (lc) lc.loseContext(); // free GPU memory now instead of at GC
        }
        canvas.remove();
      }
      gl = null; canvas = null; progs = null; timer = null; shown = false;
      outW = outH = 0;
    }

    function alloc(tex, fb) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, outW, outH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    }
    // Targets are reallocated only on size change; the second one exists only for anime mode.
    function ensureTargets() {
      if (tgtW !== outW || tgtH !== outH) { alloc(texA, fbA); tgtW = outW; tgtH = outH; }
      if (mode === 'anime' && (tgtBW !== outW || tgtBH !== outH)) { alloc(texB, fbB); tgtBW = outW; tgtBH = outH; }
    }

    // ---------- layout ----------
    function layout() {
      if (destroyed) return;
      const vw = video.videoWidth, vh = video.videoHeight;
      fitW = vw; fitH = vh;
      const bw = host.clientWidth, bh = host.clientHeight;
      let cs = null;
      try { cs = getComputedStyle(video); } catch (_) { /* detached */ }
      const px = v => parseFloat(v) || 0;
      const ox = cs ? px(cs.borderLeftWidth) + px(cs.paddingLeft) : 0;
      const oy = cs ? px(cs.borderTopWidth) + px(cs.paddingTop) : 0;
      const cw = bw - ox - (cs ? px(cs.borderRightWidth) + px(cs.paddingRight) : 0);
      const ch = bh - oy - (cs ? px(cs.borderBottomWidth) + px(cs.paddingBottom) : 0);
      const rect = core.contentRect(cs ? cs.objectFit : 'contain', vw, vh, cw, ch, cs ? cs.objectPosition : '50% 50%');
      const vis = core.visibleRegion(rect, cw, ch, vw, vh);
      if (!vis) {
        region = null;
        if (canvas) canvas.style.display = 'none';
        splitEl.style.display = 'none';
        return;
      }
      vis.dst.x += ox; vis.dst.y += oy;
      region = vis;
      // Page transforms (zoom, scale) change how many device pixels the picture covers.
      const vr = host.getBoundingClientRect();
      const zoom = bw > 0 && vr.width > 0 ? vr.width / bw : 1;
      const os = core.outputSize(vis.dst.w, vis.dst.h, (globalThis.devicePixelRatio || 1) * zoom, level);
      cssBox = vis.dst;
      const st = splitEl.style;
      st.display = '';
      st.left = vis.dst.x + 'px'; st.top = vis.dst.y + 'px';
      st.width = vis.dst.w + 'px'; st.height = vis.dst.h + 'px';
      placeHandle();
      if (!canvas) return;
      const cst = canvas.style;
      cst.display = '';
      cst.left = vis.dst.x + 'px'; cst.top = vis.dst.y + 'px';
      cst.width = vis.dst.w + 'px'; cst.height = vis.dst.h + 'px';
      if (os.w !== outW || os.h !== outH) {
        outW = os.w; outH = os.h;
        canvas.width = outW; canvas.height = outH;
      }
      srcRect[0] = vis.src.x; srcRect[1] = vis.src.y; srcRect[2] = vis.src.w; srcRect[3] = vis.src.h;
      useEasu = core.needsEasu(vis.src.w, vis.src.h, outW, outH);
      const c = core.easuCon(vis.src.w, vis.src.h, vw, vh, outW, outH, vis.src.x, vis.src.y);
      con[0].set(c.con0); con[1].set(c.con1); con[2].set(c.con2); con[3].set(c.con3);
      renderIfIdle();
    }

    // ---------- rendering ----------
    function common(P, flip) {
      const u = P.u;
      gl.uniform2f(u.uOut, outW, outH);
      gl.uniform1f(u.uFlip, flip);
      if (u.uSrcRect) gl.uniform4fv(u.uSrcRect, srcRect);
      if (u.uSrcSize) gl.uniform2f(u.uSrcSize, texW, texH);
    }
    function pass(P, fb, img) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(0, 0, outW, outH);
      gl.useProgram(P.p);
      common(P, fb ? 0 : 1);
      if (img) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, img); }
    }
    function draw() { gl.drawArrays(gl.TRIANGLES, 0, 3); }

    function upload() {
      const vw = video.videoWidth, vh = video.videoHeight;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      if (vw !== texW || vh !== texH) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, video);
        texW = vw; texH = vh;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
      }
    }

    function pollTimer() {
      while (qCount > 0) {
        const q = queries[qHead];
        if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
        const disjoint = gl.getParameter(timer.GPU_DISJOINT_EXT);
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        if (!disjoint) gpuMs = gpuMs ? gpuMs * 0.9 + ns / 1e6 * 0.1 : ns / 1e6;
        qBusy[qHead] = false;
        qHead = (qHead + 1) % queries.length; qCount--;
      }
    }

    function drawPasses() {
      ensureTargets();
      let q = null;
      if (timer) {
        pollTimer();
        if (qCount < queries.length) {
          const i = (qHead + qCount) % queries.length;
          q = queries[i]; qBusy[i] = true; qCount++;
          gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
        }
      }
      const P0 = prog(useEasu ? 'upEasu' : 'upBil');
      pass(P0, fbA, null);
      if (useEasu) {
        gl.uniform4fv(P0.u.uCon0, con[0]); gl.uniform4fv(P0.u.uCon1, con[1]);
        gl.uniform4fv(P0.u.uCon2, con[2]); gl.uniform4fv(P0.u.uCon3, con[3]);
      }
      draw();
      const splitPx = split === null ? -1 : split * outW;
      if (mode === 'anime') {
        const s = core.ANIME[level] || core.ANIME.std;
        const P1 = prog('push');
        pass(P1, fbB, texA); gl.uniform1f(P1.u.uStr, s[0]); draw();
        pass(prog('grad'), fbA, texB); draw();
        const P3 = prog('pushGrad');
        pass(P3, null, texA); gl.uniform1f(P3.u.uStr, s[1]); gl.uniform1f(P3.u.uSplit, splitPx); draw();
      } else {
        const P1 = prog('rcas');
        pass(P1, null, texA);
        gl.uniform1f(P1.u.uCon, core.rcasCon(core.levelStops(level)));
        gl.uniform1f(P1.u.uSplit, splitPx);
        draw();
      }
      if (q) gl.endQuery(timer.TIME_ELAPSED_EXT);
    }

    function render() {
      if (destroyed || tainted || lost || !gl || !region || !outW) return false;
      if (video.readyState < 2 || !video.videoWidth) return false;
      if (video.videoWidth !== fitW || video.videoHeight !== fitH) {
        // Intrinsic size changed under us (quality switch) before the resize event: re-fit first.
        layout();
        if (!region || !outW) return false;
      }
      const t0 = performance.now();
      try {
        upload();
      } catch (e) {
        if (e && e.name === 'SecurityError') { onTainted(); return false; }
        failToCss();
        return false;
      }
      try {
        drawPasses();
      } catch (_) {
        // A late shader/driver failure must not escape into the page's frame callbacks.
        failToCss();
        return false;
      }
      const t1 = performance.now();
      cpuMs = cpuMs ? cpuMs * 0.9 + (t1 - t0) * 0.1 : t1 - t0;
      frames++;
      if (!timer && frames % 60 === 1) {
        // No timer queries: fence one frame in sixty. Chrome's finish() returns before the GPU is
        // done, so a 1-pixel readback is the wait that actually blocks.
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
        gpuMs = performance.now() - t0;
      }
      if (!fpsT0) fpsT0 = t1;
      fpsN++;
      if (t1 - fpsT0 >= 1000) { fps = fpsN * 1000 / (t1 - fpsT0); fpsN = 0; fpsT0 = t1; }
      lastFrameT = t1;
      lastTime = video.currentTime;
      if (!shown) {
        shown = true;
        canvas.style.visibility = '';
        if (stateKind !== 'ok') emit('ok', MSG.ok);
      }
      return true;
    }

    // ---------- frame loop ----------
    const hasVFC = typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
    function wanted() { return !destroyed && !tainted && !lost && !!gl && visible && !document.hidden; }
    function onVideoFrame() { loopHandle = 0; render(); schedule(); }
    function onAnimFrame() {
      loopHandle = 0;
      if (!video.paused || video.currentTime !== lastTime) render();
      schedule();
    }
    function schedule() {
      if (loopHandle || !wanted()) return;
      if (hasVFC) { loopKind = 1; loopHandle = video.requestVideoFrameCallback(onVideoFrame); }
      else { loopKind = 2; loopHandle = requestAnimationFrame(onAnimFrame); }
    }
    function stopLoop() {
      if (loopHandle) {
        if (loopKind === 1) { try { video.cancelVideoFrameCallback(loopHandle); } catch (_) { /* gone */ } }
        else cancelAnimationFrame(loopHandle);
      }
      loopHandle = 0;
      if (renderSoonHandle) cancelAnimationFrame(renderSoonHandle);
      renderSoonHandle = 0;
    }
    // Paused / seeking / split drag: rVFC will not fire, so draw once on the next animation frame.
    function renderIfIdle() {
      if (renderSoonHandle || !wanted()) return;
      renderSoonHandle = requestAnimationFrame(() => { renderSoonHandle = 0; render(); });
    }
    function refreshLoop() {
      if (wanted()) { schedule(); renderIfIdle(); } else stopLoop();
    }

    const onVis = () => refreshLoop();
    const onMedia = () => renderIfIdle();
    const onResize = () => layout();
    const onSourceChange = () => {
      // A new source may be same-origin: give the GPU path another try.
      if (!tainted || destroyed) return;
      tainted = false;
      removeCss();
      if (startGL()) { layout(); refreshLoop(); }
    };
    let io = null, ro = null;
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(es => { const e = es[es.length - 1]; visible = e.isIntersecting; refreshLoop(); });
      io.observe(video);
    }
    if (typeof ResizeObserver === 'function') {
      let pend = 0;
      ro = new ResizeObserver(() => { if (!pend) pend = requestAnimationFrame(() => { pend = 0; layout(); }); });
      ro.observe(host);
    }
    document.addEventListener('visibilitychange', onVis);
    for (const ev of ['seeked', 'pause', 'loadeddata', 'playing']) video.addEventListener(ev, onMedia);
    video.addEventListener('resize', onResize);
    video.addEventListener('loadedmetadata', onResize);
    video.addEventListener('loadstart', onSourceChange);

    // ---------- failure paths ----------
    function onTainted() {
      tainted = true;
      teardownGL();
      showSplit(false);
      applyCss('tainted', MSG.tainted);
    }
    function failToCss() {
      teardownGL();
      showSplit(false);
      applyCss('fallback', MSG.fallback);
    }
    function onLost(e) {
      e.preventDefault(); // allow restoration
      lost = true;
      stopLoop();
      progs = null; shown = false;
      emit('lost', MSG.lost);
      clearTimeout(lostTimer);
      lostTimer = setTimeout(() => { if (lost && !destroyed) { lost = false; failToCss(); } }, 4000);
    }
    function onRestored() {
      if (destroyed || !canvas) return;
      clearTimeout(lostTimer);
      lost = false;
      if (!initResources()) { failToCss(); return; }
      outW = outH = 0;
      layout();
      refreshLoop();
    }
    function startGL() {
      let ok = false;
      try { ok = buildGL(); } catch (_) { ok = false; }
      if (!ok) {
        const hadGL = !!gl;
        teardownGL();
        applyCss(hadGL ? 'fallback' : 'unsupported', hadGL ? MSG.fallback : MSG.unsupported);
        return false;
      }
      if (split !== null) showSplit(true);
      return true;
    }

    if (startGL()) { layout(); refreshLoop(); }

    // ---------- controller ----------
    return {
      setMode(m) {
        const n = core.normMode(m);
        if (n === mode) return;
        mode = n;
        if (gl && mode === 'anime') {
          try { prog('push'); prog('grad'); prog('pushGrad'); } catch (_) { failToCss(); return; }
        }
        renderIfIdle();
      },
      setLevel(l) {
        const n = core.normLevel(l);
        if (n === level) return;
        const dprChange = (n === 'fast') !== (level === 'fast');
        level = n;
        if (feConv) feConv.setAttribute('kernelMatrix', kernel());
        if (dprChange) layout(); else renderIfIdle();
      },
      setSplit(x) {
        split = core.normSplit(x);
        if (gl && !tainted) showSplit(split !== null);
        placeHandle();
        renderIfIdle();
      },
      layout() { layout(); refreshLoop(); },
      stats() {
        const now = performance.now();
        return {
          fps: lastFrameT && now - lastFrameT < 1500 ? Math.round(fps * 10) / 10 : 0,
          gpuMs: Math.round(gpuMs * 100) / 100,
          cpuMs: Math.round(cpuMs * 100) / 100,
          inW: video.videoWidth || 0, inH: video.videoHeight || 0,
          outW, outH, frames, mode, level,
          fallback, tainted
        };
      },
      snapshot() {
        if (!gl || tainted || lost || destroyed) return null;
        if (!render()) return null;
        if (!gl) return null; // render() may have hit the taint path
        const buf = new Uint8Array(outW * outH * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        const img = new ImageData(outW, outH);
        const row = outW * 4;
        for (let y = 0; y < outH; y++) img.data.set(buf.subarray((outH - 1 - y) * row, (outH - y) * row), y * row);
        return img;
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        clearTimeout(lostTimer);
        teardownGL();
        if (io) io.disconnect();
        if (ro) ro.disconnect();
        document.removeEventListener('visibilitychange', onVis);
        for (const ev of ['seeked', 'pause', 'loadeddata', 'playing']) video.removeEventListener(ev, onMedia);
        video.removeEventListener('resize', onResize);
        video.removeEventListener('loadedmetadata', onResize);
        video.removeEventListener('loadstart', onSourceChange);
        removeCss();
        wrap.remove();
        dropStyle(root);
      }
    };
  }

  globalThis.__BTR_VP_SR__ = {supported, create};
})();
