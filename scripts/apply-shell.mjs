// Applies the navigation shell + full-screen meta changes to the app HTML.
// Everything is an asserted, minimal edit — the original markup/JS/CSS is otherwise untouched.
import fs from 'node:fs';
import path from 'node:path';

export function applyShell(html, root = process.cwd()) {
  const css = fs.readFileSync(path.join(root, 'src', 'shell', 'nav-shell.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'src', 'shell', 'nav-shell.js'), 'utf8');
  const log = (m) => console.log('  ✓ ' + m);

  // 1) viewport: extend the EXISTING tag (no duplicate) with viewport-fit=cover
  const vp = /<meta name="viewport" content="([^"]*)">/;
  const m = html.match(vp);
  if (!m) throw new Error('apply-shell: viewport meta not found');
  if (!/viewport-fit\s*=/.test(m[1])) {
    html = html.replace(vp, `<meta name="viewport" content="${m[1]}, viewport-fit=cover">`);
    log('viewport-fit=cover added to existing viewport meta');
  }

  // 2) standalone / home-screen web-app metas (only if absent)
  const metas = [
    ['apple-mobile-web-app-capable', 'yes'],
    ['mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-status-bar-style', 'black-translucent'],
    ['apple-mobile-web-app-title', 'Study Hub'],
  ].filter(([n]) => !new RegExp(`<meta[^>]+name="${n}"`).test(html));
  if (metas.length) {
    const tags = metas.map(([n, c]) => `<meta name="${n}" content="${c}">`).join('\n');
    html = html.replace(/(<meta name="viewport"[^>]*>)/, `$1\n${tags}`);
    log('web-app metas added: ' + metas.map(([n]) => n).join(', '));
  }

  // 3) Accent colour + layout mode: tiny inline boot script as the very first thing in <head>, so the
  //    saved choices are applied before first paint (no flash of the default colour / layout).
  //    Keys must stay in sync with ACCENTS / LEGACY_ACCENTS / LAYOUTS in src/shell/nav-shell.js
  //    (a value saved with the previous palette is mapped to the closest soft colour).
  const boot =
    `<script id="lg-accent-boot">(function(){try{var d=document.documentElement,k=localStorage.getItem('studyhub_accent_color');` +
    `var L={blue:'haze-blue',purple:'haze-purple',pink:'rose',green:'sage',brown:'oat'};if(L[k])k=L[k];` +
    `if(k==='custom'){var p=JSON.parse(localStorage.getItem('studyhub_accent_custom')||'null');` +
    `if(p&&/^#[0-9A-F]{6}$/.test(p.base)){d.setAttribute('data-accent','custom');` +
    `var m=localStorage.getItem('studyhub_theme_mode'),dk=m==='dark'||(m!=='light'&&!!(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches));` +
    `var s=d.style,b=dk&&p.baseDark?p.baseDark:p.base;s.setProperty('--accent',b);s.setProperty('--accent-hover',dk&&p.hoverDark?p.hoverDark:p.hover);` +
    `s.setProperty('--accent-ink',dk&&p.inkDark?p.inkDark:p.ink);s.setProperty('--accent-text',dk?p.textDark:p.text);}}` +
    `else if(/^(lavender|rose|sage|haze-blue|oat|apricot|olive|cashmere|cream|haze-purple)$/.test(k))` +
    `d.setAttribute('data-accent',k);` +
    `var y=localStorage.getItem('studyhub_layout_mode');if(/^(both|fullscreen|sidebar)$/.test(y))` +
    `document.documentElement.setAttribute('data-layout',y);}catch(e){}})();</script>`;
  if (html.split('<head>').length !== 2) throw new Error('apply-shell: expected exactly one <head>');
  html = html.replace('<head>', () => `<head>\n${boot}`);
  log('accent + layout boot script added (reads studyhub_accent_color / studyhub_layout_mode before first paint)');

  // 3b) Settings > Appearance: add the accent swatches and the layout buttons right after the
  //     Light/Dark/System buttons. (inside the existing template literal; falls back to '' if the shell JS is absent)
  const appearance = /(setThemeMode\('dark'\)">[^<]*<\/button>\s*<\/div>\s*<\/div>)/;
  if (!appearance.test(html)) throw new Error('apply-shell: Appearance settings anchor not found');
  html = html.replace(appearance, (m) =>
    m + "\n        ${typeof lgAccentPickerHTML === 'function' ? lgAccentPickerHTML() : ''}" +
        "\n        ${typeof lgLayoutPickerHTML === 'function' ? lgLayoutPickerHTML() : ''}");
  log('accent picker + layout picker inserted into Settings > Appearance');

  // 4) CSS (last thing in <head>) and 5) JS (last thing in <body>)
  if (html.split('</head>').length !== 2) throw new Error('apply-shell: expected exactly one </head>');
  if (html.split('</body>').length !== 2) throw new Error('apply-shell: expected exactly one </body>');
  html = html.replace('</head>', () => `<style id="lg-shell-css">\n${css}\n</style>\n</head>`);
  html = html.replace('</body>', () => `<script id="lg-shell-js">\n${js}\n</script>\n</body>`);
  log('nav-shell css/js injected');
  return html;
}
