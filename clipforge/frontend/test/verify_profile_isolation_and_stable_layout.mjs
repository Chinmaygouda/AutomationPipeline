import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/7c127582-e3dd-4c74-a12c-f9e60cd51557';

if (!fs.existsSync(ARTIFACT_DIR)) {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
}

test('Profile Clip Isolation & Studio Sidebar Layout Shift Stabilization Suite', async (t) => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 1: Gaming Studio Sidebar Layout Shift Stabilization (0px shift)
  // ─────────────────────────────────────────────────────────────────────────────
  await t.test('Gaming Studio: Sidebar rail expands as floating flyout overlay with 0px layout shift to center studio', async () => {
    // Seed localStorage with 2 profiles: Mythpat & Simpzyy
    await page.goto('http://localhost:3000/gaming');
    await page.evaluate(() => {
      const mockProfiles = [
        {
          id: 'prof_mythpat_01',
          name: 'Mythpat',
          sourceType: 'url',
          url: 'https://www.youtube.com/@mythpat',
          avatarUrl: 'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
          totalClipsCount: 0,
          status: 'ready',
          channelId: 'UC_mythpat_test_channel_id',
          youtubeChannelId: 'UC_mythpat_test_channel_id',
          gameplayRoi: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
          facecamRoi: { x: 0.7, y: 0.1, width: 0.25, height: 0.25 },
          facecamPlacement: 'top-right',
          facecamOutputRect: { x: 0.05, y: 0.05, width: 0.4, height: 0.3 },
          settings: {
            clipCountTarget: 5,
            clipDurationMode: 'auto',
            customDurationSeconds: 45,
            generationStrategy: 'ai_highlights',
            facecamShape: 'squircle',
            captionStyle: 'hormozi',
            targetCategory: 'gaming',
          },
        },
        {
          id: 'prof_simpzyy_02',
          name: 'Simpzyy',
          sourceType: 'url',
          url: 'https://www.youtube.com/@simpzyy',
          avatarUrl: 'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
          totalClipsCount: 0,
          status: 'ready',
          channelId: 'UC_simpzyy_test_channel_id',
          youtubeChannelId: 'UC_simpzyy_test_channel_id',
          gameplayRoi: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
          facecamRoi: { x: 0.7, y: 0.1, width: 0.25, height: 0.25 },
          facecamPlacement: 'top-right',
          facecamOutputRect: { x: 0.05, y: 0.05, width: 0.4, height: 0.3 },
          settings: {
            clipCountTarget: 5,
            clipDurationMode: 'auto',
            customDurationSeconds: 45,
            generationStrategy: 'ai_highlights',
            facecamShape: 'squircle',
            captionStyle: 'hormozi',
            targetCategory: 'gaming',
          },
        },
      ];
      localStorage.setItem('cf_gaming_profiles_v1', JSON.stringify(mockProfiles));
    });

    // Reload page to apply the seeded profiles
    await page.reload();
    const aside = page.locator('aside:not(.sidebar)');
    await aside.waitFor({ state: 'visible' });

    // Right studio column: find the main content sibling
    const studioCol = page.locator('div.flex.flex-col.gap-6.min-w-0');
    await studioCol.waitFor({ state: 'visible' });

    // Wait a moment for any initial render settles
    await page.waitForTimeout(300);

    const boxBefore = await studioCol.boundingBox();
    const asideBoxBefore = await aside.boundingBox();
    console.log(`[Gaming Studio] Before hover: Studio X=${boxBefore.x}, Width=${boxBefore.width}; Rail Width=${asideBoxBefore.width}`);
    assert.ok(asideBoxBefore.width <= 90, `Rail should be collapsed to ~88px, got ${asideBoxBefore.width}`);

    // Take screenshot in collapsed state
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'gaming_rail_collapsed.png') });

    // 2. Hover over aside to expand
    await aside.hover();
    await page.waitForTimeout(400); // Wait for 220ms CSS width transition

    const boxAfter = await studioCol.boundingBox();
    const asideBoxAfter = await aside.boundingBox();
    console.log(`[Gaming Studio] During hover: Studio X=${boxAfter.x}, Width=${boxAfter.width}; Rail Width=${asideBoxAfter.width}`);

    // Assert that rail expanded to ~260px
    assert.ok(asideBoxAfter.width >= 240, `Rail should expand to ~260px on hover, got ${asideBoxAfter.width}`);

    // Critical Invariant: 0px layout shift on the center studio!
    const shiftX = Math.abs(boxAfter.x - boxBefore.x);
    const shiftWidth = Math.abs(boxAfter.width - boxBefore.width);
    console.log(`[Gaming Studio] Layout shift measurement: deltaX=${shiftX}px, deltaWidth=${shiftWidth}px`);
    assert.equal(shiftX, 0, `Center studio X coordinate MUST NOT shift on hover! Expected 0px shift, got ${shiftX}px`);
    assert.equal(shiftWidth, 0, `Center studio width MUST NOT shift on hover! Expected 0px width change, got ${shiftWidth}px`);

    // Take screenshot of floating overlay flyout
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'gaming_rail_expanded_flyout.png') });

    // 3. Move mouse far away to another area to trigger mouseleave collapse
    await page.mouse.move(1000, 400);
    await page.waitForTimeout(500);
    const asideBoxCollapsedAgain = await aside.boundingBox();
    const boxAfterCollapse = await studioCol.boundingBox();
    console.log(`[Gaming Studio] After mouse leave: Rail Width=${asideBoxCollapsedAgain.width}, Studio X=${boxAfterCollapse.x}`);
    assert.ok(asideBoxCollapsedAgain.width <= 90, `Rail should collapse back to ~88px, got ${asideBoxCollapsedAgain.width}`);
    assert.equal(Math.abs(boxAfterCollapse.x - boxBefore.x), 0, `Studio X coordinate remained 100% stationary throughout`);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 2: Gaming Studio Profile Clip Isolation (Zero Leakage)
  // ─────────────────────────────────────────────────────────────────────────────
  await t.test('Gaming Studio: Mythpat profile shows strictly 0 clips and empty state, zero universal clips leak', async () => {
    // Navigate to Gaming Studio
    await page.goto('http://localhost:3000/gaming');
    const aside = page.locator('aside:not(.sidebar)');
    await aside.waitFor({ state: 'visible' });

    // Click on Mythpat profile avatar
    const mythpatAvatar = aside.locator('div[style*="border-radius: 50%"]').first();
    await mythpatAvatar.click();
    await page.waitForTimeout(500);

    // Verify profile header shows Mythpat with 0 clips
    const pageText = await page.innerText('body');
    assert.ok(pageText.includes('Mythpat'), 'Mythpat channel profile header must be displayed');

    // Verify Generated 9:16 Shorts section header has (0)
    const shortsHeader = page.locator('h2:has-text("Generated 9:16 Shorts")');
    await shortsHeader.waitFor({ state: 'visible' });
    const headerText = await shortsHeader.innerText();
    console.log(`[Gaming Studio] Shorts Section Header: "${headerText}"`);
    assert.match(headerText, /Generated 9:16 Shorts \(0\)/, 'Shorts header must display exactly (0) clips for Mythpat');

    // Verify empty state is displayed
    const emptyStateHeading = page.locator('h4:has-text("No Shorts generated yet for this profile")');
    await emptyStateHeading.waitFor({ state: 'visible' });
    assert.ok(await emptyStateHeading.isVisible(), 'Empty state heading must be visible for profile with 0 clips');

    const generateBtn = page.locator('button:has-text("Generate First Shorts")');
    assert.ok(await generateBtn.isVisible(), 'Generate First Shorts CTA must be visible in empty state');

    // Assert that universal clips (e.g. Rick Astley, Mandy, GTA) are NOT rendered in this profile's section
    const rickAstleyClip = page.locator('text="Never Gonna Give You Up"');
    const mandyClip = page.locator('text="He\'s Been Dating Mandy All Along"');
    assert.equal(await rickAstleyClip.count(), 0, 'Universal clip "Never Gonna Give You Up" MUST NOT leak into Mythpat');
    assert.equal(await mandyClip.count(), 0, 'Universal clip "Mandy" MUST NOT leak into Mythpat');

    // Capture screenshot of isolated zero-clip profile
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'gaming_mythpat_isolated_zero_clips.png') });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 3: Live Streaming Studio Sidebar Layout Shift Stabilization (0px shift)
  // ─────────────────────────────────────────────────────────────────────────────
  await t.test('Live Streaming Studio: Sidebar rail expands as floating flyout overlay with 0px layout shift', async () => {
    // Intercept livestream jobs to provide a mock channel stream profile
    await page.route('**/api/livestream/jobs', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: 'job_live_01',
              channel_id: 'ch_mythpat_live',
              channel_name: 'Mythpat Live Stream',
              youtube_id: 'dQw4w9WgXcQ',
              thumbnail_url: 'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
              status: 'monitoring',
              clips_generated: 0,
              created_at: new Date().toISOString(),
            },
          ],
          total: 1,
        }),
      });
    });

    await page.goto('http://localhost:3000/live-streaming');
    const aside = page.locator('aside:not(.sidebar)');
    await aside.waitFor({ state: 'visible' });
    const mainCol = page.locator('main').first();
    await mainCol.waitFor({ state: 'visible' });

    await page.waitForTimeout(300);

    const boxBefore = await mainCol.boundingBox();
    const asideBoxBefore = await aside.boundingBox();
    console.log(`[Live Streaming Studio] Before hover: Main X=${boxBefore.x}, Width=${boxBefore.width}; Rail Width=${asideBoxBefore.width}`);
    assert.ok(asideBoxBefore.width <= 90, `Livestream rail should be collapsed to ~88px, got ${asideBoxBefore.width}`);

    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'livestream_rail_collapsed.png') });

    // Hover to expand
    await aside.hover();
    await page.waitForTimeout(400);

    const boxAfter = await mainCol.boundingBox();
    const asideBoxAfter = await aside.boundingBox();
    console.log(`[Live Streaming Studio] During hover: Main X=${boxAfter.x}, Width=${boxAfter.width}; Rail Width=${asideBoxAfter.width}`);

    assert.ok(asideBoxAfter.width >= 240, `Livestream rail should expand to ~260px on hover, got ${asideBoxAfter.width}`);
    const shiftX = Math.abs(boxAfter.x - boxBefore.x);
    const shiftWidth = Math.abs(boxAfter.width - boxBefore.width);
    console.log(`[Live Streaming Studio] Layout shift measurement: deltaX=${shiftX}px, deltaWidth=${shiftWidth}px`);
    assert.equal(shiftX, 0, `Main studio X coordinate MUST NOT shift on hover! Expected 0px shift, got ${shiftX}px`);
    assert.equal(shiftWidth, 0, `Main studio width MUST NOT shift on hover! Expected 0px width change, got ${shiftWidth}px`);

    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'livestream_rail_expanded_flyout.png') });

    // Collapse back by moving mouse away
    await page.mouse.move(1000, 400);
    await page.waitForTimeout(500);
    const asideBoxCollapsedAgain = await aside.boundingBox();
    const boxAfterCollapse = await mainCol.boundingBox();
    console.log(`[Live Streaming Studio] After mouse leave: Rail Width=${asideBoxCollapsedAgain.width}, Main X=${boxAfterCollapse.x}`);
    assert.ok(asideBoxCollapsedAgain.width <= 90, `Livestream rail should collapse back to ~88px, got ${asideBoxCollapsedAgain.width}`);
    assert.equal(Math.abs(boxAfterCollapse.x - boxBefore.x), 0, `Main studio X coordinate remained 100% stationary throughout`);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // TEST 4: Global Clips Library Preserved at /clips
  // ─────────────────────────────────────────────────────────────────────────────
  await t.test('Global Clips Library: All clips remain globally accessible at /clips', async () => {
    // Unroute any mocks for clean navigation
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.goto('http://localhost:3000/clips');
    await page.waitForSelector('h1, h2');
    await page.waitForTimeout(500);

    const pageText = await page.innerText('body');
    assert.ok(pageText.toLowerCase().includes('clips') || pageText.toLowerCase().includes('library'), 'Clips Library page must load');

    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'clips_library_global_preserved.png') });
  });

  await browser.close();
});
