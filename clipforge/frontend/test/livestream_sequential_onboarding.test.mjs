/**
 * livestream_sequential_onboarding.test.mjs
 * =========================================
 * Unit test suite for YouTube Livestream Sequential 2-Step Onboarding Flow:
 *
 * Flow:
 *  1. User pastes livestream link and submits -> Job initialized with start_immediately=false (status="configuring")
 *  2. Popup #1: Profile Configuration Settings Modal opens (Step 1 of 2: Profile Settings)
 *     - CTA button: "Save & Continue to Video Framing →"
 *  3. On Save: Popup #1 closes and automatically opens Popup #2 (ROI Layout Modal)
 *  4. Popup #2: Video Framing Area Selection Modal opens (Step 2 of 2: Video Framing)
 *     - Displays live video canvas with Box 1 (Gameplay) & Box 2 (Facecam)
 *     - CTA button: "💾 Save Framing & Start Monitoring"
 *  5. On Save: Coordinates persisted, launch_monitoring=true triggers Celery worker, status="processing"
 *  6. Direct access invariant: Opening Profile Settings from existing cards preserves normal "💾 Save Settings"
 *  7. Strict invariant: GamingSelectionModal.tsx remains untouched (0 git diff)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const frontendRoot = fs.existsSync(path.resolve('app')) ? path.resolve('.') : path.resolve('clipforge/frontend');
const pagePath = path.join(frontendRoot, 'app/live-streaming/page.tsx');
const apiPath = path.join(frontendRoot, 'lib/api.ts');
const backendRoutePath = fs.existsSync(path.resolve('app'))
  ? path.resolve('../backend/api/routes/livestream.py')
  : path.resolve('clipforge/backend/api/routes/livestream.py');
const gamingModalPath = path.join(frontendRoot, 'components/gaming/GamingSelectionModal.tsx');

test('Livestream Sequential 2-Step Onboarding Test Suite', async (t) => {
  const pageCode = fs.readFileSync(pagePath, 'utf8');
  const apiCode = fs.readFileSync(apiPath, 'utf8');
  const backendCode = fs.readFileSync(backendRoutePath, 'utf8');

  await t.test('Contract 1: Backend and API support deferred start and layout launch', () => {
    // Backend API models
    assert.match(
      backendCode,
      /start_immediately:\s*bool\s*=\s*True/,
      'StartMonitoringRequest must support start_immediately parameter'
    );
    assert.match(
      backendCode,
      /initial_status\s*=\s*"monitoring"\s*if\s*req\.start_immediately\s*else\s*"configuring"/,
      'start_monitoring_endpoint sets status to configuring when start_immediately is false'
    );
    assert.match(
      backendCode,
      /launch_monitoring:\s*Optional\[bool\]\s*=\s*False/,
      'UpdateLiveStreamLayoutRequest must support launch_monitoring parameter'
    );
    assert.match(
      backendCode,
      /should_launch\s*=\s*bool\(req\.launch_monitoring\s*\|\|\s*job\.status\s*==\s*"configuring"\)|should_launch\s*=\s*bool\(req\.launch_monitoring\s*or\s*job\.status\s*==\s*"configuring"\)/,
      'update_livestream_layout_endpoint launches processing when launch_monitoring is true or status is configuring'
    );

    // Frontend API client
    assert.match(
      apiCode,
      /start_immediately\?: boolean;/,
      'startLiveStreamMonitoring payload must declare start_immediately'
    );
    assert.match(
      apiCode,
      /launchMonitoring:\s*boolean\s*=\s*false/,
      'updateLiveStreamLayout must accept launchMonitoring'
    );
  });

  await t.test('Contract 2: Submission sets start_immediately=false and flags onboarding', () => {
    assert.match(
      pageCode,
      /const\s*\[isOnboardingNewProfile,\s*setIsOnboardingNewProfile\]\s*=\s*useState\(false\);/,
      'page.tsx must maintain isOnboardingNewProfile state'
    );
    assert.match(
      pageCode,
      /start_immediately:\s*false,/,
      'handleStartMonitoring must pass start_immediately: false'
    );
    assert.match(
      pageCode,
      /setIsOnboardingNewProfile\(true\);/,
      'handleStartMonitoring must activate isOnboardingNewProfile'
    );
  });

  await t.test('Contract 3: Popup #1 displays Step 1 header and "Save & Continue" CTA', () => {
    assert.match(
      pageCode,
      /isOnboardingNewProfile\s*\?\s*['"]STEP 1 OF 2: PROFILE CONFIGURATION['"]\s*:\s*['"]PROFILE CONFIGURATION['"]/,
      'Profile settings modal header displays Step 1 badge during onboarding'
    );
    assert.match(
      pageCode,
      /isOnboardingNewProfile\s*\?\s*['"]Save & Continue to Video Framing →['"]\s*:\s*['"]💾 Save Settings['"]/,
      'Profile settings modal save button displays "Save & Continue to Video Framing →"'
    );
  });

  await t.test('Contract 4: Saving Popup #1 automatically opens Popup #2 (ROI Framing)', () => {
    assert.match(
      pageCode,
      /if\s*\(isOnboardingRef\.current\)\s*\{[\s\S]*?handleOpenAdjustLayoutModal\(\)/s,
      'handleSaveProfileSettings immediately triggers handleOpenAdjustLayoutModal when isOnboardingRef.current is true'
    );
  });

  await t.test('Contract 5: Popup #2 displays Step 2 header and "Save Framing & Start Monitoring" CTA', () => {
    assert.match(
      pageCode,
      /isOnboardingNewProfile\s*\?\s*['"]STEP 2 OF 2: VIDEO FRAMING['"]\s*:\s*['"]ON-THE-FLY RE-FRAMING['"]/,
      'Adjust framing modal header displays Step 2 badge during onboarding'
    );
    assert.match(
      pageCode,
      /isOnboardingNewProfile\s*\?\s*['"]💾 Save Framing & Start Monitoring['"]\s*:\s*['"]💾 Save & Apply New Framing['"]/,
      'Adjust framing modal footer CTA displays "💾 Save Framing & Start Monitoring"'
    );
    assert.match(
      pageCode,
      /startLabel=\{\s*isSavingLayout\s*\?\s*['"]Saving & Starting\.\.\.['"]\s*:\s*isOnboardingNewProfile\s*\?\s*['"]💾 Save Framing & Start Monitoring['"]\s*:\s*['"]💾 Save & Apply New Framing['"]\s*\}/,
      'LiveGamingRegionSelector startLabel reflects Save Framing & Start Monitoring'
    );
  });

  await t.test('Contract 6: Saving Popup #2 dispatches launch_monitoring and resets onboarding', () => {
    assert.match(
      pageCode,
      /const\s*shouldLaunch\s*=\s*isOnboardingNewProfile\s*\|\|\s*jobDetails\?\.status\s*===\s*['"]configuring['"];/,
      'handleSaveAdjustedLayout determines shouldLaunch from onboarding or configuring status'
    );
    assert.match(
      pageCode,
      /updateLiveStreamLayout\(activeJobId,\s*layoutConfig,\s*['"]gaming['"],\s*shouldLaunch\)/,
      'handleSaveAdjustedLayout passes shouldLaunch to updateLiveStreamLayout'
    );
    assert.match(
      pageCode,
      /setIsOnboardingNewProfile\(false\);/,
      'handleSaveAdjustedLayout resets isOnboardingNewProfile'
    );
  });

  await t.test('Contract 7: Existing profiles retain normal single-modal behavior', () => {
    // When opened directly via handleOpenProfileSettingsModal, isOnboardingNewProfile is false (default)
    assert.match(
      pageCode,
      /const handleOpenProfileSettingsModal = \(\) => openProfileSettings\(\);/,
      'handleOpenProfileSettingsModal opens profile settings without triggering onboarding'
    );
    assert.match(
      pageCode,
      /setIsProfileSettingsModalOpen\(false\);\s*setIsOnboardingNewProfile\(false\);/s,
      'Cancelling or closing profile settings resets isOnboardingNewProfile'
    );
  });

  await t.test('Contract 8: Invariant check - GamingSelectionModal.tsx is untouched', () => {
    const gitDiff = execSync(`git diff --stat "${gamingModalPath}"`, { encoding: 'utf8' }).trim();
    assert.equal(gitDiff, '', 'GamingSelectionModal.tsx must maintain strictly 0 git diff');
  });
});

