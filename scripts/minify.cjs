'use strict';

const fs = require('node:fs');
const esbuild = require('esbuild');

// Keep each script's execution world, load order and dynamic import URL intact. Stylesheets come through here too.
const scripts = JSON.parse(fs.readFileSync(0, 'utf8'));
for (const [file, source] of Object.entries(scripts)) {
  // Stylesheets lose comments and whitespace only: no selector merging, no lowering, so every rule and its order
  // stay exactly as written (the browser gate runs against this output).
  if (file.endsWith('.css')) {
    scripts[file] = esbuild.transformSync(source, {sourcefile: file, loader: 'css', charset: 'utf8', minifyWhitespace: true}).code;
    continue;
  }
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
