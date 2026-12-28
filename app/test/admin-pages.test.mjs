import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { checkAdminInlineScripts, scanScriptTags } from '../../scripts/check/inline-script-guard.mjs';

const EDIT_ASTRO = readFileSync(
  resolve(import.meta.dirname, '../src/pages/admin/edit/[id].astro'),
  'utf8',
);
const SITE_ASTRO = readFileSync(
  resolve(import.meta.dirname, '../src/pages/admin/site.astro'),
  'utf8',
);

// Extract the main bundled <script> executable block (no is:inline, no JSON,
// and not the appearance-card import module) and strip TypeScript annotations
// so vm.runInNewContext executes the exact compiled page logic.
function extractInlineScript(astroSrc) {
  const m = astroSrc.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, 'expected bundled <script> block (no is:inline)');
  return stripTypeScriptTypes(m[1], { mode: 'strip' });
}

// Minimal DOM + EventTarget harness for exercising the exact inline scripts
// without external test dependencies.
class FakeClassList {
  constructor(initial = []) {
    this._set = new Set(initial);
  }
  add(...names) {
    for (const n of names) this._set.add(n);
  }
  remove(...names) {
    for (const n of names) this._set.delete(n);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) { this._set.delete(name); return false; }
      this._set.add(name); return true;
    }
    if (force) this._set.add(name);
    else this._set.delete(name);
    return !!force;
  }
  contains(name) {
    return this._set.has(name);
  }
}

