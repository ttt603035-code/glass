/* NAV SHELL — four-tab bottom navigation + drawer gesture helpers.
 * Outer layout only. It re-uses the app's own functions (switchModule,
 * switchStudyResource, switchStudyResourceSubject, initSidebarState) and never
 * touches app data or existing localStorage keys. Every step is wrapped so a
 * failure here can never break the app itself. */
(function () {
  'use strict';
  if (window.__lgShell) return;
  window.__lgShell = true;

  /* Icons: Lucide (https://lucide.dev) — ISC License, Copyright (c) Lucide Contributors.
     house / book-open / clipboard-check / calendar, geometry unchanged (24x24 grid, stroke 2, round caps+joins). */
  var ICONS = {
    home:     '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    study:    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg>',
    practice: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/></svg>',
    planner:  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>'
  };

  var ORDER = ['home', 'study', 'practice', 'planner'];
  var GROUPS = {
    home:     { label: 'Home',     modules: ['home'] },
    study:    { label: 'Study',    modules: ['resources'] },
    practice: { label: 'Practice', modules: ['quiz', 'reading', 'progress_check', 'review', 'translation_journal'], dflt: 'quiz' },
    planner:  { label: 'Planner',  modules: ['study_calendar', 'weekly_planner', 'roadmap'], dflt: 'study_calendar' }
  };
  var LABEL = {
    quiz: 'Quiz Hub', reading: 'Reading', progress_check: 'Progress Check', review: 'Review',
    translation_journal: 'Translation Journal',
    study_calendar: 'Calendar', weekly_planner: 'Weekly AI Planner', roadmap: 'Study Roadmap'
  };
  var last = { practice: GROUPS.practice.dflt, planner: GROUPS.planner.dflt };   // in-memory only

  var nav, pill, tabs = {}, syncing = false;

  /* ---- Native tab bar mode -------------------------------------------------
     Inside the iOS app on iOS 26+, the bottom bar is the SYSTEM SwiftUI TabView and the
     Swift side sets window.__lgNativeTabs before this script runs. In that mode the HTML
     bar is not built; tab changes are exchanged with Swift through the "lgNative" message
     handler. In Safari / home-screen web app / older iOS the flag is absent and nothing
     below changes. */
  var NATIVE = !!window.__lgNativeTabs;
  /* The capsule row under each tab is drawn by iOS with the system Liquid Glass material, but only
     when Swift says it could create that view (window.__lgGlassRow, set at document start on iOS 26+).
     If the flag is missing the HTML row below is shown as usual. */
  var GLASS_ROW = NATIVE && !!window.__lgGlassRow;
  /* The phone top bar's "⋯" button can be drawn by iOS with the system Liquid Glass material too
     (window.__lgGlassBtn, set at document start on iOS 26+). */
  var GLASS_BTN = NATIVE && !!window.__lgGlassBtn;
  var lastPosted = null;
  function postNative(msg) {
    try { window.webkit.messageHandlers.lgNative.postMessage(msg); } catch (e) { /* not in the app */ }
  }
  // Swift passes the real safe-area insets (incl. the system tab bar) -> same --safe-* tokens the CSS already uses
  window.__lgSetInsets = function (t, r, b, l) {
    var st = document.documentElement.style;
    st.setProperty('--safe-top', (+t || 0) + 'px');
    st.setProperty('--safe-right', (+r || 0) + 'px');
    st.setProperty('--safe-bottom', (+b || 0) + 'px');
    st.setProperty('--safe-left', (+l || 0) + 'px');
    setTimeout(function () { safe(reportSubBar); safe(reportGlassBtn); }, 0);   // the panels and the top bar moved
  };

  function safe(fn) { try { return fn(); } catch (e) { console.warn('[nav-shell]', e); } }
  function curModule() { try { return appState.currentModule; } catch (e) { return null; } }
  function groupOf(mod) {
    for (var i = 0; i < ORDER.length; i++) if (GROUPS[ORDER[i]].modules.indexOf(mod) !== -1) return ORDER[i];
    return null;
  }
  function isMobile() {
    try { return typeof isMobileViewport === 'function' ? isMobileViewport() : window.innerWidth <= 768; }
    catch (e) { return window.innerWidth <= 768; }
  }
  function mainEl() { return document.getElementById('mainContent'); }

  /* ---------------- bottom bar ---------------- */
  function buildNav() {
    if (document.getElementById('lgNav')) return;
    nav = document.createElement('nav');
    nav.id = 'lgNav'; nav.className = 'lg-nav'; nav.setAttribute('aria-label', 'Main navigation');
    pill = document.createElement('div');
    pill.className = 'lg-pill'; pill.setAttribute('data-i', '-1');
    var lens = document.createElement('div'); lens.className = 'lg-lens'; pill.appendChild(lens);
    ORDER.forEach(function (key) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'lg-tab'; b.setAttribute('data-tab', key);
      b.setAttribute('aria-label', GROUPS[key].label);
      b.innerHTML = ICONS[key] + '<span>' + GROUPS[key].label + '</span>';
      b.addEventListener('click', function () { safe(function () { go(key); }); });
      pill.appendChild(b); tabs[key] = b;
    });
    nav.appendChild(pill);
    document.body.appendChild(nav);
  }

  function clearSearchIfAny() {
    try {
      if (appState.searchQuery) {
        appState.searchQuery = '';
        var inp = document.getElementById('globalSearch'); if (inp) inp.value = '';
      }
    } catch (e) { /* ignore */ }
  }

  function go(group) {
    var cur = curModule();
    var same = groupOf(cur) === group;
    var searching = false;
    try { searching = !!appState.searchQuery; } catch (e) { /* ignore */ }
    if (same && !searching) {                       // tapping the active tab -> scroll to top
      var m = mainEl(); if (m && m.scrollTo) m.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    clearSearchIfAny();
    if (group === 'home') return switchModule('home');
    if (group === 'study') return switchStudyResource();            // keeps last subject
    return switchModule(last[group] || GROUPS[group].dflt);
  }

  /* ---------------- secondary chip row ----------------
     The row scrolls away with the content (not sticky).
     In the app on iOS 26+ the row itself is drawn by iOS with the system Liquid Glass material
     (see "native Liquid Glass chip row" below); the HTML row then only reserves the space. */
  var curChips = [];
  function chipsFor(group, cur) {
    var out = [];
    if (group === 'study') {
      var items = document.querySelectorAll('#sidebarResourceSubjects .capsule-item[data-resource-subject]');
      Array.prototype.forEach.call(items, function (it) {
        var key = it.getAttribute('data-resource-subject');
        var dot = it.querySelector('.icon > span');
        var labelEl = it.children.length ? it.children[it.children.length - 1] : null;   // label is the last direct child
        out.push({
          id: key,
          label: ((labelEl ? labelEl.textContent : it.textContent) || '').trim() || key,
          color: dot && dot.style ? dot.style.background : '',
          selected: it.classList.contains('active'),
          run: function () { clearSearchIfAny(); switchStudyResourceSubject(key); }
        });
      });
    } else if (GROUPS[group] && GROUPS[group].modules.length > 1) {
      GROUPS[group].modules.forEach(function (mod) {
        out.push({
          id: mod, label: LABEL[mod] || mod, color: '', selected: mod === cur,
          run: function () { clearSearchIfAny(); switchModule(mod); }
        });
      });
    }
    return out;
  }

  function syncSubnav(group, cur) {
    var main = mainEl(); if (!main) return;
    var chips = group ? chipsFor(group, cur) : [];
    var bar = document.getElementById('lgSubnav');
    var searching = false;
    try { searching = !!appState.searchQuery; } catch (e) { /* ignore */ }
    if (!chips.length || searching) { if (bar) bar.remove(); curChips = []; reportSubBar(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'lgSubnav'; bar.className = 'lg-subnav'; bar.setAttribute('role', 'tablist');
      if (GLASS_ROW) bar.classList.add('lg-subnav-native');    // placeholder only: iOS draws the real glass row on top
    }
    bar.textContent = '';
    var selectedEl = null;
    chips.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'lg-chip'; b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', c.selected ? 'true' : 'false');
      if (c.color) { var d = document.createElement('span'); d.className = 'lg-dot'; d.style.background = c.color; b.appendChild(d); }
      var t = document.createElement('span'); t.textContent = c.label; b.appendChild(t);
      b.addEventListener('click', function () { safe(c.run); });
      bar.appendChild(b);
      if (c.selected) selectedEl = b;
    });
    if (main.firstElementChild !== bar) main.insertBefore(bar, main.firstElementChild);
    if (selectedEl && !GLASS_ROW) bar.scrollLeft = Math.max(0, selectedEl.offsetLeft - (bar.clientWidth - selectedEl.offsetWidth) / 2);
    curChips = chips;
    reportSubBar();
  }

  /* ---------------- native Liquid Glass chip row (app, iOS 26+) ----------------
     Swift draws the row with the system glass material on top of the web view, exactly where the
     HTML placeholder is. The page tells Swift what to show and where; Swift tells the page which
     chip was tapped. While the list scrolls the row follows the placeholder and disappears under
     the top bar, so it never stays pinned. No-op outside the app. */
  var lastSub = { visible: false };
  var SUB_MARGIN = 24;                               // room above the row for the glass shadow
  function hex2(v) { return ('0' + Math.round(parseFloat(v)).toString(16)).slice(-2); }
  function cssColorToHex(css) {
    if (!css) return '';
    try {
      var p = document.createElement('span');
      p.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden;background:' + css;
      (document.body || document.documentElement).appendChild(p);
      var c = getComputedStyle(p).backgroundColor || '';
      p.remove();
      var m = c.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
      return m ? ('#' + hex2(m[1]) + hex2(m[2]) + hex2(m[3])).toUpperCase() : '';
    } catch (e) { return ''; }
  }
  function isDarkNow() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t === 'dark') return true;
    if (t === 'light') return false;
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
  }
  function subBarGeom() {
    var bar = document.getElementById('lgSubnav'), main = mainEl();
    if (!bar || !main) return null;
    var b = bar.getBoundingClientRect(), m = main.getBoundingClientRect();
    var cs = getComputedStyle(main);
    var padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
    var natural = 10, kids = bar.children;           // padding 5px each side + chip widths + 2px gaps
    for (var i = 0; i < kids.length; i++) natural += kids[i].offsetWidth + (i ? 2 : 0);
    var top = Math.max(b.top - SUB_MARGIN, m.top), bottom = Math.min(b.bottom, m.bottom);
    return {
      x: m.left + padL, y: top, w: Math.max(0, main.clientWidth - padL - padR), h: b.height,
      cw: Math.ceil(natural), clipH: Math.max(0, bottom - top), offY: Math.max(0, b.top - top),
      mx: Math.max(0, Math.min(SUB_MARGIN, padL))   // horizontal room for the glass shadow (never past the content column)
    };
  }
  /* The glass row is drawn by iOS on top of the whole web view, so it would also float above a sheet,
     dialog or panel that the page opens. Whenever anything that is not the content itself covers the
     row, the row steps aside (the page keeps its invisible placeholder, so nothing shifts). */
  function subBarCovered(g) {
    if (!document.elementsFromPoint) return false;
    var main = mainEl(); if (!main) return false;
    var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    var w = Math.min(g.cw, g.w), y = g.y + g.clipH / 2;
    var xs = [g.x + 4, g.x + w / 2, g.x + w - 4];
    for (var i = 0; i < xs.length; i++) {
      var x = xs[i];
      if (x < 0 || y < 0 || x >= vw || y >= vh) continue;       // outside the viewport: nothing to check
      var stack = document.elementsFromPoint(x, y), onContent = false;
      for (var j = 0; j < stack.length; j++) {
        if (stack[j] === main) { onContent = true; break; }
        if (!main.contains(stack[j])) return true;               // something on top that is not the content
      }
      if (!onContent) return true;
    }
    return false;
  }
  var coverRaf = 0;
  function watchCover() {
    if (!window.MutationObserver) return;
    try {
      new MutationObserver(function () {
        if (coverRaf) return;
        coverRaf = requestAnimationFrame(function () { coverRaf = 0; safe(reportSubBar); safe(reportGlassBtn); });
      }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'open', 'hidden'] });
    } catch (e) { /* ignore */ }
  }
  function reportSubBar() {
    if (!GLASS_ROW) return;
    var bar = document.getElementById('lgSubnav');
    var g = bar && curChips.length ? subBarGeom() : null;
    if (g && subBarCovered(g)) g = null;                           // a sheet is open: the glass row steps aside
    if (!g) {
      if (lastSub.visible !== false) { lastSub = { visible: false }; postNative({ type: 'subbar', visible: false }); }
      return;
    }
    var tint = resolvedAccent(), dark = isDarkNow();
    var chips = curChips.map(function (c) { return { id: c.id, label: c.label, color: cssColorToHex(c.color), sel: !!c.selected }; });
    var key = JSON.stringify([chips, tint, dark, Math.round(g.x), Math.round(g.w), Math.round(g.h), g.cw, g.mx]);
    if (key !== lastSub.key) {
      lastSub = { key: key, visible: true };
      postNative({
        type: 'subbar', visible: true, x: g.x, y: g.y, w: g.w, h: g.h, cw: g.cw, clipH: g.clipH, offY: g.offY, mx: g.mx,
        tint: tint, dark: dark, chips: chips
      });
    } else {
      reportSubBarMove(g);
    }
  }
  function reportSubBarMove(g) {
    if (!g) return;
    var k = Math.round(g.y) + '|' + Math.round(g.clipH) + '|' + Math.round(g.offY);
    if (k === lastSub.move) return;
    lastSub.move = k;
    postNative({ type: 'subbarMove', y: g.y, clipH: g.clipH, offY: g.offY });
  }
  var subRaf = 0;
  function onAnyScroll() {
    if (!GLASS_ROW || subRaf) return;
    subRaf = requestAnimationFrame(function () { subRaf = 0; safe(function () { reportSubBarMove(subBarGeom()); }); });
  }
  /* Layout changes (sidebar toggled, module re-rendered, rotation): re-send the geometry after the page settles. */
  function scheduleSubBarReport() {
    if (!GLASS_ROW) return;
    setTimeout(function () { safe(reportSubBar); }, 60);
    setTimeout(function () { safe(reportSubBar); }, 360);
  }
  function subbarTap(id) {
    for (var i = 0; i < curChips.length; i++) if (curChips[i].id === id) { safe(curChips[i].run); return; }
  }

  /* ---------------- native Liquid Glass "⋯" button (phone top bar; app, iOS 26+) ----------------
     The page keeps its own button (layout, popover logic, fallback). It tells Swift where the button is;
     Swift puts a system glass button on top of it and answers: "mine is on screen" -> the page's button
     becomes invisible (opacity 0, still measurable and still working). A tap on the glass button comes
     back here. Whenever the page's button is not shown or is covered, the glass button steps aside. */
  var lastGlass = { visible: false };
  function glassBtnCovered(el, b) {
    if (!document.elementsFromPoint || !topbarEl) return false;
    var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    var cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    if (cx < 0 || cy < 0 || cx >= vw || cy >= vh) return true;            // off screen
    var stack = document.elementsFromPoint(cx, cy);
    for (var i = 0; i < stack.length; i++) {
      var n = stack[i];
      if (n === el || topbarEl.contains(n)) return false;                 // the button itself, or the top bar it lives in
      if (n.contains(topbarEl)) continue;                                 // an ancestor of the top bar
      return true;                                                        // something else is on top (scrim, sheet, drawer)
    }
    return true;
  }
  function reportGlassBtn() {
    if (!GLASS_BTN) return;
    var el = document.getElementById('lgMoreBtn'), r = null;
    if (el && getComputedStyle(el).display !== 'none') {
      var b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0 && !glassBtnCovered(el, b)) r = b;
    }
    if (!r) {
      if (lastGlass.visible !== false) { lastGlass = { visible: false }; postNative({ type: 'glassBtn', visible: false }); }
      return;
    }
    var dark = isDarkNow();
    var key = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), dark].join('|');
    if (key !== lastGlass.key) {
      lastGlass = { key: key, visible: true };
      postNative({ type: 'glassBtn', visible: true, x: r.left, y: r.top, w: r.width, h: r.height, dark: dark });
    }
  }
  function scheduleGlassBtnReport() {
    setTimeout(function () { safe(reportGlassBtn); }, 60);
    setTimeout(function () { safe(reportGlassBtn); }, 360);
  }
  function glassBtnTap(id) {
    if (id === 'more') { safe(function () { setMore(!moreOpen()); }); return; }
    var el = document.getElementById(id); if (el) el.click();
  }
  function glassBtnOn(id, on) {
    if (id === 'more') document.documentElement.classList.toggle('lg-glass-on', !!on);
  }

  /* ---------------- state sync ---------------- */
  function sync() {
    if (syncing) return;
    syncing = true;
    try {
      var cur = curModule();
      var g = groupOf(cur);
      if (g && last[g] !== undefined && GROUPS[g].modules.length > 1) last[g] = cur;
      if (NATIVE && g && g !== lastPosted) { lastPosted = g; postNative({ type: 'group', group: g }); }
      if (pill) {
        pill.setAttribute('data-i', String(ORDER.indexOf(g)));
        pill.style.setProperty('--i', String(Math.max(0, ORDER.indexOf(g))));
        ORDER.forEach(function (k) { tabs[k].setAttribute('aria-current', k === g ? 'page' : 'false'); });
      }
      syncSubnav(g, cur);
      safe(reportGlassBtn);                              // the top bar may have been re-rendered
    } finally { syncing = false; }
  }

  function wrap(name) {
    var orig = window[name];
    if (typeof orig !== 'function' || orig.__lgWrapped) return;
    var w = function () {
      var r;
      try { r = orig.apply(this, arguments); } finally { safe(sync); }
      return r;
    };
    w.__lgWrapped = true;
    window[name] = w;
  }
  /* same idea for the light/dark mode: after it changes, the native tab bar tint must be re-sent */
  function wrapTheme(name) {
    var orig = window[name];
    if (typeof orig !== 'function' || orig.__lgWrapped) return;
    var w = function () {
      var r;
      try { r = orig.apply(this, arguments); } finally { safe(postTheme); }
      return r;
    };
    w.__lgWrapped = true;
    window[name] = w;
  }

  /* ---------------- drawer: swipe-left to close ---------------- */
  function drawerOpen() {
    var a = document.querySelector('.app');
    return !!a && isMobile() && getLayoutMode() !== 'fullscreen' && !a.classList.contains('sidebar-collapsed');
  }
  function closeDrawer() {
    try { sidebarCollapsed = true; initSidebarState(); }
    catch (e) { if (typeof toggleSidebar === 'function') toggleSidebar(); }
    scheduleSubBarReport();                           // the content column may have changed width
  }
  var sx = 0, sy = 0, st = 0, tracking = false;
  document.addEventListener('touchstart', function (e) {
    if (!drawerOpen() || !e.touches || !e.touches.length) { tracking = false; return; }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); tracking = true;
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!tracking) return; tracking = false;
    var t = e.changedTouches && e.changedTouches[0]; if (!t) return;
    var dx = t.clientX - sx, dy = t.clientY - sy;
    if (dx < -56 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - st < 700) safe(closeDrawer);
  }, { passive: true });

  /* ---------------- hide the bar while typing ---------------- */
  var TEXTY = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]):not([type=range]):not([type=color]),textarea,select,[contenteditable=""],[contenteditable="true"]';
  document.addEventListener('focusin', function (e) {
    if (e.target && e.target.matches && e.target.matches(TEXTY)) document.body.classList.add('lg-typing');
  });
  document.addEventListener('focusout', function () {
    setTimeout(function () {
      var a = document.activeElement;
      if (!a || !a.matches || !a.matches(TEXTY)) document.body.classList.remove('lg-typing');
    }, 90);
  });


  /* ---------------- phone: "⋯" menu (re-uses the original 4 buttons; CSS shows them as a popover) ---------------- */
  var moreBtn = null, topbarEl = null;
  function moreOpen() { return !!topbarEl && topbarEl.classList.contains('lg-more-open'); }
  function setMore(open) {
    if (!topbarEl || !moreBtn) return;
    topbarEl.classList.toggle('lg-more-open', !!open);
    moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function buildMore() {
    topbarEl = document.querySelector('.topbar');
    if (!topbarEl || document.getElementById('lgMoreBtn')) return;
    moreBtn = document.createElement('button');
    moreBtn.id = 'lgMoreBtn'; moreBtn.type = 'button'; moreBtn.className = 'apple-btn lg-more';
    moreBtn.setAttribute('aria-label', 'More'); moreBtn.setAttribute('aria-haspopup', 'true');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18.5" cy="12" r="1.8"/></svg>';
    topbarEl.appendChild(moreBtn);                      // after .topbar-actions
    moreBtn.addEventListener('click', function (e) { e.stopPropagation(); setMore(!moreOpen()); });
    var actions = topbarEl.querySelector('.topbar-actions');
    if (actions) actions.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('button')) setTimeout(function () { setMore(false); }, 0);   // original onclick runs first
    });
    document.addEventListener('click', function (e) {
      if (moreOpen() && !(e.target.closest && e.target.closest('.topbar-actions'))) setMore(false);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMore(false); });
    window.addEventListener('resize', function () { setMore(false); });
    window.addEventListener('orientationchange', function () { setMore(false); });
  }

  /* ---------------- accent colour (drives the existing --accent tokens via html[data-accent]) ---------------- */
  var ACCENT_KEY = 'studyhub_accent_color';           // new, independent key; studyhub_theme_mode untouched
  var ACCENT_CUSTOM_KEY = 'studyhub_accent_custom';   // palette derived from the colour picked in the system colour picker
  var ACCENT_VARS = ['--accent', '--accent-hover', '--accent-ink', '--accent-text'];
  var ACCENTS = [
    { k: 'default',     en: 'Default (Black)', zh: '默认（黑色）' },
    { k: 'lavender',    en: 'Lavender Mist',   zh: '灰雾薰衣草' },
    { k: 'rose',        en: 'Dusty Rose',      zh: '奶雾豆沙' },
    { k: 'sage',        en: 'Sage Green',      zh: '鼠尾草绿' },
    { k: 'haze-blue',   en: 'Haze Blue',       zh: '雾霾蓝' },
    { k: 'oat',         en: 'Oat Milk Tea',    zh: '燕麦奶茶' },
    { k: 'apricot',     en: 'Nude Apricot',    zh: '裸杏粉' },
    { k: 'olive',       en: 'Muted Olive',     zh: '灰调橄榄' },
    { k: 'cashmere',    en: 'Cashmere Taupe',  zh: '羊绒灰棕' },
    { k: 'cream',       en: 'Cream Yellow',    zh: '奶油黄' },
    { k: 'haze-purple', en: 'Haze Purple',     zh: '雾霾紫' }
  ];
  // A choice saved with the previous palette keeps working: map it to the closest soft colour.
  var LEGACY_ACCENTS = { blue: 'haze-blue', purple: 'haze-purple', pink: 'rose', green: 'sage', brown: 'oat' };
  function isZh() { try { return appLanguage === 'zh'; } catch (e) { return false; } }
  function getAccent() {
    var v = null;
    try { v = localStorage.getItem(ACCENT_KEY); } catch (e) { /* ignore */ }
    if (v && LEGACY_ACCENTS[v]) {
      v = LEGACY_ACCENTS[v];
      try { localStorage.setItem(ACCENT_KEY, v); } catch (e) { /* ignore */ }
    }
    if (v === 'custom' && getCustomPalette()) return 'custom';
    return ACCENTS.some(function (a) { return a.k === v; }) ? v : 'default';
  }

  /* ---- any colour: picked with the system colour picker (<input type="color">, the same control the
     subject colours use). The page only stores the colour; the four accent tokens are derived from it. */
  function getCustomPalette() {
    try {
      var p = JSON.parse(localStorage.getItem(ACCENT_CUSTOM_KEY) || 'null');
      return p && /^#[0-9A-F]{6}$/.test(p.base) ? p : null;
    } catch (e) { return null; }
  }
  function paletteFromHex(hex) {
    var base = [parseInt(hex.substr(1, 2), 16), parseInt(hex.substr(3, 2), 16), parseInt(hex.substr(5, 2), 16)];
    function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    function lum(c) { return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]); }
    function ratio(l1, l2) { return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }
    function toHex(c) { return '#' + c.map(function (v) { return ('0' + Math.round(Math.max(0, Math.min(255, v))).toString(16)).slice(-2); }).join('').toUpperCase(); }
    function mix(c, t, k) { return [c[0] + (t - c[0]) * k, c[1] + (t - c[1]) * k, c[2] + (t - c[2]) * k]; }
    function inkFor(c) { var L = lum(c); return ratio(L, 1) >= ratio(L, lum([29, 29, 31])) ? '#FFFFFF' : '#1D1D1F'; }   // text ON the accent
    function until(c, target, step, need) { var i = 0; while (ratio(lum(c), target) < need && i++ < 80) c = mix(c, step[0], step[1]); return c; }
    var darkSurface = lum([28, 28, 30]);
    var text = until(base, 1, [0, 0.05], 4.5);                 // accent-coloured text on white  (>= 4.5:1)
    var textDark = until(base, darkSurface, [255, 0.05], 4.5); // accent-coloured text on dark surfaces
    var baseDark = base;                                       // in dark mode a very dark accent would vanish: lift it
    if (ratio(lum(base), darkSurface) < 3) baseDark = until(base, darkSurface, [255, 0.05], 3);
    return {
      base: toHex(base), hover: toHex(mix(base, 0, 0.05)), ink: inkFor(base), text: toHex(text),
      baseDark: toHex(baseDark), hoverDark: toHex(mix(baseDark, 0, 0.05)), inkDark: inkFor(baseDark), textDark: toHex(textDark)
    };
  }
  function applyCustomVars() {
    var p = getCustomPalette(); if (!p) return false;
    var st = document.documentElement.style, dark = isDarkNow();
    st.setProperty('--accent', dark && p.baseDark ? p.baseDark : p.base);
    st.setProperty('--accent-hover', dark && p.hoverDark ? p.hoverDark : p.hover);
    st.setProperty('--accent-ink', dark && p.inkDark ? p.inkDark : p.ink);
    st.setProperty('--accent-text', dark ? p.textDark : p.text);
    return true;
  }
  function applyAccent(k) {
    var h = document.documentElement;
    ACCENT_VARS.forEach(function (n) { h.style.removeProperty(n); });      // drop a previous custom colour
    if (k && k !== 'default') h.setAttribute('data-accent', k); else h.removeAttribute('data-accent');
    if (k === 'custom') applyCustomVars();
    postTheme();
  }

  /* ---- theme colour -> native tab bar ---------------------------------------
     The system TabView (iOS 26+) is drawn by iOS and cannot read CSS variables.
     Whenever the accent or the light/dark mode changes, send the resolved colour
     to Swift, which applies it as the tab bar tint. No-op outside the app.
     The colour sent is --accent-text: the theme colour in dark mode, and its
     deeper, readable shade of the same hue in light mode (a pale tint on the
     light glass bar would make the selected tab almost invisible). To tint with
     the raw accent in both modes, change --accent-text to --accent below. */
  function resolvedAccent() {
    try {
      var probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden;color:var(--accent-text);';
      (document.body || document.documentElement).appendChild(probe);
      var c = getComputedStyle(probe).color || '';
      probe.remove();
      var m = c.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
      if (!m) return '';
      return '#' + [m[1], m[2], m[3]].map(function (v) {
        return ('0' + Math.round(parseFloat(v)).toString(16)).slice(-2);
      }).join('').toUpperCase();
    } catch (e) { return ''; }
  }
  function postTheme() {
    if (getAccent() === 'custom') applyCustomVars();   // light/dark may have just changed
    if (!NATIVE) return;                       // only the app has a native tab bar to tint
    var c = resolvedAccent();
    if (c) postNative({ type: 'theme', color: c });
    safe(reportSubBar);                        // the glass chip row uses the same colours
  }
  function reportLayoutNow() {
    if (!NATIVE) return;
    postNative({ type: 'layout', mode: getLayoutMode() });
    safe(reportSubBar);
    safe(reportGlassBtn);
  }
  function markSwatches(k) {
    var nodes = document.querySelectorAll('.lg-sw');
    Array.prototype.forEach.call(nodes, function (b) { b.setAttribute('aria-checked', b.getAttribute('data-k') === k ? 'true' : 'false'); });
    var lab = document.getElementById('lgAccentCustomSw'), p = lab && getCustomPalette();
    if (lab && p) lab.style.setProperty('--custom', p.base);
  }
  window.lgSetCustomAccent = function (hex) {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
    var p = paletteFromHex(hex);
    try { localStorage.setItem(ACCENT_CUSTOM_KEY, JSON.stringify(p)); localStorage.setItem(ACCENT_KEY, 'custom'); } catch (e) { /* ignore */ }
    applyAccent('custom'); markSwatches('custom');
  };
  window.lgSetAccent = function (k) {
    if (!ACCENTS.some(function (a) { return a.k === k; })) return;
    try { localStorage.setItem(ACCENT_KEY, k); } catch (e) { /* ignore */ }
    applyAccent(k); markSwatches(k);
  };
  window.lgAccentPickerHTML = function () {
    var cur = getAccent(), zh = isZh(), cp = getCustomPalette();
    var sw = ACCENTS.map(function (a) {
      var name = zh ? a.zh : a.en;
      return '<button type="button" class="lg-sw" role="radio" data-k="' + a.k + '" aria-label="' + name + '" title="' + name +
             '" aria-checked="' + (a.k === cur ? 'true' : 'false') + '" onclick="lgSetAccent(\'' + a.k + '\')"></button>';
    }).join('');
    // last swatch = any colour: a real <input type="color">, so iOS opens its own system colour picker
    var cname = zh ? '自定义颜色' : 'Custom Color';
    var cval = (cp ? cp.base : (cssColorToHex('var(--accent)') || '#D8C8D8')).toLowerCase();
    sw += '<label class="lg-sw lg-sw-custom" id="lgAccentCustomSw" data-k="custom" role="radio" aria-checked="' + (cur === 'custom' ? 'true' : 'false') +
          '" title="' + cname + '" aria-label="' + cname + '" style="--custom:' + (cp ? cp.base : '#FFFFFF') + '">' +
          '<input type="color" id="lgAccentCustom" value="' + cval + '" aria-label="' + cname + '"' +
          ' onclick="if(localStorage.getItem(\'' + ACCENT_CUSTOM_KEY + '\'))lgSetCustomAccent(this.value)"' +
          ' oninput="lgSetCustomAccent(this.value)" onchange="lgSetCustomAccent(this.value)"></label>';
    return '<div class="lg-accent-row"><div class="lg-accent-title">' + (zh ? '强调色' : 'Accent Color') + '</div>' +
           '<div class="lg-accent-desc">' +
           (zh ? '用于导航栏选中状态、主要按钮和进度条等强调元素。点最后的彩色圆点可以用系统取色器选任意颜色。'
               : 'Used for the tab bar, primary buttons, progress and other highlights. Tap the rainbow dot last to pick any colour with the system colour picker.') + '</div>' +
           '<div class="lg-swatches" role="radiogroup" aria-label="' + (zh ? '强调色' : 'Accent Color') + '">' + sw + '</div></div>';
  };

  /* ---------------- layout mode (Settings > Appearance > Layout) ----------------
     both       : sidebar + the system tab bar (default, the previous behaviour)
     fullscreen : no sidebar — the content fills the screen
     sidebar    : sidebar only — the native shell hides the system tab bar */
  var LAYOUT_KEY = 'studyhub_layout_mode';
  var LAYOUTS = [
    { k: 'both',       en: 'Both',        zh: '共同显示' },
    { k: 'fullscreen', en: 'Full Screen', zh: '全屏' },
    { k: 'sidebar',    en: 'Sidebar',     zh: '侧边栏' }
  ];
  function getLayoutMode() {
    var v = null;
    try { v = localStorage.getItem(LAYOUT_KEY); } catch (e) { /* ignore */ }
    return LAYOUTS.some(function (l) { return l.k === v; }) ? v : 'both';
  }
  function applyLayoutMode() {
    var k = getLayoutMode();
    document.documentElement.setAttribute('data-layout', k);
    postNative({ type: 'layout', mode: k });       // no-op outside the app
    scheduleSubBarReport();                        // the content width may have changed
  }
  function markLayoutButtons(k) {
    var nodes = document.querySelectorAll('[data-lg-layout]');
    Array.prototype.forEach.call(nodes, function (b) {
      if (b.getAttribute('data-lg-layout') === k) b.classList.add('primary'); else b.classList.remove('primary');
    });
  }
  window.lgSetLayoutMode = function (k) {
    if (!LAYOUTS.some(function (l) { return l.k === k; })) return;
    try { localStorage.setItem(LAYOUT_KEY, k); } catch (e) { /* ignore */ }
    applyLayoutMode(); markLayoutButtons(k);
  };
  window.lgLayoutPickerHTML = function () {
    var cur = getLayoutMode(), zh = isZh();
    var btns = LAYOUTS.map(function (l) {
      return '<button type="button" class="apple-btn small' + (l.k === cur ? ' primary' : '') + '" data-lg-layout="' + l.k +
             '" onclick="lgSetLayoutMode(\'' + l.k + '\')">' + (zh ? l.zh : l.en) + '</button>';
    }).join('');
    return '<div class="lg-accent-row"><div class="lg-accent-title">' + (zh ? '界面布局' : 'Layout') + '</div>' +
           '<div class="lg-accent-desc">' +
           (zh ? '全屏：不显示侧边栏。侧边栏：只显示侧边栏（App 内会隐藏顶部的 Home / Study / Practice / Planner）。共同显示：两者都显示。'
               : 'Full Screen: no sidebar. Sidebar: sidebar only (hides the top Home / Study / Practice / Planner bar in the app). Both: show both.') +
           '</div><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;">' + btns + '</div></div>';
  };

  // Called by Swift when the user taps a system tab. Re-uses the exact same navigation as the HTML bar.
  function goNative(group) {
    if (ORDER.indexOf(group) < 0) return;
    lastPosted = group;                       // the resulting sync() must not echo back to Swift
    safe(function () { go(group); });
  }

  /* ---------------- init ---------------- */
  function init() {
    if (NATIVE) document.documentElement.classList.add('lg-native-tabs'); else safe(buildNav);
    safe(buildMore);
    safe(function () { applyAccent(getAccent()); });
    safe(applyLayoutMode);
    safe(function () { wrap('render'); wrap('updateNavigationActive'); });
    var main = mainEl();
    if (main && window.MutationObserver) {
      // Some modules (e.g. Review) replace #mainContent.innerHTML directly: re-attach the chip row.
      new MutationObserver(function () { if (!syncing && !document.getElementById('lgSubnav')) safe(sync); })
        .observe(main, { childList: true });
    }
    // Light/dark mode changes -> the native tab bar tint follows (the app's own handlers do the rest).
    safe(function () { wrapTheme('setThemeMode'); wrapTheme('applyThemeMode'); });
    if (window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { setTimeout(function () { safe(postTheme); }, 0); });
      } catch (e) { /* older WebKit */ }
    }
    if (NATIVE) {
      // Back in the foreground: re-assert the layout mode (the tab bar may have to be shown/hidden again).
      window.addEventListener('pageshow', reportLayoutNow);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) reportLayoutNow(); });
    }
    if (GLASS_ROW) {
      // The native glass row must stay glued to its placeholder: follow scrolling and any layout change.
      document.addEventListener('scroll', onAnyScroll, { capture: true, passive: true });
      window.addEventListener('resize', scheduleSubBarReport);
      window.addEventListener('orientationchange', scheduleSubBarReport);
      if (window.ResizeObserver && main) {
        try { new ResizeObserver(function () { safe(reportSubBar); }).observe(main); } catch (e) { /* ignore */ }
      }
      var toggleBtn = document.getElementById('topbarSidebarToggle');
      if (toggleBtn) toggleBtn.addEventListener('click', scheduleSubBarReport);
      watchCover();                                                // sheets / dialogs open and close without any layout change
    }
    if (GLASS_BTN) {
      // the glass "⋯" button must stay on top of the page's own button: report after every layout change
      safe(reportGlassBtn);
      setTimeout(function () { safe(reportGlassBtn); }, 300);
      window.addEventListener('resize', scheduleGlassBtnReport);
      window.addEventListener('orientationchange', scheduleGlassBtnReport);
      if (window.ResizeObserver && moreBtn) {
        try { new ResizeObserver(function () { safe(reportGlassBtn); }).observe(moreBtn); } catch (e) { /* ignore */ }
      }
    }
    window.__lgShell = { sync: sync, go: go, goNative: goNative, subbarTap: subbarTap, glassBtnTap: glassBtnTap, glassBtnOn: glassBtnOn };
    if (NATIVE) postNative({ type: 'ready' });      // Swift answers with the real safe-area insets
    safe(sync);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
