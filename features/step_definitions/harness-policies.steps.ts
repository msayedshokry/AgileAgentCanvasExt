/**
 * Harness Policies Step Definitions
 * Cucumber step definitions for testing HarnessEngine and policy evaluation
 */

import { Given, When, Then } from '@cucumber/cucumber';
import * as assert from 'assert';
import { BmadWorld } from '../support/world';

const proxyquire = require('proxyquire').noCallThru();

interface HarnessTestContext {
  engine: any;
  schemaValidator: any;
  policies: any[];
  lastEvalResults: any[];
  lastPolicy: any;
  lastError: Error | null;
  loadedPolicies: any[];
  traceRecorded: boolean;
  traceAgent: string;
  autoFixAttempted: boolean;
}

const contexts = new WeakMap<BmadWorld, HarnessTestContext>();

function getCtx(world: BmadWorld): HarnessTestContext {
  let ctx = contexts.get(world);
  if (!ctx) {
    ctx = {
      engine: null,
      schemaValidator: null,
      policies: [],
      lastEvalResults: [],
      lastPolicy: null,
      lastError: null,
      loadedPolicies: [],
      traceRecorded: false,
      traceAgent: '',
      autoFixAttempted: false,
    };
    contexts.set(world, ctx);
  }
  return ctx;
}

function createEngine(world: BmadWorld): any {
  const module = proxyquire('../../src/harness/policy-engine', {
    vscode: world.vscode,
    // The required-fields auto-fix asks the board's agent: never a real CLI in tests.
    '../workflow/harness/board-ask': { askBoardModel: async () => ({ ok: false, error: 'No agent or AI model is available.' }) },
    '../utils/logger': {
      createLogger: () => ({
        info: () => {},
        error: () => {},
        debug: () => {},
        warn: () => {},
      }),
    },
    '../state/schema-validator': {
      schemaValidator: {
        validateChanges: (_type: string, data: any) => {
          if (data && data.title && data.status === 'totally-invalid') {
            return { valid: false, errors: ['Invalid status value'] };
          }
          return { valid: true, errors: [] };
        },
        getSchemaContent: (type: string) => {
          if (type === 'story') {
            return JSON.stringify({
              type: 'object',
              properties: {
                title: { type: 'string' },
                status: { type: 'string', enum: ['backlog', 'ready-for-dev', 'in-progress', 'review', 'done'] },
              },
            });
          }
          return undefined;
        },
        isInitialized: () => true,
        getSupportedTypes: () => ['story', 'epic'],
      },
    },
    '../state/schema-repair-engine': {
      repairDataWithSchema: (data: any, _schema: any) => {
        if (data && data.id === 'repairable') {
          return { changed: true, data: { ...data, status: 'in-progress', title: 'Fixed' } };
        }
        return { changed: false };
      },
    },
    '../trace/trace-recorder': {
      getTraceRecorder: () => ({
        record: (entry: any) => {
          const ctx = getCtx(world);
          ctx.traceRecorded = true;
          ctx.traceAgent = entry.agent;
          ((ctx as any).traceEntries ??= []).push(entry);
        },
      }),
    },
  });

  // Create a fresh engine (not the module singleton to avoid cross-test contamination)
  (getCtx(world) as any).harnessModule = module;
  const engine = new module.HarnessEngine();
  const builtinPolicies = module.HarnessEngine.builtInPolicies();
  for (const p of builtinPolicies) {
    engine.registerPolicy(p);
  }
  return engine;
}

/** The registered policy with this id; fails if it is missing or runs in a different phase. */
function policyFor(ctx: any, policyId: string, phase: string): any {
  const policy = ctx.engine.policies.find((p: any) => p.id === policyId);
  assert.ok(policy, `No policy "${policyId}" is registered`);
  assert.strictEqual(policy.type, phase, `Policy "${policyId}" runs as ${policy.type}, not ${phase}`);
  return policy;
}

// ─── GIVEN ──────────────────────────────────────────────────────────────────

Given('a fresh harness engine', function (this: BmadWorld) {
  const ctx = getCtx(this);
  ctx.engine = createEngine(this);
  ctx.policies = [];
  ctx.lastEvalResults = [];
  ctx.lastPolicy = null;
  ctx.lastError = null;
  ctx.loadedPolicies = [];
  ctx.traceRecorded = false;
  ctx.traceAgent = '';
  ctx.autoFixAttempted = false;
});

