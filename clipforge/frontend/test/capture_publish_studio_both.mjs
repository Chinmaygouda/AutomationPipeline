import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/7c127582-e3dd-4c74-a12c-f9e60cd51557';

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

const mockInstagramSEO = {
  caption_hook: 'Wait till the end to see the 200MPH escape! 💥',
  dominant_action: 'High-speed drift evasion',
  hashtags: ['#gaming', '#gtav', '#reelsviral', '#gta6', '#gtaonline', '#carstunts'],
  micro_cta: 'Send this to a friend who drives like this 😂',
  caption_body: 'Full speed down Del Perro Freeway with 5 stars.',
  full_caption: 'Wait till the end to see the 200MPH escape! 💥\n\nFull speed down Del Perro Freeway with 5 stars.\n\nSend this to a friend who drives like this 😂\n\n#gaming #gtav #reelsviral #gta6 #gtaonline #carstunts',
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
    targets: [{ id: 'target_yt_01', destination_id: 'dest_yt_1', destination_name: '@GTAVibes', status: 'published' }]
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

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 }
  });
  const page = await context.newPage();

  await page.route(/.*\/api\/.*/, async (route) => {
    const url = route.request().url();
    const method = route.request().method();

    if (url.includes('/api/clips') && !url.includes('/thumbnail') && !url.includes('/preview') && !url.includes('/metadata') && method === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockClips) });
    }
    if (url.includes('/api/publish/destinations')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockDestinations) });
    }
    if (url.includes('/api/instagram/accounts')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockInstagramAccounts) });
    }
    if (url.includes('/api/instagram/clips/') && url.includes('/seo-preview')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockInstagramSEO) });
    }
    if (url.includes('/api/publish/queue')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockQueueItems) });
    }
    if (url.includes('/api/publish/auth/status')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated: true }) });
    }
    if (url.includes('/api/publish/channel')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'UC_gta_vibes', title: 'GTA Vibes', thumbnail: '', subscribers: 14200 })
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
  });

  await page.goto('http://localhost:3000/publish?clip=clip_gta_01', { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(1000);

  // 1. YouTube Shorts View
  const ytPath = path.join(ARTIFACT_DIR, 'publish_studio_youtube_live.png');
  await page.screenshot({ path: ytPath, fullPage: false });
  console.log(`YouTube mode screenshot saved: ${ytPath}`);

  // 2. Switch to Instagram Reels Mode
  const igTab = page.locator('[data-testid="tab-platform-instagram"]');
  if (await igTab.count() > 0) {
    await igTab.click();
    await page.waitForTimeout(800);
  }

  const igPath = path.join(ARTIFACT_DIR, 'publish_studio_instagram_live.png');
  await page.screenshot({ path: igPath, fullPage: false });
  console.log(`Instagram mode screenshot saved: ${igPath}`);

  await browser.close();
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
