/*
 * native-shim.js — runs inside the iOS app only (does nothing in a normal browser).
 * Loaded BEFORE all of the page's own scripts.
 *
 * 1. Blob/"download" exports  -> WKWebView ignores <a download>. We intercept it,
 *    write the file to the app cache and open the iOS share sheet
 *    ("Save to Files", AirDrop, etc.).
 * 2. localStorage safety net  -> mirrors localStorage to Documents/study-dashboard-backup/
 *    (visible in the Files app). If iOS ever wipes the WebView storage and the app starts
 *    with an empty localStorage, the data is restored from that file once.
 * 3. Clipboard                -> uses the native Clipboard plugin.
 */
(function () {
  'use strict';
  var cap = window.Capacitor;
  var isNative = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  if (!isNative) return;

  function plugin(name) {
    try {
      if (cap.Plugins && cap.Plugins[name]) return cap.Plugins[name];
      if (typeof cap.registerPlugin === 'function') return cap.registerPlugin(name);
    } catch (e) { /* ignore */ }
    return null;
  }

  /* ---------- 1. Downloads ---------- */
  var blobs = new Map();
  var origCreate = URL.createObjectURL.bind(URL);
  var origRevoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = function (obj) {
    var u = origCreate(obj);
    try { if (obj instanceof Blob) blobs.set(u, obj); } catch (e) { /* ignore */ }
    return u;
  };
  URL.revokeObjectURL = function (u) {
    // The page revokes right after click(); keep our own reference a little longer.
    setTimeout(function () { blobs.delete(u); }, 120000);
    return origRevoke(u);
  };

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result); resolve(s.slice(s.indexOf(',') + 1)); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }

  function saveAndShare(blob, filename) {
    var FS = plugin('Filesystem'), Share = plugin('Share');
    if (!FS || !Share) { alert('Export failed: native plugin not available.'); return Promise.resolve(); }
    var safe = String(filename || ('export-' + Date.now())).replace(/[\\\/:*?"<>|]/g, '_');
    return blobToBase64(blob)
      .then(function (b64) {
        return FS.writeFile({ path: 'exports/' + safe, data: b64, directory: 'CACHE', recursive: true });
      })
      .then(function (r) { return Share.share({ title: safe, url: r.uri }); })
      .catch(function (e) {
        var msg = String((e && e.message) || e || '');
        if (/cancel/i.test(msg)) return;
        console.error('[native-shim] export failed', e);
        alert('Export failed: ' + msg);
      });
  }

  function handleDownloadAnchor(a) {
    var href = a.href || '';
    var name = a.getAttribute('download') || 'download';
    if (href.indexOf('blob:') === 0 && blobs.has(href)) { saveAndShare(blobs.get(href), name); return true; }
    if (href.indexOf('data:') === 0) {
      fetch(href).then(function (r) { return r.blob(); }).then(function (b) { return saveAndShare(b, name); });
      return true;
    }
    return false;
  }

  var origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download') && handleDownloadAnchor(this)) return;
    return origAnchorClick.apply(this, arguments);
  };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (a && handleDownloadAnchor(a)) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  /* ---------- 2. localStorage backup / restore ---------- */
  var FS = plugin('Filesystem');
  var BACKUP_PATH = 'study-dashboard-backup/localstorage.json';
  var restoreDone = false;
  var dirty = false;
  var timer = null;

  var wasEmpty = false, coldStart = false;
  try {
    wasEmpty = localStorage.length === 0;
    coldStart = !sessionStorage.getItem('__native_shim_boot');   // true only on a fresh app launch
    sessionStorage.setItem('__native_shim_boot', '1');
  } catch (e) { /* ignore */ }

  function snapshot() {
    var o = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      o[k] = localStorage.getItem(k);
    }
    return o;
  }

  function writeBackup() {
    timer = null;
    if (!restoreDone || !FS || !dirty) return Promise.resolve();
    dirty = false;
    var snap = snapshot();
    if (!Object.keys(snap).length) return Promise.resolve();
    return FS.writeFile({
      path: BACKUP_PATH,
      data: JSON.stringify({ v: 1, savedAt: new Date().toISOString(), data: snap }),
      directory: 'DOCUMENTS',
      encoding: 'utf8',
      recursive: true
    }).catch(function (e) { dirty = true; console.warn('[native-shim] backup failed', e); });
  }

  function markDirty() {
    dirty = true;
    if (!timer) timer = setTimeout(writeBackup, 5000);   // throttled: at most one write / 5 s
  }

  var P = Storage.prototype;
  var oSet = P.setItem, oRem = P.removeItem, oClr = P.clear;
  P.setItem = function () { var r = oSet.apply(this, arguments); if (this === window.localStorage) markDirty(); return r; };
  P.removeItem = function () { var r = oRem.apply(this, arguments); if (this === window.localStorage) markDirty(); return r; };
  P.clear = function () { var r = oClr.apply(this, arguments); if (this === window.localStorage) markDirty(); return r; };

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { dirty = true; writeBackup(); }
  });
  window.addEventListener('pagehide', function () { dirty = true; writeBackup(); });

  if (wasEmpty && coldStart && FS) {
    FS.readFile({ path: BACKUP_PATH, directory: 'DOCUMENTS', encoding: 'utf8' })
      .then(function (res) {
        var obj = JSON.parse(String(res.data || '{}'));
        var d = obj && obj.data ? obj.data : null;
        var keys = d ? Object.keys(d) : [];
        if (!keys.length) { restoreDone = true; return; }
        oClr.call(localStorage);
        keys.forEach(function (k) { oSet.call(localStorage, k, d[k]); });
        console.log('[native-shim] restored ' + keys.length + ' localStorage keys from backup');
        restoreDone = true;
        location.reload();
      })
      .catch(function () { restoreDone = true; });   // no backup yet = first install
  } else {
    restoreDone = true;
    if (!wasEmpty) markDirty();   // make sure an existing install gets a first backup
  }

  window.__nativeShim = { backupNow: function () { dirty = true; return writeBackup(); }, backupPath: BACKUP_PATH };

  /* ---------- 3. Clipboard ---------- */
  var CB = plugin('Clipboard');
  if (CB) {
    var nativeClip = {
      writeText: function (t) { return CB.write({ string: String(t) }); },
      readText: function () { return CB.read().then(function (r) { return (r && r.value) || ''; }); }
    };
    try { Object.defineProperty(navigator, 'clipboard', { value: nativeClip, configurable: true }); } catch (e) { /* ignore */ }
    try { if (!window.isSecureContext) Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true }); } catch (e) { /* ignore */ }
  }
})();