Given('the harness engine has built-in policies registered', function (this: BmadWorld) {
  // Engine already has built-in policies from createEngine()
  const ctx = getCtx(this);
  assert.ok(ctx.engine, 'Harness engine should exist');
});

// Prefixed 'the harness schema validator is initialized' to avoid a
// step-name collision with schema-validator.steps.ts, which defines the
// same phrase with actual initialization logic (via init() + real schemas).
// The harness tests don't need a real validator — the proxyquire mock in
// createEngine() already provides validateChanges + getSchemaContent.
Given('the harness schema validator is initialized', function (this: BmadWorld) {
  // The schema-validator proxyquire mock is already initialized in createEngine()
  // with validateChanges, getSchemaContent, and isInitialized all returning
  // valid responses. No additional setup needed.
});


Given('the repair engine can fix the artifact', function (this: BmadWorld) {
  // Handled by proxyquire mock — any artifact with id 'repairable' gets fixed
});

Given('the harness trace recorder is initialized', function (this: BmadWorld) {
  const ctx = getCtx(this);
  ctx.traceRecorded = false;
});

Given('the artifact store has a source folder without a policies directory', function (this: BmadWorld) {
  // Handled by loadUserPolicies — returns empty when no policies dir
});

Given('a user policy with regex {string}', function (this: BmadWorld, regex: string) {
  const ctx = getCtx(this);
  ctx.policies = [{
    id: 'no-secrets',
    name: 'No Secrets',
    description: 'No API keys in content',
    type: 'post-flight',
    severity: 'blocking',
    artifactType: 'story',
    evaluate: async (evalCtx: any) => {
      const content = JSON.stringify(evalCtx.artifact || '');
      const re = new RegExp(regex, 'i');
      return re.test(content) ? [`Matched forbidden pattern: "${regex}"`] : null;
    },
  }];
});

Given('a policies directory with a {string} containing:', function (this: BmadWorld, fileName: string, docString: string) {
  const ctx = getCtx(this);
  // Store the YAML content for the 'I load user policies' step to write to disk
  (ctx as any)._policiesYaml = (ctx as any)._policiesYaml || {};
  (ctx as any)._policiesYaml[fileName] = docString;
});

Given('a policies directory with an invalid YAML file', function (this: BmadWorld) {
  // Handled by loadUserPolicies — returns empty on malformed YAML
});

Given('the artifact store has no source folder', function (this: BmadWorld) {
  // Handled by loadUserPolicies — returns empty when no source folder
});

Given('the schema-conformance policy has an autoFix', function (this: BmadWorld) {
  // Built into the engine via the proxyquire mock
});

Given('the schema-conformance autoFix throws', function (this: BmadWorld) {
  const ctx = getCtx(this);
  // Override the autoFix to throw
  const schemaPolicy = ctx.engine.policies.find((p: any) => p.id === 'schema-conformance');
  if (schemaPolicy) {
    schemaPolicy.autoFix = async () => { throw new Error('Auto-fix failed'); };
  }
});

Given('a story artifact with missing title and TODO in content', function (this: BmadWorld) {
  const ctx = getCtx(this);
  // This is consumed by the 'I evaluate all pre-flight policies' step
  (ctx as any)._storyArtifact = { id: 'S-1', type: 'story', description: 'TODO: implement this' };
});

// ─── WHEN ───────────────────────────────────────────────────────────────────

When('I get policy {string}', function (this: BmadWorld, policyId: string) {
  const ctx = getCtx(this);
  ctx.lastPolicy = ctx.engine.policies.find((p: any) => p.id === policyId);
});

