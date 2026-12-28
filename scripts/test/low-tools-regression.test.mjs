import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const REPO = resolve(import.meta.dirname, '../..');

test('CORN-17 #140: rehype-md-links rewrites anchored .md#hash links and preserves fragment', async () => {
  const prevCwd = process.cwd();
  process.chdir(join(REPO, 'docs/.site'));
  try {
    const { default: rehypeMdLinks } = await import('../../docs/.site/rehype-md-links.mjs');
    const plugin = rehypeMdLinks();
    const tree = {
      type: 'root',
      children: [
        { type: 'element', tagName: 'a', properties: { href: 'comments-artalk.md#docker-部署' }, children: [] },
        { type: 'element', tagName: 'a', properties: { href: 'https://example.com/a.md#x' }, children: [] },
      ],
    };
    plugin(tree, { path: join(REPO, 'docs/.site/src/content/docs/guide/migration.md') });
    const rewritten = tree.children[0].properties.href;
    assert.ok(
      rewritten.endsWith('#docker-部署') && !rewritten.startsWith('comments-artalk.md'),
      `expected anchored .md link to be rewritten, got: ${rewritten}`,
    );
    assert.equal(tree.children[1].properties.href, 'https://example.com/a.md#x');
  } finally {
    process.chdir(prevCwd);
  }
});

test('CORN-17 #120: com.vanblog.ocr-review.plist is valid XML/plist', () => {
  const out = execFileSync(
    'python3',
    [
      '-c',
      'import plistlib, sys; d = plistlib.load(open(sys.argv[1], "rb")); assert d["Label"] == "com.vanblog.ocr-review"; print("ok")',
      join(REPO, 'docker/ocr-review/com.vanblog.ocr-review.plist'),
    ],
    { encoding: 'utf8' },
  ).trim();
  assert.equal(out, 'ok');
});

test('CORN-17 #77 & #103: bench/summarize.py computes true per-column median and retains zero-QPS OOM runs', () => {
  const out = execFileSync(
    'python3',
    [
      '-c',
      `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("summarize", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
runs = [
  {"mem": "1g", "posts": 50, "run": 1, "actual_qps": 10, "success_rate": 0.70, "latency_ms": {"p50": 5, "p99": 90}, "server_oom_killed": False},
  {"mem": "1g", "posts": 50, "run": 2, "actual_qps": 20, "success_rate": 0.90, "latency_ms": {"p50": 15, "p99": 50}, "server_oom_killed": False},
  {"mem": "1g", "posts": 50, "run": 3, "actual_qps": 30, "success_rate": 0.80, "latency_ms": {"p50": 10, "p99": 70}, "server_oom_killed": False},
  {"mem": "512m", "posts": 50, "run": 1, "actual_qps": 100, "success_rate": 1.0, "latency_ms": {"p50": 2, "p99": 10}, "server_oom_killed": False},
  {"mem": "512m", "posts": 50, "run": 2, "actual_qps": 0, "success_rate": 0.0, "latency_ms": {"p50": 0, "p99": 0}, "server_oom_killed": True},
]
rows = {r["mem"]: r for r in mod.summarize(runs)}
print(json.dumps(rows))
`,
      join(REPO, 'bench/summarize.py'),
    ],
    { encoding: 'utf8' },
  );
  const rows = JSON.parse(out);
  assert.equal(rows['1g'].qps_med, 20);
  assert.equal(rows['1g'].success_med, 80);
  assert.equal(rows['1g'].p99_med, 70);
  assert.equal(rows['512m'].runs, 2);
  assert.equal(rows['512m'].valid_runs, 1);
  assert.equal(rows['512m'].oom, true);
});

test('CORN-17 #153: bench/plot-svg.py offsets post groups without overlap and expands height for 6 rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vb-plot-'));
  try {
    for (const mem of ['512m', '1g', '2g']) {
      for (const posts of [0, 500]) {
        writeFileSync(
          join(dir, `mem_${mem}_posts_${posts}_run1.json`),
          JSON.stringify({
            actual_qps: 100,
            success_rate: 1.0,
            latency_ms: { p50: 5, p99: 20 },
            server_oom_killed: false,
          }),
        );
      }
    }
    const outSvg = join(dir, 'out.svg');
    execFileSync('python3', [join(REPO, 'bench/plot-svg.py'), dir, outSvg], { encoding: 'utf8' });
    const svg = readFileSync(outSvg, 'utf8');
    const xs = [...svg.matchAll(/<rect x="([^"]+)"/g)].map((m) => Number(m[1]));
    assert.equal(xs.length, 6);
    assert.equal(new Set(xs).size, 6, `all 6 bars must have distinct x coordinates, got ${xs}`);
    const heightMatch = svg.match(/height="(\d+)"/);
    const ys = [...svg.matchAll(/<text[^>]+y="(\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
    const maxY = Math.max(...ys);
    assert.ok(heightMatch && Number(heightMatch[1]) > maxY, `SVG height (${heightMatch?.[1]}) must exceed last row y (${maxY})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CORN-17 #82: evaluate-agent-pack reports failed (not blocked) when static checks fail and docker is skipped/blocked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vb-eval-'));
  const packDir = join(dir, 'bad-pack');
  const reportDir = join(dir, 'report');
  mkdirSync(packDir, { recursive: true });
  mkdirSync(reportDir, { recursive: true });
  // Minimal invalid pack.json triggers static failures; missing docker image triggers runtime block
  writeFileSync(join(packDir, 'pack.json'), JSON.stringify({ name: 'bad-pack' }));
  try {
    let rc = 0;
    try {
      execFileSync(
        'node',
        [
          join(REPO, 'scripts/test/evaluate-agent-pack.mjs'),
          '--artifact-dir',
          dir,
          '--report-dir',
          reportDir,
          '--skip-docker',
        ],
        { encoding: 'utf8' },
      );
    } catch (e) {
      rc = e.status ?? 1;
    }
    const score = JSON.parse(readFileSync(join(reportDir, 'score.json'), 'utf8'));
    assert.ok(score.static.failed.length > 0, 'invalid pack must have static failures');
    assert.equal(score.status, 'failed', 'status must be failed, never masked as blocked');
    assert.doesNotMatch(score.summary, /Static checks passed/);
    assert.ok(rc === 0 || rc === 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CORN-17 #154 & #78: bench/run-bench.sh resolves SCRIPT_DIR from repo root and rejects unsupported BENCH_RW', () => {
  const src = readFileSync(join(REPO, 'bench/run-bench.sh'), 'utf8');
  assert.ok(
    src.indexOf('SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"') < src.indexOf('cd "$SCRIPT_DIR"'),
    'SCRIPT_DIR must be computed before cd "$SCRIPT_DIR"',
  );
  let errMsg = '';
  try {
    execFileSync('bash', ['bench/run-bench.sh'], {
      cwd: REPO,
      env: { ...process.env, BENCH_RW: '20' },
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.fail('expected non-zero exit for BENCH_RW=20');
  } catch (e) {
    assert.equal(e.status, 2);
    errMsg = String(e.stderr || '');
  }
  assert.match(errMsg, /BENCH_RW=20 is not implemented/);
});
