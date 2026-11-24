import { chromium } from 'playwright';
import path from 'path';

const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/c8f9176f-4948-42e0-908a-e59aadfd23e1';
const BASE_URL = 'http://localhost:3000/automation';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
  const page = await context.newPage();

  // Mock API routes to ensure Live Insaan channel exists with Gaming profile
  await page.route('**/api/channels**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    if (url.includes('/videos')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, page: 1, total_pages: 1 }),
      });
      return;
    }
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'chan-live-insaan',
            channel_name: 'Live Insaan',
            channel_url: 'https://www.youtube.com/@LiveInsaan',
            thumbnail_url: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=120&h=120&fit=crop',
            is_active: true,
            auto_clip: true,
            auto_publish: false,
            publish_destination_id: null,
            destination_channel_ids: [],
            destinations: [],
            processing_profile: {
              category: 'gaming',
              min_clip_duration: 15,
              max_clip_duration: 30,
              clips_count: 5,
              caption_style: 'hormozi',
              gameplay_roi: { x: 0, y: 0, width: 1, height: 1 },
              facecam_roi: { x: 0.70, y: 0.05, width: 0.25, height: 0.25 },
              facecam_output_rect: { x: 0.65, y: 0.05, width: 0.3, height: 0.25 },
              facecam_placement: 'top_right',
              facecam_shape: 'squircle',
            },
          }
        ]),
      });
      return;
    }
    await route.continue();
  });

  console.log('[Capture] Opening automation dashboard...');
  await page.goto(BASE_URL, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(2000);

  // Click on the channel to select it
  const channelCard = page.locator('div[style*="cursor: pointer"]:has-text("Live Insaan")').first();
  if (await channelCard.count() > 0) {
    console.log('[Capture] Found Live Insaan card, clicking...');
    await channelCard.click();
    await page.waitForTimeout(1000);
  }

  const buttons = await page.locator('button').allInnerTexts();
  console.log('[Capture] Visible buttons:', buttons);

  // Click "🗺️ Area Setup" button
  const areaSetupBtn = page.locator('button:has-text("Area Setup")').first();
  if (await areaSetupBtn.count() > 0) {
    console.log('[Capture] Clicking Area Setup button...');
    await areaSetupBtn.click();
    await page.waitForTimeout(1500);
  } else {
    console.log('[Capture] Area Setup button not found directly, looking for framing trigger...');
  }

  // Screenshot Step 1: Area Selection
  console.log('[Capture] Capturing Step 1: Area Selection...');
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'step1_area_selection_verified.png'), fullPage: true });

  // Click Step 2: Hook Placement
  console.log('[Capture] Navigating to Step 2: Hook Placement...');
  const hookTabBtn = page.locator('button:has-text("Hook Placement")').first();
  await hookTabBtn.click();
  await page.waitForTimeout(1000);

  // Screenshot Step 2: Hook Placement
  console.log('[Capture] Capturing Step 2: Hook Placement...');
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'step2_hook_placement_verified.png'), fullPage: true });

  // Click Step 3: Captions & Placement
  console.log('[Capture] Navigating to Step 3: Captions & Placement...');
  const captionsTabBtn = page.locator('button:has-text("Captions & Placement")').first();
  await captionsTabBtn.click();
  await page.waitForTimeout(1200);

  // Screenshot Step 3: Captions & Placement (Side-by-side preview & options, controls at bottom)
  console.log('[Capture] Capturing Step 3: Captions side-by-side with 9:16 preview...');
  await page.screenshot({ path: path.join(ARTIFACT_DIR, 'step3_captions_side_by_side_verified.png'), fullPage: true });

  console.log('[Capture] Finished successfully!');
  await browser.close();

  console.log('[Capture] Finished successfully!');
  await browser.close();
}

run().catch((err) => {
  console.error('[Capture Error]', err);
  process.exit(1);
});

