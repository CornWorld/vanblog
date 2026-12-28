import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isMermaidArtifact,
  cleanupMermaidArtifacts,
  paintMermaidPreview,
} from '../src/components/editor/mermaidSafety.ts';
import {
  applyToolbarAction,
  isByteMDTabMode,
  syncMobileToolbar,
} from '../src/components/editor/mobileToolbar.ts';
import {
  applySoftBreaksToChange,
  completeSoftBreaks,
  isInsideCodeFenceFromDoc,
} from '../src/components/editor/softLineBreaks.ts';

// ── Mermaid safety ──────────────────────────────────────────────────────────

test('mermaidSafety: identifies and sweeps leftover body artifacts while keeping .bytemd-mermaid', () => {
  const removed = [];
  const makeNode = (id, classes = [], insidePreview = false) => ({
    id,
    classList: { contains: (c) => classes.includes(c) },
    closest: (sel) => (sel === '.bytemd-mermaid' && insidePreview ? {} : null),
    remove: () => {
      removed.push(id || classes.join('.'));
    },
  });

  const nodes = [
    makeNode('dmermaid-1'),
    makeNode('dvb-admin-mermaid-99'),
    makeNode('', ['mermaidTooltip']),
    makeNode('dmermaid-inside', [], true), // inside preview — keep
    makeNode('bytemd-editor'), // unrelated — keep
  ];

  assert.equal(isMermaidArtifact(nodes[0]), true);
  assert.equal(isMermaidArtifact(nodes[2]), true);
  assert.equal(isMermaidArtifact(nodes[4]), false);

  const root = { querySelectorAll: () => nodes };
  const count = cleanupMermaidArtifacts(root);
  assert.equal(count, 3);
  assert.deepEqual(removed, ['dmermaid-1', 'dvb-admin-mermaid-99', 'mermaidTooltip']);
});

test('mermaidSafety: paintMermaidPreview keeps source <pre> and restores it on render error', async () => {
  const appended = [];
  const origDoc = globalThis.document;

  globalThis.document = {
    createElement: () => {
      const node = {
        className: '',
        style: {},
        innerHTML: '',
        isConnected: true,
        removed: false,
        remove() {
          node.removed = true;
          node.isConnected = false;
        },
      };
      return node;
    },
    querySelectorAll: () => [],
  };

  try {
    const attrs = new Map();
    const pre = {
      style: { display: '' },
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k),
      after: (el) => appended.push(el),
    };
    const body = {
      querySelectorAll: () => [{ textContent: 'graph TD; A-->B', parentElement: pre }],
    };

    // 1) Happy path: mounts sibling SVG container and hides source <pre>
    await paintMermaidPreview(body, {
      render: async () => ({ svg: '<svg>ok</svg>' }),
    });
    assert.equal(pre.style.display, 'none');
    assert.equal(attrs.get('data-vanblog-mermaid-source'), 'true');
    assert.equal(appended.length, 1);
    assert.equal(appended[0].innerHTML, '<svg>ok</svg>');

    // 2) Syntax error while typing: removes container and restores source <pre>
    await paintMermaidPreview(body, {
      render: async () => {
        throw new Error('syntax error');
      },
    });
    assert.equal(pre.style.display, '');
    assert.equal(attrs.has('data-vanblog-mermaid-source'), false);
    assert.equal(appended[1].removed, true);
  } finally {
    globalThis.document = origDoc;
  }
});

// ── Mobile toolbar ──────────────────────────────────────────────────────────

test('mobileToolbar: applies markdown formatting actions and focuses editor', () => {
  const calls = [];
  const ctx = {
    wrapText: (a, b) => calls.push(`wrap:${a}:${b ?? ''}`),
    replaceLines: (fn) => calls.push(`line:${fn('  # Hello  ')}`),
    editor: { focus: () => calls.push('focus') },
  };
  applyToolbarAction(ctx, 'heading', 3);
  applyToolbarAction(ctx, 'bold');
  applyToolbarAction(ctx, 'italic');
  applyToolbarAction(ctx, 'link');
  applyToolbarAction(ctx, 'quote');
  applyToolbarAction(ctx, 'ul');
  applyToolbarAction(ctx, 'code');

  assert.deepEqual(calls, [
    'line:### Hello',
    'focus',
    'wrap:**:',
    'focus',
    'wrap:*:',
    'focus',
    'wrap:[:](url)',
    'focus',
    'line:>   # Hello  ',
    'focus',
    'line:-   # Hello  ',
    'focus',
    'wrap:`:',
    'focus',
  ]);
});

