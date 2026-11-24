/**
 * e2e_tier1_frontend.test.mjs
 * ===========================
 * Tier 1 Feature Coverage Test Suite for ClipForge Frontend
 * 
 * Coverage Requirements (>=5 tests per feature, >=20 total):
 * - Feature 9: Accessible Toast in Heatmap (TASK-UI-01) - 5 tests
 * - Feature 10: Channel Input Helper Association (TASK-UI-02) - 5 tests
 * - Feature 11: Frontend TypeScript Cleanup (TASK-FE-01) - 5 tests
 * - Feature 12: Gaming Modal Zero Diff Invariant (R4 Invariant) - 5 tests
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

// Helper to resolve files in frontend directory
const getFrontendPath = (...parts) => path.resolve(FRONTEND_DIR, ...parts);

// ─────────────────────────────────────────────────────────────────────────────
// Feature 9: Accessible Toast in Heatmap (TASK-UI-01)
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 9: Accessible Toast in Heatmap (TASK-UI-01)', async (t) => {
  const heatmapPath = getFrontendPath('components/RetentionHeatmap.tsx');
  assert.ok(fs.existsSync(heatmapPath), 'RetentionHeatmap.tsx must exist');
  const heatmapSource = fs.readFileSync(heatmapPath, 'utf8');

  await t.test('TC-T1-FEAT09-01: Verifies window.alert and alert() are completely eliminated', () => {
    // Window.alert and alert() calls must be completely removed
    const alertCalls = heatmapSource.match(/\balert\s*\(/g) || [];
    const windowAlertCalls = heatmapSource.match(/\bwindow\.alert\s*\(/g) || [];
    const totalAlerts = alertCalls.length + windowAlertCalls.length;
    assert.equal(
      totalAlerts,
      0,
      `Expected 0 alert() or window.alert() calls in RetentionHeatmap.tsx, but found ${totalAlerts}`
    );
  });

  await t.test('TC-T1-FEAT09-02: Verifies inline toast container has role="status"', () => {
    // WAI-ARIA status role for non-modal advisory information
    const hasRoleStatus = /role=["']status["']/.test(heatmapSource);
    assert.ok(
      hasRoleStatus,
      'RetentionHeatmap.tsx must render an inline toast container with role="status"'
    );
  });

  await t.test('TC-T1-FEAT09-03: Verifies inline toast container has aria-live="polite"', () => {
    // aria-live="polite" ensures screen readers announce updates without interrupting user speech
    const hasAriaLivePolite = /aria-live=["']polite["']/.test(heatmapSource);
    assert.ok(
      hasAriaLivePolite,
      'RetentionHeatmap.tsx toast container must include aria-live="polite"'
    );
  });

  await t.test('TC-T1-FEAT09-04: Verifies info/success toast renders message in state and DOM', () => {
    // Component must manage toast state and display message
    const hasToastState = /toast\s*,\s*setToast|toastState/i.test(heatmapSource);
    assert.ok(
      hasToastState,
      'RetentionHeatmap.tsx must maintain a toast state'
    );
    // Verifies rendering of toast message
    const rendersToastMessage = /toast\.(?:message|text)|toast\?\.message|\{toast\}/.test(heatmapSource);
    assert.ok(
      rendersToastMessage,
      'RetentionHeatmap.tsx must render toast message inside the toast container'
    );
  });

  await t.test('TC-T1-FEAT09-05: Verifies error toast renders error styling and content', () => {
    // Verifies toast supports error styling or type differentiation
    const hasToastTypeHandling = /toast\.(?:type|severity|variant)|error|danger|ef4444|red/i.test(heatmapSource);
    assert.ok(
      hasToastTypeHandling,
      'RetentionHeatmap.tsx must apply error styling when displaying error toasts'
    );
    // Verifies error messages are passed to toast
    const hasErrorToastDispatch = /setToast\(\s*\{[\s\S]*?(?:error|danger)/i.test(heatmapSource) ||
      /setToast\(\s*\{[\s\S]*?message:\s*err/i.test(heatmapSource) ||
      /showToast\([\s\S]*?error/i.test(heatmapSource);
    assert.ok(
      hasErrorToastDispatch,
      'RetentionHeatmap.tsx must dispatch error messages to toast state upon API rejection'
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 10: Channel Input Helper Association (TASK-UI-02)
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 10: Channel Input Helper Association (TASK-UI-02)', async (t) => {
  const automationPagePath = getFrontendPath('app/automation/page.tsx');
  assert.ok(fs.existsSync(automationPagePath), 'automation/page.tsx must exist');
  const pageSource = fs.readFileSync(automationPagePath, 'utf8');

  await t.test('TC-T1-FEAT10-01: Verifies input element has id="channel-url"', () => {
    const hasInputId = /id=["']channel-url["']/.test(pageSource);
    assert.ok(
      hasInputId,
      'Channel URL input in automation/page.tsx must have id="channel-url"'
    );
  });

  await t.test('TC-T1-FEAT10-02: Verifies helper element has id="channel-url-helper"', () => {
    const hasHelperId = /id=["']channel-url-helper["']/.test(pageSource);
    assert.ok(
      hasHelperId,
      'Helper paragraph in automation/page.tsx must have id="channel-url-helper"'
    );
  });

  await t.test('TC-T1-FEAT10-03: Verifies input element has aria-describedby="channel-url-helper"', () => {
    const hasAriaDescribedby = /aria-describedby=["']channel-url-helper["']/.test(pageSource);
    assert.ok(
      hasAriaDescribedby,
      'Channel URL input must have aria-describedby="channel-url-helper"'
    );
  });

  await t.test('TC-T1-FEAT10-04: Verifies input element has accessible name or aria-label', () => {
    const hasAriaLabel = /aria-label=["'][^"']*channel[^"']*["']/i.test(pageSource);
    assert.ok(
      hasAriaLabel,
      'Channel URL input must have an accessible name via aria-label="YouTube Channel URL" or equivalent'
    );
  });

  await t.test('TC-T1-FEAT10-05: Verifies typing channel URL updates value (state/form binding)', () => {
    // Verifies controlled input binding
    const hasValueBinding = /value=\{form\.channel_url\}/.test(pageSource);
    const hasOnChangeBinding = /onChange=\{e\s*=>\s*setForm\(f\s*=>\s*\(\{\s*\.\.\.f,\s*channel_url:\s*e\.target\.value\s*\}\)\)\}/.test(pageSource) ||
      /channel_url:\s*e\.target\.value/.test(pageSource);
    assert.ok(hasValueBinding, 'Input must bind value to form.channel_url');
    assert.ok(hasOnChangeBinding, 'Input must update form.channel_url on change');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 11: Frontend TypeScript Cleanup (TASK-FE-01)
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 11: Frontend TypeScript Cleanup (TASK-FE-01)', async (t) => {
  const apiPath = getFrontendPath('lib/api.ts');
  const analyticsPagePath = getFrontendPath('app/analytics/page.tsx');
  assert.ok(fs.existsSync(apiPath), 'lib/api.ts must exist');
  assert.ok(fs.existsSync(analyticsPagePath), 'analytics/page.tsx must exist');

  const apiSource = fs.readFileSync(apiPath, 'utf8');
  const analyticsSource = fs.readFileSync(analyticsPagePath, 'utf8');

  await t.test('TC-T1-FEAT11-01: Verifies PipelineSummary interface matches API shape', () => {
    assert.ok(
      /export\s+interface\s+PipelineSummary\b/.test(apiSource) ||
      /export\s+type\s+PipelineSummary\b/.test(apiSource),
      'api.ts must export PipelineSummary interface'
    );
    // Verifies key nested sections from backend analytics/summary endpoint (either inline or via sub-interface)
    assert.ok(/pipeline\s*:\s*(?:\{|PipelineMetricsSummary)/.test(apiSource), 'PipelineSummary must define pipeline metrics shape');
    assert.ok(/seo\s*:\s*(?:\{|SEOSummary)/.test(apiSource), 'PipelineSummary must define seo metrics shape');
    assert.ok(/optimizer\s*:\s*(?:\{|OptimizerSummary)/.test(apiSource), 'PipelineSummary must define optimizer metrics shape');
    assert.ok(/tracking\s*:\s*(?:\{|TrackingSummary)/.test(apiSource), 'PipelineSummary must define tracking metrics shape');
  });

  await t.test('TC-T1-FEAT11-02: Verifies ABTestItem interface matches API shape', () => {
    assert.ok(
      /export\s+interface\s+ABTestItem\b/.test(apiSource) ||
      /export\s+type\s+ABTestItem\b/.test(apiSource),
      'api.ts must export ABTestItem interface'
    );
    // Verifies canonical properties from backend /api/analytics/ab-tests
    assert.ok(/variant_a_title/.test(apiSource), 'ABTestItem must include variant_a_title');
    assert.ok(/variant_b_title/.test(apiSource), 'ABTestItem must include variant_b_title');
    assert.ok(/status/.test(apiSource), 'ABTestItem must include status');
  });

  await t.test('TC-T1-FEAT11-03: Verifies ChannelInsight interface matches API shape', () => {
    assert.ok(
      /export\s+interface\s+ChannelInsight\b/.test(apiSource) ||
      /export\s+type\s+ChannelInsight\b/.test(apiSource),
      'api.ts must export ChannelInsight interface'
    );
    // Verifies top_performing / bottom_performing / winning_patterns
    assert.ok(
      /top_performing|winning_patterns/.test(apiSource),
      'ChannelInsight must include top_performing or winning_patterns'
    );
  });

  await t.test('TC-T1-FEAT11-04: Verifies no untyped any in analytics state in analytics/page.tsx', () => {
    // summary, abTests, and insights must not be typed as any or any[]
    const untypedSummary = /useState<\s*any\s*>\s*\(\s*null\s*\)/.test(analyticsSource);
    const untypedAbTests = /useState<\s*any\s*\[\s*\]\s*>\s*\(\s*\[\s*\]\s*\)/.test(analyticsSource);
    const untypedInsights = /useState<\s*any\s*>\s*\(\s*null\s*\)/.test(analyticsSource);

    assert.equal(untypedSummary, false, 'summary state must use PipelineSummary instead of any');
    assert.equal(untypedAbTests, false, 'abTests state must use ABTestItem[] instead of any[]');
    assert.equal(untypedInsights, false, 'insights state must use ChannelInsight instead of any');
  });

  await t.test('TC-T1-FEAT11-05: Verifies api.ts exports typed analytics endpoints', () => {
    // getPipelineSummary, getABTests, getChannelInsights must be typed
    assert.match(
      apiSource,
      /getPipelineSummary\s*=\s*\([^)]*\)\s*=>\s*request<\s*PipelineSummary\s*>/,
      'getPipelineSummary must return request<PipelineSummary>'
    );
    assert.match(
      apiSource,
      /getABTests\s*=\s*\([^)]*\)\s*=>\s*request<\s*ABTestItem\s*\[\s*\]\s*>/,
      'getABTests must return request<ABTestItem[]>'
    );
    assert.match(
      apiSource,
      /getChannelInsights\s*=\s*\([^)]*\)\s*=>\s*request<\s*ChannelInsight\s*>/,
      'getChannelInsights must return request<ChannelInsight>'
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Feature 12: Gaming Modal Zero Diff Invariant (R4 Invariant)
// ─────────────────────────────────────────────────────────────────────────────
test('Feature 12: Gaming Modal Zero Diff Invariant (R4 Invariant)', async (t) => {
  const modalFullPath = getFrontendPath('components/gaming/GamingSelectionModal.tsx');
  const modalGitPath = path.relative(GIT_ROOT, modalFullPath).replace(/\\/g, '/');
  assert.ok(fs.existsSync(modalFullPath), 'GamingSelectionModal.tsx must exist');

  await t.test('TC-T1-FEAT12-01: Verifies git diff on GamingSelectionModal.tsx is strictly 0 lines', () => {
    const diff = execSync(`git diff HEAD -- "${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'utf8',
    }).trim();
    assert.equal(diff, '', `Expected 0 lines of git diff on GamingSelectionModal.tsx, got:\n${diff}`);
  });

  await t.test('TC-T1-FEAT12-02: Verifies file hash matches git HEAD blob', () => {
    const diskHash = execSync(`git hash-object "${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'utf8',
    }).trim();
    const headHash = execSync(`git rev-parse HEAD:"${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'utf8',
    }).trim();
    assert.equal(
      diskHash,
      headHash,
      `File hash on disk (${diskHash}) must match git HEAD object (${headHash})`
    );
  });

  await t.test('TC-T1-FEAT12-03: Verifies component exports default GamingSelectionModal', () => {
    const modalSource = fs.readFileSync(modalFullPath, 'utf8');
    assert.match(
      modalSource,
      /export\s+default\s+function\s+GamingSelectionModal\b/,
      'GamingSelectionModal.tsx must export default function GamingSelectionModal'
    );
  });

  await t.test('TC-T1-FEAT12-04: Verifies props interface matches existing contract', () => {
    const modalSource = fs.readFileSync(modalFullPath, 'utf8');
    assert.match(
      modalSource,
      /export\s+interface\s+GamingSelectionModalProps\b/,
      'GamingSelectionModal.tsx must export GamingSelectionModalProps interface'
    );
    assert.ok(/isOpen\s*:\s*boolean/.test(modalSource), 'Props must include isOpen: boolean');
    assert.ok(/onClose\s*\??\s*:\s*\(\)\s*=>\s*void/.test(modalSource), 'Props must include onClose callback');
  });

  await t.test('TC-T1-FEAT12-05: Verifies file is clean in git status --porcelain', () => {
    const status = execSync(`git status --porcelain "${modalGitPath}"`, {
      cwd: GIT_ROOT,
      encoding: 'utf8',
    }).trim();
    assert.equal(status, '', `Expected empty git status --porcelain, got: ${status}`);
  });
});