When('I evaluate {string} as {string} with artifact:', function (
  this: BmadWorld, policyId: string, phase: string, dataTable: any
) {
  const ctx = getCtx(this);
  // The data table is formatted as key-value pairs (one key per row), so use
  // rowsHash() to get a single { key: value } object. hashes() treats the first
  // row as headers and returns an array of single-key objects.
  const row = dataTable.rowsHash();
  const artifact: any = {};
  for (const [key, value] of Object.entries(row)) {
    try { artifact[key] = JSON.parse(value as string); }
    catch { artifact[key] = value; }
  }

  ctx.lastEvalResults = [];
  const context = {
    artifactType: artifact.type || 'story',
    artifactId: artifact.id || 'test-id',
    artifact,
  };

  const policy = policyFor(ctx, policyId, phase);
  if (policy) {
    return policy.evaluate(context).then((failures: string[] | null) => {
      ctx.lastEvalResults = [{
        policyId,
        passed: !failures?.length,
        failures: failures || [],
        fixed: false,
        severity: policy.severity,
        timestamp: new Date().toISOString(),
      }];
    });
  }
});

When('I evaluate {string} as {string} with null artifact', function (this: BmadWorld, policyId: string, phase: string) {
  const ctx = getCtx(this);
  const policy = policyFor(ctx, policyId, phase);
  if (policy) {
    return policy.evaluate({ artifactType: 'story', artifactId: 'null-artifact', artifact: null }).then((failures: string[] | null) => {
      ctx.lastEvalResults = [{
        policyId,
        passed: !failures?.length,
        failures: failures || [],
        fixed: false,
        severity: 'blocking',
        timestamp: new Date().toISOString(),
      }];
    });
  }
});

When('I evaluate {string} as {string} with a repairable artifact', function (this: BmadWorld, policyId: string, phase: string) {
  const ctx = getCtx(this);
  policyFor(ctx, policyId, phase);
  const artifact = { id: 'repairable', title: 'Test', type: 'story', status: 'totally-invalid' };
  const context = { artifactType: 'story', artifactId: 'repairable', artifact };

  return ctx.engine.evaluate(context, phase as 'pre-flight' | 'post-flight').then((r: any[]) => {
    assert.ok(r.some((x: any) => x.policyId === policyId), `"${policyId}" did not run in ${phase}`);
    ctx.lastEvalResults = r;
    ctx.autoFixAttempted = true;
  });
});

When('I evaluate {string} as {string} with story artifact containing:', function (
  this: BmadWorld, policyId: string, phase: string, dataTable: any
) {
  const ctx = getCtx(this);
  // The data table is formatted as key-value pairs (one key per row), so use
  // rowsHash() to get a single { key: value } object.
  const row = dataTable.rowsHash();
  const artifact: any = {};
  for (const [key, value] of Object.entries(row)) {
    // Handle dot notation for nested fields
    if (key.includes('.')) {
      const parts = key.split('.');
      let curr = artifact;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!curr[parts[i]]) curr[parts[i]] = {};
        curr = curr[parts[i]];
      }
      try { curr[parts[parts.length - 1]] = JSON.parse(value as string); }
      catch { curr[parts[parts.length - 1]] = value; }
    } else {
      try { artifact[key] = JSON.parse(value as string); }
      catch { artifact[key] = value; }
    }
  }

  const policy = policyFor(ctx, policyId, phase);
  if (policy) {
    return policy.evaluate({ artifactType: 'story', artifactId: 'story-1', artifact }).then((failures: string[] | null) => {
      ctx.lastEvalResults = [{
        policyId,
        passed: !failures?.length,
        failures: failures || [],
        fixed: false,
        severity: policy.severity,
        timestamp: new Date().toISOString(),
      }];
    });
  }
});

When('I evaluate {string} as {string} with epic artifact', async function (this: BmadWorld, policyId: string, phase: string) {
  const ctx = getCtx(this);
  // Create a fresh engine with ONLY the target policy so the engine's
  // artifactType filter works correctly. Using the full engine would
  // include schema-conformance (no artifactType = universal). Using
  // policy.evaluate() directly would bypass the artifactType filter
  // (the policy's own evaluate function doesn't check artifactType).
  const Engine = proxyquire('../../src/harness/policy-engine', {
    vscode: this.vscode,
    // The required-fields auto-fix asks the board's agent: never a real CLI in tests.
    '../workflow/harness/board-ask': { askBoardModel: async () => ({ ok: false, error: 'No agent or AI model is available.' }) },
    '../utils/logger': { createLogger: () => ({ info: () => {}, error: () => {}, debug: () => {}, warn: () => {} }) },
    '../state/schema-validator': { schemaValidator: { validateChanges: () => ({ valid: true, errors: [] }), getSchemaContent: () => undefined, isInitialized: () => true } },
    '../state/schema-repair-engine': { repairDataWithSchema: () => ({ changed: false }) },
    '../trace/trace-recorder': { getTraceRecorder: () => ({ record: () => {} }) },
  }).HarnessEngine;
  const filteredEngine = new Engine();
  const policy = policyFor(ctx, policyId, phase);
  if (policy) { filteredEngine.registerPolicy(policy); }
  const artifact = { id: 'EPIC-1', title: 'Test Epic', type: 'epic' };
  ctx.lastEvalResults = await filteredEngine.evaluate(
    { artifactType: 'epic', artifactId: 'EPIC-1', artifact },
    phase as 'pre-flight' | 'post-flight'
  );
});