test('mobileToolbar: mounts in tab mode and tears down in split mode', () => {
  let tabMode = true;
  let mountedBar = null;
  const left = {
    querySelector: () => mountedBar,
    appendChild: (bar) => {
      mountedBar = bar;
    },
  };
  const root = {
    querySelector: (sel) => {
      if (sel === '.bytemd-toolbar-tab') return tabMode ? {} : null;
      if (sel === '.bytemd-toolbar-left') return left;
      return null;
    },
  };

  assert.equal(isByteMDTabMode(root), true);
  const bar = {
    removed: false,
    remove() {
      this.removed = true;
      mountedBar = null;
    },
  };
  assert.deepEqual(syncMobileToolbar(root, () => bar), { mounted: true });
  assert.equal(mountedBar, bar);

  tabMode = false;
  assert.deepEqual(syncMobileToolbar(root, () => bar), { mounted: false });
  assert.equal(bar.removed, true);
  assert.equal(mountedBar, null);
});

// ── Soft line breaks ────────────────────────────────────────────────────────

test('softLineBreaks: completes trailing double spaces on Enter & multi-line paste, skipping structural lines and fences', () => {
  assert.equal(completeSoftBreaks('第一行\n第二行', false), '第一行\n第二行');
  assert.equal(completeSoftBreaks('第一行\n第二行', true), '第一行  \n第二行');
  assert.equal(
    completeSoftBreaks('# 标题\n正文一\n正文二\n\n```js\nconst a = 1\nconst b = 2\n```\n:::tip\n内容一\n内容二\n:::', true),
    '# 标题\n正文一  \n正文二\n\n```js\nconst a = 1\nconst b = 2\n```\n:::tip\n内容一  \n内容二\n:::',
  );

  // Enter on prose line appends two spaces
  assert.deepEqual(
    applySoftBreaksToChange({
      enabled: true,
      origin: '+input',
      changeText: ['', ''],
      linePrefix: 'hello',
      inCodeFence: false,
    }),
    ['  ', ''],
  );

  // Enter inside code fence does nothing
  assert.equal(
    applySoftBreaksToChange({
      enabled: true,
      origin: '+input',
      changeText: ['', ''],
      linePrefix: 'const x = 1',
      inCodeFence: true,
    }),
    null,
  );

  // Undo/redo/setValue ignored
  assert.equal(
    applySoftBreaksToChange({
      enabled: true,
      origin: 'undo',
      changeText: ['a', 'b'],
      linePrefix: '',
    }),
    null,
  );

  // Multi-line paste completes prose lines
  assert.deepEqual(
    applySoftBreaksToChange({
      enabled: true,
      origin: 'paste',
      changeText: ['line1', 'line2', 'line3'],
      linePrefix: '',
    }),
    ['line1  ', 'line2  ', 'line3'],
  );

  const doc = ['```ts', 'const a = 1;', '```', 'prose'];
  assert.equal(isInsideCodeFenceFromDoc((i) => doc[i], doc.length, 1), true);
  assert.equal(isInsideCodeFenceFromDoc((i) => doc[i], doc.length, 3), false);

  // CORN-17 #57: a shorter inner fence (~~~ inside ~~~~) must NOT close the outer fence
  const nestedFence = '~~~~md\n~~~\ncode\nsecond\n~~~~';
  assert.equal(completeSoftBreaks(nestedFence, true), nestedFence);
  assert.equal(
    applySoftBreaksToChange({
      enabled: true,
      origin: 'paste',
      changeText: ['~~~~md', '~~~', 'code', 'second', '~~~~'],
      linePrefix: '',
    }),
    null,
  );
  const nestedDoc = ['~~~~md', '~~~', 'code', 'second', '~~~~', 'prose'];
  assert.equal(isInsideCodeFenceFromDoc((i) => nestedDoc[i], nestedDoc.length, 2), true);
  assert.equal(isInsideCodeFenceFromDoc((i) => nestedDoc[i], nestedDoc.length, 3), true);
  assert.equal(isInsideCodeFenceFromDoc((i) => nestedDoc[i], nestedDoc.length, 5), false);
});
