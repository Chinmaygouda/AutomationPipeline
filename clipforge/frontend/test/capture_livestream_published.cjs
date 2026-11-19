const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  
  await page.goto('http://localhost:3000/live-streaming', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  
  const screenshotPath = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f/livestream_pipeline_published_verified.png';
  await page.screenshot({ path: screenshotPath, fullPage: true });
  console.log('Saved screenshot successfully to:', screenshotPath);
  
  await browser.close();
})().catch(err => {
  console.error('Failed to capture screenshot:', err);
  process.exit(1);
});

