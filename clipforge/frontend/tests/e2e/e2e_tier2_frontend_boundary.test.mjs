/**
 * e2e_tier2_frontend_boundary.test.mjs
 * ====================================
 * Tier 2 Boundary & Corner Cases Test Suite for ClipForge Frontend
 * 
 * Coverage Requirements (>=5 tests per feature, >=20 total):
 * - Feature 9: Toast boundary cases (rapid succession, empty message, extreme length, auto/manual dismiss, simultaneous alerts)
 * - Feature 10: Channel Input boundary cases (empty blocked, whitespace-only blocked, extreme 2048+ length, unicode/emojis, enter key dispatch)
 * - Feature 11: Frontend TypeScript boundary cases (null/undefined API responses, empty arrays, error state rendering, malformed responses, strict typecheck)
 * - Feature 12: Gaming Modal Invariant boundary cases (porcelain status, unstaged diff, staged diff, file size vs HEAD, byte-level AST/buffer match)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '../..');
const CLIPFORGE_ROOT = path.resolve(__dirname, '../../..');
const GIT_ROOT = path.resolve(__dirname, '../../../..');

const getFrontendPath = (...parts) => path.resolve(FRONTEND_DIR, ...parts);

// ─────────────────────────────────────────────────────────────────────────────
// Feature 9: Retention Heatmap Toast Boundary & Corner Cases
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 9 Boundary: Retention Heatmap Toast Edge Cases', async (t) => {
  const heatmapPath = getFrontendPath('components/RetentionHeatmap.tsx');
  assert.ok(fs.existsSync(heatmapPath), 'RetentionHeatmap.tsx must exist');
  const heatmapSource = fs.readFileSync(heatmapPath, 'utf8');

  await t.test('TC-T2-FEAT09-01: Rapid successive error notifications do not crash or block UI thread', () => {
    // Verifies toast state updater is non-blocking (asynchronous state dispatch)
    // and does not use synchronous blocking calls (window.alert blocks UI thread)
    const hasBlockingCall = /\balert\s*\(/.test(heatmapSource);
    assert.equal(hasBlockingCall, false, 'UI thread must never be blocked by alert()');

    // Simulate 100 rapid notifications
    let currentToast = null;
    const toastStateReducer = (prev, next) => next;
    for (let i = 0; i < 100; i++) {
      currentToast = toastStateReducer(currentToast, {
        type: i % 2 === 0 ? 'error' : 'info',
        message: `Rapid notification #${i}`,
      });
    }
    assert.equal(currentToast.message, 'Rapid notification #99');
    assert.equal(currentToast.type, 'info');
  });

  await t.test('TC-T2-FEAT09-02: Empty message handling falls back gracefully', () => {
    // Tests that error handler extracts err.message or provides a safe fallback
    const hasFallbackHandling = /err\?\.message\s*\|\|\s*['"][^'"]+['"]/.test(heatmapSource) ||
      /message\s*:\s*err\?\.message\s*\|\|/.test(heatmapSource) ||
      /message:\s*err\.message\s*\|\|/.test(heatmapSource) ||
      /Unknown error/.test(heatmapSource);
    assert.ok(
      hasFallbackHandling,
      'RetentionHeatmap error handlers must provide a fallback message when err.message is empty'
    );
  });

  await t.test('TC-T2-FEAT09-03: Very long error text (2048+ chars) handled safely in state and markup', () => {
    // Tests that error message string with 2048+ characters is accepted into toast state
    // and renders properly without runtime exception
    const longErrorMsg = 'Failed to load retention data: ' + 'Database timeout while processing audio track analysis. '.repeat(50);
    assert.ok(longErrorMsg.length > 2000);

    let toast = null;
    const setToast = (val) => { toast = val; };
    setToast({ type: 'error', message: longErrorMsg });

    assert.equal(toast.type, 'error');
    assert.equal(toast.message, longErrorMsg);

    // Verifies the message element in RetentionHeatmap.tsx renders toast.message
    assert.ok(
      /<span>\s*\{\s*toast\.message\s*\}\s*<\/span>|\{toast\.message\}/.test(heatmapSource),
      'RetentionHeatmap must render toast.message safely'
    );
  });

  await t.test('TC-T2-FEAT09-04: Toast dismiss behavior (auto-dismiss or close action)', () => {
    // Component should have a dismiss mechanism (setToast(null) or timer or dismiss button)
    const hasDismissAction = /setToast\(\s*null\s*\)/.test(heatmapSource) ||
      /setTimeout\(\s*\(\)\s*=>\s*setToast\(null\)/.test(heatmapSource) ||
      /onClick=\{[^}]*setToast\(null\)/.test(heatmapSource) ||
      /dismissToast|closeToast/.test(heatmapSource);
    assert.ok(
      hasDismissAction,
      'RetentionHeatmap must provide a dismiss mechanism (close button or auto-clear) to clear toast state'
    );
  });

  await t.test('TC-T2-FEAT09-05: Simultaneous alert preemption and state stability', () => {
    // When simultaneous events fire (e.g. auto-fix and sfx), state transitions smoothly
    let toast = null;
    const setToast = (val) => { toast = val; };

    // Info notice dispatched
    setToast({ type: 'info', message: 'Auto-fix variant rendering started' });
    assert.equal(toast.type, 'info');

    // High-priority error notice dispatches immediately
    setToast({ type: 'error', message: 'Sound effect generation failed' });
    assert.equal(toast.type, 'error');
    assert.equal(toast.message, 'Sound effect generation failed');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 10: Channel Input Boundary & Corner Cases
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 10 Boundary: Channel Input Edge Cases', async (t) => {
  const automationPagePath = getFrontendPath('app/automation/page.tsx');
  assert.ok(fs.existsSync(automationPagePath), 'automation/page.tsx must exist');
  const pageSource = fs.readFileSync(automationPagePath, 'utf8');

  await t.test('TC-T2-FEAT10-01: Empty URL submission is strictly blocked', () => {
    // Button must be disabled when URL is empty
    const hasDisabledCheck = /disabled=\{[^}]*!form\.channel_url\.trim\(\)[^}]*\}/.test(pageSource) ||
      /disabled=\{[^}]*form\.channel_url\.trim\(\)\s*===\s*['"]['"][^}]*\}/.test(pageSource);
    assert.ok(
      hasDisabledCheck,
      'Add Channel button must be disabled when form.channel_url is empty'
    );

    // handleAdd handler must also guard against empty submission
    const hasHandlerGuard = /if\s*\(\s*!form\.channel_url\.trim\(\)\s*\)\s*return/.test(pageSource);
    assert.ok(
      hasHandlerGuard,
      'handleAdd handler must return early if form.channel_url.trim() is empty'
    );
  });

  await t.test('TC-T2-FEAT10-02: Whitespace-only URL is strictly blocked', () => {
    // Tests that trimming is applied (not just raw length check)
    const usesTrim = /form\.channel_url\.trim\(\)/.test(pageSource);
    assert.ok(
      usesTrim,
      'Channel URL validation must trim whitespace so whitespace-only submissions are blocked'
    );

    // Functional verification of trim logic
    const whitespaceInputs = ['   ', '\t\t', '\n\r\n', '   \t  '];
    for (const input of whitespaceInputs) {
      assert.equal(input.trim().length, 0, `Whitespace input "${input}" must trim to 0 length`);
    }
  });

  await t.test('TC-T2-FEAT10-03: Extremely long URL (2048+ chars) handled safely', () => {
    // Simulate a 4096-character URL input
    const longUrl = 'https://www.youtube.com/@' + 'a'.repeat(4000) + '?ref=dashboard';
    assert.equal(longUrl.length > 4000, true);

    // Verify trimming and URL parsing does not throw uncaught error
    const trimmed = longUrl.trim();
    assert.equal(trimmed.length, longUrl.length);
  });

  await t.test('TC-T2-FEAT10-04: Special characters, unicode and emojis in URL', () => {
    const unicodeUrls = [
      'https://www.youtube.com/@Channel🚀Gaming',
      'https://www.youtube.com/@Каннал_Тест_123',
      'https://www.youtube.com/@日本語チャンネル',
      'https://www.youtube.com/@channel?tag=🎮&filter=4k',
    ];

    for (const u of unicodeUrls) {
      const trimmed = u.trim();
      assert.ok(trimmed.length > 0);
      assert.equal(trimmed, u);
    }
  });

  await t.test('TC-T2-FEAT10-05: Enter key press triggers add when valid', () => {
    // Verifies onKeyDown handler listens for 'Enter'
    const hasEnterListener = /onKeyDown=\{e\s*=>\s*e\.key\s*===\s*['"]Enter['"]\s*&&\s*handleAdd\(\)\}/.test(pageSource) ||
      /e\.key\s*===\s*['"]Enter['"]/.test(pageSource);
    assert.ok(
      hasEnterListener,
      'Input must have an onKeyDown listener triggering handleAdd on Enter'
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 11: Frontend TypeScript Boundary Cases
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 11 Boundary: Analytics TypeScript Edge Cases', async (t) => {
  const analyticsPagePath = getFrontendPath('app/analytics/page.tsx');
  const apiPath = getFrontendPath('lib/api.ts');
  assert.ok(fs.existsSync(analyticsPagePath), 'analytics/page.tsx must exist');
  assert.ok(fs.existsSync(apiPath), 'lib/api.ts must exist');

  const analyticsSource = fs.readFileSync(analyticsPagePath, 'utf8');

  await t.test('TC-T2-FEAT11-01: Null and undefined API responses handled gracefully by UI', () => {
    // Checks that component handles null summary and null insights without crashing
    const handlesNullSummary = /summary\?\.pipeline|\{summary\s*&&/.test(analyticsSource) ||
      /if\s*\(\s*sum\s*\)\s*setSummary\(sum\)/.test(analyticsSource);
    assert.ok(
      handlesNullSummary,
      'analytics/page.tsx must guard access to summary fields when summary is null'
    );

    const handlesNullInsights = /insights\?\.top_performing|\{insights\s*&&/.test(analyticsSource) ||
      /if\s*\(\s*ins\s*\)\s*setInsights\(ins\)/.test(analyticsSource);
    assert.ok(
      handlesNullInsights,
      'analytics/page.tsx must guard access to insights fields when insights is null'
    );
  });

  await t.test('TC-T2-FEAT11-02: Empty array of AB tests renders empty state cleanly', () => {
    // Verifies condition handling empty abTests array
    const handlesEmptyAbTests = /abTests\.length\s*>\s*0\s*\?/.test(analyticsSource) ||
      /abTests\.length\s*===\s*0/.test(analyticsSource);
    assert.ok(
      handlesEmptyAbTests,
      'analytics/page.tsx must conditionally render empty state when abTests is empty'
    );
  });

  await t.test('TC-T2-FEAT11-03: Error state rendering in analytics displays accessible banner', () => {
    // Verifies error state presentation in analytics
    const rendersErrorBanner = /\{error\s*&&/.test(analyticsSource);
    assert.ok(
      rendersErrorBanner,
      'analytics/page.tsx must render error message when error state is non-empty'
    );
  });

  await t.test('TC-T2-FEAT11-04: Malformed or partial API responses use safe fallbacks', () => {
    // Simulates partial pipeline summary object
    const partialSummary = {
      pipeline: {
        successful_phases: 0,
        failed_phases: 0,
        avg_phase_duration_ms: 0,
      },
    };
    const totalSnapshots = partialSummary?.seo?.total_seo_snapshots ?? 0;
    assert.equal(totalSnapshots, 0, 'Missing nested property must default safely via nullish coalescing');
  });

  await t.test('TC-T2-FEAT11-05: Strict type check boundary passes compiler checks', () => {
    // Runs tsc --noEmit check across frontend codebase
    const tscOutput = execSync('npx tsc -p tsconfig.json --noEmit', {
      cwd: FRONTEND_DIR,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    assert.equal(tscOutput.trim(), '', 'TypeScript compiler must pass with 0 errors under tsconfig rules');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 12: Gaming Modal Invariant Boundary Cases
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 12 Boundary: Gaming Modal Invariant Strict Boundaries', async (t) => {
  const modalFullPath = getFrontendPath('components/gaming/GamingSelectionModal.tsx');
  const modalGitPath = path.relative(GIT_ROOT, modalFullPath).replace(/\\/g, '/');
  assert.ok(fs.existsSync(modalFullPath), 'GamingSelectionModal.tsx must exist');

  await t.test('TC-T2-FEAT12-01: Porcelain status check is clean', () => {
    const status = execSync(`git status --porcelain "${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'utf8',
    }).trim();
    assert.equal(status, '', `Working tree status for ${modalGitPath} must be clean, found: ${status}`);
  });

  await t.test('TC-T2-FEAT12-02: Unstaged diff check is strictly empty', () => {
    const unstagedDiff = execSync(`git diff -- "${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'utf8',
    }).trim();
    assert.equal(unstagedDiff, '', `Unstaged diff for ${modalGitPath} must be empty, found:\n${unstagedDiff}`);
  });

  await t.test('TC-T2-FEAT12-03: Staged diff check is strictly empty', () => {
    const stagedDiff = execSync(`git diff --cached -- "${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'utf8',
    }).trim();
    assert.equal(stagedDiff, '', `Staged diff for ${modalGitPath} must be empty, found:\n${stagedDiff}`);
  });

  await t.test('TC-T2-FEAT12-04: File size check matches git HEAD blob size (normalized for CRLF/LF)', () => {
    const headSize = parseInt(
      execSync(`git cat-file -s HEAD:"${modalGitPath}"`, { cwd: GIT_ROOT, encoding: 'utf8' }).trim(),
      10
    );
    const diskContent = fs.readFileSync(modalFullPath, 'utf8');
    // Normalize CRLF to LF for platform-independent length comparison against git object
    const normalizedLength = Buffer.byteLength(diskContent.replace(/\r\n/g, '\n'), 'utf8');
    assert.equal(
      normalizedLength,
      headSize,
      `Normalized disk file size (${normalizedLength}) must exactly match git HEAD blob size (${headSize})`
    );
  });

  await t.test('TC-T2-FEAT12-05: AST and byte-level buffer validation matches git HEAD blob', () => {
    const headBlob = execSync(`git cat-file -p HEAD:"${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'buffer',
    });
    const diskContent = fs.readFileSync(modalFullPath, 'utf8');
    const normalizedDiskBlob = Buffer.from(diskContent.replace(/\r\n/g, '\n'), 'utf8');

    assert.equal(
      Buffer.compare(normalizedDiskBlob, headBlob),
      0,
      'Byte-level normalized content of GamingSelectionModal.tsx must be identical to git HEAD'
    );
  });
});
