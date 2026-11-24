import { chromium } from 'playwright';
import path from 'node:path';

const artifactDir = 'C:\\Users\\Chinmaygouda\\.gemini\\antigravity\\brain\\e57be485-0b37-45b3-9624-f5c62f6f0e2f';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1, // Standard 100% zoom
  });
  const page = await context.newPage();

  console.log('1. Navigating to /gaming landing...');
  await page.goto('http://localhost:3000/gaming', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(2000);

  // If in profile view, click "Back to Studio" to capture landing first
  const backBtn = await page.$('#back-to-studio-btn');
  if (backBtn && await backBtn.isVisible()) {
    await backBtn.click();
    await page.waitForTimeout(1000);
  }

  await page.screenshot({
    path: path.join(artifactDir, 'compact_100_gaming_landing.png'),
    fullPage: false,
  });
  console.log('Captured compact_100_gaming_landing.png');

  console.log('2. Opening Simpzyy profile view...');
  // Click on the profile in the left rail
  const profileItem = await page.$('#gaming-profiles-rail [style*="cursor: pointer"]');
  if (profileItem) {
    await profileItem.click();
    await page.waitForTimeout(2000);
  } else {
    // Alternatively look for Simpzyy text
    const simpzyy = await page.getByText('Simpzyy').first();
    if (simpzyy) {
      await simpzyy.click();
      await page.waitForTimeout(2000);
    }
  }

  await page.screenshot({
    path: path.join(artifactDir, 'compact_100_gaming_profile.png'),
    fullPage: false,
  });
  console.log('Captured compact_100_gaming_profile.png');

  console.log('3. Navigating to / (Dashboard)...');
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({
    path: path.join(artifactDir, 'compact_100_dashboard.png'),
    fullPage: false,
  });
  console.log('Captured compact_100_dashboard.png');

  console.log('4. Navigating to /automation...');
  await page.goto('http://localhost:3000/automation', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({
    path: path.join(artifactDir, 'compact_100_automation.png'),
    fullPage: false,
  });
  console.log('Captured compact_100_automation.png');

  await browser.close();
  console.log('Verification completed successfully!');
}

run().catch((err) => {
  console.error('Playwright verification failed:', err);
  process.exit(1);
});

