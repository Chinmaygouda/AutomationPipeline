import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Primary target directory specified by coordinator
const COORDINATOR_ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/7c127582-e3dd-4c74-a12c-f9e60cd51557';
// Secondary local artifact directory for verifier agent
const LOCAL_ARTIFACT_DIR = path.resolve(__dirname, '../audit_artifacts/publish_studio_e2e');

for (const dir of [COORDINATOR_ARTIFACT_DIR, LOCAL_ARTIFACT_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const APP_URL = process.env.APP_URL || 'http://localhost:3000/publish';

// Authoritative Mock Clips (clip_action_02 has score 9.4, clip_gta_01 has score 7.8)
const mockClips = [
  {
    id: 'clip_gta_01',
    title: "He's Been Dating Mandy All Along 🥺",
    source_title: 'GTA V Roleplay Episode 42',
    duration: 59.4,
    start_time: 0.0,
    end_time: 59.4,
    score: 7.8,
    publish_destination_id: 'dest_yt_1',
    thumbnail_path: '/thumbnails/clip_gta_01.jpg',
    video_path: '/videos/clip_gta_01.mp4',
    created_at: '2026-11-20T10:00:00Z',
    targets: [{ destination_id: 'dest_yt_1', destination_channel_id: 'dest_yt_1' }]
  },
  {
    id: 'clip_action_02',
    title: 'Insane 200MPH Highway Drift Escape',
    source_title: 'Grand Theft Auto VI World Premiere',
    duration: 28.4,
    start_time: 0.0,
    end_time: 28.4,
    score: 9.4,
    publish_destination_id: 'dest_yt_1',
    thumbnail_path: '/thumbnails/clip_action_02.jpg',
    video_path: '/videos/clip_action_02.mp4',
    created_at: '2026-11-21T12:00:00Z',
    targets: [{ destination_id: 'dest_yt_1', destination_channel_id: 'dest_yt_1' }]
  }
];

const mockDestinations = [
  {
    id: 'dest_yt_1',
    channel_id: 'UC_gta_vibes',
    channel_name: '@GTAVibes',
    title: 'GTA Vibes',
    thumbnail: 'https://example.com/avatar_gtavibes.jpg',
    subscribers: 14200,
    is_authorized: true,
    has_outro: true,
    outro_type: 'video',
    outro_duration: 5.0,
    outro_title: 'Video Outro · 5s',
    default_category: '20',
    default_audience: 'not_for_kids'
  }
];

const mockInstagramAccounts = [
  {
    id: 'ig_acc_101',
    ig_user_id: '1784140001',
    fb_page_id: '100200300',
    username: 'gtavibes_official',
    account_name: 'GTA Vibes Official',
    profile_picture_url: 'https://example.com/ig_avatar.jpg',
    is_active: true,
    is_test: true,
    created_at: '2026-11-01T00:00:00Z'
  }
];

const mockSeoPerClip = {
  clip_gta_01: {
    caption_hook: "He's Been Dating Mandy All Along?! 🥺💔",
    dominant_action: 'Dramatic confrontation at Mirror Park',
    hashtags: ['#gtarp', '#mandy', '#gta5roleplay', '#heartbreak', '#drama'],
    micro_cta: 'Share this with someone who follows GTA lore 😭',
    caption_body: 'The biggest plot twist in GTA RP history caught live on stream.',
    full_caption: "He's Been Dating Mandy All Along?! 🥺💔\n\nThe biggest plot twist in GTA RP history caught live on stream.\n\nShare this with someone who follows GTA lore 😭\n\n#gaming #gtav #reels #gta6 #gtarp #mandy #gta5roleplay #heartbreak #drama",
    visual_mood: 'fire_explosion',
    is_ai_generated: true
  },
  clip_action_02: {
    caption_hook: '200MPH Highway Drift Escape with 5 Stars! 💥🚔',
    dominant_action: 'High-speed drift evasion',
    hashtags: ['#highwaydrift', '#policeescape', '#stuntgod', '#speedclutch'],
    micro_cta: 'Send this to someone who crashes at 50MPH 😂',
    caption_body: 'Narrowly weaving between oncoming semi-trucks on the highway.',
    full_caption: '200MPH Highway Drift Escape with 5 Stars! 💥🚔\n\nNarrowly weaving between oncoming semi-trucks on the highway.\n\nSend this to someone who crashes at 50MPH 😂\n\n#gaming #gtav #reels #gta6 #highwaydrift #policeescape #stuntgod #speedclutch',
    visual_mood: 'neon_cyber',
    is_ai_generated: true
  }
};

const mockQueueItems = [
  {
    id: 'queue_ig_01',
    clip_id: 'clip_gta_01',
    title: "He's Been Dating Mandy All Along",
    destination_id: 'ig_acc_101',
    platform: 'instagram',
    publish_status: 'published',
    status: 'published',
    published_at: '2026-11-23T10:00:00Z',
    instagram_permalink: 'https://www.instagram.com/reel/mock_gta_1/',
    thumbnail_path: '/thumbnails/clip_gta_01.jpg',
    time_ago: '10 minutes ago',
    targets: []
  }
];

async function setupMocks(page, options = { delaySeoMs: 0 }) {
  await page.route(/.*\/api\/.*/, async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();

    // Clips list
    if (url.includes('/api/clips') && !url.includes('/thumbnail') && !url.includes('/preview') && !url.includes('/metadata') && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockClips)
      });
    }

    // Clip thumbnail
    if (url.includes('/api/clips/') && url.includes('/thumbnail')) {
      const pngBuffer = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      );
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: pngBuffer
      });
    }

    // Destinations
    if (url.includes('/api/publish/destinations')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockDestinations)
      });
    }

    // Auth status
    if (url.includes('/api/publish/auth/status') || url.includes('/api/publish/auth-status')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          channel_id: 'UC_gta_vibes',
          channel_title: 'GTA Vibes',
          channels: [{ id: 'UC_gta_vibes', title: 'GTA Vibes', thumbnail: '', subscribers: 14200 }]
        })
      });
    }

    // Publishing queue
    if (url.includes('/api/publish/queue')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockQueueItems)
      });
    }

    // Instagram Accounts
    if (url.includes('/api/instagram/accounts')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockInstagramAccounts)
      });
    }

    // Instagram Preview SEO
    if (url.includes('/api/instagram/preview-seo/')) {
      const match = url.match(/\/preview-seo\/([^/?]+)/);
      const clipId = match ? match[1] : 'clip_action_02';
      const seoData = mockSeoPerClip[clipId] || mockSeoPerClip.clip_action_02;

      if (options.delaySeoMs > 0) {
        await new Promise((r) => setTimeout(r, options.delaySeoMs));
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(seoData)
      });
    }

    // Metadata
    if (url.includes('/api/publish/clips/') && url.includes('/metadata')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          clip_id: 'clip_action_02',
          title: 'Insane 200MPH Highway Drift Escape',
          description: 'Full clip details',
          tags: 'gta,shorts,gaming',
          category: '20',
          privacy: 'public',
          made_for_kids: false
        })
      });
    }

    // Health
    if (url.includes('/api/health')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'ok' })
      });
    }

    // Fallback
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({})
    });
  });
}