class FakeElement {
  constructor(tag, id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.textContent = '';
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.classList = new FakeClassList();
    this.children = [];
    this.listeners = new Map();
    this.focused = false;
    this.parentElement = null;
    this._innerHTML = '';
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v) {
    this._innerHTML = String(v);
    this.children = [];
  }
  set className(v) {
    this.classList = new FakeClassList(String(v).split(/\s+/).filter(Boolean));
  }
  get className() {
    return [...this.classList._set].join(' ');
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }
  focus() {
    this.focused = true;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    for (const fn of this.listeners.get(ev.type) || []) {
      fn(ev);
    }
    return !ev.defaultPrevented;
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent({ type: 'click', target: this, preventDefault() { this.defaultPrevented = true; } });
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (matchesSelector(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (matchesSelector(cur, sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  matches(sel) {
    return matchesSelector(this, sel);
  }
}

function matchesSelector(el, sel) {
  return sel.split(',').map((s) => s.trim()).some((part) => {
    if (part === 'button[aria-pressed="true"]') {
      return el.tagName === 'BUTTON' && el.getAttribute('aria-pressed') === 'true';
    }
    if (part === 'button[data-id]') {
      return el.tagName === 'BUTTON' && el.dataset.id !== undefined;
    }
    if (part.startsWith('.')) {
      return el.classList.contains(part.slice(1));
    }
    return el.tagName === part.toUpperCase();
  });
}

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    _map: map,
  };
}

function createFakeEvent(type, init = {}) {
  return {
    type,
    detail: init.detail,
    defaultPrevented: false,
    returnValue: undefined,
    preventDefault() { this.defaultPrevented = true; },
  };
}

function createEditorSandbox({ editorData, storageInit = {}, pb }) {
  const src = extractInlineScript(EDIT_ASTRO);
  const ids = new Set([...src.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]));
  ids.add('editor-data');
  ids.add('tag-chips');
  ids.add('meta-rows');
  ids.add('f-category');
  ids.add('new-cat-btn');
  ids.add('retry-cats-btn');
  ids.add('cats-load-error');
  ids.add('new-tag-name');
  ids.add('new-tag-btn');
  ids.add('retry-tags-btn');
  ids.add('tags-load-error');

  const elements = new Map();
  for (const id of ids) {
    const tag = id.startsWith('f-') || id === 'post-content' || id === 'new-tag-name'
      ? 'input'
      : id.includes('btn') || id === 'draft-restore' || id === 'draft-discard'
        ? 'button'
        : 'div';
    const el = new FakeElement(tag, id);
    if (id === 'draft-banner' || id === 'retry-cats-btn' || id === 'retry-tags-btn' || id === 'cats-load-error' || id === 'tags-load-error') {
      el.classList.add('hidden');
    }
    elements.set(id, el);
  }
  elements.get('editor-data').textContent = JSON.stringify(editorData);
  elements.get('f-title').value = 'Test Title';
  elements.get('f-status').value = 'draft';
  elements.get('f-top').value = '0';
  elements.get('post-content').value = editorData.serverContent || '';

  const docListeners = new Map();
  const winListeners = new Map();
  const storage = makeStorage(storageInit);
  const timers = [];
  let nextTimerId = 1;
  const historyCalls = [];
  const toasts = [];
  const dispatchedWindowEvents = [];

  const documentObj = {
    getElementById: (id) => elements.get(id) || null,
    createElement: (tag) => new FakeElement(tag),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent: (ev) => {
      for (const fn of docListeners.get(ev.type) || []) fn(ev);
      return !ev.defaultPrevented;
    },
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date,
    JSON,
    Array,
    Object,
    Number,
    String,
    Set,
    Map,
    FormData: class {},
    CustomEvent: class {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    document: documentObj,
    localStorage: storage,
    history: { replaceState: (...args) => historyCalls.push(args) },
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
    vanblog: { pb },
    vanblogUI: { toast: (msg, type) => toasts.push({ msg, type }) },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent: (ev) => {
      dispatchedWindowEvents.push(ev);
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
      return !ev.defaultPrevented;
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(src, sandbox, { filename: 'admin/edit/[id].astro' });

  return {
    $,
    elements,
    storage,
    toasts,
    historyCalls,
    dispatchedWindowEvents,
    document: documentObj,
    window: sandbox,
    flushTimers() {
      const pending = timers.splice(0, timers.length);
      for (const t of pending) {
        if (!t.cleared) t.fn();
      }
    },
  };
  function $(id) { return elements.get(id); }
}

const tick = () => new Promise((r) => setImmediate(r));

// ── #01: Existing local draft must not crash initialization ────────────────

test('CORN-17 #01: existing local draft on edit & new pages initializes recovery and keeps save working', async () => {
  for (const postId of [null, 'post-1']) {
    const sent = [];
    const pb = {
      collection: () => ({
        create: async (data) => { sent.push({ op: 'create', data }); return { id: 'created-1', status: data.status }; },
        update: async (id, data) => { sent.push({ op: 'update', id, data }); return { id, status: data.status }; },
      }),
    };
    const key = `vanblog:edit-draft:${postId || 'new'}`;
    const env = createEditorSandbox({
      editorData: { postId, authorId: 'u1', meta: {}, serverContent: 'server-body' },
      storageInit: { [key]: JSON.stringify({ title: 'Draft Title', content: 'draft-body', savedAt: Date.now() }) },
      pb,
    });

    assert.equal(env.$('draft-banner').classList.contains('hidden'), false, 'draft banner should be shown');

    // Restore works and emits vanblog:set-content
    env.$('draft-restore').click();
    assert.equal(env.$('f-title').value, 'Draft Title');
    assert.equal(env.$('draft-banner').classList.contains('hidden'), true);
    assert.equal(env.dispatchedWindowEvents.some((e) => e.type === 'vanblog:set-content' && e.detail.value === 'draft-body'), true);

    // Save button works (was previously unbound because checkDraft threw ReferenceError: isNew is not defined)
    env.$('post-content').value = 'draft-body';
    env.$('btn-save').click();
    await tick();
    assert.equal(sent.length, 1, `save should fire for postId=${postId}`);
    assert.equal(sent[0].data.content, 'draft-body');
  }
});

// ── #02 (+ #16): Mid-save edits stay dirty & local draft is preserved ──────

test('CORN-17 #02: edits typed while save is in flight keep dirty state, beforeunload guard, and local draft', async () => {
  const sent = [];
  let resolveSave;
  const pb = {
    collection: () => ({
      update: (id, data) => {
        sent.push(data);
        return new Promise((r) => { resolveSave = () => r({ id, status: data.status }); });
      },
    }),
  };

  const env = createEditorSandbox({
    editorData: { postId: 'p1', authorId: 'u1', meta: {}, serverContent: 'A' },
    pb,
  });

  const editContent = (v) => {
    env.$('post-content').value = v;
    env.document.dispatchEvent(createFakeEvent('vanblog:editor-change'));
  };

  // Continuous edits refresh local draft beyond the first debounce window (#16)
  editContent('B');
  env.flushTimers();
  assert.equal(JSON.parse(env.storage.getItem('vanblog:edit-draft:p1')).content, 'B');

  editContent('C');
  env.flushTimers();
  assert.equal(JSON.parse(env.storage.getItem('vanblog:edit-draft:p1')).content, 'C');

  // Start saving C, then type D before server responds
  env.$('btn-save').click();
  editContent('D');
  resolveSave();
  await tick();

  assert.equal(sent[0].content, 'C');
  // Unsaved edit D must remain in localStorage and beforeunload must still block navigation
  const savedDraft = JSON.parse(env.storage.getItem('vanblog:edit-draft:p1'));
  assert.equal(savedDraft.content, 'D', 'mid-save edit D must be persisted in local draft');

  const leaveEv = createFakeEvent('beforeunload');
  assert.equal(env.window.dispatchEvent(leaveEv), false, 'beforeunload must prevent navigation while D is unsaved');
  assert.equal(leaveEv.defaultPrevented, true);

  // Subsequent save with no further edits clears dirty & draft cleanly
  env.$('btn-save').click();
  resolveSave();
  await tick();
  assert.equal(sent[1].content, 'D');
  assert.equal(env.storage.getItem('vanblog:edit-draft:p1'), null);
  const leaveAfterClean = createFakeEvent('beforeunload');
  assert.equal(env.window.dispatchEvent(leaveAfterClean), true);
});

// ── #03: Normal save after publish keeps published status ──────────────────

test('CORN-17 #03: save after publish keeps published status instead of reverting to draft', async () => {
  const sent = [];
  const pb = {
    collection: () => ({
      update: async (id, data) => {
        sent.push(data);
        return { id, status: data.status };
      },
    }),
  };

  const env = createEditorSandbox({
    editorData: { postId: 'p1', authorId: 'u1', meta: {}, serverContent: 'A' },
    pb,
  });

  env.$('f-status').value = 'draft';
  env.$('btn-publish').click();
  await tick();
  assert.equal(sent[0].status, 'published');
  assert.equal(env.$('f-status').value, 'published', 'status dropdown must sync to published');

  env.$('btn-save').click();
  await tick();
  assert.equal(sent[1].status, 'published', 'normal save after publish must not revert to draft');
});

test('CORN-17 #03: explicit status change during in-flight publish is preserved', async () => {
  const sent = [];
  let resolvePublish;
  const pb = {
    collection: () => ({
      update: (id, data) => {
        sent.push(data);
        return new Promise((r) => { resolvePublish = () => r({ id, status: data.status }); });
      },
    }),
  };

  const env = createEditorSandbox({
    editorData: { postId: 'p1', authorId: 'u1', meta: {}, serverContent: 'A' },
    pb,
  });

  env.$('f-status').value = 'draft';
  env.$('btn-publish').click();
  // User explicitly picks hidden while publish request is in flight
  env.$('f-status').value = 'hidden';
  resolvePublish();
  await tick();

  assert.equal(env.$('f-status').value, 'hidden', 'user choice made during save must not be overwritten');
});

// ── #07: Failed tags/categories load does not wipe existing relations ──────

test('CORN-17 #07: SSR settles tags and categories independently and save omits failed relations', async () => {
  // Static guard: frontmatter uses Promise.allSettled instead of Promise.all
  assert.match(EDIT_ASTRO, /Promise\.allSettled\(\[/);

  const sent = [];
  const pb = {
    collection: (col) => ({
      update: async (id, data) => {
        sent.push(data);
        return { id, status: data.status };
      },
      getFullList: async () => {
        if (col === 'tags') return [{ id: 't1', name: 'go' }, { id: 't2', name: 'astro' }];
        return [{ id: 'c1', name: 'Tech' }];
      },
    }),
  };

  // Only tags failed to load; categories loaded normally
  const env = createEditorSandbox({
    editorData: {
      postId: 'p1',
      authorId: 'u1',
      meta: {},
      serverContent: 'body',
      currentTagIds: ['t1'],
      currentCatId: 'c1',
      tagsLoadFailed: true,
      catsLoadFailed: false,
    },
    pb,
  });

  env.$('f-category').value = 'c1';
  env.$('f-title').value = 'Renamed Title';
  env.$('btn-save').click();
  await tick();

  assert.equal(sent.length, 1);
  assert.equal(sent[0].category, 'c1', 'loaded category must still be submitted');
  assert.equal('tags' in sent[0], false, 'failed tags list must be omitted so existing tags are not cleared');

  // After retrying tags successfully, tags are preserved and submitted again
  env.$('retry-tags-btn').click();
  await tick();
  env.$('btn-save').click();
  await tick();

  assert.deepEqual(sent[1].tags, ['t1'], 'retried tags must restore currentTagIds and submit normally');
});

// ── #08: Custom code preload failure/pending must never overwrite live pack ─

function createSiteCustomCodeSandbox({ fetchImpl, pbSend }) {
  const src = extractInlineScript(SITE_ASTRO);
  const start = src.indexOf('const ccSave =');
  const end = src.indexOf('// ── Submit', start);
  assert.ok(start > 0 && end > start, 'expected custom-code handler block in site.astro');
  const snippet = src.slice(start, end);

  const cssTa = new FakeElement('textarea', 'custom-css');
  const jsTa = new FakeElement('textarea', 'custom-js');
  const ccSave = new FakeElement('button', 'custom-code-save');
  const ccRetry = new FakeElement('button', 'custom-code-retry');
  const status = new FakeElement('span', 'custom-code-status');
  ccRetry.classList.add('hidden');
  cssTa.disabled = true;
  jsTa.disabled = true;
  ccSave.disabled = true;

  const byId = new Map([
    ['custom-css', cssTa],
    ['custom-js', jsTa],
    ['custom-code-save', ccSave],
    ['custom-code-retry', ccRetry],
    ['custom-code-status', status],
  ]);

  const sandbox = {
    document: { getElementById: (id) => byId.get(id) || null },
    fetch: fetchImpl,
    getPb: () => ({ send: pbSend }),
    vanblogUI: { toast() {} },
    Promise,
    Error,
  };
  sandbox.self = sandbox;
  sandbox.window = sandbox;

  vm.runInNewContext(snippet, sandbox, { filename: 'admin/site.astro#custom-code' });
  return { cssTa, jsTa, ccSave, ccRetry, status };
}

test('CORN-17 #08: custom-code save is blocked while pending or on load failure, allows 404 empty slots, and recovers on retry', async () => {
  // 1) Pending preload: clicking save (even forcing dispatch) must NOT PUT empty strings
  {
    const puts = [];
    const ui = createSiteCustomCodeSandbox({
      fetchImpl: () => new Promise(() => {}),
      pbSend: async (url, opts) => { puts.push({ url, body: opts.body }); },
    });
    assert.equal(ui.ccSave.disabled, true);
    assert.equal(ui.cssTa.disabled, true);
    assert.equal(ui.jsTa.disabled, true);
    ui.ccSave.dispatchEvent(createFakeEvent('click'));
    await tick();
    assert.equal(puts.length, 0, 'pending preload must never trigger PUT');
  }

  // 2) Partial failure (CSS 200, JS network error or 500): save stays disabled, retry shown, no PUT
  for (const mode of ['network-error', 'http-500']) {
    const puts = [];
    let attempt = 0;
    const ui = createSiteCustomCodeSandbox({
      fetchImpl: async (url) => {
        if (url.endsWith('.css')) return { ok: true, status: 200, text: async () => 'body{color:red}' };
        attempt += 1;
        if (attempt === 1) {
          if (mode === 'network-error') throw new Error('offline');
          return { ok: false, status: 500, text: async () => 'server error' };
        }
        return { ok: true, status: 200, text: async () => 'console.log("live")' };
      },
      pbSend: async (url, opts) => { puts.push({ url, body: opts.body }); },
    });
    await tick();
    await tick();

    assert.equal(ui.ccSave.disabled, true, `${mode}: save must remain disabled`);
    assert.equal(ui.ccRetry.classList.contains('hidden'), false, `${mode}: retry button must appear`);
    ui.ccSave.dispatchEvent(createFakeEvent('click'));
    await tick();
    assert.equal(puts.length, 0, `${mode}: failed preload must never overwrite live custom code`);

    // Clicking retry succeeds and unlocks editing + saving with real values
    ui.ccRetry.click();
    await tick();
    await tick();
    assert.equal(ui.ccSave.disabled, false);
    assert.equal(ui.cssTa.value, 'body{color:red}');
    assert.equal(ui.jsTa.value, 'console.log("live")');

    ui.ccSave.click();
    await tick();
    assert.equal(puts.length, 1);
    assert.deepEqual({ ...puts[0].body }, { css: 'body{color:red}', js: 'console.log("live")' });
  }

  // 3) Genuine 404 (not installed yet): enables editor with empty string for 404 slot
  {
    const puts = [];
    const ui = createSiteCustomCodeSandbox({
      fetchImpl: async (url) => {
        if (url.endsWith('.css')) return { ok: true, status: 200, text: async () => '.a{}' };
        return { ok: false, status: 404, text: async () => 'not found' };
      },
      pbSend: async (url, opts) => { puts.push({ url, body: opts.body }); },
    });
    await tick();
    await tick();
    assert.equal(ui.ccSave.disabled, false);
    assert.equal(ui.cssTa.value, '.a{}');
    assert.equal(ui.jsTa.value, '');
    ui.ccSave.click();
    await tick();
    assert.deepEqual({ ...puts[0].body }, { css: '.a{}', js: '' });
  }
});

test('Governance: edit/[id].astro, site.astro & users.astro have zero executable <script is:inline> and brace-aware scanner handles => in attributes', () => {
  // Real repo admin dir must pass the ratchet guard with 0 violations
  assert.deepEqual(checkAdminInlineScripts(), []);

  const USERS_ASTRO = readFileSync(new URL('../src/pages/admin/users.astro', import.meta.url), 'utf8');
  for (const [label, src] of [
    ['edit/[id].astro', EDIT_ASTRO],
    ['site.astro', SITE_ASTRO],
    ['users.astro', USERS_ASTRO],
  ]) {
    const inlineExec = scanScriptTags(src).filter(
      (t) => /\bis:inline\b/.test(t.attrs) && !/application\/json/i.test(t.attrs),
    );
    assert.equal(inlineExec.length, 0, `${label} must not regress to executable <script is:inline>`);
  }

  // Regression: arrow `=>` inside self-closing set:html={...} must not confuse tag scanner
  const sample = `<script is:inline type="application/json" set:html={items.map(x => x.id)} />\n<script is:inline>\n${'const a = 1;\n'.repeat(25)}</script>`;
  const tags = scanScriptTags(sample);
  assert.equal(tags.length, 1);
  assert.match(tags[0].attrs, /\bis:inline\b/);
  assert.ok(tags[0].body.split('\n').length > 20);
});

test('CORN-17 #117 & #52: edit/[id].astro uses single delegated tag listener and preserves untouched custom meta types', () => {
  // #117: addTagChip must not bind its own click handler on top of tagChips delegation
  const addTagFn = EDIT_ASTRO.slice(EDIT_ASTRO.indexOf('function addTagChip'), EDIT_ASTRO.indexOf('tagChips.addEventListener'));
  assert.doesNotMatch(addTagFn, /addEventListener\(['"]click['"]/, 'addTagChip must rely on delegated tagChips click listener');

  // #52: untouched meta rows must preserve original value types via WeakMap
  assert.match(EDIT_ASTRO, /origMetaValues\.has\(el\)/, 'collectMeta must return untouched original typed values');
});

test('CORN-17 #53, #86, #131, #132: site settings binding, users adminCount sync, terminal retry cap, and revalidate null guard', async () => {
  // #53: theme-settings save targets data-settings-theme on the rendered fieldset
  assert.match(SITE_ASTRO, /id="theme-settings-fieldset"[^>]*data-settings-theme=\{currentTheme\}/);
  assert.match(SITE_ASTRO, /fieldset\?\.dataset\.settingsTheme/);

  // #86: users.astro updates tr.dataset.role and adminCount on role change and deletion
  const usersSrc = readFileSync(new URL('../src/pages/admin/users.astro', import.meta.url), 'utf8');
  assert.match(usersSrc, /tr\.dataset\.role\s*=\s*newRole/);
  assert.match(usersSrc, /adminCount\s*=\s*Math\.max\(0,\s*adminCount\s*-\s*1\)/);
  assert.match(usersSrc, /adminCount\s*\+=\s*1/);

  // #131: terminal.astro only retries while WebSocket.CONNECTING with a bounded timeout
  const termSrc = readFileSync(new URL('../src/pages/admin/terminal.astro', import.meta.url), 'utf8');
  assert.match(termSrc, /WebSocket\.CONNECTING/);
  assert.match(termSrc, /MAX_CONNECT_WAIT_MS/);

  // #132: POST /api/revalidate with JSON `null` returns 400 (never throws TypeError)
  const { POST } = await import('../src/pages/api/revalidate.ts');
  const resNull = await POST({
    request: new Request('http://127.0.0.1/api/revalidate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    }),
    cache: { enabled: false, invalidate: async () => {} },
  });
  assert.equal(resNull.status, 400);

  const resArr = await POST({
    request: new Request('http://127.0.0.1/api/revalidate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '[]',
    }),
    cache: { enabled: false, invalidate: async () => {} },
  });
  assert.equal(resArr.status, 400);
});
