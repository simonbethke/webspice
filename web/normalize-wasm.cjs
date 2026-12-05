// Normalizes the wasm-pack output to the stable, committed package
// web/wasm/ with the names:
//   wasm.js  wasm_bg.wasm  wasm.d.ts  wasm_bg.wasm.d.ts  package.json
// and fixes the self-references inside the package:
//   - binary URL in wasm.js         -> 'wasm_bg.wasm'
//   - @ts-self-types in wasm.js    -> './wasm.d.ts'
//   - package.json main/types/files -> stable names
// Note: the import key "./<crate>_bg.js" in wasm.js stays UNCHANGED —
// it is the module name inside the wasm binary (import section), not a file path.
//
// Idempotent: works both on fresh wasm-pack output (directory created
// next to web/) and on the already normalized web/wasm.
'use strict';

const fs = require('fs');
const path = require('path');

const root = __dirname; // web/
const WANTED = 'wasm';

// 1) Find the fresh wasm-pack output directory and move it to web/wasm.
const isWasmPackDir = (p) =>
  fs.existsSync(path.join(p, 'package.json')) &&
  fs.readdirSync(p).some((f) => f.endsWith('.wasm') && !f.endsWith('.d.ts'));

const dirs = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

const srcDir = dirs.find(
  (n) => n !== WANTED && n !== 'node_modules' && isWasmPackDir(path.join(root, n))
);

if (srcDir) {
  const from = path.join(root, srcDir);
  const to = path.join(root, WANTED);
  if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
  fs.renameSync(from, to);
  console.log(`normalize: moved ${srcDir}/ -> ${WANTED}/`);
}

const wasmDir = path.join(root, WANTED);
if (!fs.existsSync(path.join(wasmDir, 'package.json'))) {
  console.log('normalize: no wasm output dir found, nothing to do');
  process.exit(0);
}

// 2) Normalize file names (order: _bg.wasm.d.ts before .d.ts).
const renameIf = (pred, target) => {
  const f = fs.readdirSync(wasmDir).find(pred);
  if (f && f !== target) {
    fs.renameSync(path.join(wasmDir, f), path.join(wasmDir, target));
    console.log(`normalize: renamed ${f} -> ${target}`);
  }
};
renameIf((f) => f.endsWith('_bg.wasm.d.ts'), 'wasm_bg.wasm.d.ts');
renameIf((f) => f.endsWith('.d.ts'), 'wasm.d.ts');
renameIf((f) => f.endsWith('.wasm'), 'wasm_bg.wasm');
renameIf((f) => f.endsWith('.js'), 'wasm.js');

// 3) Fix self-references in wasm.js (token extraction via regex,
//    i. e. independent of the concrete crate name; idempotent).
const jsPath = path.join(wasmDir, 'wasm.js');
let js = fs.readFileSync(jsPath, 'utf8');
const before = js;
js = js.replace(/new URL\(\s*["'][^"']*_bg\.wasm["']/, "new URL('wasm_bg.wasm'");
js = js.replace(/@ts-self-types=["']\.[^"']*?\.d\.ts["']/, '@ts-self-types="./wasm.d.ts"');
if (js !== before) {
  fs.writeFileSync(jsPath, js);
  console.log('normalize: patched self-references in wasm.js');
}

// 4) Set package.json to the stable names (idempotent).
const pkgPath = path.join(wasmDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
let pkgChanged = false;
const setIf = (key, val) => {
  if (JSON.stringify(pkg[key]) !== JSON.stringify(val)) {
    pkg[key] = val;
    pkgChanged = true;
  }
};
setIf('type', 'module');
setIf('main', 'wasm.js');
setIf('types', 'wasm.d.ts');
setIf('files', ['wasm.js', 'wasm_bg.wasm', 'wasm.d.ts', 'wasm_bg.wasm.d.ts']);
if (pkgChanged) {
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  console.log('normalize: patched package.json');
}

// 5) The wasm-pack-own .gitignore would hide the package —
//    we commit the package in full.
const giPath = path.join(wasmDir, '.gitignore');
const giText = '# Paket ist ein Build-Artefakt — vollständig committen.\n';
if (!fs.existsSync(giPath) || fs.readFileSync(giPath, 'utf8') !== giText) {
  fs.writeFileSync(giPath, giText);
}

console.log('normalize: done');
