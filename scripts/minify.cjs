'use strict';

const fs = require('node:fs');
const esbuild = require('esbuild');

// Keep each script's execution world, load order and dynamic import URL intact.
const scripts = JSON.parse(fs.readFileSync(0, 'utf8'));
for (const [file, source] of Object.entries(scripts)) {
  const result = esbuild.transformSync(source, {
    sourcefile: file,
    target: 'chrome114',
    charset: 'ascii',
    legalComments: 'inline',
    treeShaking: false,
    minifyIdentifiers: true,
    minifyWhitespace: true,
  });
  scripts[file] = result.code;
}
process.stdout.write(JSON.stringify(scripts));
