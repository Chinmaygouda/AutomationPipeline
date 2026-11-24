import { chromium } from 'playwright';

const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f';
const BASE_URL = 'http://localhost:3000/automation';

async function run() {
  console.log('[Capture] Launching Chromium...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const page = await context.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') console.error('  [Browser Error]', msg.text());
  });

  // Mock API routes
  await page.route('**/api/channels/**', async (route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes('/videos')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: '0GjbIOS9Q90',
              title: 'FORTNITE CHAPTER 5 NEW SEASON! (INSANE MOMENTS)',
              url: 'https://www.youtube.com/watch?v=0GjbIOS9Q90',
              thumbnail: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=640&h=360&fit=crop',
              duration: 1840,
              published_at: new Date().toISOString(),
              is_processed: false,
            }
          ],
          total: 1,
          page: 1,
          total_pages: 1,
        }),
      });
      return;
    }

    if (method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Channel added successfully',
          channel_name: 'IShowSpeed',
          id: 'chan-speed-01',
          thumbnail_url: 'https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=120&h=120&fit=crop',
          publish_destination_id: null,
          destination_channel_ids: [],
          destinations: [],
          processing_profile: null,
        }),
      });
      return;
    }

    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'chan-speed-01',
            channel_name: 'IShowSpeed',
            thumbnail_url: 'https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=120&h=120&fit=crop',
            publish_destination_id: null,
            destination_channel_ids: [],
            destinations: [],
            processing_profile: null,
          }
        ]),
      });
      return;
    }

    if (method === 'PATCH' || method === 'PUT') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'success' }),
      });
      return;
    }

    await route.continue();
  });

  await page.route('**/api/publish/destinations', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'dest-1', channel_title: 'GTA Vibes', thumbnail: null, is_default: true }
      ]),
    });
  });

  try {
    console.log(`[Capture] Navigating to ${BASE_URL}...`);
    await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 25000 });
    await page.waitForTimeout(1000);

    // Enter channel URL in Add Channel input
    console.log('[Capture] Adding monitored channel to trigger onboarding modal...');
    const addInput = page.locator('input[placeholder*="ChannelHandle"]');
    await addInput.waitFor({ state: 'visible', timeout: 10000 });
    await addInput.fill('https://www.youtube.com/@IShowSpeed');

    const addBtn = page.locator('button', { hasText: '➕ Add Channel' });
    await addBtn.click();
    await page.waitForTimeout(1200);

    // Profile Settings Modal auto-triggers in onboarding mode
    console.log('[Capture] Profile Modal opened. Selecting Gaming category card...');
    const gamingCard = page.locator('#category-card-gaming');
    await gamingCard.waitFor({ state: 'visible', timeout: 10000 });
    await gamingCard.click();
    console.log('[Capture] Clicked Gaming category card.');
    await page.waitForTimeout(1000);

    const buttons = await page.locator('button').allInnerTexts();
    console.log('[DEBUG BUTTONS ON SCREEN]:', buttons);

    const saveNextBtn = page.locator('button', { hasText: 'Save & Next → 🎯 Area Setup' });
    await page.screenshot({ path: `${ARTIFACT_DIR}/debug_profile_modal.png` });
    await saveNextBtn.waitFor({ state: 'visible', timeout: 10000 });
    await saveNextBtn.click();
    await page.waitForTimeout(1500);

    // Now in Area Setup (LiveGamingRegionSelector): Tab 1 -> Tab 2 -> Tab 3
    console.log('[Capture] In Area Setup modal. Navigating to Tab 2...');
    const nextHookBtn = page.locator('button', { hasText: 'Next: Hook Placement →' });
    await nextHookBtn.waitFor({ state: 'visible', timeout: 10000 });
    await nextHookBtn.click();
    await page.waitForTimeout(800);

    console.log('[Capture] Navigating to Tab 3 (Captions Setup)...');
    const nextCaptionsBtn = page.locator('button', { hasText: 'Next: Captions Setup →' });
    await nextCaptionsBtn.waitFor({ state: 'visible', timeout: 10000 });
    await nextCaptionsBtn.click();
    await page.waitForTimeout(1500);

    // ── 1. Full Modal Overview (Hormozi Preset) ──
    const overviewImgPath = `${ARTIFACT_DIR}/caption_studio_area_setup_full.png`;
    await page.screenshot({ path: overviewImgPath, fullPage: false });
    console.log(`✅ Saved ${overviewImgPath}`);

    // ── 2. 9:16 Canvas Close-Up (Showing Non-Intrusive Badge & Unobstructed Text) ──
    const canvasViewport = page.locator('#composite-canvas-9-16-viewport');
    await canvasViewport.waitFor({ state: 'visible', timeout: 10000 });
    const canvasHormoziPath = `${ARTIFACT_DIR}/caption_canvas_hormozi_clean.png`;
    await canvasViewport.screenshot({ path: canvasHormoziPath });
    console.log(`✅ Saved ${canvasHormoziPath}`);

    // ── 3. Select MrBeast Dynamic Preset ──
    console.log('[Capture] Clicking MrBeast Dynamic card in CaptionPreviewSelector...');
    const beastCard = page.locator('div[role="radio"]').filter({ hasText: 'MrBeast Dynamic' }).first();
    if (await beastCard.count() > 0) {
      await beastCard.click();
      await page.waitForTimeout(1000);

      const canvasBeastPath = `${ARTIFACT_DIR}/caption_canvas_mrbeast_clean.png`;
      await canvasViewport.screenshot({ path: canvasBeastPath });
      console.log(`✅ Saved ${canvasBeastPath}`);
    }

    // ── 4. Select Cyber Neon Preset ──
    console.log('[Capture] Clicking Cyber Neon card in CaptionPreviewSelector...');
    const neonCard = page.locator('div[role="radio"]').filter({ hasText: 'Cyber Neon' }).first();
    if (await neonCard.count() > 0) {
      await neonCard.click();
      await page.waitForTimeout(1000);

      const canvasNeonPath = `${ARTIFACT_DIR}/caption_canvas_cyber_neon_clean.png`;
      await canvasViewport.screenshot({ path: canvasNeonPath });
      console.log(`✅ Saved ${canvasNeonPath}`);
    }

    // ── 5. Select Devin Modern Preset (Direct comparison to user's uploaded screenshot) ──
    console.log('[Capture] Clicking Devin Modern card in CaptionPreviewSelector...');
    const devinCard = page.locator('div[role="radio"]').filter({ hasText: 'Devin Modern' }).first();
    if (await devinCard.count() > 0) {
      await devinCard.click();
      await page.waitForTimeout(1000);

      const canvasDevinPath = `${ARTIFACT_DIR}/caption_canvas_devin_clean.png`;
      await canvasViewport.screenshot({ path: canvasDevinPath });
      console.log(`✅ Saved ${canvasDevinPath}`);
    }

    console.log('[Capture] ALL SCREENSHOTS SUCCESSFULLY PRODUCED!');
  } catch (err) {
    console.error('[Capture Error]', err);
    process.exit(1);
  } finally {
    await browser.close();
  }
}

run();
