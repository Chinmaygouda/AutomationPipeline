import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ARTIFACT_DIR = path.resolve(__dirname, '../audit_artifacts/publish_studio_e2e');

const APP_URL = process.env.APP_URL || 'http://localhost:3000/publish';

// Ensure artifact directory exists for screenshots & logs
if (!fs.existsSync(ARTIFACT_DIR)) {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
}

// -----------------------------------------------------------------------------
// Authoritative Mock Data Fixtures
// -----------------------------------------------------------------------------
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
    targets: [
      { destination_id: 'dest_yt_1', destination_channel_id: 'dest_yt_1' }
    ]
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
    targets: [
      { destination_id: 'dest_yt_1', destination_channel_id: 'dest_yt_1' }
    ]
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
  },
  {
    id: 'dest_yt_2',
    channel_id: 'UC_rhymee',
    channel_name: '@Rhymee',
    title: 'Rhymee Gaming',
    thumbnail: 'https://example.com/avatar_rhymee.jpg',
    subscribers: 8500,
    is_authorized: true,
    has_outro: true,
    outro_type: 'image',
    outro_duration: 5.0,
    outro_title: 'Image Outro · 5s',
    default_category: '20',
    default_audience: 'not_for_kids'
  },
  {
    id: 'dest_yt_3',
    channel_id: 'UC_playful',
    channel_name: '@PlayfulDesire',
    title: 'Playful Desire',
    thumbnail: 'https://example.com/avatar_playful.jpg',
    subscribers: 3100,
    is_authorized: false,
    has_outro: false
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
  },
  {
    id: 'ig_acc_102',
    ig_user_id: '1784140002',
    fb_page_id: '100200301',
    username: 'rhymee_reels',
    account_name: 'Rhymee Reels',
    profile_picture_url: 'https://example.com/ig_avatar2.jpg',
    is_active: true,
    is_test: true,
    created_at: '2026-11-02T00:00:00Z'
  }
];

const mockInstagramSEO = {
  caption_hook: 'Wait till the end to see the 200MPH escape! 💥',
  dominant_action: 'High-speed drift evasion',
  hashtags: [
    '#gaming', '#gtav', '#reelsviral',
    '#gta6', '#gtaonline', '#carstunts',
    '#driftclutch', '#escapeartist', '#ragdollfail'
  ],
  micro_cta: 'Send this to a friend who drives like this 😂',
  caption_body: 'Full speed down Del Perro Freeway with 5 stars.',
  full_caption: 'Wait till the end to see the 200MPH escape! 💥\n\nFull speed down Del Perro Freeway with 5 stars.\n\nSend this to a friend who drives like this 😂\n\n#gaming #gtav #reelsviral #gta6 #gtaonline #carstunts #driftclutch #escapeartist #ragdollfail',
  visual_mood: 'neon_cyber',
  is_ai_generated: true
};

const mockQueueItems = [
  {
    id: 'queue_yt_01',
    clip_id: 'clip_gta_01',
    title: "He's Been Dating Mandy All Along",
    destination_id: 'dest_yt_1',
    platform: 'youtube',
    publish_status: 'published',
    status: 'published',
    scheduled_time: null,
    published_at: '2026-11-22T19:45:00Z',
    youtube_url: 'https://youtube.com/shorts/mock_gta_1',
    thumbnail_path: '/thumbnails/clip_gta_01.jpg',
    time_ago: '15 minutes ago',
    targets: [
      {
        id: 'target_yt_01',
        destination_id: 'dest_yt_1',
        destination_name: '@GTAVibes',
        status: 'published'
      }
    ]
  },
  {
    id: 'queue_ig_02',
    clip_id: 'clip_action_02',
    title: 'Insane 200MPH Highway Drift Escape',
    destination_id: 'ig_acc_101',
    platform: 'instagram',
    publish_status: 'published',
    status: 'published',
    published_at: '2026-11-22T19:42:00Z',
    instagram_permalink: 'https://www.instagram.com/reel/mock_action_2/',
    thumbnail_path: '/thumbnails/clip_action_02.jpg',
    time_ago: '18 minutes ago',
    targets: []
  }
];