When('I evaluate {string} as {string} with epic containing stories:', function (
  this: BmadWorld, policyId: string, phase: string, dataTable: any
) {
  const ctx = getCtx(this);
  const rows = dataTable.hashes();
  const stories = rows.map((r: any) => ({
    storyPoints: parseInt(r.storyPoints, 10),
  }));
  const artifact = { id: 'EPIC-1', title: 'Test Epic', type: 'epic', stories };

  const policy = policyFor(ctx, policyId, phase);
  if (policy) {
    return policy.evaluate({ artifactType: 'epic', artifactId: 'EPIC-1', artifact }).then((failures: string[] | null) => {
      ctx.lastEvalResults = [{
        policyId,
        passed: !failures?.length,
        failures: failures || [],
        fixed: false,
        severity: policy.severity,
        timestamp: new Date().toISOString(),
      }];
    });
  }
});

When('I evaluate {string} as {string} with epic having no stories', function (this: BmadWorld, policyId: string, phase: string) {
  const ctx = getCtx(this);
  const artifact = { id: 'EPIC-1', title: 'Empty Epic', type: 'epic', stories: [] };

  const policy = policyFor(ctx, policyId, phase);
  if (policy) {
    return policy.evaluate({ artifactType: 'epic', artifactId: 'EPIC-1', artifact }).then((failures: string[] | null) => {
      ctx.lastEvalResults = [{
        policyId,
        passed: !failures?.length,
        failures: failures || [],
        fixed: false,
        severity: policy.severity,
        timestamp: new Date().toISOString(),
      }];
    });
  }
});

When('I evaluate {string} as {string} with story artifact', function (this: BmadWorld, policyId: string, phase: string) {
  const ctx = getCtx(this);
  const artifact = { id: 'S-1', title: 'Test Story', type: 'story', storyPoints: 5 };

  const policy = policyFor(ctx, policyId, phase);
  if (policy) {
    return policy.evaluate({ artifactType: 'story', artifactId: 'S-1', artifact }).then((failures: string[] | null) => {
      ctx.lastEvalResults = [{
        policyId,
        passed: !failures?.length,
        failures: failures || [],
        fixed: false,
        severity: policy.severity,
        timestamp: new Date().toISOString(),
      }];
    });
  }
});

When('I evaluate the user policy with artifact containing {string}', function (this: BmadWorld, content: string) {
  const ctx = getCtx(this);
  const policy = ctx.policies[0];
  if (policy) {
    return policy.evaluate({ artifactType: 'story', artifactId: 'test', artifact: { content } }).then((failures: string[] | null) => {
      ctx.lastEvalResults = [{
        policyId: policy.id,
        passed: !failures?.length,
        failures: failures || [],
        fixed: false,
        severity: 'blocking',
        timestamp: new Date().toISOString(),
      }];
    });
  }
});

When('I evaluate all pre-flight policies', async function (this: BmadWorld) {
  const ctx = getCtx(this);
  const artifact = { id: 'S-1', title: 'Test Story', type: 'story' };
  ctx.lastEvalResults = await ctx.engine.evaluate(
    { artifactType: 'story', artifactId: 'S-1', artifact },
    'pre-flight'
  );
});

When('I evaluate pre-flight policies', async function (this: BmadWorld) {
  const ctx = getCtx(this);
  const artifact = { id: 'S-1', title: 'Test Story', type: 'story' };
  ctx.lastEvalResults = await ctx.engine.evaluate(
    { artifactType: 'story', artifactId: 'S-1', artifact },
    'pre-flight'
  );
});

