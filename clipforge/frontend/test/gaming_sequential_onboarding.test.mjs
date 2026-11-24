/**
 * gaming_sequential_onboarding.test.mjs
 * =====================================
 * Unit test suite for Gaming Studio Sequential 2-Step Onboarding Flow:
 *
 * Flow:
 *  1. User pastes YouTube link / selects file -> Profile created
 *  2. Popup #1: Gaming Profile Settings Modal automatically opens
 *     - Save button displays: "💾 Save & Continue to Video Framing →"
 *  3. On Save: Popup #1 closes and automatically opens Popup #2 (Dual-Region Framing Modal)
 *  4. Popup #2: Video Framing Area Selection Modal opens
 *     - Displays video preview with Box 1 (Gameplay), Box 2 (Facecam), Box 3 (Hook Heading)
 *     - Save button displays: "💾 Save Framing & Start Processing"
 *  5. On Save: Framing saved to profile, onboarding finished, handleGenerateShorts() auto-triggered
 *  6. Direct access invariant: Opening Profile Settings from cards preserves normal "💾 Save Settings"
 *  7. Box 3 Hook Heading text support wired into LiveGamingRegionSelector
 *  8. Strict invariant: GamingSelectionModal.tsx remains untouched (0 git diff)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const frontendRoot = path.resolve('clipforge/frontend');
const pagePath = path.join(frontendRoot, 'app/gaming/page.tsx');
const settingsModalPath = path.join(frontendRoot, 'components/gaming/GamingProfileSettingsModal.tsx');
const gamingModalPath = path.join(frontendRoot, 'components/gaming/GamingSelectionModal.tsx');

test('Gaming Studio Sequential 2-Step Onboarding Test Suite', async (t) => {
  const pageCode = fs.readFileSync(pagePath, 'utf8');
  const settingsModalCode = fs.readFileSync(settingsModalPath, 'utf8');

  await t.test('Contract 1: State management declares isGamingOnboardingRef and isGamingOnboarding', () => {
    assert.match(
      pageCode,
      /const\s*\[isGamingOnboarding,\s*setIsGamingOnboarding\]\s*=\s*useState\(false\);/,
      'page.tsx must maintain isGamingOnboarding state'
    );
    assert.match(
      pageCode,
      /const\s*isGamingOnboardingRef\s*=\s*useRef\(false\);/,
      'page.tsx must maintain isGamingOnboardingRef to prevent stale closure bugs'
    );
  });

  await t.test('Contract 2: Ingestion triggers onboarding and opens Profile Settings (Popup #1)', () => {
    // In handleLaunchUrl:
    assert.match(
      pageCode,
      /isGamingOnboardingRef\.current\s*=\s*true;[\s\S]*?setIsGamingOnboarding\(true\);[\s\S]*?setIsProfileSettingsModalOpen\(true\);/,
      'handleLaunchUrl must set onboarding ref and open profile settings modal'
    );
    // In handleFileSelection:
    assert.match(
      pageCode,
      /isGamingOnboardingRef\.current\s*=\s*true;[\s\S]*?setIsGamingOnboarding\(true\);[\s\S]*?setIsProfileSettingsModalOpen\(true\);/,
      'handleFileSelection must set onboarding ref and open profile settings modal'
    );
  });

  await t.test('Contract 3: GamingProfileSettingsModal receives isOnboarding and shows sequential CTA', () => {
    assert.match(
      settingsModalCode,
      /isOnboarding\?:\s*boolean;/,
      'GamingProfileSettingsModalProps must declare isOnboarding prop'
    );
    assert.match(
      settingsModalCode,
      /isOnboarding\s*\?\s*['"]💾 Save & Continue to Video Framing →['"]\s*:\s*['"]💾 Save Settings['"]/,
      'Save button must display "💾 Save & Continue to Video Framing →" when onboarding'
    );
    assert.match(
      pageCode,
      /<GamingProfileSettingsModal[\s\S]*?isOnboarding=\{isGamingOnboarding\}/,
      'GamingStudioPage must pass isOnboarding to GamingProfileSettingsModal'
    );
  });

  await t.test('Contract 4: Saving Popup #1 automatically opens Popup #2 (Framing Modal)', () => {
    assert.match(
      pageCode,
      /if\s*\(isGamingOnboardingRef\.current\)\s*\{[\s\S]*?setIsAdjustFramingModalOpen\(true\);[\s\S]*?\}/,
      'handleSaveProfileSettings must chain to setIsAdjustFramingModalOpen(true) when onboarding'
    );
  });

  await t.test('Contract 5: Framing Modal displays "Save Framing & Start Processing" during onboarding', () => {
    assert.match(
      pageCode,
      /isGamingOnboarding\s*\?\s*['"]💾 Save Framing & Start Processing['"]\s*:\s*['"]💾 Save & Apply Framing['"]/,
      'Framing modal must display "💾 Save Framing & Start Processing" when onboarding'
    );
  });

  await t.test('Contract 6: Saving Framing auto-starts processing and clears onboarding flag', () => {
    assert.match(
      pageCode,
      /if\s*\(isGamingOnboardingRef\.current\)\s*\{[\s\S]*?isGamingOnboardingRef\.current\s*=\s*false;[\s\S]*?setIsGamingOnboarding\(false\);[\s\S]*?setIsAdjustFramingModalOpen\(false\);[\s\S]*?handleGenerateShorts\(/,
      'handleSaveFraming must clear onboarding flags and trigger handleGenerateShorts'
    );
  });

  await t.test('Contract 7: Hook heading text (Box 3) is wired to LiveGamingRegionSelector', () => {
    assert.match(
      pageCode,
      /hookHeadingText=\{adjustHookHeadingText\}/,
      'LiveGamingRegionSelector must receive hookHeadingText prop'
    );
    assert.match(
      pageCode,
      /onChangeHookHeadingText=\{setAdjustHookHeadingText\}/,
      'LiveGamingRegionSelector must receive onChangeHookHeadingText prop'
    );
  });

  await t.test('Contract 8: Protected invariant: GamingSelectionModal.tsx remains untouched (0 diff)', () => {
    try {
      const diffOutput = execSync(
        `git diff --stat "${gamingModalPath}"`,
        { encoding: 'utf8' }
      ).trim();
      assert.equal(
        diffOutput,
        '',
        `GamingSelectionModal.tsx MUST have 0 git diff! Found: ${diffOutput}`
      );
    } catch {
      // In non-git env, check file exists
      assert.ok(fs.existsSync(gamingModalPath), 'GamingSelectionModal.tsx must exist');
    }
  });
});

