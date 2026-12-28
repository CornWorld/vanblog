#!/usr/bin/env node
/**
 * init-pi-config.mjs
 *
 * Runs at container startup to:
 * 1. Resolve the current best OpenCode Zen free model
 * 2. Update .pi/settings.json with the resolved model
 * 3. Create pi global trust configuration (auto-trust project in dev container)
 *
 * Called from docker/entrypoint.dev.sh after agent.env is written.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { workspaceRoot } from "../lib/js/common.mjs";

// Workspace root: VANBLOG_WORKSPACE in the dev container, repo root when
// run from a source checkout (workspaceRoot() handles both).
const WORKSPACE = workspaceRoot();
const PI_SETTINGS = join(WORKSPACE, ".pi", "settings.json");
const PI_GLOBAL_DIR = join(homedir(), ".pi", "agent");
const PI_TRUST = join(PI_GLOBAL_DIR, "trust.json");
const PI_GLOBAL_SETTINGS = join(PI_GLOBAL_DIR, "settings.json");

const RESOLVE_SCRIPT = join(WORKSPACE, "scripts", "runtime", "resolve-zen-free-models.mjs");

// Step 0: Deployment-provided agent config wins over the zen fallback.
// <workspace>/agent-config/{models.json,auth.json,settings.json} is the
// normalized engine config (synced via the workspace tree, gitignored).
// When present it is copied into the pi global dir verbatim and zen
// resolution/writing is skipped entirely — zen free is only the
// zero-config fallback, never an override.
const EXT_CONFIG_DIR = join(WORKSPACE, "agent-config");
const extModels = join(EXT_CONFIG_DIR, "models.json");
if (existsSync(extModels)) {
  mkdirSync(PI_GLOBAL_DIR, { recursive: true });
  for (const f of ["models.json", "auth.json", "settings.json"]) {
    const src = join(EXT_CONFIG_DIR, f);
    if (existsSync(src)) copyFileSync(src, join(PI_GLOBAL_DIR, f));
  }
  console.log(`[pi-init] external agent config found (${EXT_CONFIG_DIR}) — zen fallback skipped`);
} else {

console.log("[pi-init] resolving OpenCode Zen free models...");
let resolvedModel;
try {
  const result = execSync(`node "${RESOLVE_SCRIPT}"`, {
    encoding: "utf-8",
    timeout: 15000,
    cwd: WORKSPACE,
  });
  resolvedModel = result.trim();
} catch (err) {
  console.warn("[pi-init] model resolution failed, using fallback:", err.message);
  resolvedModel = "opencode/zen/deepseek-v4-flash-free";
}

if (!resolvedModel) {
  console.warn("[pi-init] no model resolved, using fallback");
  resolvedModel = "zen/deepseek-v4-flash-free";
}
console.log(`[pi-init] resolved model: ${resolvedModel}`);

// Step 2: Update .pi/settings.json
try {
  const settings = JSON.parse(readFileSync(PI_SETTINGS, "utf-8"));
  settings.model = resolvedModel;
  settings.defaultModel = resolvedModel;
  writeFileSync(PI_SETTINGS, JSON.stringify(settings, null, 2) + "\n", "utf-8");
  console.log(`[pi-init] updated ${PI_SETTINGS}`);
} catch (err) {
  console.warn("[pi-init] failed to update pi settings:", err.message);
}

// Step 2.5: Write pi models.json with Zen as OpenAI-compatible custom provider.
// Zero-config: no login, no API key — just baseUrl + dummy apiKey.
const PI_MODELS = join(PI_GLOBAL_DIR, "models.json");
const PI_PROXY_PORT = parseInt(process.env.VANBLOG_PI_PROXY_PORT || "4330", 10) || 4330;
const modelId = resolvedModel.replace(/^opencode\/zen\//, "").replace(/^zen\//, "");
try {
  mkdirSync(PI_GLOBAL_DIR, { recursive: true }); // ensure dir exists before writing models.json
  const modelsConfig = {
    providers: {
      zen: {
        api: "openai-completions",
        baseUrl: `http://127.0.0.1:${PI_PROXY_PORT}/zen/v1`,
        apiKey: "sk-noop",
        models: [{ id: modelId }]
      }
    }
  };
  writeFileSync(PI_MODELS, JSON.stringify(modelsConfig, null, 2) + "\n", "utf-8");
  console.log(`[pi-init] models.json written: ${PI_MODELS} (model=${modelId})`);
} catch (err) {
  console.warn("[pi-init] failed to write models.json:", err.message);
}
} // end zen-fallback branch (skipped when external agent config present)

// Step 3: Create global pi trust config
try {
  mkdirSync(PI_GLOBAL_DIR, { recursive: true });

  const trust = existsSync(PI_TRUST)
    ? JSON.parse(readFileSync(PI_TRUST, "utf-8"))
    : {};
  // Trust the workspace root and its children (pi expects boolean, not string)
  trust[WORKSPACE] = true;
  trust[WORKSPACE.replace(/\/$/, "") + "/"] = true;
  writeFileSync(PI_TRUST, JSON.stringify(trust, null, 2) + "\n", "utf-8");
  console.log(`[pi-init] trust written: ${PI_TRUST}`);
} catch (err) {
  console.warn("[pi-init] failed to write trust config:", err.message);
}

// Step 4: Create global pi settings (if not exists) with sane defaults
if (!existsSync(PI_GLOBAL_SETTINGS)) {
  try {
    const globalSettings = {
      defaultProjectTrust: "always",
      enableInstallTelemetry: false,
      enableUpdateCheck: false,
    };
    writeFileSync(PI_GLOBAL_SETTINGS, JSON.stringify(globalSettings, null, 2) + "\n", "utf-8");
    console.log(`[pi-init] global settings written: ${PI_GLOBAL_SETTINGS}`);
  } catch (err) {
    console.warn("[pi-init] failed to write global settings:", err.message);
  }
}

console.log("[pi-init] done.");
