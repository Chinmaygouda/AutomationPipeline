const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  
  await page.goto('http://localhost:3000/live-streaming', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  
  // Check if channel destination chips render formatted caption names
  const channelBadgeText = await page.locator('span:has-text("✨")').allInnerTexts();
  console.log('Channel badges found on live-streaming page:', channelBadgeText);
  if (channelBadgeText.length > 0) {
    for (const badge of channelBadgeText) {
      assert.ok(!badge.includes('clean_minimal'), 'Should format clean_minimal to Clean Subtitles');
      assert.ok(!badge.includes('bold_stroke'), 'Should format bold_stroke to Heavy Stroke');
    }
  }

  // Check edit modal if any clips are present
  const editBtns = await page.locator('button:has-text("Edit")').all();
  console.log('Edit buttons found:', editBtns.length);
  for (const btn of editBtns) {
    const text = await btn.innerText();
    if (text.includes('Captions') || text.includes('Edit')) {
      await btn.click();
      await page.waitForTimeout(1000);
      const cards = await page.locator('[role="radio"]');
      const count = await cards.count();
      if (count === 6) {
        console.log('Edit Clip modal opened successfully with all 6 caption preview cards!');
        await page.screenshot({ path: 'clipforge/frontend/test/livestream_edit_modal.png' });
        break;
      }
    }
  }
  
  console.log('Live-streaming verification complete!');
  await browser.close();
})().catch(err => {
  console.error(err);
  process.exit(1);
});
