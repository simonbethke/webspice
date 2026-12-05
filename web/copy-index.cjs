// Copies index.html to www/ (the Stencil www output directory does not
// copy it automatically in this project configuration; we do it
// explicitly, deterministically and cross-platform).
const fs = require('fs');
const path = require('path');
const from = path.join(__dirname, 'index.html');
const to = path.join(__dirname, 'www', 'index.html');
fs.copyFileSync(from, to);
console.log('copy-index: ' + to);
