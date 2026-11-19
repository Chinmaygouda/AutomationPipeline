const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
  
  await page.goto('http://localhost:3000/youtube-channels', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  
  const settingsBtn = await page.locator('button:has-text("Publishing Settings"), button:has-text("⚙️ Settings"), button:has-text("Settings")').first();
  await settingsBtn.click();
  await page.waitForTimeout(1000);
  
  const modalBox = await page.locator('div[role="dialog"] > div').first();
  const screenshotPath = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f/caption_preview_selector_verified.png';
  
  await modalBox.screenshot({ path: screenshotPath });
  console.log('Saved screenshot successfully to:', screenshotPath);
  
  await browser.close();
})().catch(err => {
  console.error('Failed to take screenshot:', err);
  process.exit(1);
});