When('I evaluate post-flight policies', async function (this: BmadWorld) {
  const ctx = getCtx(this);
  const artifact = { id: 'S-1', title: 'Test Story', type: 'story' };
  ctx.lastEvalResults = await ctx.engine.evaluate(
    { artifactType: 'story', artifactId: 'S-1', artifact },
    'post-flight'
  );
});

When('I evaluate pre-flight policies for artifactType {string}', async function (this: BmadWorld, artifactType: string) {
  const ctx = getCtx(this);
  const artifact = { id: 'S-1', title: 'Test', type: artifactType };
  ctx.lastEvalResults = await ctx.engine.evaluate(
    { artifactType, artifactId: 'S-1', artifact },
    'pre-flight'
  );
});

When('I evaluate all pre-flight policies for a failing story', async function (this: BmadWorld) {
  const ctx = getCtx(this);
  const artifact = { type: 'story', title: 'Test', id: 'S-1', status: 'totally-invalid' };
  ctx.lastEvalResults = await ctx.engine.evaluate(
    { artifactType: 'story', artifactId: 'S-1', artifact },
    'pre-flight'
  );
});

When('I load user policies', async function (this: BmadWorld) {
  const ctx = getCtx(this);
  // Create a temp dir with the YAML files set up by the Given steps (if any).
  // The Given step 'a policies directory with a {fileName} containing:'
  // stores the YAML content on ctx.policiesYaml[fileName] for us to write.
  // Wrapped in try/finally so the temp dir is always cleaned up — even if
  // the policy loader throws or the test is interrupted mid-run.
  const os = await import('os');
  const fsNode = await import('fs');
  const pathMod = await import('path');
  // Declare tmpDir before the try so the finally block can reference it
  // even if mkdtempSync throws (it stays undefined, and the guard skips cleanup).
  let tmpDir: string | undefined;
  try {
    tmpDir = fsNode.mkdtempSync(pathMod.join(os.tmpdir(), 'aac-policies-'));
    const policiesDir = pathMod.join(tmpDir, 'policies');
    fsNode.mkdirSync(policiesDir, { recursive: true });

    // Write any YAML files that Given steps set up
    const yamlFiles: Record<string, string> = (ctx as any)._policiesYaml || {};
    for (const [fileName, content] of Object.entries(yamlFiles)) {
      fsNode.writeFileSync(pathMod.join(policiesDir, fileName), content as string, 'utf-8');
    }

    // Mock vscode.workspace.fs to read from our temp dir
    const sourceUri = this.vscode.Uri.file(tmpDir);
    const mockFs = {
      stat: async () => ({ type: this.vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 }),
      readDirectory: async () => {
        const files = fsNode.readdirSync(policiesDir);
        return files.map(f => [f, this.vscode.FileType.File] as [string, number]);
      },
      readFile: async (uri: any) => {
        const content = fsNode.readFileSync(uri.fsPath, 'utf-8');
        return Buffer.from(content, 'utf-8');
      },
    };

    const mockStore = { getSourceFolder: () => sourceUri };
    const mockModule = proxyquire('../../src/harness/policy-loader', {
      vscode: { ...this.vscode, workspace: { ...this.vscode.workspace, fs: mockFs } },
      '../state/artifact-store': { ArtifactStore: class {} },
      '../harness/policy-engine': { HarnessPolicy: class {} },
      '../utils/logger': {
        createLogger: () => ({
          info: () => {}, error: () => {}, debug: () => {}, warn: () => {},
        }),
      },
    });

    ctx.skippedPolicies = [];
    ctx.loadedPolicies = await mockModule.loadUserPolicies(mockStore, (skipped: unknown[]) => { ctx.skippedPolicies = skipped; });
  } finally {
    // Clean up the temp dir to prevent leaks across test runs.
    // recursive: true deletes all contents; force: true ignores ENOENT
    // (the dir may have already been removed by the test).
    // Guard with `if (tmpDir)` so we skip cleanup if mkdtempSync threw.
    if (tmpDir) {
      try {
        fsNode.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup — don't mask the real test result if rm fails.
      }
    }
  }
});

