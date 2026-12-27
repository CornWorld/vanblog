import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const SEED_PATH = resolve(import.meta.dirname, 'seed.mjs');
const RELEASE_YML_PATH = resolve(import.meta.dirname, '../.github/workflows/release.yml');

let runSeq = 0;

async function runSeedWithMockFetch(argvTail, { existingPost = true, existingCats = false, existingTags = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vanblog-seed-test-'));
  const corpusPath = join(dir, 'corpus.jsonl');
  writeFileSync(
    corpusPath,
    JSON.stringify({
      title: 'Sample Article',
      source: 'hn',
      content: 'body text',
      url: 'https://example.org/post',
      comments: [],
    }) + '\n',
  );

  const calls = [];
  const origFetch = globalThis.fetch;
  const origArgv = process.argv;
  const origLog = console.log;
  const logs = [];

  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const u = String(url);
    calls.push({ method, url: u });
    if (u.includes('/collections/users/records')) {
      return Response.json({ items: [{ id: 'admin1' }], totalItems: 1 });
    }
    if (u.includes('/collections/categories/records')) {
      return Response.json({ items: existingCats ? [{ id: 'cat1' }] : [], totalItems: existingCats ? 1 : 0 });
    }
    if (u.includes('/collections/tags/records')) {
      return Response.json({ items: existingTags ? [{ id: 'tag1' }] : [], totalItems: existingTags ? 1 : 0 });
    }
    if (u.includes('/collections/posts/records')) {
      return Response.json({ items: existingPost ? [{ id: 'post1' }] : [], totalItems: existingPost ? 1 : 0 });
    }
    return Response.json({ id: 'mock-id', items: [], totalItems: 0 });
  };
  console.log = (...args) => logs.push(args.join(' '));
  process.argv = ['node', SEED_PATH, 'https://invalid.example', 'super-tok', 'admin-tok', ...argvTail.map((a) => (a === '__CORPUS__' ? corpusPath : a))];

  let error = null;
  try {
    runSeq += 1;
    await import(`${SEED_PATH}?test=${runSeq}`);
  } catch (err) {
    error = err;
  } finally {
    globalThis.fetch = origFetch;
    process.argv = origArgv;
    console.log = origLog;
    rmSync(dir, { recursive: true, force: true });
  }
  return { calls, logs, error };
}

test('CORN-17 #13: --update --dry issues zero write requests (no category/tag/post POST or PATCH)', async () => {
  for (const existingPost of [true, false]) {
    const { calls, logs, error } = await runSeedWithMockFetch(
      ['1', '__CORPUS__', '--update', '--dry'],
      { existingPost, existingCats: false, existingTags: false },
    );
    assert.equal(error, null, `unexpected error: ${error?.message}`);
    const writes = calls.filter((c) => c.method !== 'GET');
    assert.deepEqual(writes, [], `expected zero writes in --update --dry (existingPost=${existingPost})`);
    const expectedAction = existingPost ? 'patch' : 'create';
    assert.ok(
      logs.some((l) => l.includes(`[dry] ${expectedAction} sample-article-0`)),
      `expected dry plan line for ${expectedAction}, got: ${logs.join('\n')}`,
    );
  }
});

test('CORN-17 #13: plain --dry (without --update) also issues zero write requests', async () => {
  const { calls, logs, error } = await runSeedWithMockFetch(
    ['2', '__CORPUS__', '--dry'],
    { existingPost: false, existingCats: false, existingTags: false },
  );
  assert.equal(error, null, `unexpected error: ${error?.message}`);
  const writes = calls.filter((c) => c.method !== 'GET');
  assert.deepEqual(writes, [], 'plain --dry must perform zero write requests');
  assert.ok(logs.some((l) => l.includes('dry run complete (2 posts planned, 0 written)')));
});

test('CORN-17 #13: count=0 with --dry or --update is rejected before any DELETE request', async () => {
  for (const flags of [['0', '__CORPUS__', '--dry'], ['0', '__CORPUS__', '--update', '--dry'], ['0', '__CORPUS__', '--update']]) {
    const { calls, error } = await runSeedWithMockFetch(flags);
    assert.ok(error instanceof Error, `expected error for ${flags.join(' ')}`);
    assert.match(error.message, /cannot be combined/);
    assert.deepEqual(calls, [], `expected zero API requests when rejecting ${flags.join(' ')}`);
  }
});

test('CORN-17 #14: release.yml resolves and consumes inputs.tag across checkout, docker metadata, and release', () => {
  const yml = readFileSync(RELEASE_YML_PATH, 'utf8');
  assert.match(yml, /INPUT_TAG:\s*\$\{\{\s*inputs\.tag\s*\}\}/, 'workflow_dispatch inputs.tag must be consumed');
  assert.match(yml, /ref:\s*\$\{\{\s*needs\.resolve\.outputs\.sha\s*\}\}/, 'checkout must pin resolved tag SHA');
  assert.match(yml, /value=\$\{\{\s*needs\.resolve\.outputs\.tag\s*\}\}-\$\{\{\s*matrix\.target\s*\}\}/, 'docker tag must derive from resolved tag');
  assert.match(yml, /tag_name:\s*\$\{\{\s*needs\.resolve\.outputs\.tag\s*\}\}/, 'GitHub Release tag_name must use resolved tag');
  assert.doesNotMatch(yml, /tag_name:\s*\$\{\{\s*github\.ref_name\s*\}\}/, 'Release must not blindly use github.ref_name');
});
