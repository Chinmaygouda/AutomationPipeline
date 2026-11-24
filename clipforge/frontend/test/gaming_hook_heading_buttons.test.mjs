import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

test('Gaming Studio Box 3 Hook Heading & Start Button Wiring Suite', async (t) => {
  const gamingPagePath = path.join(process.cwd(), 'clipforge/frontend/app/gaming/page.tsx');
  const regionSelectorPath = path.join(process.cwd(), 'clipforge/frontend/components/livestream/LiveGamingRegionSelector.tsx');
  const canvasPath = path.join(process.cwd(), 'clipforge/frontend/components/gaming/GamingCompositeCanvas.tsx');
  const gamingModalPath = path.join(process.cwd(), 'clipforge/frontend/components/gaming/GamingSelectionModal.tsx');

  const gamingPageContent = fs.readFileSync(gamingPagePath, 'utf-8');
  const regionSelectorContent = fs.readFileSync(regionSelectorPath, 'utf-8');
  const canvasContent = fs.readFileSync(canvasPath, 'utf-8');

  await t.test('Contract 1: GamingChannelProfile interface includes all Box 3 hook heading fields', () => {
    assert.match(gamingPageContent, /hookHeadingEnabled\?: boolean;/);
    assert.match(gamingPageContent, /hookHeadingStyle\?: 'white_banner' \| 'top_clean' \| 'none';/);
    assert.match(gamingPageContent, /hookHeadingRect\?: NormalizedRect;/);
    assert.match(gamingPageContent, /hookHeadingText\?: string;/);
  });

  await t.test('Contract 2: Framing state hooks declared for all Box 3 attributes', () => {
    assert.match(gamingPageContent, /const \[adjustHookHeadingEnabled, setAdjustHookHeadingEnabled\] = useState<boolean>\(true\);/);
    assert.match(gamingPageContent, /const \[adjustHookHeadingStyle, setAdjustHookHeadingStyle\] = useState<'white_banner' \| 'top_clean' \| 'none'>\('white_banner'\);/);
    assert.match(gamingPageContent, /const \[adjustHookHeadingRect, setAdjustHookHeadingRect\] = useState<NormalizedRect>/);
    assert.match(gamingPageContent, /const \[adjustHookHeadingText, setAdjustHookHeadingText\] = useState<string>\(''\);/);
  });

  await t.test('Contract 3: Selected profile hook heading values sync into state when opening framing modal', () => {
    assert.match(gamingPageContent, /setAdjustHookHeadingEnabled\(\s*selectedProfile\.hookHeadingEnabled !== undefined \? selectedProfile\.hookHeadingEnabled : true\s*\);/);
    assert.match(gamingPageContent, /setAdjustHookHeadingStyle\(selectedProfile\.hookHeadingStyle \|\| 'white_banner'\);/);
    assert.match(gamingPageContent, /setAdjustHookHeadingRect\(\s*selectedProfile\.hookHeadingRect \|\| \{ x: 0\.1, y: 0\.04, width: 0\.8, height: 0\.08 \}\s*\);/);
    assert.match(gamingPageContent, /setAdjustHookHeadingText\(selectedProfile\.hookHeadingText \|\| ''\);/);
  });

  await t.test('Contract 4: LiveGamingRegionSelector receives all Box 3 props and change handlers', () => {
    assert.match(gamingPageContent, /hookHeadingEnabled=\{adjustHookHeadingEnabled\}/);
    assert.match(gamingPageContent, /hookHeadingStyle=\{adjustHookHeadingStyle\}/);
    assert.match(gamingPageContent, /hookHeadingRect=\{adjustHookHeadingRect\}/);
    assert.match(gamingPageContent, /hookHeadingText=\{adjustHookHeadingText\}/);
    assert.match(gamingPageContent, /onChangeHookHeadingEnabled=\{setAdjustHookHeadingEnabled\}/);
    assert.match(gamingPageContent, /onChangeHookHeadingStyle=\{setAdjustHookHeadingStyle\}/);
    assert.match(gamingPageContent, /onChangeHookHeadingRect=\{setAdjustHookHeadingRect\}/);
    assert.match(gamingPageContent, /onChangeHookHeadingText=\{setAdjustHookHeadingText\}/);
  });

  await t.test('Contract 5: LiveGamingRegionSelector has interactive buttons wired to handlers', () => {
    assert.ok(regionSelectorContent.includes('id="toggle-hook-heading-btn"'));
    assert.ok(regionSelectorContent.includes('onClick={() => onChangeHookHeadingEnabled?.(!hookHeadingEnabled)}'));
    assert.ok(regionSelectorContent.includes('id="hook-style-white-banner-btn"'));
    assert.ok(regionSelectorContent.includes("onClick={() => onChangeHookHeadingStyle?.('white_banner')}"));
    assert.ok(regionSelectorContent.includes('id="hook-style-top-clean-btn"'));
    assert.ok(regionSelectorContent.includes("onClick={() => onChangeHookHeadingStyle?.('top_clean')}"));
    assert.ok(regionSelectorContent.includes('id="custom-hook-heading-input"'));
    assert.ok(regionSelectorContent.includes('onChange={(e) => onChangeHookHeadingText?.(e.target.value)}'));
  });

  await t.test('Contract 6: Start Clipping Now button triggers handleStartClippingNow which generates Shorts', () => {
    assert.match(gamingPageContent, /onStartMonitoring=\{handleStartClippingNow\}/);
    assert.match(gamingPageContent, /const handleStartClippingNow = \(\) => \{/);
    assert.match(gamingPageContent, /handleGenerateShorts\(updatedProfile\);/);
    assert.match(regionSelectorContent, /\{startLabel \|\| '⚡ Start Clipping Now'\}/);
  });

  await t.test('Contract 7: Invariant check - GamingSelectionModal.tsx remains untouched (0 diff)', () => {
    const diff = execSync(`git diff -- "${gamingModalPath}"`).toString();
    assert.equal(diff.trim(), '', 'GamingSelectionModal.tsx MUST retain 0 git diff');
  });
});
