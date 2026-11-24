import { chromium } from 'playwright';

const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/c8f9176f-4948-42e0-908a-e59aadfd23e1';
const BASE_URL = 'http://localhost:3000/automation';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();

  // Mock health
  await page.route('**/api/health*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ok', database: 'ok', redis: 'ok' })
    });
  });

  // Mock channels
  await page.route('**/api/channels', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'ch_live_insaan',
          channel_name: 'Live Insaan',
          channel_url: 'https://youtube.com/@LiveInsaan',
          thumbnail_url: 'https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=128&h=128&fit=crop',
          status: 'active',
          is_active: true,
          auto_clip: true,
          auto_publish: false,
          category: 'gaming',
          checked_at_ist: 'Just now',
          destinations: [{ id: 'd1', name: 'Shorts Channel' }],
          processing_profile: {
            video_layout: 'split_screen',
            clips_count: 3,
            min_clip_duration: 15,
            max_clip_duration: 30,
            segmentation_strategy: 'hook_peak_fall',
            scoring_mode: 'ai'
          }
        }
      ])
    });
  });

  // Mock videos
  await page.route('**/api/channels/*/videos*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            id: 'vid_gameplay_01',
            title: 'VALORANT IMMORTAL RANKED HIGHLIGHTS - 1v5 CLUTCH ACE!',
            url: 'https://www.youtube.com/watch?v=vid_gameplay_01',
            thumbnail: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=640&h=360&fit=crop',
            duration: 1240,
            published_at: '3 hours ago',
            view_count: 85200,
            is_processed: false,
            is_generated_short: false
          },
          {
            id: 'vid_gameplay_02',
            title: 'INSANE SNIPER SHOTS ON BREEZE MAP',
            url: 'https://www.youtube.com/watch?v=vid_gameplay_02',
            thumbnail: 'https://images.unsplash.com/photo-1538481199705-c710c4e965fc?w=640&h=360&fit=crop',
            duration: 890,
            published_at: '5 hours ago',
            view_count: 62400,
            is_processed: false,
            is_generated_short: false
          },
          {
            id: 'short_gen_01',
            title: 'ClipForge Short: Best Headshot Moment',
            url: 'https://www.youtube.com/watch?v=short_gen_01',
            thumbnail: 'https://images.unsplash.com/photo-1511512578047-dfb367046420?w=640&h=360&fit=crop',
            duration: 25,
            published_at: '1 hour ago',
            view_count: 3400,
            is_processed: true,
            is_generated_short: true,
            parent_source_id: 'vid_gameplay_01',
            parent_source_title: 'VALORANT IMMORTAL RANKED HIGHLIGHTS'
          }
        ],
        total: 3,
        page: 1,
        total_pages: 1
      })
    });
  });

  // Mock history & decisions
  await page.route('**/api/channels/*/history*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
  await page.route('**/api/channels/pending-decisions', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  // Click on Live Insaan to select it
  const liveInsaanCard = page.locator('text=Live Insaan').first();
  if (await liveInsaanCard.isVisible()) {
    await liveInsaanCard.click();
    await page.waitForTimeout(1000);
  }

  // Scroll down slightly so both the Historical Video Processing banner and the medium video thumbnails are in view
  await page.evaluate(() => window.scrollBy(0, 380));
  await page.waitForTimeout(400);

  // Screenshot 1: Compact layout showing channel view with reduced Historical Video Processing banner and medium video thumbnails/cards
  await page.screenshot({
    path: `${ARTIFACT_DIR}/automation_compact_layout.png`,
    fullPage: false
  });
  console.log('Saved screenshot 1: automation_compact_layout.png');

  await browser.close();
}

run().catch(console.error);