// Helper to configure network mocks on Playwright Page
async function configureNetworkMocks(page, capturedRequests) {
  await page.route(/.*\/api\/.*/, async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();

    // 1. Clips list
    if (url.includes('/api/clips') && !url.includes('/thumbnail') && !url.includes('/preview') && !url.includes('/metadata') && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockClips)
      });
    }

    // 2. Clip thumbnail (transparent 1x1 PNG)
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

    // 3. YouTube Destinations
    if (url.includes('/api/publish/destinations') && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockDestinations)
      });
    }

    // 4. YouTube Auth Status & Channel Info
    if (url.includes('/api/publish/auth/status') || url.includes('/api/publish/auth-status')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          channel_id: 'UC_gta_vibes',
          channel_title: 'GTA Vibes',
          channels: [
            { id: 'UC_gta_vibes', title: 'GTA Vibes', thumbnail: '', subscribers: 14200 }
          ]
        })
      });
    }

    if (url.includes('/api/publish/channel-info')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'UC_gta_vibes',
          title: 'GTA Vibes',
          thumbnail: 'https://example.com/avatar_gtavibes.jpg',
          subscribers: 14200
        })
      });
    }

    // 5. Publish Queue
    if (url.includes('/api/publish/queue') && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockQueueItems)
      });
    }

    // 6. Instagram Accounts
    if (url.includes('/api/instagram/accounts') && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockInstagramAccounts)
      });
    }

    // 7. Instagram Frame-Aware SEO Preview
    if (url.includes('/api/instagram/preview-seo/')) {
      let postData = null;
      try {
        postData = JSON.parse(req.postData() || '{}');
      } catch (e) {
        postData = req.postData();
      }
      capturedRequests.instagramSeo.push({ url, method, postData });

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockInstagramSEO)
      });
    }

    // 8. Instagram Publish Dispatch
    if (url.includes('/api/instagram/publish/')) {
      let postData = null;
      try {
        postData = JSON.parse(req.postData() || '{}');
      } catch (e) {
        postData = req.postData();
      }
      capturedRequests.instagramPublish.push({ url, method, postData });

      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'accepted',
          message: 'Reel publication queued successfully',
          post_id: 'ig_post_888',
          mock_container_id: 'mock_container_888',
          permalink: 'https://www.instagram.com/reel/mock_888/'
        })
      });
    }

    // 9. YouTube Publish Dispatch
    if (url.includes('/api/publish/publish-now')) {
      let postData = null;
      try {
        postData = JSON.parse(req.postData() || '{}');
      } catch (e) {
        postData = req.postData();
      }
      capturedRequests.youtubePublish.push({ url, method, postData });

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'queued',
          message: 'Video queued for publishing to YouTube Shorts',
          task_id: 'task_yt_999'
        })
      });
    }

    // 10. Destination preview info
    if (url.includes('/destinations/') && url.includes('/preview')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          composite_duration: 59.4,
          base_duration: 54.4,
          outro_duration: 5.0,
          combined_duration: 59.4,
          outro_type: 'video',
          outro_title: 'Video Outro · 5s',
          preview_url: '/api/publish/clips/clip_gta_01/destinations/dest_yt_1/preview_video'
        })
      });
    }

    // 11. Clip publish metadata
    if (url.includes('/api/publish/clips/') && url.includes('/metadata')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          clip_id: 'clip_gta_01',
          title: "He's Been Dating Mandy All Along",
          description: 'Full clip details',
          tags: 'gta,shorts,gaming',
          category: '20',
          privacy: 'public',
          made_for_kids: false
        })
      });
    }

    // 12. Health & Stats
    if (url.includes('/api/health')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'ok', database: 'connected', redis: 'connected' })
      });
    }

    if (url.includes('/api/stats')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total_videos: 10, total_clips: 5, published_clips: 3, active_channels: 2 })
      });
    }

    if (url.includes('/api/channels')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([])
      });
    }

    // Default fallback
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({})
    });
  });
}

