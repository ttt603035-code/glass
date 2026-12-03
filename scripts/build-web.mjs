// Standalone web build (for "Add to Home Screen" in Safari): dist/index.html
import fs from 'node:fs';
import path from 'node:path';
import { applyShell } from './apply-shell.mjs';
const root = process.cwd();
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const html = applyShell(fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8'), root);
fs.writeFileSync(path.join(root, 'dist', 'index.html'), html);
console.log('dist/index.html written (' + html.length + ' bytes)');