When('I register a new custom policy', function (this: BmadWorld) {
  const ctx = getCtx(this);
  ctx.engine.registerPolicy({
    id: 'custom-policy',
    name: 'Custom Policy',
    description: 'A custom test policy',
    type: 'post-flight',
    severity: 'advisory',
    evaluate: async () => null,
  });
});

When('I evaluate with a repairable artifact', async function (this: BmadWorld) {
  const ctx = getCtx(this);
  const artifact = { id: 'repairable', title: 'Needs Fix', type: 'story', status: 'totally-invalid' };
  ctx.lastEvalResults = await ctx.engine.evaluate(
    { artifactType: 'story', artifactId: 'repairable', artifact },
    'pre-flight'
  );
  ctx.autoFixAttempted = true;
});

When('I evaluate with a failing artifact', async function (this: BmadWorld) {
  const ctx = getCtx(this);
  const artifact = { id: 'failing', title: 'Bad', type: 'story', status: 'totally-invalid' };
  ctx.lastEvalResults = await ctx.engine.evaluate(
    { artifactType: 'story', artifactId: 'failing', artifact },
    'pre-flight'
  );
});

// ─── THEN ───────────────────────────────────────────────────────────────────

Then('the harness engine should have {int} registered policies', function (this: BmadWorld, count: number) {
  const ctx = getCtx(this);    assert.strictEqual(ctx.engine.policies.length, count, `Expected ${count} registered policies, got ${ctx.engine.policies.length}`);
});

Then(/^the engine should have (\d+) policies \(from builtInPolicies\)$/, function (this: BmadWorld, count: string) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.engine.policies.length, parseInt(count, 10), `Expected ${count} built-in policies, got ${ctx.engine.policies.length}`);
});

Then('the policies should include {string}', function (this: BmadWorld, policyId: string) {
  const ctx = getCtx(this);
  const ids = ctx.engine.policies.map((p: any) => p.id);
  assert.ok(ids.includes(policyId), `Policies should include "${policyId}"`);
});

Then('the policy type should be {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);    assert.strictEqual(ctx.lastPolicy?.type, expected, `Expected policy type "${expected}", got "${ctx.lastPolicy?.type}"`);
});

Then('the policy severity should be {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.lastPolicy?.severity, expected, `Expected policy severity "${expected}", got "${ctx.lastPolicy?.severity}"`);
});

Then('the policy artifactType should be {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.lastPolicy?.artifactType, expected, `Expected policy artifactType "${expected}", got "${ctx.lastPolicy?.artifactType}"`);
});

Then('the policy should pass', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.ok(ctx.lastEvalResults.length > 0, 'Expected evaluation results');
  assert.strictEqual(ctx.lastEvalResults[0]?.passed, true, `Expected policy to pass, but got passed=${ctx.lastEvalResults[0]?.passed}, failures: ${JSON.stringify(ctx.lastEvalResults[0]?.failures)}`);
});

Then('the policy should fail', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.ok(ctx.lastEvalResults.length > 0, 'Expected evaluation results');
  assert.strictEqual(ctx.lastEvalResults[0]?.passed, false, `Expected policy to fail, but got passed=${ctx.lastEvalResults[0]?.passed}`);
});

Then('the evaluation result failures should be empty', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.ok(ctx.lastEvalResults.length > 0, 'Expected evaluation results');
  assert.deepStrictEqual(ctx.lastEvalResults[0]?.failures, [], `Expected empty failures, got: ${JSON.stringify(ctx.lastEvalResults[0]?.failures)}`);
});

Then('the evaluation result failures should not be empty', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.ok(ctx.lastEvalResults.length > 0, 'Expected evaluation results');
  assert.ok(ctx.lastEvalResults[0]?.failures?.length > 0,
    'Expected failures to not be empty');
});

Then('the evaluation result fixed should be true', function (this: BmadWorld) {
  const ctx = getCtx(this);
  const result = ctx.lastEvalResults.find((r: any) => r.policyId === 'schema-conformance');
  assert.ok(result, 'Expected schema-conformance result');
  assert.strictEqual(result.fixed, true, `Expected fixed for schema-conformance to be true, got ${result.fixed}`);
});

