import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isEditableTarget,
  shouldOpenSearchOnSlash,
  splitHighlightSegments,
} from './searchHighlight.ts';

test('splitHighlightSegments: 大小写不敏感切分并保留原始字符大小写', () => {
  assert.deepEqual(splitHighlightSegments('PocketBase 与 pocketbase 指南', 'pocketbase'), [
    { text: 'PocketBase', match: true },
    { text: ' 与 ', match: false },
    { text: 'pocketbase', match: true },
    { text: ' 指南', match: false },
  ]);
});

test('splitHighlightSegments: 正则特殊字符按字面量匹配、空查询返回整段', () => {
  assert.deepEqual(splitHighlightSegments('C++ (v20) [test]', 'c++'), [
    { text: 'C++', match: true },
    { text: ' (v20) [test]', match: false },
  ]);
  assert.deepEqual(splitHighlightSegments('纯文本', '   '), [{ text: '纯文本', match: false }]);
  assert.deepEqual(splitHighlightSegments('', 'abc'), []);
});

test('splitHighlightSegments: CORN-17 #135 大小写扩长字符 (İ) 后的命中不发生索引错位', () => {
  assert.deepEqual(splitHighlightSegments('İabc', 'a'), [
    { text: 'İ', match: false },
    { text: 'a', match: true },
    { text: 'bc', match: false },
  ]);
  assert.deepEqual(splitHighlightSegments('İabc', 'ab'), [
    { text: 'İ', match: false },
    { text: 'ab', match: true },
    { text: 'c', match: false },
  ]);
});

test('shouldOpenSearchOnSlash: 仅在关闭态且焦点不在可编辑控件内响应裸 /', () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableTarget({ tagName: 'textarea' }), true);
  assert.equal(isEditableTarget({ tagName: 'SELECT' }), true);
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableTarget({ tagName: 'BODY' }), false);

  assert.equal(shouldOpenSearchOnSlash({ key: '/', target: { tagName: 'BODY' } }, false), true);
  assert.equal(shouldOpenSearchOnSlash({ key: '/', target: { tagName: 'BODY' } }, true), false);
  assert.equal(shouldOpenSearchOnSlash({ key: '/', target: { tagName: 'INPUT' } }, false), false);
  assert.equal(shouldOpenSearchOnSlash({ key: '/', ctrlKey: true, target: { tagName: 'BODY' } }, false), false);
  assert.equal(shouldOpenSearchOnSlash({ key: 'k', target: { tagName: 'BODY' } }, false), false);
});
