/* BiliThrottle 全站净化: one switch per kind of clutter, across B 站's pages.
 * Selectors follow what the maintained AdGuard Chinese / Annoyances lists target today (cards with
 * explicit ad markers, cm.bilibili.com click trackers, known ad slots) — never titles or uploader names.
 * Each rule is plain CSS gated by an attribute on <html>, so it applies at the first style pass.
 * `css` selectors are hidden; `style` holds the few [selector, declarations] pairs that need something else.
 * The 2.9.0 additions were checked against the live site (2026-12): markup that only exists when logged in
 * or on a mainland IP was checked against B 站's shipped header / video / player bundles instead.
 */
(function (root) {
  'use strict';
  const HOME = /^www\.bilibili\.com\/(?:index\.html)?$/;
  const VIDEO = /^www\.bilibili\.com\/(?:video|list|medialist|bangumi\/play|festival)\//;
  const SEARCH = /^search\.bilibili\.com\//;
  const DYN = /^(?:t\.bilibili\.com\/|www\.bilibili\.com\/opus\/|space\.bilibili\.com\/\d+\/dynamic)/;
  const ANY = /./;
  const AD_LINK = 'a[href*="cm.bilibili.com"]';
  // The related list beside the player and the wall that covers it after playback; 学习 / 美食 modes hide both.
  const RELATED = Object.freeze(['.recommend-list-v1', '.recommend-list-pr']);
  const END_WALL = Object.freeze(['.bpx-player-ending-related']);
  // Top bar (bili_header.umd.js): each entry is a .v-popover-wrap whose first child is the trigger link, and
  // its popover lives inside the same wrap, so only the direct child may be matched.
  const ENTRY = (hrefs, extra = []) => [
    `.bili-header .left-entry__item:has(> a.left-entry__item-trigger:is(${hrefs}))`,
    `.bili-header .more-entry__item:has(> a.more-entry__item-trigger:is(${hrefs}))`, ...extra];

  const RULES = Object.freeze([
    // 首页 (the native recommendation grid; 广告卡片 itself is homeHideAds in home-core)
    {key: 'cleanHomeCarouselAds', group: '首页', label: '轮播图里的广告', hint: '大图轮播中跳转到推广页的那几张', def: true, page: HOME,
      css: [`.recommended-swipe .vui_carousel__slide:has(${AD_LINK})`, `.recommended-swipe-body div[class*="slide "]:has(${AD_LINK})`,
        '.recommended-swipe .carousel-footer-title > a[href^="http"]:not([href*=".bilibili.com/"])']},
    {key: 'cleanHomeLive', group: '首页', label: '直播卡片', hint: '推荐区里的直播间卡片和直播楼层', def: false, page: HOME,
      css: [':is(.recommended-container_floor-aside,.recommended-container) .container > :is(.feed-card,.bili-feed-card,.floor-single-card,.bili-live-card):has(.bili-live-card,a[href*="live.bilibili.com"])',
        ':is(.recommended-container_floor-aside,.recommended-container) .container > .bili-live-card', '.feed2 > .bili-live-card', '[data-btr-kind="live"]']},
    {key: 'cleanHomeFloor', group: '首页', label: '番剧 / 影视 / 课堂等楼层卡片', hint: '夹在推荐里的分区推广块（直播楼层见上一项）', def: false, page: HOME,
      css: [':is(.recommended-container_floor-aside,.recommended-container) .container > .floor-single-card:not(:has(a[href*="live.bilibili.com"])):not([data-btr-kind="live"])', '[data-btr-kind="floor"]']},
    {key: 'cleanHomeBackToTop', group: '首页', label: '原生回顶部按钮', hint: '首页右侧的回顶部按钮', def: false, page: HOME,
      css: ['.palette-button-wrap :is(.to-top-btn,.top-btn-wrap)']},
    // 视频页
    {key: 'cleanVideoAds', group: '视频页', label: '右侧广告与推广卡片', hint: '弹幕列表下方的广告、商品、游戏和活动推广', def: true, page: VIDEO,
      css: ['#slide_ad', '.ad-report', '.video-card-ad-small', '.video-page-special-card-small', '.video-page-game-card-small', '.video-page-game-card',
        '.video-page-operator-card-small', '.ad-floor-exp', '.ad-floor-cover', '.activity-m-v1', '#right-bottom-banner', '.right-bottom-banner',
        `.video-page-card-small:has(${AD_LINK})`, '.bili-video-card:has(.bili-video-card__info--ad)']},
    {key: 'cleanVideoLive', group: '视频页', label: '小窗直播推荐', hint: '视频页角落弹出的直播小窗', def: false, page: VIDEO,
      css: ['.pop-live-small-mode', '.video-page-card-small:has(a[href*="live.bilibili.com"])']},
    {key: 'cleanVideoRelated', group: '视频页', label: '视频旁的相关推荐', hint: '收起「接下来播放」和推荐视频，分 P 与合集照常显示', def: false, page: VIDEO,
      css: RELATED},
    {key: 'cleanVideoEndWall', group: '视频页', label: '播完后的推荐墙', hint: '视频播完时铺满播放器的那一墙相关视频，重播和点赞投币还在', def: false, page: VIDEO,
      css: END_WALL, style: [['.bpx-player-ending-content', 'display:flex!important;align-items:center!important']]},
    {key: 'cleanVideoPopups', group: '视频页', label: '播放器里的互动弹窗', hint: '看到一半弹出来的三连、关注、投票、评分、预约引导', def: false, page: VIDEO,
      css: ['.bpx-player-cmd-dm-wrap']},
    {key: 'cleanVideoCharge', group: '视频页', label: '「充电」按钮', hint: 'UP 主名片和播完面板上的充电入口', def: false, page: VIDEO,
      css: ['.upinfo-btn-panel .default-btn:is(.old-charge-btn,.new-charge-btn)', '.bpx-player-ending-functions-electric']},
    // No CSS: share-clean.js (page world) reads this rule's attribute when B 站 copies a share link.
    {key: 'cleanShareLink', group: '视频页', label: '分享时复制干净链接', hint: '点「分享」复制的链接去掉 share_source、vd_source 等追踪参数，标题和链接分两行', def: true, page: VIDEO,
      css: []},
    // 搜索 / 动态
    {key: 'cleanSearchAds', group: '搜索与动态', label: '搜索结果里的广告', hint: '带「广告」标记的搜索结果和品牌推广', def: true, page: SEARCH,
      css: ['.video-list > div:has(.ad-feedback-entry)', '.video-list-item:has(.bili-video-card__info--ad)', '.bili-video-card:has(.bili-video-card__info--ad)',
        `.video-list > div:has(${AD_LINK})`, '.brand-ad-list']},
    {key: 'cleanDynAds', group: '搜索与动态', label: '动态里的广告与带货', hint: '动态页的广告位和商品卡片', def: true, page: DYN,
      css: ['.bili-dyn-ads', '.bili-dyn-list__item:has(.bili-dyn-card-goods)', '.bili-dyn-item__ads']},
    // 全站
    // B 站's homepage hides a bait link (<a href="//cm.bilibili.com" data-target-url="**">) and calls the page "ad-blocked" when its computed
    // display is none. AdGuard's Chinese filter hides exactly that link, so its users get the orange bar (.adblock-tips), a 「该内容被
    // AdGuard/AdBlock类插件屏蔽」 placeholder in place of each ad card (a lone child div with a random class, text drawn by ::before/::after)
    // and the same note under carousel slides (.extension-tips-v2). Real cards always have a bili-video-card__* child, so the placeholder
    // rule cannot catch them; it is scoped to the feed grids.
    {key: 'cleanAdblockTips', group: '全站', label: '「检测到广告拦截」提示', hint: 'B 站发现广告被隐藏后插进来的提示条和「被插件屏蔽」占位块', def: true, page: ANY,
      css: ['.adblock-tips', '.__adblockhidden', '.extension-tips-v2',
        ':is(.bili-feed4,[data-btr-grid]) :is(.feed-card,.bili-feed-card):has(.bili-video-card > div:only-child:not([class*="bili-video-card"]))',
        ':is(.bili-feed4,[data-btr-grid]) .bili-video-card:has(> div:only-child:not([class*="bili-video-card"]))']},
    {key: 'cleanLoginTips', group: '全站', label: '未登录时的登录提示', hint: '视频页和首页反复弹出的「登录看更多」浮层（登录窗口本身不受影响）', def: false, page: ANY,
      css: ['.login-tip', '.login-panel-popover', '.lt-row > .lt-col > .vip-login-tip', '.bili-mini-login-tip']},
    {key: 'cleanOpenApp', group: '全站', label: '「打开 App」按钮与弹窗', hint: '移动版页面里引导下载客户端的按钮', def: true, page: ANY,
      css: ['bili-open-app', '.open-app-btn', '.fe-ui-open-app-btn', '.openapp-dialog', '.m-video2-awaken-btn', '.mplayer-widescreen-callapp', '.launch-app-btn']},
    // 顶栏
    {key: 'cleanSearchTrending', group: '顶栏', label: '搜索框的热搜和推荐词', hint: '点开搜索框时的热搜榜，还有框里那行灰色的默认搜索词', def: false, page: ANY,
      css: ['.bili-header .search-panel .trending'], style: [['.bili-header #nav-searchform .nav-search-input::placeholder', 'color:transparent!important']]},
    {key: 'cleanHeaderBadges', group: '顶栏', label: '未读红点和数字', hint: '消息、动态等图标右上角的红点与未读数', def: false, page: ANY,
      css: ['.bili-header .right-entry .trigger-icon-wrap :is(.red-num,.red-point)']},
    {key: 'cleanHeaderEntries', group: '顶栏', label: '游戏中心、会员购等入口', hint: '顶栏左侧的游戏中心、会员购、漫画、赛事和活动推广位', def: false, page: ANY,
      css: ENTRY('[href*="game.bilibili.com"],[href*="show.bilibili.com"],[href*="manga.bilibili.com"],[href*="bilibili.com/match/"]',
        ['.bili-header :is(.left-entry__item,.more-entry__item).game-download-notify-entry-wrap', '.bili-header .left-entry .left-loc-entry'])},
    {key: 'cleanDownloadEntry', group: '顶栏', label: '「下载客户端」入口', hint: '顶栏左侧的下载 App 按钮', def: false, page: ANY,
      // Overseas pages render the same entry without a link; it is the only top-bar entry that has none.
      css: ENTRY('[href*="app.bilibili.com"],:not([href])',
        ['.bili-header .download-entry', '.right-entry .download-client-trigger', '.bili-header__bar .download-client-trigger'])}
  ]);

  const defaults = Object.freeze(Object.fromEntries(RULES.map(r => [r.key, r.def])));
  const KEYS = Object.freeze(RULES.map(r => r.key));
  const attr = key => 'data-btr-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  function settings(raw = {}) { return Object.fromEntries(RULES.map(r => [r.key, typeof raw[r.key] === 'boolean' ? raw[r.key] : r.def])); }
  /** Rules that apply to a page; `where` is hostname + pathname, e.g. "www.bilibili.com/video/BV…/". */
  const forPage = where => RULES.filter(r => r.page.test(where));
  /** The stylesheet for `rules` (all of them by default); each rule is inert until its attribute is on <html>. */
  const gate = (r, sel) => `html[${attr(r.key)}] ${sel}`;
  const css = (rules = RULES) => rules.flatMap(r => [...(r.css.length ? [r.css.map(sel => gate(r, sel)).join(',\n') + '{display:none!important}'] : []),
    ...(r.style || []).map(([sel, decl]) => `${gate(r, sel)}{${decl}}`)]).join('\n');
  const groups = () => [...new Set(RULES.map(r => r.group))].map(g => ({group: g, rules: RULES.filter(r => r.group === g)}));

  const api = Object.freeze({RULES, RELATED, END_WALL, defaults, KEYS, settings, forPage, css, attr, groups});
  root.__BTR_CLEAN_CORE__ = api;
  if (typeof module === 'object') module.exports = api;
})(globalThis);
