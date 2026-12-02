// ==UserScript==
// @name         Huya 实时回看试看延长（ScriptCat）
// @namespace    local.huya.matchreplay
// @version      1.0.1
// @description  将虎牙直播间 matchReplay 客户端试看额度改为 7 天；仅用于自有账号/本地研究
// @author       local
// @match        https://www.huya.com/*
// @run-at       document-start
// @grant        unsafeWindow
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  // 7 天。setTimeout 的最大延迟约 24.8 天，TRIAL_SECONDS 不要超过 2147483。
  const TRIAL_SECONDS = 604800;
  const TAG = '[matchReplay]';
  const REFRESH_DELAYS = [800, 3000];

  // ScriptCat 默认在沙箱里执行；unsafeWindow 才是页面真正的 window。
  const W = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
  if (W.__huyaEnhance || W.__matchReplayTrial) return;

  const hookedUI = new WeakSet();
  const hookedPlayer = new WeakSet();
  const refreshTimers = new WeakSet();

  const log = (...args) => {
    try { console.log(TAG, ...args); } catch (e) {}
  };

  function patchPointPosResponse(r) {
    if (!r) return r;
    if (!r.tLimit) r.tLimit = {};
    r.tLimit.iTrialTime = TRIAL_SECONDS;
    return r;
  }

  function hookUI(ui) {
    if (!ui || hookedUI.has(ui)) return false;
    if (typeof ui.sendWupNew !== 'function') return false;

    hookedUI.add(ui);

    const origSendWupNew = ui.sendWupNew;
    ui.sendWupNew = function (servant, method, req, rspType) {
      const pr = origSendWupNew.apply(this, arguments);

      if (method === 'getMatchPlaybackPointPos' && pr && typeof pr.then === 'function') {
        return pr.then((r) => {
          try {
            patchPointPosResponse(r);
            log('getMatchPlaybackPointPos -> iTrialTime', TRIAL_SECONDS);
          } catch (e) {
            log('patch response failed', e);
          }
          return r;
        });
      }

      return pr;
    };

    log('hooked vplayerUI.sendWupNew');
    scheduleRefresh(ui);
    return true;
  }

  function scheduleRefresh(ui) {
    if (!ui || refreshTimers.has(ui)) return;
    refreshTimers.add(ui);

    // 首次 getMatchPlaybackPointPos 可能已经在 hook 之前完成。
    // 触发 VIDEO_PLAY 会让回看模块重新执行 rt()，把补丁后的额度写回 vipTrialTime。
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

  function hookPlayer(p) {
    if (!p || hookedPlayer.has(p)) return;
    hookedPlayer.add(p);

    if (hookUI(p.vplayerUI)) return;

    // vplayerUI 可能比 VPlayer 实例晚一点挂上去。
    let tries = 0;
    const timer = setInterval(() => {
      if (hookUI(p.vplayerUI)) {
        clearInterval(timer);
      } else if (++tries > 150) {
        clearInterval(timer); // 30 秒后放弃
      }
    }, 200);
  }

  // 方案 A：拦截 window.VPlayer 构造，拿到页面创建的播放器实例。
  function wrapVPlayerCtor(v) {
    if (typeof v !== 'function' || v.__hyWrapped) return v;
    function Wrapped(...args) {
      const inst = new v(...args);
      try { hookPlayer(inst); } catch (e) { log('hookPlayer failed', e); }
      return inst;
    }
    Wrapped.prototype = v.prototype;
    Wrapped.__hyWrapped = true;
    try { Object.setPrototypeOf(Wrapped, v); } catch (e) {}
    log('captured VPlayer');
    return Wrapped;
  }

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

  // 方案 B：TT_ROOM_PLAYER.ready 兜底；即使方案 A 没赶上，也能拿到实例。
  (function waitRoomPlayer() {
    let tries = 0;
    const timer = setInterval(() => {
      const R = W.TT_ROOM_PLAYER;
      if (R && typeof R.ready === 'function') {
        clearInterval(timer);
        try {
          R.ready((p) => hookPlayer(p));
        } catch (e) {
          log('TT_ROOM_PLAYER.ready failed', e);
        }
      } else if (++tries > 600) {
        clearInterval(timer); // 60 秒后放弃
      }
    }, 100);
  })();

  try { W.__matchReplayTrial = { version: '1.0.1', trial: TRIAL_SECONDS, at: Date.now() }; } catch (e) {}
  log('script loaded, trial =', TRIAL_SECONDS, 's');
})();