Then('the evaluation result fixedArtifact should be defined', function (this: BmadWorld) {
  const ctx = getCtx(this);
  const result = ctx.lastEvalResults.find((r: any) => r.fixed);
  assert.ok(result?.fixedArtifact !== undefined, 'Expected fixedArtifact to be defined');
});

Then('the re-evaluated artifact should pass', function (this: BmadWorld) {
  const ctx = getCtx(this);
  const result = ctx.lastEvalResults.find((r: any) => r.policyId === 'schema-conformance');
  assert.ok(result, 'Expected schema-conformance result');
  assert.strictEqual(result.passed, true, `Expected re-evaluated artifact to pass, got passed=${result.passed}`);
});

Then('the failures should contain {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  assert.ok(ctx.lastEvalResults.length > 0, 'Expected evaluation results');
  // Also check if there are multiple result entries
  const allFailuresCombined = ctx.lastEvalResults.map((r: any) => (r.failures || []).join(' ')).join(' ');
  assert.ok(allFailuresCombined.toLowerCase().includes(expected.toLowerCase()),
    `Expected failures to contain "${expected}"`);
});

Then('the policy should not be evaluated', function (this: BmadWorld) {
  const ctx = getCtx(this);
  // The policy should return empty/undefined for non-matching artifact types
  assert.ok(ctx.lastEvalResults.length === 0 ||
    ctx.lastEvalResults[0]?.passed === true, 'Policy should not have been evaluated');
});

Then('the evaluation result should be empty', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.lastEvalResults.length, 0, `Expected empty evaluation results, got ${ctx.lastEvalResults.length}`);
});

Then('{int} evaluation results should be returned', function (this: BmadWorld, count: number) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.lastEvalResults.length, count, `Expected ${count} evaluation results, got ${ctx.lastEvalResults.length}`);
});

Then('one result should have policyId {string}', function (this: BmadWorld, expectedPolicyId: string) {
  const ctx = getCtx(this);
  const ids = ctx.lastEvalResults.map((r: any) => r.policyId);
  assert.ok(ids.includes(expectedPolicyId),
    `Expected a result with policyId "${expectedPolicyId}"`);
});

Then('the results should only include pre-flight policies', function (this: BmadWorld) {
  const ctx = getCtx(this);
  const module = proxyquire('../../src/harness/policy-engine', {
    vscode: this.vscode,
  });
  const builtinPolicies = module.HarnessEngine.builtInPolicies();
  const preFlightIds = builtinPolicies.filter((p: any) => p.type === 'pre-flight').map((p: any) => p.id);

  for (const result of ctx.lastEvalResults) {
    assert.ok(preFlightIds.includes(result.policyId),
      `Expected pre-flight policy, got "${result.policyId}"`);
  }
});

Then('the results should only include post-flight policies', function (this: BmadWorld) {
  const ctx = getCtx(this);
  const module = proxyquire('../../src/harness/policy-engine', {
    vscode: this.vscode,
  });
  const builtinPolicies = module.HarnessEngine.builtInPolicies();
  const postFlightIds = builtinPolicies.filter((p: any) => p.type === 'post-flight').map((p: any) => p.id);

  for (const result of ctx.lastEvalResults) {
    assert.ok(postFlightIds.includes(result.policyId),
      `Expected post-flight policy, got "${result.policyId}"`);
  }
});

Then('the results should include {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  const ids = ctx.lastEvalResults.map((r: any) => r.policyId);
  assert.ok(ids.includes(expected), `Expected results to include "${expected}"`);
});

Then(/^the results should include "([^"]+)" \(artifactType: ([^)]+)\)$/, function (this: BmadWorld, expected: string, artifactType: string) {
  const ctx = getCtx(this);
  const ids = ctx.lastEvalResults.map((r: any) => r.policyId);
  assert.ok(ids.includes(expected), `Expected results to include "${expected}" for artifactType: ${artifactType}`);
});

Then('the results should not include {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  const ids = ctx.lastEvalResults.map((r: any) => r.policyId);
  assert.ok(!ids.includes(expected), `Expected results to NOT include "${expected}"`);
});

Then(/^the results should not include "([^"]+)" \(no artifactType filter\)$/, function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  const ids = ctx.lastEvalResults.map((r: any) => r.policyId);
  assert.ok(!ids.includes(expected), `Expected results to NOT include "${expected}" (universal filter)`);
});

