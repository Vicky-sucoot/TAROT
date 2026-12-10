/* 月下占卜：Service Worker 註冊、離線準備檢查、新版本提示 */
(function (root) {
  'use strict';
  var PRE = root.PRECACHE || { version: 'dev', files: [] };
  var CACHE = 'yuexia-' + PRE.version;
  var listeners = [];
  var updateListeners = [];
  var state = { status: 'checking', done: 0, total: PRE.files.length, message: '' };

  function emit(patch) {
    for (var k in patch) state[k] = patch[k];
    listeners.forEach(function (fn) { fn(state); });
  }

  function supported() {
    return 'serviceWorker' in navigator && 'caches' in root && root.isSecureContext !== false;
  }

  // 逐一確認必要檔案都在快取中；缺少的由頁面補抓
  function verify() {
    if (!supported()) {
      emit({ status: 'unsupported', message: '此瀏覽器或環境不支援離線功能。' });
      return Promise.resolve(false);
    }
    emit({ status: 'checking', done: 0, total: PRE.files.length });
    return caches.open(CACHE).then(function (cache) {
      var done = 0, failed = [];
      var queue = PRE.files.slice();
      function worker() {
        if (!queue.length) return Promise.resolve();
        var url = queue.shift();
        return cache.match(url).then(function (hit) {
          if (hit) return;
          return fetch(url, { cache: 'reload' }).then(function (res) {
            if (!res.ok) throw new Error(res.status);
            return cache.put(url, res);
          });
        }).catch(function () { failed.push(url); }).then(function () {
          done++;
          emit({ status: 'preparing', done: done });
          return worker();
        });
      }
      var workers = [];
      for (var i = 0; i < 6; i++) workers.push(worker());
      return Promise.all(workers).then(function () {
        if (failed.length) {
          emit({ status: 'error', message: '有 ' + failed.length + ' 個檔案未能快取。請確認網路連線後重試。' });
          return false;
        }
        // 二次確認：全部檔案都能從快取讀到
        return Promise.all(PRE.files.map(function (u) { return cache.match(u); })).then(function (hits) {
          var missing = hits.filter(function (h) { return !h; }).length;
          if (missing) { emit({ status: 'error', message: '仍有 ' + missing + ' 個檔案未快取，請重試。' }); return false; }
          // 檔案齊全後，還要等 Service Worker 安裝完成並接管，關掉 App 後離線開啟才會成功
          emit({ status: 'activating', done: PRE.files.length });
          return waitForActiveWorker().then(function (active) {
            if (!active) {
              emit({ status: 'error', message: '離線功能尚未啟用完成，請保持連線，稍後按「重試」。' });
              return false;
            }
            emit({ status: 'ready', done: PRE.files.length });
            return true;
          });
        });
      });
    }).catch(function () {
      emit({ status: 'error', message: '無法使用離線儲存空間，請重試。' });
      return false;
    });
  }

  // 等到有啟用中的 Service Worker，且目前頁面已被接管（最多等 60 秒）
  function waitForActiveWorker() {
    var timeout = new Promise(function (r) { setTimeout(function () { r(null); }, 60000); });
    var active = navigator.serviceWorker.ready.then(function (reg) {
      if (navigator.serviceWorker.controller) return true;
      // 第一次安裝：activate 時會 clients.claim() 接管目前頁面
      return new Promise(function (resolve) {
        navigator.serviceWorker.addEventListener('controllerchange', function () { resolve(true); });
        setTimeout(function () { resolve(!!(reg.active && reg.active.state === 'activated')); }, 10000);
      });
    });
    return Promise.race([active, timeout]).then(function (v) { return !!v; });
  }

  var waitingWorker = null;
  function onUpdate(fn) { updateListeners.push(fn); }

  function watchRegistration(reg) {
    function check(w) {
      if (!w) return;
      if (w.state === 'installed' && navigator.serviceWorker.controller) {
        waitingWorker = w;
        updateListeners.forEach(function (fn) { fn(); });
      }
    }
    if (reg.waiting && navigator.serviceWorker.controller) check(reg.waiting);
    reg.addEventListener('updatefound', function () {
      var w = reg.installing;
      if (w) w.addEventListener('statechange', function () { check(w); });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') reg.update().catch(function () {});
    });
  }

  function applyUpdate() {
    if (!waitingWorker) { location.reload(); return; }
    var reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloaded) return; reloaded = true; location.reload();
    });
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(function () { if (!reloaded) location.reload(); }, 3000);
  }

  // updateViaCache: 'none'：檢查更新時，sw.js 與它匯入的 precache-manifest.js 都略過 HTTP 快取，
  // 避免拿到舊的版本清單（GitHub Pages 會讓瀏覽器快取檔案約 10 分鐘），造成「重新載入後仍是舊版」。
  function start() {
    if (!supported()) { emit({ status: 'unsupported', message: '此瀏覽器或環境不支援離線功能。' }); return; }
    navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).then(function (reg) {
      watchRegistration(reg);
      return verify();
    }).catch(function () {
      emit({ status: 'error', message: '離線功能啟用失敗，請重試。' });
    });
  }

  // 重試：請瀏覽器重新檢查／安裝 Service Worker，再重新驗證
  function retry() {
    if (!supported()) return verify();
    return navigator.serviceWorker.getRegistration().then(function (reg) {
      if (!reg) return navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
      if (!reg.active) return reg.update().catch(function () {});
    }).catch(function () {}).then(verify);
  }

  root.OFFLINE = {
    start: start,
    verify: verify,
    retry: retry,
    applyUpdate: applyUpdate,
    onUpdate: onUpdate,
    subscribe: function (fn) { listeners.push(fn); fn(state); },
    get state() { return state; }
  };
})(typeof self !== 'undefined' ? self : this);