// -----------------------------------------------------------------------------
// Test Suite: Multi-Platform Publish Studio E2E Verification
// -----------------------------------------------------------------------------
test('Multi-Platform Publish Studio E2E Verification Suite', async (suite) => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }
  });
  const page = await context.newPage();

  const consoleMessages = [];
  const pageErrors = [];

  page.on('console', (msg) => {
    consoleMessages.push({ type: msg.type(), text: msg.text() });
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.toString());
  });

  const capturedRequests = {
    youtubePublish: [],
    instagramPublish: [],
    instagramSeo: []
  };

  await configureNetworkMocks(page, capturedRequests);

  // Navigate to publish studio
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.publish-page-grid', { timeout: 15000 });
  await page.waitForTimeout(1000); // Allow initial React renders and clip hydration

  // =========================================================================
  // TIER 1: FEATURE COVERAGE
  // =========================================================================
  await suite.test('Tier 1.1: Responsive 3-Column Grid Layout Bounds (Widescreen minmax)', async () => {
    const gridLocator = page.locator('.publish-page-grid');
    await gridLocator.waitFor({ state: 'visible', timeout: 5000 });

    const gridBox = await gridLocator.boundingBox();
    assert.ok(gridBox, 'Grid container must have a valid bounding box');
    assert.ok(gridBox.width >= 1000, `Grid width should span widescreen viewport, got ${gridBox.width}px`);

    // Verify 3 distinct column children
    const columns = gridLocator.locator('> div');
    const colCount = await columns.count();
    assert.ok(colCount >= 3, `Expected at least 3 top-level column containers, got ${colCount}`);

    const leftBox = await columns.nth(0).boundingBox();
    const centerBox = await columns.nth(1).boundingBox();
    const rightBox = await columns.nth(2).boundingBox();

    assert.ok(leftBox && centerBox && rightBox, 'All 3 columns must have valid bounding boxes');

    // Verify horizontal alignment on widescreen: Left.x < Center.x < Right.x
    assert.ok(
      leftBox.x < centerBox.x && centerBox.x < rightBox.x,
      `Expected columns to be arranged side-by-side: left=${leftBox.x}, center=${centerBox.x}, right=${rightBox.x}`
    );

    // Verify column minmax bounds:
    // Left: minmax(320px, 380px)
    assert.ok(
      leftBox.width >= 280 && leftBox.width <= 420,
      `Left column width ${leftBox.width}px outside expected bounds (approx 320px - 380px)`
    );

    // Center: minmax(380px, 480px)
    assert.ok(
      centerBox.width >= 320 && centerBox.width <= 520,
      `Center column width ${centerBox.width}px outside expected bounds (approx 380px - 480px)`
    );

    // Right: minmax(340px, 1fr) -> fills remaining widescreen space
    assert.ok(
      rightBox.width >= 320,
      `Right column width ${rightBox.width}px should expand to >= 320px`
    );
  });

  await suite.test('Tier 1.2: Header Platform Switcher Toggle (YouTube Shorts vs Instagram Reels)', async () => {
    // Locate the header platform switcher buttons
    const ytToggle = page.locator('.platform-pill-btn:has-text("YouTube Shorts"), button:has-text("YouTube Shorts")').first();
    const igToggle = page.locator('.platform-pill-btn:has-text("Instagram Reels"), button:has-text("Instagram Reels")').first();

    const ytVisible = await ytToggle.isVisible().catch(() => false);
    const igVisible = await igToggle.isVisible().catch(() => false);

    assert.ok(ytVisible || igVisible, 'At least one platform switcher control must be visible');

    if (igVisible) {
      await igToggle.click();
      await page.waitForTimeout(300);
    }

    if (ytVisible) {
      await ytToggle.click();
      await page.waitForTimeout(300);
    }
  });

  await suite.test('Tier 1.3: YouTube Shorts Studio Elements in 3 Columns', async () => {
    // Switch to/ensure YouTube Shorts
    const ytToggle = page.locator('.platform-pill-btn:has-text("YouTube Shorts"), button:has-text("YouTube Shorts")').first();
    if (await ytToggle.isVisible().catch(() => false)) {
      await ytToggle.click();
      await page.waitForTimeout(200);
    }

    // Left Column: Selected Clip card & YouTube Destinations
    const clipCard = page.locator(':is(h3:has-text("Choose Clip"), h3:has-text("Selected Clip"), [data-testid="visual-clip-picker"])').first();
    assert.ok(await clipCard.isVisible(), 'Selected Clip card must be visible in Left Column');

    const destSection = page.getByText('YouTube Destinations').first();
    assert.ok(await destSection.isVisible(), 'YouTube Destinations section must be visible in Left Column');

    // Center Column: YouTube Shorts Mobile Phone Simulator
    const ytPhoneSimulator = page.locator('.yt-phone-frame, [data-testid="yt-phone-simulator"], .phone-frame').first();
    assert.ok(await ytPhoneSimulator.isVisible(), 'YouTube Shorts Mobile Phone Simulator chassis must be visible in Center Column');

    // Simulator title textarea
    const titleInput = page.locator('.yt-phone-frame textarea[placeholder*="Title" i], .yt-phone-frame input, [data-testid="yt-title-input"]').first();
    assert.ok(await titleInput.isVisible(), 'Title input/textarea must be visible inside YouTube simulator');

    // Simulator Upload Short CTA button
    const uploadBtn = page.locator('button:has-text("Upload Short"), button:has-text("Publish to YouTube"), button:has-text("Upload")').first();
    assert.ok(await uploadBtn.isVisible(), 'Upload Short CTA button must be visible');

    // Right Column: HD Video Player & Live Publishing Queue
    const queueHeader = page.locator('text=Publishing Queue').first();
    assert.ok(await queueHeader.isVisible(), 'Publishing Queue header must be visible in Right Column');
  });

  await suite.test('Tier 1.4: Instagram Reels Studio Elements & Vision SEO Controls', async () => {
    // Switch to Instagram Reels mode
    const igToggle = page.locator('.platform-pill-btn:has-text("Instagram Reels"), button:has-text("Instagram Reels")').first();
    assert.ok(await igToggle.isVisible(), 'Instagram Reels toggle button must be visible');
    await igToggle.click();
    await page.waitForTimeout(400);

    // Left Column: Instagram Account & Vision SEO
    const igAccount = page.getByText('Instagram Account').first();
    assert.ok(await igAccount.isVisible(), 'Instagram Account card must be visible in Left Column');

    const visionSeo = page.getByText('Frame-Aware Vision SEO').first();
    assert.ok(await visionSeo.isVisible(), 'Vision SEO Studio card must be visible in Left Column');

    // Vision SEO Controls: Mood selector & Curiosity Hook input
    const moodSelector = page.locator('select.vision-seo-mood-select').first();
    assert.ok(await moodSelector.isVisible(), 'Visual Mood selector must be present in Vision SEO card');

    const hookInput = page.locator('input[placeholder*="hook" i], input[maxLength="125"]').first();
    assert.ok(await hookInput.isVisible(), 'Curiosity Hook input must be visible in Vision SEO card');

    // Center Column: Instagram Reels Mobile Phone Simulator
    const igPhoneSimulator = page.locator('.ig-phone-frame').first();
    assert.ok(await igPhoneSimulator.isVisible(), 'Instagram Reels Mobile Simulator (.ig-phone-frame) must be visible in Center Column');

    // Action rail
    const actionRail = page.locator('.ig-reels-action-rail').first();
    assert.ok(await actionRail.isVisible(), 'Instagram action rail must be visible in Reels simulator');

    // CTA button
    const publishReelBtn = page.locator('button:has-text("Publish Reel to Instagram")').first();
    assert.ok(await publishReelBtn.isVisible(), 'Publish Reel to Instagram CTA button must be visible');
  });

  // =========================================================================
  // TIER 2: BOUNDARY & CORNER CASES
  // =========================================================================
  await suite.test('Tier 2.1: Curiosity Hook Character Limit Boundary (<125 chars above-the-fold cutoff)', async () => {
    // Ensure Instagram Reels is active
    const igToggle = page.locator('.platform-pill-btn:has-text("Instagram Reels"), button:has-text("Instagram Reels")').first();
    await igToggle.click();
    await page.waitForTimeout(200);

    // Locate Curiosity Hook input
    const hookField = page.locator('input[placeholder*="hook" i], input[maxLength="125"]').first();
    assert.ok(await hookField.isVisible(), 'Curiosity Hook input must be visible');

    // Input boundary string: 120 chars
    const boundaryText = 'A'.repeat(120);
    await hookField.fill(boundaryText);
    await page.waitForTimeout(200);

    const val = await hookField.inputValue();
    assert.strictEqual(val.length, 120, 'Hook input should hold exactly 120 characters');

    // Verify counter shows 120/125 chars
    const counter = page.locator('text="120/125 chars"').first();
    assert.ok(await counter.isVisible(), 'Character counter should display 120/125 chars');
  });

  await suite.test('Tier 2.2: 3-Tier Hashtag Chips Interactive 1-Click Toggling', async () => {
    // Look for hashtag chips
    const hashtagChips = page.locator('.hashtag-tier-chip');
    const chipCount = await hashtagChips.count();
    assert.ok(chipCount > 0, 'Hashtag chips should be rendered in Vision SEO');

    const firstChip = hashtagChips.first();
    const initialClass = (await firstChip.getAttribute('class')) || '';
    
    // Click chip to toggle state
    await firstChip.click();
    await page.waitForTimeout(200);
    const afterClickClass = (await firstChip.getAttribute('class')) || '';

    // Click again to toggle back
    await firstChip.click();
    await page.waitForTimeout(200);
    const restoredClass = (await firstChip.getAttribute('class')) || '';

    // Verify toggling logic worked
    assert.notStrictEqual(initialClass, afterClickClass, 'Hashtag chip 1-click toggle should update class');
    assert.strictEqual(initialClass, restoredClass, 'Hashtag chip toggle back should restore class');
  });

  await suite.test('Tier 2.3: Empty & Fallback State Handling', async () => {
    // Switch to YouTube Shorts
    const ytToggle = page.locator('.platform-pill-btn:has-text("YouTube Shorts"), button:has-text("YouTube Shorts")').first();
    await ytToggle.click();
    await page.waitForTimeout(200);

    // Title textarea
    const titleInput = page.locator('.yt-phone-frame textarea[placeholder*="Title" i]').first();
    if (await titleInput.isVisible().catch(() => false)) {
      await titleInput.fill('');
      await page.waitForTimeout(200);

      // Verify Upload button is disabled when title is empty
      const uploadBtn = page.locator('button:has-text("Upload Short")').first();
      const isDisabled = await uploadBtn.isDisabled().catch(() => false);
      assert.ok(isDisabled, 'Publish button should be disabled when title is empty');
    }
  });

  await suite.test('Tier 2.4: Long Title Text Wrapping in Phone Simulator Preview', async () => {
    const longTitle = 'Super Epic Unbelievable GTA V Highway Drift Around Five Police Cruisers Without Scratching The Paint!';
    const titleInput = page.locator('.yt-phone-frame textarea[placeholder*="Title" i]').first();
    
    if (await titleInput.isVisible().catch(() => false)) {
      await titleInput.fill(longTitle);
      await page.waitForTimeout(200);

      // Check phone frame container doesn't overflow
      const phoneFrame = page.locator('.yt-phone-frame').first();
      const box = await phoneFrame.boundingBox();
      assert.ok(box && box.width <= 500, `Phone chassis width should not expand past bounds, got ${box?.width}px`);
    }
  });

  // =========================================================================
  // TIER 3: CROSS-FEATURE INTERACTIONS
  // =========================================================================
  await suite.test('Tier 3.1: Platform State Preservation Across Toggle Switching', async () => {
    const customTitle = 'Preserved Title Cross Platform Test #999';
    const titleInput = page.locator('.yt-phone-frame textarea[placeholder*="Title" i]').first();
    assert.ok(await titleInput.isVisible(), 'Title textarea must be visible');
    await titleInput.fill(customTitle);

    // Switch to Instagram Reels
    const igToggle = page.locator('.platform-pill-btn:has-text("Instagram Reels")').first();
    await igToggle.click();
    await page.waitForTimeout(300);

    // Switch back to YouTube Shorts
    const ytToggle = page.locator('.platform-pill-btn:has-text("YouTube Shorts")').first();
    await ytToggle.click();
    await page.waitForTimeout(300);

    // Check title was preserved
    const currentTitle = await titleInput.inputValue();
    assert.strictEqual(
      currentTitle,
      customTitle,
      'Form title state must be preserved across platform toggle switches'
    );
  });

  await suite.test('Tier 3.2: Live Caption Syncing in Instagram Reels Simulator', async () => {
    // Switch to Instagram Reels
    const igToggle = page.locator('.platform-pill-btn:has-text("Instagram Reels")').first();
    await igToggle.click();
    await page.waitForTimeout(300);

    // Update curiosity hook input
    const hookInput = page.locator('input[placeholder*="hook" i]').first();
    assert.ok(await hookInput.isVisible(), 'Hook input must be visible');

    const liveHookText = 'Will they survive the 500ft fall?';
    await hookInput.fill(liveHookText);
    await page.waitForTimeout(300);

    // Verify simulator caption overlay reflects live hook
    const simCaption = page.locator('.ig-phone-frame').first();
    const simText = await simCaption.innerText();
    assert.ok(
      simText.includes('500ft fall'),
      `Expected simulator caption to reflect live hook, got text: ${simText.slice(0, 150)}`
    );
  });

  await suite.test('Tier 3.3: Visual Mood Selection Updates Configuration', async () => {
    const moodSelector = page.locator('select.vision-seo-mood-select').first();
    assert.ok(await moodSelector.isVisible(), 'Visual Mood selector must be visible');

    await moodSelector.selectOption('neon_cyber');
    await page.waitForTimeout(300);

    const selectedValue = await moodSelector.inputValue();
    assert.strictEqual(selectedValue, 'neon_cyber', 'Visual Mood selector should reflect selected mood value');
  });

  // =========================================================================
  // TIER 4: REAL-WORLD WORKFLOW SCENARIOS
  // =========================================================================
  await suite.test('Tier 4.1: Complete YouTube Shorts Mock Publish Flow', async () => {
    // Switch to YouTube Shorts
    const ytToggle = page.locator('.platform-pill-btn:has-text("YouTube Shorts")').first();
    await ytToggle.click();
    await page.waitForTimeout(300);

    // Ensure title is valid
    const titleInput = page.locator('.yt-phone-frame textarea[placeholder*="Title" i]').first();
    await titleInput.fill("He's Been Dating Mandy All Along 🥺");

    // Ensure at least one destination is checked
    const channelCheckbox = page.locator('input[type="checkbox"][value="dest_yt_1"]').first();
    if (await channelCheckbox.isVisible().catch(() => false) && !(await channelCheckbox.isChecked().catch(() => true))) {
      await channelCheckbox.check();
      await page.waitForTimeout(200);
    }

    // Click Upload Short button
    const uploadBtn = page.locator('button:has-text("Upload Short")').first();
    assert.ok(await uploadBtn.isVisible(), 'Upload Short button must be visible');
    assert.ok(!(await uploadBtn.isDisabled()), 'Upload Short button must be enabled');

    await uploadBtn.click();
    await page.waitForTimeout(1000);

    assert.ok(
      capturedRequests.youtubePublish.length > 0,
      'POST /api/publish/publish-now should be invoked during YouTube publish flow'
    );
  });

  await suite.test('Tier 4.2: Complete Instagram Reels Mock Publish Flow', async () => {
    // Switch to Instagram Reels
    const igToggle = page.locator('.platform-pill-btn:has-text("Instagram Reels")').first();
    await igToggle.click();
    await page.waitForTimeout(300);

    const publishReelBtn = page.locator('button:has-text("Publish Reel to Instagram")').first();
    assert.ok(await publishReelBtn.isVisible(), 'Publish Reel button must be visible');
    assert.ok(!(await publishReelBtn.isDisabled()), 'Publish Reel button must be enabled');

    await publishReelBtn.click();
    await page.waitForTimeout(1000);

    assert.ok(
      capturedRequests.instagramPublish.length > 0,
      'POST /api/instagram/publish/{clip_id} should be invoked during Instagram publish flow'
    );
  });

  await suite.test('Tier 4.3: Real-Time Publishing Queue Display & Multi-Platform Status', async () => {
    const queueCard = page.locator('text=Publishing Queue').first();
    await queueCard.waitFor({ state: 'visible', timeout: 5000 });

    const queueItems = page.locator('[data-testid^="publish-queue-item-"]');
    assert.ok((await queueItems.count()) > 0, 'Publishing queue should render items');

    // Verify published status pill
    const publishedBadge = page.locator('.badge-success:has-text("published"), [data-testid^="publish-queue-item-"] :has-text("published")').first();
    assert.ok(await publishedBadge.isVisible(), 'Queue item should show published status');
  });

  await suite.test('Audit Invariant: Zero Unhandled Browser Runtime Errors', async () => {
    const fatalErrors = pageErrors.filter(err => !err.includes('ResizeObserver') && !err.includes('favicon'));
    if (fatalErrors.length > 0) {
      const screenshotPath = path.join(ARTIFACT_DIR, 'runtime_error_state.png');
      await page.screenshot({ path: screenshotPath, fullPage: true });
    }
    assert.strictEqual(
      fatalErrors.length,
      0,
      `Detected unhandled page errors during execution: ${fatalErrors.join(' | ')}`
    );
  });

  // Cleanup
  await page.close();
  await context.close();
  await browser.close();
});
