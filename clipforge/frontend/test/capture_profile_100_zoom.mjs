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

  // Navigate to gaming
  await page.goto('http://localhost:3000/gaming', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // Click quick suggestion @Simpzyy button
  const simpzyyBtn = page.getByRole('button', { name: '@Simpzyy' });
  if (await simpzyyBtn.isVisible()) {
    console.log('Clicking @Simpzyy button...');
    await simpzyyBtn.click();
    await page.waitForTimeout(500);

    // Click Load Video
    const loadBtn = page.getByRole('button', { name: /Load Video/i });
    if (await loadBtn.isVisible()) {
      console.log('Clicking Load Video...');
      await loadBtn.click();
      await page.waitForTimeout(5000); // Wait for profile and catalog to load
    }
  }

  // Capture viewport at 100% zoom
  await page.screenshot({
    path: path.join(artifactDir, 'verified_100_gaming_profile_viewport.png'),
    fullPage: false,
  });
  console.log('Captured verified_100_gaming_profile_viewport.png');

  // Scroll down slightly to show catalog thumbnails
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(800);
  await page.screenshot({
    path: path.join(artifactDir, 'verified_100_gaming_profile_scrolled.png'),
    fullPage: false,
  });
  console.log('Captured verified_100_gaming_profile_scrolled.png');

  await browser.close();
  console.log('Done');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
