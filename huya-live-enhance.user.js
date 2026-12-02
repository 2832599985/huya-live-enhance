// ==UserScript==
// @name         Huya 直播增强（回看试看 + 去广告）
// @namespace    local.huya.enhance
// @version      1.0.2
// @description  合并 matchReplay 试看延长与直播间去广告：L1 DOM/CSS、L2 adReport/WUP、L3 tafHandler + DOM 兜底
// @author       local
// @match        https://www.huya.com/*
// @run-at       document-start
// @grant        unsafeWindow
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const TAG = '[huya-enhance]';
  const W = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

  if (W.__huyaEnhance) return;

  // 回看试看：7 天。setTimeout 上限约 24.8 天，不要超过 2147483 秒。
  const TRIAL_SECONDS = 604800;
  const REFRESH_DELAYS = [800, 3000];

  // 去广告：TAF 推送 URI
  const AD_URIS = new Set([
    '1025493', // 按播放进度触发的视频/常规广告
    '1025500', // RTB 广告即时推送
    '1025562', // 延迟查询广告
    '1025564', // 弹幕广告
    '1025566', // 组件广告
    '1025569', // 下播广告
    '30088106' // 后台预请求指令
  ]);

  // 去广告：WUP 方法（servant.method）
  const AD_METHODS = new Set([
    'mobileui.queryAd',
    'adui.queryAd',
    'adui.querySlotByPresenter',
    'adui.getRoomAd',
    'mobileui.getPresenterAd',
    'adui.getRewardAdConfig',
    'adui.getPresenterPreloadAdInfo',
    'wupui.getADTask',
    'adui.getNegativeFeedbackList'
  ]);

  // 只隐藏真正的广告容器；不要隐藏 #pre-ab-video / .pre-ab-new-wrap，
  // 因为前贴片期间直播 <video id="hy-video"> 会被移进 #pre-ab-video。
  const CSS = [
    '#public-screen-ab',
    '#ab-banner',
    '#wrap-income',
    '.sidebar-banner',
    '#sidebarBanner',
    '#room-hd-banner',
    '.ab-icon',
    '[class*="xsb-"]',
    '.player-danmu-ab',
    '.new-reward-ab-wrap',
    '.new-reward-ab-container',
    '.component-ab',
    '.component-ab-pannel',
    '.component-ab-item',
    '.end-ab-wrap',
    '#end-ab',
    '.end-ab-container',
    '.end-ab-banner',
    '.video-ab-warp',
    '.banner-ab-warp',
    '.ext-ab-wrap',
    '#player-ext-wrap',
    '.room-business-game',
    '.ab-qrcode-card',
    '.ab-qrcode-card-container'
  ].join(',') + '{display:none!important}';

  const TAF_AD_SELECTORS = [
    '.new-reward-ab-wrap',
    '.new-reward-ab-container',
    '.component-ab',
    '.component-ab-pannel',
    '.component-ab-item',
    '.end-ab-wrap',
    '#end-ab',
    '.end-ab-container',
    '.end-ab-banner',
    '.video-ab-warp',
    '.banner-ab-warp',
    '.ext-ab-wrap',
    '#player-ext-wrap',
    '.room-business-game',
    '.ab-qrcode-card',
    '.ab-qrcode-card-container',
    '.player-danmu-ab'
  ];

  const CLOSE_SELECTORS = [
    '.ab-close-btn',
    '.ab-close',
    '.ab-close-2',
    '.end-ab-close',
    '.close-btn',
    '.new-reward-close',
    '.component-ad-close'
  ];

  const hookedUI = new WeakSet();
  const hookedPlayer = new WeakSet();
  const hookedVcore = new WeakSet();
  const refreshScheduled = new WeakSet();

  const log = (...args) => {
    try { console.log(TAG, ...args); } catch (e) {}
  };

  // ---------- 回看试看 ----------

  function patchTrialResponse(r) {
    if (!r) return r;
    if (!r.tLimit) r.tLimit = {};
    r.tLimit.iTrialTime = TRIAL_SECONDS;
    return r;
  }

  function scheduleTrialRefresh(ui) {
    if (!ui || refreshScheduled.has(ui)) return;
    refreshScheduled.add(ui);

    // 首次 getMatchPlaybackPointPos 可能已经在 hook 之前完成。
    // 触发 VIDEO_PLAY 让回看模块重新执行 rt()，把补丁后的额度写回 vipTrialTime。
    REFRESH_DELAYS.forEach((ms) => {
      setTimeout(() => {
        try {
          if (ui.Event && ui.Event.VIDEO_PLAY) {
            ui.trigger(ui.Event.VIDEO_PLAY);
            log('forced VIDEO_PLAY refresh');
          }
        } catch (e) {
          log('force refresh failed', e);
        }
      }, ms);
    });
  }

  // ---------- 去广告 L1 ----------

  function injectCSS() {
    if (document.getElementById('hy-enhance-style')) return;
    const style = document.createElement('style');
    style.id = 'hy-enhance-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
    log('L1 CSS injected');
  }

  function suppressPreAdFrequency() {
    try {
      const now = Math.floor(Date.now() / 1000);
      let p = {};
      try { p = JSON.parse(W.localStorage.getItem('preadShow') || '{}'); } catch (e) {}
      p.showDate = new Date().toLocaleDateString();
      p.lastShowTime = now;
      p.success = 999;
      p.replaySuccess = 999;
      p.failCount = 0;
      W.localStorage.setItem('preadShow', JSON.stringify(p));
      log('L1 preadShow suppressed');
    } catch (e) {
      log('suppress pread failed', e);
    }
  }

  // 前贴片只点官方“跳过”，不强制 display:none；否则可能把直播画面一起隐藏。
  function trySkipPreAd() {
    const wrap = document.querySelector('.pre-ab-new-wrap');
    if (!wrap) return;
    const skip = wrap.querySelector('.ab-skip');
    if (skip) {
      try { skip.click(); log('L1 clicked pre-ad skip'); } catch (e) {}
    }
  }

  function tryCloseAd(el) {
    for (const sel of CLOSE_SELECTORS) {
      const btn = el.querySelector(sel);
      if (btn) {
        try { btn.click(); } catch (e) {}
        return true;
      }
    }
    return false;
  }

  function sweepFloatingPromoCards(now) {
    const roots = document.querySelectorAll('#player-wrap, .player-gift-wrap, .room-player-main');
    for (const root of roots) {
      const divs = root.querySelectorAll('div');
      for (const el of divs) {
        if (!el || el.style.display === 'none') continue;
        if (el.id === 'pre-ab-video' || el.classList.contains('pre-ab-new-wrap') || el.querySelector('#hy-video')) continue;
        const txt = (el.innerText || '').trim();
        if (!txt || txt.length > 100) continue;
        if (!txt.includes('立即预约') && !txt.includes('扫码下载')) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 100 && r.width <= 380 && r.height >= 120 && r.height <= 420) {
          if (el.__hyAdLastHandled && now - el.__hyAdLastHandled < 5000) continue;
          el.__hyAdLastHandled = now;
          if (!tryCloseAd(el)) {
            el.style.display = 'none';
          }
        }
      }
    }
  }

  function sweepAds() {
    if (document.hidden) return;
    trySkipPreAd();
    const now = Date.now();
    for (const sel of TAF_AD_SELECTORS) {
      const nodes = document.querySelectorAll(sel);
      for (const el of nodes) {
        if (!el) continue;
        if (el.__hyAdLastHandled && now - el.__hyAdLastHandled < 5000) continue;
        el.__hyAdLastHandled = now;
        if (!tryCloseAd(el)) {
          el.style.display = 'none';
        }
      }
    }
    sweepFloatingPromoCards(now);
  }

  function startDomSweep() {
    // 前 30 秒快速尝试跳过前贴片
    let fastTries = 0;
    const fast = setInterval(() => {
      trySkipPreAd();
      if (++fastTries > 60) clearInterval(fast);
    }, 500);

    // 2 秒一次扫描，避免弹幕 DOM 把全页 Observer 打成高频
    setInterval(() => {
      if (!document.hidden) sweepAds();
    }, 2000);

    trySkipPreAd();
    sweepAds();
    setTimeout(sweepAds, 3000);
    setTimeout(sweepAds, 10000);
  }

  // ---------- 去广告 L2 ----------

  function makeEmptyResponse(ui, key, rspType) {
    // sendWupNew 的第 4 个参数就是响应类，优先直接 new
    if (typeof rspType === 'function') {
      try { return new rspType(); } catch (e) {}
    }

    const taf = (ui && ui.taf) || {};
    const map = {
      'mobileui.queryAd': taf.HUYA && taf.HUYA.GetAdRsp,
      'adui.queryAd': taf.HUYA && taf.HUYA.GetAdRsp,
      'adui.querySlotByPresenter': taf.AdTimeServer && taf.AdTimeServer.QuerySlotByPresenterRsp,
      'adui.getRoomAd': taf.PresenterServer && taf.PresenterServer.GetRoomAdRsp,
      'mobileui.getPresenterAd': taf.HUYA && taf.HUYA.GetPresenterAdRsp,
      'adui.getRewardAdConfig': taf.PresenterServer && taf.PresenterServer.RewardAdConfigRsp,
      'adui.getPresenterPreloadAdInfo': taf.AD && taf.AD.GetPresenterPreloadAdInfoRsp,
      'wupui.getADTask': taf.HUYA && taf.HUYA.GetADTaskRsp,
      'adui.getNegativeFeedbackList': taf.AD && taf.AD.GetAdNegativeFeedbackListRsp
    };
    const C = map[key];
    if (typeof C === 'function') {
      try { return new C(); } catch (e) {}
    }

    return {
      code: 0,
      message: '',
      data: { value: [] },
      datas: { value: [] },
      roomAd: { slotCnt: 0, slotCode: '' },
      preloadInfos: { value: [] },
      extra: { value: {} },
      adStatus: { id: '', lastTime: 0 },
      mAward: { value: {} },
      adFeedbackList: { value: [] }
    };
  }

  // 前贴片/公屏/RTB 的主通道是 ui.getADReport().getAdInfo() -> jmdJ.getAdData()，
  // 不经过 vplayerUI.sendWup2/sendWupNew；必须单独打这个单例。
  function hookADReport(ui) {
    if (!ui || ui.__hyAdReportHooked) return false;
    if (typeof ui.getADReport !== 'function') return false;

    let rep = null;
    try { rep = ui.getADReport(); } catch (e) { return false; }
    if (!rep || typeof rep.getAdInfo !== 'function') return false;

    const empty = () => Promise.resolve({ code: 0, data: { value: [] } });
    rep.getAdInfo = empty;
    ui.__hyAdReportHooked = true;

    const origGet = ui.getADReport;
    ui.getADReport = function () {
      const r = origGet.apply(this, arguments);
      try { if (r && typeof r.getAdInfo === 'function') r.getAdInfo = empty; } catch (e) {}
      return r;
    };

    log('L2 hooked getADReport().getAdInfo');
    return true;
  }

  // ---------- 去广告 L3: p.G.tafHandler 前置过滤 ----------

  function hookTafHandler(p) {
    if (!p || p.__hyTafHooked) return false;
    const h = p.G && p.G.tafHandler;
    if (!h || typeof h.addListener !== 'function') return false;

    p.__hyTafHooked = true;
    const orig = h.addListener;
    h.addListener = function (uri, cb) {
      const u = String(uri);
      if (AD_URIS.has(u)) {
        log('L3 blocked p.G.tafHandler listener', u);
        return;
      }
      return orig.apply(this, arguments);
    };
    log('L3 hooked p.G.tafHandler.addListener');
    return true;
  }

  // ---------- 统一 hook vplayerUI ----------

  function hookUI(ui) {
    if (!ui || hookedUI.has(ui)) return false;
    if (typeof ui.sendWupNew !== 'function' && typeof ui.sendWup2 !== 'function') return false;
    hookedUI.add(ui);

    try { hookADReport(ui); } catch (e) { log('hookADReport failed', e); }

    if (typeof ui.sendWupNew === 'function') {
      const origNew = ui.sendWupNew;
      ui.sendWupNew = function (servant, method, req, rspType) {
        const key = servant + '.' + method;

        // 去广告：广告 WUP 直接返回空响应
        if (AD_METHODS.has(key)) {
          log('L2 blocked sendWupNew', key);
          return Promise.resolve(makeEmptyResponse(ui, key, rspType));
        }

        const pr = origNew.apply(this, arguments);

        // 回看试看：改写 getMatchPlaybackPointPos 的 tLimit.iTrialTime
        if (method === 'getMatchPlaybackPointPos' && pr && typeof pr.then === 'function') {
          return pr.then((r) => {
            try {
              patchTrialResponse(r);
              log('trial iTrialTime ->', TRIAL_SECONDS);
            } catch (e) {
              log('patch trial failed', e);
            }
            return r;
          });
        }

        return pr;
      };
    }

    if (typeof ui.sendWup2 === 'function') {
      const orig2 = ui.sendWup2;
      ui.sendWup2 = function (servant, method, req, cb) {
        const key = servant + '.' + method;
        if (AD_METHODS.has(key)) {
          log('L2 blocked sendWup2', key);
          const rsp = makeEmptyResponse(ui, key, null);
          setTimeout(() => {
            try { if (typeof cb === 'function') cb(rsp); } catch (e) { log('L2 callback error', e); }
          }, 0);
          return;
        }
        return orig2.apply(this, arguments);
      };
    }

    // 后置兜底：hook 之后才注册的 TAF 监听也过滤掉
    if (typeof ui.addTafListener === 'function') {
      const origAdd = ui.addTafListener;
      ui.addTafListener = function (uri, cb) {
        if (AD_URIS.has(String(uri))) {
          log('L3 blocked UI TAF listener', uri);
          return;
        }
        return origAdd.apply(this, arguments);
      };
    }
    hookVcoreTaf(ui);

    scheduleTrialRefresh(ui);
    log('hooked vplayerUI (trial + adblock)');
    return true;
  }

  function hookVcoreTaf(ui) {
    const vc = ui && ui.vcore;
    if (!vc || hookedVcore.has(vc) || typeof vc.addTafListener !== 'function') return false;
    hookedVcore.add(vc);
    const origVcAdd = vc.addTafListener;
    vc.addTafListener = function (uri, cb) {
      if (AD_URIS.has(String(uri))) {
        log('L3 blocked vcore TAF listener', uri);
        return;
      }
      return origVcAdd.apply(this, arguments);
    };
    return true;
  }

  function tryHookAllOnPlayer(p) {
    hookTafHandler(p);
    const ui = p.vplayerUI;
    if (ui) {
      hookUI(ui);
      try { hookADReport(ui); } catch (e) { log('hookADReport failed', e); }
      hookVcoreTaf(ui);
    }
    return Boolean(
      p.__hyTafHooked &&
      ui &&
      hookedUI.has(ui) &&
      ui.__hyAdReportHooked &&
      ui.vcore &&
      hookedVcore.has(ui.vcore)
    );
  }

  function hookPlayerEarly(p) {
    if (!p || hookedPlayer.has(p)) return;
    hookedPlayer.add(p);

    if (tryHookAllOnPlayer(p)) return;

    let n = 0;
    const timer = setInterval(() => {
      if (tryHookAllOnPlayer(p) || ++n > 1500) {
        clearInterval(timer); // 30s
      }
    }, 20);
  }

  function wrapVPlayerCtor(v) {
    if (typeof v !== 'function' || v.__hyWrapped) return v;
    function Wrapped(...args) {
      const inst = new v(...args);
      try { hookPlayerEarly(inst); } catch (e) { log('hookPlayerEarly failed', e); }
      return inst;
    }
    Wrapped.prototype = v.prototype;
    Wrapped.__hyWrapped = true;
    try { Object.setPrototypeOf(Wrapped, v); } catch (e) {}
    log('captured VPlayer');
    return Wrapped;
  }

  function installVPlayerHook() {
    try {
      let current = (typeof W.VPlayer === 'function') ? wrapVPlayerCtor(W.VPlayer) : undefined;
      Object.defineProperty(W, 'VPlayer', {
        configurable: true,
        get() { return current; },
        set(v) {
          current = (typeof v === 'function') ? wrapVPlayerCtor(v) : v;
        }
      });
    } catch (e) {
      log('VPlayer wrap failed', e);
    }
  }

  function waitForPlayer() {
    let tries = 0;
    const timer = setInterval(() => {
      const R = W.TT_ROOM_PLAYER;
      if (R && typeof R.ready === 'function') {
        clearInterval(timer);
        try {
          R.ready((p) => { if (p) hookPlayerEarly(p); });
        } catch (e) {
          log('TT_ROOM_PLAYER.ready failed', e);
        }
      } else if (++tries > 200) {
        clearInterval(timer); // 60s
      }
    }, 300);
  }

  // ---------- main ----------

  function initDom() {
    injectCSS();
    startDomSweep();
  }

  function main() {
    try {
      W.__huyaEnhance = {
        version: '1.0.2',
        trial: TRIAL_SECONDS,
        adblock: true,
        at: Date.now()
      };
      // 兼容旧标记，方便排查
      W.__matchReplayTrial = { version: '1.0.2', trial: TRIAL_SECONDS, at: Date.now() };
      W.__huyaAdblock = { version: '1.0.2', layers: ['L1', 'L2', 'L3'], at: Date.now() };
    } catch (e) {}

    suppressPreAdFrequency();
    installVPlayerHook();
    waitForPlayer();

    if (document.documentElement) initDom();
    else document.addEventListener('DOMContentLoaded', initDom, { once: true });

    log('script loaded, trial =', TRIAL_SECONDS, 's, adblock = on');
  }

  main();
})();