test('Instagram Reels 3-Column Studio & AI Vision Preprocessing E2E Suite', async (suite) => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }
  });
  const page = await context.newPage();

  // 1. Configure network with delayed SEO to observe Preprocessing Telemetry
  let seoDelayMs = 1200;
  await setupMocks(page, { delaySeoMs: seoDelayMs });

  await suite.test('Step 1: Switch to Instagram Reels Mode and verify Preprocessing Telemetry card', async () => {
    await page.goto(APP_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="tab-platform-instagram"]', { timeout: 10000 });

    // Switch to Instagram Platform
    await page.click('[data-testid="tab-platform-instagram"]');

    // While preview is fetching, the Preprocessing Card must be visible in Column 3
    const preprocessingCard = page.locator('[data-testid="vision-seo-preprocessing"]');
    await preprocessingCard.waitFor({ state: 'visible', timeout: 5000 });

    const cardText = await preprocessingCard.innerText();
    assert.match(cardText, /AI Vision Preprocessing/i, 'Must display AI Vision Preprocessing title');
    assert.match(cardText, /ANALYZING/i, 'Must display ANALYZING status badge');
    assert.match(cardText, /Extracting 9:16 Video Keyframes/i, 'Must show keyframe extraction step');

    // Capture screenshot of live Preprocessing Telemetry state
    const telemetryScreenshotPathCoordinator = path.join(COORDINATOR_ARTIFACT_DIR, 'instagram_reels_preprocessing_telemetry.png');
    const telemetryScreenshotPathLocal = path.join(LOCAL_ARTIFACT_DIR, 'instagram_reels_preprocessing_telemetry.png');
    await page.screenshot({ path: telemetryScreenshotPathCoordinator, fullPage: true });
    await page.screenshot({ path: telemetryScreenshotPathLocal, fullPage: true });
    console.log(`Saved preprocessing telemetry screenshot: ${telemetryScreenshotPathCoordinator}`);
  });

  await suite.test('Step 2: Verify 3-Column Layout Bounds (Column 3 is strictly to the right of Phone Simulator)', async () => {
    // Wait for SEO to finish loading
    const seoStudioCard = page.locator('[data-testid="vision-seo-card"]');
    await seoStudioCard.waitFor({ state: 'visible', timeout: 10000 });

    // Get Column elements
    const col1 = page.locator('[data-testid="visual-clip-picker"]');
    const col2 = page.locator('[data-testid="ig-phone-simulator"]');
    const col3 = page.locator('[data-testid="vision-seo-card"]');

    await Promise.all([
      col1.waitFor({ state: 'visible' }),
      col2.waitFor({ state: 'visible' }),
      col3.waitFor({ state: 'visible' })
    ]);

    const box1 = await col1.boundingBox();
    const box2 = await col2.boundingBox();
    const box3 = await col3.boundingBox();

    assert.ok(box1, 'Column 1 bounding box exists');
    assert.ok(box2, 'Column 2 bounding box exists');
    assert.ok(box3, 'Column 3 bounding box exists');

    console.log(`Column coordinates -> Col1 X:${box1.x.toFixed(1)}, Col2 (Phone) X:${box2.x.toFixed(1)}, Col3 (SEO) X:${box3.x.toFixed(1)}`);

    // Verify Column 1 is left of Column 2
    assert.ok(box1.x < box2.x, `Column 1 (${box1.x}) must be to the left of Phone Simulator (${box2.x})`);
    // Verify Column 3 is strictly to the right of Column 2 (Phone Simulator)
    assert.ok(box3.x > box2.x, `Column 3 (${box3.x}) must be to the right of Phone Simulator (${box2.x})`);
    assert.ok(box3.x >= (box2.x + box2.width * 0.7), `Column 3 must begin to the right of the phone body`);

    // In Column 1, verify ONLY Clip Picker and Connected Instagram Account are present
    const leftColAccountCard = page.locator('text=Connected Instagram Account');
    await leftColAccountCard.waitFor({ state: 'visible' });
    const igUsername = page.locator('text=@gtavibes_official');
    await igUsername.first().waitFor({ state: 'visible' });
  });

  await suite.test('Step 3: Verify Initial Active Clip (clip_action_02) SEO Data (Curiosity Hook, Hashtags, Phone Simulator Caption)', async () => {
    // Verify Curiosity Hook input
    const hookInput = page.locator('[data-testid="ig-hook-input"]');
    const hookVal = await hookInput.inputValue();
    assert.equal(hookVal, '200MPH Highway Drift Escape with 5 Stars! 💥🚔', 'Initial active clip curiosity hook must match clip_action_02');

    // Verify Tier hashtags
    const tagChip1 = page.locator('[data-testid="hashtag-chip-highwaydrift"]');
    await tagChip1.waitFor({ state: 'visible' });
    const tagChip2 = page.locator('[data-testid="hashtag-chip-policeescape"]');
    await tagChip2.waitFor({ state: 'visible' });

    // Verify Phone Simulator caption in Column 2 displays curiosity hook
    const phoneSim = page.locator('[data-testid="ig-phone-simulator"]');
    const phoneSimText = await phoneSim.innerText();
    assert.match(phoneSimText, /200MPH Highway Drift Escape with 5 Stars\! 💥🚔/, 'Phone simulator caption must display curiosity hook');

    // Verify Glowing Publish Reel Button exists in Column 3
    const publishButton = page.locator('button:has-text("Publish Reel to Instagram")');
    await publishButton.waitFor({ state: 'visible' });

    // Capture screenshot of Initial Studio state (Clip 2)
    const clip2ScreenshotPathCoordinator = path.join(COORDINATOR_ARTIFACT_DIR, 'instagram_reels_3column_studio_clip2.png');
    const clip2ScreenshotPathLocal = path.join(LOCAL_ARTIFACT_DIR, 'instagram_reels_3column_studio_clip2.png');
    await page.screenshot({ path: clip2ScreenshotPathCoordinator, fullPage: true });
    await page.screenshot({ path: clip2ScreenshotPathLocal, fullPage: true });
    console.log(`Saved Clip 2 studio screenshot: ${clip2ScreenshotPathCoordinator}`);
  });

  await suite.test('Step 4: Select Alternate Clip (clip_gta_01) and verify dynamic refresh of Telemetry, Curiosity Hook, Hashtags, and Caption', async () => {
    // Click Clip 1 (clip_gta_01) in VisualClipPicker
    const clip1Option = page.locator('[data-testid="clip-picker-option-clip_gta_01"]');
    await clip1Option.waitFor({ state: 'visible' });
    await clip1Option.click();

    // Verify dynamic update of curiosity hook for clip_gta_01
    const hookInput = page.locator('[data-testid="ig-hook-input"]');
    await page.waitForFunction(
      (expected) => {
        const input = document.querySelector('[data-testid="ig-hook-input"]');
        return input && input.value === expected;
      },
      "He's Been Dating Mandy All Along?! 🥺💔",
      { timeout: 8000 }
    );

    const updatedHook = await hookInput.inputValue();
    assert.equal(updatedHook, "He's Been Dating Mandy All Along?! 🥺💔", 'Clip 1 curiosity hook must be updated');

    // Verify Clip 1 specific hashtags
    const gtarpTag = page.locator('[data-testid="hashtag-chip-gtarp"]');
    await gtarpTag.waitFor({ state: 'visible' });
    const mandyTag = page.locator('[data-testid="hashtag-chip-mandy"]');
    await mandyTag.waitFor({ state: 'visible' });

    // Verify Phone Simulator caption in Column 2 updated to Clip 1
    const phoneSim = page.locator('[data-testid="ig-phone-simulator"]');
    await page.waitForFunction(
      (expected) => {
        const sim = document.querySelector('[data-testid="ig-phone-simulator"]');
        return sim && sim.textContent.includes(expected);
      },
      "He's Been Dating Mandy All Along?! 🥺💔",
      { timeout: 5000 }
    );

    const updatedPhoneSimText = await phoneSim.innerText();
    assert.match(updatedPhoneSimText, /He's Been Dating Mandy All Along\?\! 🥺💔/, 'Phone simulator caption must reflect Clip 1 curiosity hook');

    // Verify Full Caption textarea updated
    const captionInput = page.locator('[data-testid="ig-caption-input"]');
    const captionVal = await captionInput.inputValue();
    assert.match(captionVal, /He's Been Dating Mandy All Along/, 'Full caption must contain Clip 1 hook');
    assert.match(captionVal, /#gtarp/, 'Full caption must contain Clip 1 hashtags');

    // Capture screenshot of Alternate Clip (Clip 1) Studio state
    const clip1ScreenshotPathCoordinator = path.join(COORDINATOR_ARTIFACT_DIR, 'instagram_reels_3column_studio_clip1.png');
    const clip1ScreenshotPathLocal = path.join(LOCAL_ARTIFACT_DIR, 'instagram_reels_3column_studio_clip1.png');
    await page.screenshot({ path: clip1ScreenshotPathCoordinator, fullPage: true });
    await page.screenshot({ path: clip1ScreenshotPathLocal, fullPage: true });
    console.log(`Saved Clip 1 studio screenshot: ${clip1ScreenshotPathCoordinator}`);
  });

  await suite.test('Step 5: Verify Interactive Hashtag 1-Click Toggling and Caption Syncing', async () => {
    const mandyTag = page.locator('[data-testid="hashtag-chip-mandy"]');
    const captionInput = page.locator('[data-testid="ig-caption-input"]');

    // Initially active
    let captionText = await captionInput.inputValue();
    assert.ok(captionText.includes('#mandy'), 'Hashtag must be in caption initially');

    // Click to toggle off
    await mandyTag.click();
    captionText = await captionInput.inputValue();
    assert.ok(!captionText.includes('#mandy'), 'Hashtag must be removed from caption when toggled off');

    // Click to toggle on
    await mandyTag.click();
    captionText = await captionInput.inputValue();
    assert.ok(captionText.includes('#mandy'), 'Hashtag must be re-added to caption when toggled on');
  });

  await context.close();
  await browser.close();
});
