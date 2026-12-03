// Builds ./www from ./src/index.html.
// The original HTML is kept byte-for-byte EXCEPT for three small, asserted edits:
//   1. remove the Cloudflare analytics beacon (useless inside an app, needs network)
//   2. load supabase-js from the app bundle instead of the jsDelivr CDN
//   3. load native-shim.js first (download/clipboard/localStorage-backup helpers)
import fs from 'node:fs';
import path from 'node:path';
import { applyShell } from './apply-shell.mjs';

const root = process.cwd();
const www = path.join(root, 'www');
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'vendor'), { recursive: true });

let html = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
const before = html.length;
html = applyShell(html, root);   // bottom nav + safe-area / full-screen changes

function mustReplace(re, replacement, label) {
  if (!re.test(html)) throw new Error(`prepare-www: pattern not found for "${label}"`);
  html = html.replace(re, replacement);
  console.log(`  ✓ ${label}`);
}

mustReplace(
  /<script\b[^>]*static\.cloudflareinsights\.com[^>]*>\s*<\/script>\s*/i,
  '',
  'removed Cloudflare beacon'
);
mustReplace(
  /https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\/dist\/umd\/supabase\.min\.js/,
  'vendor/supabase.js',
  'supabase-js now loads from the app bundle'
);
mustReplace(/<head>/, '<head>\n<script src="native-shim.js"></script>', 'injected native-shim.js');

// Safety check: no remaining <script src="http..."> / <link href="http..."> that would load remotely.
const remote = html.match(/<(?:script|link)\b[^>]*(?:src|href)=["']https?:\/\/[^"']+/gi);
if (remote) throw new Error('prepare-www: remote resources still referenced:\n' + remote.join('\n'));

fs.writeFileSync(path.join(www, 'index.html'), html);
fs.copyFileSync(path.join(root, 'src', 'native-shim.js'), path.join(www, 'native-shim.js'));

// supabase-js UMD bundle from npm
const umdDir = path.join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd');
const candidates = ['supabase.js', 'supabase.min.js'];
const found = candidates.map((f) => path.join(umdDir, f)).find((p) => fs.existsSync(p));
if (!found) throw new Error('prepare-www: supabase UMD bundle not found in ' + umdDir);
fs.copyFileSync(found, path.join(www, 'vendor', 'supabase.js'));
console.log(`  ✓ copied ${path.basename(found)} -> www/vendor/supabase.js`);

console.log(`www/index.html: ${before} -> ${html.length} bytes`);