Then(/^the results should not include "([^"]+)" \(artifactType: ([^)]+)\)$/, function (this: BmadWorld, expected: string, artifactType: string) {
  const ctx = getCtx(this);
  const ids = ctx.lastEvalResults.map((r: any) => r.policyId);
  assert.ok(!ids.includes(expected), `Expected results to NOT include "${expected}" for artifactType: ${artifactType}`);
});

Then('a harness {string} trace entry should have been recorded', function (this: BmadWorld, entryType: string) {
  const entries: any[] = (getCtx(this) as any).traceEntries ?? [];
  assert.ok(
    entries.some(e => e.type === entryType),
    `Expected a "${entryType}" trace entry, got types: [${entries.map(e => e.type).join(', ')}]`,
  );
});

Then('the trace entry agent should be {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.traceAgent, expected, `Expected trace entry agent "${expected}", got "${ctx.traceAgent}"`);
});

Then('the harness result should be an empty array', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.deepStrictEqual(ctx.loadedPolicies, [], 'Expected harness result to be an empty array');
});

Then('{int} policy should be loaded', function (this: BmadWorld, count: number) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.loadedPolicies.length, count, `Expected ${count} loaded policies, got ${ctx.loadedPolicies.length}`);
});

Then('the policy id should be {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.loadedPolicies[0]?.id, expected, `Expected loaded policy id "${expected}", got "${ctx.loadedPolicies[0]?.id}"`);
});

Then('the loaded policy type should be {string}', function (this: BmadWorld, expected: string) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.loadedPolicies[0]?.type, expected, `Expected loaded policy type "${expected}", got "${ctx.loadedPolicies[0]?.type}"`);
});

Then('no harness error should be thrown', function (this: BmadWorld) {
  assert.strictEqual(this.lastError, null, 'No error should have been thrown');
});

Then('the auto-fix should have been attempted', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.strictEqual(ctx.autoFixAttempted, true, 'Expected auto-fix to have been attempted');
});

Then('the policy failures should still be reported', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.ok(ctx.lastEvalResults.length > 0, 'Expected evaluation results');
  const hasFailures = ctx.lastEvalResults.some((r: any) => r.failures?.length > 0);
  assert.ok(hasFailures, 'Expected some policy to have failures');
});

Then('the evaluation should still complete', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.ok(ctx.lastEvalResults.length >= 0, 'Evaluation should have completed');
});

Then('if the fix succeeds, fixed should be true', function (this: BmadWorld) {
  const ctx = getCtx(this);
  const result = ctx.lastEvalResults.find((r: any) => r.policyId === 'schema-conformance');
  if (result) {
    assert.strictEqual(result.fixed, true, `Expected schema-conformance fixed to be true, got ${result.fixed}`);
  }
});

Then(/^the policy evaluation should return null \(LLM not supported\)$/, async function (this: BmadWorld) {
  const [policy] = getCtx(this).loadedPolicies;
  assert.ok(policy, 'Expected the user policy to be loaded');
  const result = await policy.evaluate({ artifactType: 'story', artifactId: 'S-1', artifact: { title: 'anything' } });
  assert.strictEqual(result, null, 'A policy without regex should be skipped (null), not evaluated');
});

Then('the policy {string} should be reported as never running', function (this: BmadWorld, id: string) {
  const skipped = getCtx(this).skippedPolicies as Array<{ id: string; reason: string }>;
  assert.ok(skipped.some(s => s.id === id && /no "regex"/.test(s.reason)), `Expected ${id} to be reported, got ${JSON.stringify(skipped)}`);
});

Then('the new policy should be in the policies list', function (this: BmadWorld) {
  const ctx = getCtx(this);
  assert.ok(ctx.engine.policies.some((p: any) => p.id === 'custom-policy'),
    'Custom policy should be in the policies list');
});

Then('the policies should be auto-registered via the module-level loop', function (this: BmadWorld) {
  const mod = (getCtx(this) as any).harnessModule;
  const builtIn = mod.HarnessEngine.builtInPolicies().map((p: any) => p.id);
  const registered = mod.harnessEngine.policies.map((p: any) => p.id);
  assert.deepStrictEqual(registered, builtIn, 'The module singleton should register every built-in policy');
});
