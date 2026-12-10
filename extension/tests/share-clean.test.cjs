'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {cleanURL, cleanShareText} = require('../src/share-clean.js');
const clean = require('../src/clean-core.js');

test('分享 text from B 站 becomes the title and the bare link on two lines', () => {
  const raw = '【逆天小学生伤感语录笑点解析【榨菜殿堂21】】 https://www.bilibili.com/video/BV1tvWq67ECX/?share_source=copy_web&vd_source=c5bb53f320b7ee62248bdeb0feacc7a6';
  assert.equal(cleanShareText(raw), '【逆天小学生伤感语录笑点解析【榨菜殿堂21】】\nhttps://www.bilibili.com/video/BV1tvWq67ECX/');
});

test('a bare share link loses its tracking; part and start time stay', () => {
  assert.equal(cleanShareText('https://www.bilibili.com/video/BV1tvWq67ECX/?share_source=copy_web&vd_source=abc'),
    'https://www.bilibili.com/video/BV1tvWq67ECX/');
  assert.equal(cleanURL('https://www.bilibili.com/video/BV1tvWq67ECX?p=3&spm_id_from=333.1&vd_source=x&t=95.4'),
    'https://www.bilibili.com/video/BV1tvWq67ECX/?p=3&t=95');
  assert.equal(cleanURL('https://www.bilibili.com/bangumi/play/ep123456?share_source=copy_web'), 'https://www.bilibili.com/bangumi/play/ep123456/');
  assert.equal(cleanURL('https://www.bilibili.com/video/av170001/?vd_source=x'), 'https://www.bilibili.com/video/av170001/');
});

test('text without a trackable video link is left alone', () => {
  assert.equal(cleanShareText('随便一段话'), null);
  assert.equal(cleanShareText('https://www.bilibili.com/video/BV1tvWq67ECX/'), null);
  assert.equal(cleanShareText('https://space.bilibili.com/2?spm_id_from=1'), null);
  assert.equal(cleanShareText('https://b23.tv/abc123'), null);
  assert.equal(cleanShareText('https://www.bilibili.com/v/popular/all?spm=1'), null);
  assert.equal(cleanShareText('x'.repeat(3000)), null);
});

test('links inside longer text are cleaned in place, trailing punctuation kept', () => {
  assert.equal(cleanShareText('看这个：https://www.bilibili.com/video/BV1tvWq67ECX/?vd_source=abc。'),
    '看这个：https://www.bilibili.com/video/BV1tvWq67ECX/。');
});

test('the switch is a cleaner rule on video pages, on by default, with no CSS of its own', () => {
  const rule = clean.RULES.find(r => r.key === 'cleanShareLink');
  assert.ok(rule && rule.def === true && rule.css.length === 0);
  assert.equal(clean.attr('cleanShareLink'), 'data-btr-clean-share-link');
  assert.ok(clean.forPage('www.bilibili.com/video/BV1tvWq67ECX/').includes(rule));
  assert.ok(!clean.forPage('www.bilibili.com/').includes(rule));
  assert.doesNotMatch(clean.css(), /(^|\n)\{display/);
});
