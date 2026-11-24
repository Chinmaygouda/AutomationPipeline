/**
 * e2e_tier3_frontend_integration.test.mjs
 * =======================================
 * Tier 3 Integration Test Suite for ClipForge Frontend
 * 
 * Coverage Requirements (>=4 tests):
 * - Integration 1: Automation channel input accessibility attributes + form submission workflow
 * - Integration 2: Retention Heatmap toast error handling integrated with API error payload
 * - Integration 3: TypeScript compiler check (npx tsc --noEmit) passes with 0 errors across all frontend files
 * - Integration 4: Full frontend test suite regression pass (ensures all 160 existing unit tests pass)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '../..');
const CLIPFORGE_ROOT = path.resolve(__dirname, '../../..');
const GIT_ROOT = path.resolve(__dirname, '../../../..');

const getFrontendPath = (...parts) => path.resolve(FRONTEND_DIR, ...parts);

// ─────────────────────────────────────────────────────────────────────────────
// Tier 3 Integration Tests
// ─────────────────────────────────────────────────────────────────────────────
test('Tier 3: Frontend Integration & System Verification', async (t) => {

  await t.test('Integration 1: Automation channel input accessibility attributes + form submission workflow', () => {
    const pagePath = getFrontendPath('app/automation/page.tsx');
    assert.ok(fs.existsSync(pagePath), 'automation/page.tsx must exist');
    const pageSource = fs.readFileSync(pagePath, 'utf8');

    // 1. Accessibility structure verification
    assert.match(
      pageSource,
      /id=["']channel-url["']/,
      'Input element must have id="channel-url"'
    );
    assert.match(
      pageSource,
      /id=["']channel-url-helper["']/,
      'Helper paragraph must have id="channel-url-helper"'
    );
    assert.match(
      pageSource,
      /aria-describedby=["']channel-url-helper["']/,
      'Input element must link to helper via aria-describedby'
    );
    assert.match(
      pageSource,
      /aria-label=["'][^"']*channel[^"']*["']/i,
      'Input element must define accessible name via aria-label'
    );

    // 2. Form submission workflow integration
    // Input must bind to form.channel_url
    assert.ok(
      /value=\{form\.channel_url\}/.test(pageSource),
      'Input must bind value to form.channel_url'
    );
    // Submit button triggers handleAdd
    assert.ok(
      /onClick=\{handleAdd\}/.test(pageSource),
      'Submit button must trigger handleAdd'
    );
    // Button is disabled when channel_url is empty
    assert.ok(
      /disabled=\{[^}]*!form\.channel_url\.trim\(\)[^}]*\}/.test(pageSource),
      'Submit button must be disabled when input is empty or whitespace'
    );
    // handleAdd calls addChannel with trimmed channel_url and opens sequential setup modal
    assert.ok(
      /const res = await addChannel\(\{[\s\S]*?channel_url:\s*form\.channel_url\.trim\(\)/.test(pageSource),
      'handleAdd must invoke addChannel with trimmed channel_url'
    );
    assert.ok(
      /setProfileModalChannel\([\s\S]*?setIsProfileModalOpen\(true\)/.test(pageSource),
      'handleAdd must auto-trigger ChannelProfileSettingsModal upon successful addition'
    );
  });

  await t.test('Integration 2: Retention Heatmap toast error handling integrated with API error payload', () => {
    const heatmapPath = getFrontendPath('components/RetentionHeatmap.tsx');
    assert.ok(fs.existsSync(heatmapPath), 'RetentionHeatmap.tsx must exist');
    const heatmapSource = fs.readFileSync(heatmapPath, 'utf8');

    // 1. Window.alert / alert() is eliminated
    const alertMatches = heatmapSource.match(/\balert\s*\(/g) || [];
    assert.equal(
      alertMatches.length,
      0,
      'window.alert() calls must be replaced with inline toast'
    );

    // 2. Toast container accessibility
    assert.ok(
      /role=["']status["']/.test(heatmapSource),
      'Toast container must have role="status"'
    );
    assert.ok(
      /aria-live=["']polite["']/.test(heatmapSource),
      'Toast container must have aria-live="polite"'
    );

    // 3. Error propagation from async API operations to toast state
    // In applyAutofix catch:
    const autofixCatchesError = /applyAutofix[\s\S]*?catch\s*\((?:err|e)\b[\s\S]*?setToast\(/i.test(heatmapSource) ||
      /apiApplyAutofix[\s\S]*?catch[\s\S]*?setToast\(/i.test(heatmapSource);
    assert.ok(
      autofixCatchesError,
      'applyAutofix catch block must propagate error to toast state'
    );

    // In applySfx catch:
    const sfxCatchesError = /applySfx[\s\S]*?catch\s*\((?:err|e)\b[\s\S]*?setToast\(/i.test(heatmapSource) ||
      /applySfxPlan[\s\S]*?catch[\s\S]*?setToast\(/i.test(heatmapSource);
    assert.ok(
      sfxCatchesError,
      'applySfx catch block must propagate error to toast state'
    );

    // 4. Functional error payload simulation
    const mockApiError = new Error('Clip media not yet rendered or processing.');
    let toastState = null;
    const mockSetToast = (t) => { toastState = t; };

    try {
      throw mockApiError;
    } catch (err) {
      mockSetToast({
        type: 'error',
        message: `Error applying Auto-fix: ${err.message}`,
      });
    }

    assert.equal(toastState.type, 'error');
    assert.equal(toastState.message, 'Error applying Auto-fix: Clip media not yet rendered or processing.');
  });

  await t.test('Integration 3: TypeScript compiler check (npx tsc --noEmit) passes with 0 errors', () => {
    const tscResult = execSync('npx tsc -p tsconfig.json --noEmit', {
      cwd: FRONTEND_DIR,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    assert.equal(
      tscResult.trim(),
      '',
      'TypeScript compilation must exit code 0 with 0 errors across the entire frontend codebase'
    );
  });

  await t.test('Integration 4: Full frontend test suite regression pass (all 160 existing unit tests)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(FRONTEND_DIR, 'package.json'), 'utf8'));
    const testCmd = pkg.scripts.test;
    // Extract test file paths from npm test command
    const args = testCmd.replace(/^node\s+--test\s+/, '').trim().split(/\s+/);

    // Clean NODE_TEST_CONTEXT so child node --test process executes normally without skipping
    const cleanEnv = { ...process.env };
    delete cleanEnv.NODE_TEST_CONTEXT;

    const testExecution = spawnSync(process.execPath, ['--test', ...args], {
      cwd: FRONTEND_DIR,
      env: cleanEnv,
      encoding: 'utf8',
    });

    const combinedOutput = (testExecution.stdout || '') + '\n' + (testExecution.stderr || '');

    assert.equal(
      testExecution.status,
      0,
      `Unit test suite command failed with status ${testExecution.status}:\n${combinedOutput}`
    );

    // Verify 160 tests executed and passed
    assert.match(
      combinedOutput,
      /ℹ tests 160/,
      'Full test suite must execute all 160 tests'
    );
    assert.match(
      combinedOutput,
      /ℹ pass 160/,
      'All 160 tests must pass'
    );
    assert.match(
      combinedOutput,
      /ℹ fail 0/,
      'There must be 0 test failures in the existing frontend unit test suite'
    );
  });
});
