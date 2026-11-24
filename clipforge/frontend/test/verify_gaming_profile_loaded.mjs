import { chromium } from 'playwright';
import path from 'node:path';

const artifactDir = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1, // 100% zoom
  });
  const page = await context.newPage();

  // Navigate to blank to initialize localStorage
  await page.goto('http://localhost:3000/');
  await page.evaluate(() => {
    const mockProfile = {
      id: 'simpzyy-profile-1',
      name: 'Simpzyy',
      sourceType: 'url',
      url: 'https://www.youtube.com/@Simpzyy',
      avatarUrl: 'https://yt3.googleusercontent.com/ytc/AIdro_kX4...=s176-c-k-c0x00ffffff-no-rj',
      totalClipsCount: 0,
      status: 'ready',
      currentStep: 'Scoring complete',
      gameplayRoi: { x: 0, y: 0, width: 1, height: 1 },
      facecamRoi: { x: 0.7, y: 0.05, width: 0.25, height: 0.25 },
      facecamPlacement: 'circle',
      facecamOutputRect: { x: 0.05, y: 0.05, width: 0.4, height: 0.225 },
      settings: {
        targetClipsCount: null,
        targetDuration: 'auto',
        generationStrategy: 'hook_intro',
        facecamShape: 'circle',
      },
    };
    localStorage.setItem('cf_gaming_profiles_v1', JSON.stringify([mockProfile]));
  });

  // Now navigate to /gaming
  await page.goto('http://localhost:3000/gaming', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);

  // Capture viewport at 100% zoom
  await page.screenshot({
    path: path.join(artifactDir, 'verified_compact_100_gaming_profile_viewport.png'),
    fullPage: false,
  });
  console.log('Saved verified_compact_100_gaming_profile_viewport.png');

  // Scroll down slightly
  await page.mouse.wheel(0, 320);
  await page.waitForTimeout(500);
  await page.screenshot({
    path: path.join(artifactDir, 'verified_compact_100_gaming_profile_scrolled.png'),
    fullPage: false,
  });
  console.log('Saved verified_compact_100_gaming_profile_scrolled.png');

  await browser.close();
  console.log('Done');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
