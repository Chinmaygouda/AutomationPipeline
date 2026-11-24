import { chromium } from 'playwright';

const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f';
const BASE_URL = 'http://localhost:3000/automation';

async function run() {
  const browser = await chromium.launch({ headless: true });
  // Test on standard 1080p display (1920x1080) to accurately match the user's wide monitor screenshot
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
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

  console.log('[Capture] Opening automation dashboard at 1920x1080...');
  await page.goto(BASE_URL, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(2500);

  // Look for Live Insaan or channel card
  const channelCard = page.locator('div[style*="cursor: pointer"]:has-text("Live Insaan")').first();
  if (await channelCard.count() > 0) {
    console.log('[Capture] Found Live Insaan channel card, clicking it...');
    await channelCard.click();
    await page.waitForTimeout(1000);
  } else {
    // Try any channel card
    const anyCard = page.locator('div[style*="cursor: pointer"]').first();
    if (await anyCard.count() > 0) {
      console.log('[Capture] Clicking first available channel card...');
      await anyCard.click();
      await page.waitForTimeout(1000);
    }
  }

  const buttons = await page.locator('button').allInnerTexts();
  console.log('[Capture] Visible buttons:', buttons);

  // Click "🗺️ Area Setup"
  const areaSetupBtn = page.locator('button:has-text("Area Setup")').first();
  if (await areaSetupBtn.count() > 0) {
    console.log('[Capture] Clicking "Area Setup" button...');
    await areaSetupBtn.click();
    await page.waitForTimeout(1500);

    // Wait for the video container
    await page.waitForSelector('#live-gaming-source-video-container', { state: 'visible', timeout: 10000 });

    // Measure the actual rendered dimensions of the container
    const containerBox = await page.locator('#live-gaming-source-video-container').boundingBox();
    console.log(`[Measured] #live-gaming-source-video-container dimensions: width=${Math.round(containerBox.width)}px, height=${Math.round(containerBox.height)}px`);

    // Capture Tab 1 (Area Selection) full modal view
    await page.screenshot({ path: `${ARTIFACT_DIR}/fixed_area_setup_modal.png` });
    console.log('[Capture] Saved fixed_area_setup_modal.png');

    // Click Tab 3: Captions & Placement
    const captionsTab = page.locator('button:has-text("Captions & Placement")').first();
    if (await captionsTab.count() > 0) {
      console.log('[Capture] Clicking Tab 3 (Captions & Placement)...');
      await captionsTab.click();
      await page.waitForTimeout(1200);

      // Capture Tab 3 showing the animated caption demo box
      await page.screenshot({ path: `${ARTIFACT_DIR}/fixed_caption_setup_modal.png` });
      console.log('[Capture] Saved fixed_caption_setup_modal.png');
    }
  } else {
    console.log('[Capture] Area Setup button not directly found, checking page text...');
  }

  await browser.close();
}

run().catch(err => {
  console.error('[Capture Error]', err);
  process.exit(1);
});

