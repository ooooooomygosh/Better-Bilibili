'use strict';
// What the manifest injects into one document, the way Chrome does it, for tests that ask "does this page get that
// script, and before which other one" instead of pinning one content_scripts entry (entries are grouped per page kind
// and change as the bundles are split; see tests/manifest.test.cjs).
//   load(url, {frame}) → {runs: [{world, file, stage}], skipped, css, files: ['WORLD:src/x.js', …]}
//   isolated(url) / main(url) → the files that run in that world, in order
//   entriesFor(url, {frame}) → the content_scripts entries that match
// Chrome runs entries by run_at, then in manifest order, and a file at most once per frame in each run_at pass: the
// first entry that lists it wins, whatever that entry's world, and a later listing in the same pass is skipped
// (checked in Chrome for Testing 159).
const fs = require('node:fs'), path = require('node:path');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
const STAGES = ['document_start', 'document_end', 'document_idle'];

// Chrome match patterns: scheme://host/path, "*" any run of characters; the path is matched with its query string.
const globRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
function matchPattern(pattern, url) {
  const m = /^(\*|https?):\/\/([^/]*)(\/.*)$/.exec(pattern), u = new URL(url);
  if (!m || (m[1] !== '*' && m[1] + ':' !== u.protocol)) return false;
  const host = m[2];
  if (host !== '*' && !(host.startsWith('*.') ? (u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1))) : u.hostname === host)) return false;
  return new RegExp('^' + m[3].replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(u.pathname + u.search);
}
function entriesFor(url, {frame = false} = {}) {
  return manifest.content_scripts.filter(cs => (!frame || cs.all_frames) && cs.matches.some(p => matchPattern(p, url)) &&
    !(cs.exclude_matches || []).some(p => matchPattern(p, url)) &&
    (!cs.include_globs || cs.include_globs.some(g => globRe(g).test(url))) && !(cs.exclude_globs || []).some(g => globRe(g).test(url)));
}
function load(url, opts) {
  const entries = entriesFor(url, opts);
  const runs = [], skipped = [], css = [];
  for (const stage of STAGES) {
    const pass = new Set();
    for (const cs of entries) if ((cs.run_at || 'document_idle') === stage) {
      for (const f of cs.js || []) (pass.has(f) ? skipped : runs).push({world: cs.world || 'ISOLATED', file: f, stage}), pass.add(f);
      for (const f of cs.css || []) css.push(f);
    }
  }
  return {runs, skipped, css, files: runs.map(r => `${r.world}:${r.file}`)};
}
const isolated = (url, opts) => load(url, opts).runs.filter(r => r.world === 'ISOLATED').map(r => r.file);
const main = (url, opts) => load(url, opts).runs.filter(r => r.world === 'MAIN').map(r => r.file);

module.exports = {manifest, matchPattern, entriesFor, load, isolated, main, STAGES};
