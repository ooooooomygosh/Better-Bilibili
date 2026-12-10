'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {plainNewTab} = require('../src/opener-guard.js');
const BASE = 'https://www.bilibili.com/';

test('plain new-tab opens get noopener', () => {
  assert.equal(plainNewTab('//search.bilibili.com/all?keyword=x', undefined, undefined, BASE), 'https://search.bilibili.com/all?keyword=x');
  assert.equal(plainNewTab('https://www.bilibili.com/video/BV1tvWq67ECX', '_blank', undefined, BASE), 'https://www.bilibili.com/video/BV1tvWq67ECX');
  assert.equal(plainNewTab('//space.bilibili.com/2', '__blank', undefined, BASE), 'https://space.bilibili.com/2');
  assert.equal(plainNewTab('https://example.com/a', '', '', BASE), 'https://example.com/a');
  assert.equal(plainNewTab(new URL('https://www.bilibili.com/c/ai/'), undefined, undefined, BASE), 'https://www.bilibili.com/c/ai/');
});

test('popups, named windows, empty URLs, odd schemes and login/payment hosts keep the original call', () => {
  assert.equal(plainNewTab('https://service.weibo.com/share?x', '', 'width=760, height=640', BASE), null);
  assert.equal(plainNewTab('', 'bili_overseas_cashier', undefined, BASE), null);
  assert.equal(plainNewTab('https://www.bilibili.com/', 'bili_overseas_cashier', undefined, BASE), null);
  assert.equal(plainNewTab('', '_blank', undefined, BASE), null);
  assert.equal(plainNewTab(undefined, undefined, undefined, BASE), null);
  assert.equal(plainNewTab('javascript:void 0', '_blank', undefined, BASE), null);
  assert.equal(plainNewTab('bilibili://video/1', '_blank', undefined, BASE), null);
  assert.equal(plainNewTab('https://passport.bilibili.com/login', '_blank', undefined, BASE), null);
  assert.equal(plainNewTab('https://pay.bilibili.com/x', undefined, undefined, BASE), null);
  assert.equal(plainNewTab('https://www.bilibili.com/', '_self', undefined, BASE), null);
});
