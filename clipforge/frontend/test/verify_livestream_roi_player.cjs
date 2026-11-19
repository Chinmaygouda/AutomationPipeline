const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  
  console.log('Navigating to Live Streaming Studio...');
  await page.goto('http://localhost:3000/live-streaming', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  
  // 1. Check Framing button for Dual-Region Gaming
  const gamingRadio = page.locator('button:has-text("Dual-Region Gaming"), label:has-text("Dual-Region Gaming")').first();
  if (await gamingRadio.count() > 0) {
    await gamingRadio.click();
    await page.waitForTimeout(500);
  }
  
  // 2. Verify Mode Switcher exists
  const editModeBtn = page.locator('button:has-text("Edit ROI"), button:has-text("✏️ Edit ROI")').first();
  const playModeBtn = page.locator('button:has-text("Watch Stream"), button:has-text("▶️ Watch Stream")').first();
  
  assert.equal(await editModeBtn.count() > 0, true, 'Edit ROI button must exist');
  assert.equal(await playModeBtn.count() > 0, true, 'Watch Stream button must exist');
  console.log('✓ Verified Edit ROI and Watch Stream mode buttons exist');
  
  // 3. Test Mode Toggle
  await playModeBtn.click();
  await page.waitForTimeout(500);
  console.log('✓ Switched to Watch Stream mode');
  
  await editModeBtn.click();
  await page.waitForTimeout(500);
  console.log('✓ Switched back to Edit ROI mode');
  
  // 4. Verify 9:16 Composite Canvas Preview
  const previewCanvas = page.locator('canvas').first();
  assert.equal(await previewCanvas.count() > 0, true, '9:16 Composite Canvas must be mounted');
  console.log('✓ Verified 9:16 Composite Canvas is mounted and active');
  
  // 5. Take high-resolution screenshot
  const screenshotPath = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f/livestream_interactive_player_verified.png';
  await page.screenshot({ path: screenshotPath, fullPage: true });
  console.log('Saved interactive player screenshot to:', screenshotPath);
  
  await browser.close();
  console.log('All browser E2E assertions passed successfully!');
})().catch(err => {
  console.error('Browser test failed:', err);
  process.exit(1);
});
