const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  
  await page.goto('http://localhost:3000/youtube-channels', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  
  const settingsBtn = await page.locator('button:has-text("Publishing Settings"), button:has-text("⚙️ Settings"), button:has-text("Settings")').first();
  await settingsBtn.click();
  await page.waitForTimeout(1000);
  
  // Find all cards in CaptionPreviewSelector
  const cards = await page.locator('[role="radio"]');
  const count = await cards.count();
  console.log(`Found ${count} caption preset cards`);
  assert.equal(count, 6, 'Must render exactly 6 preset cards');
  
  // Test keyboard navigation
  console.log('Testing keyboard arrow navigation...');
  await cards.nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  let arrowSelected = await cards.nth(1).getAttribute('aria-checked');
  console.log('ArrowRight selected preset 1 (MrBeast):', arrowSelected);
  assert.equal(arrowSelected, 'true', 'ArrowRight must select next preset');

  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(300);
  let arrowLeftSelected = await cards.nth(0).getAttribute('aria-checked');
  console.log('ArrowLeft selected preset 0 (Hormozi):', arrowLeftSelected);
  assert.equal(arrowLeftSelected, 'true', 'ArrowLeft must select previous preset');

  // Test clicking MrBeast card (index 1)
  console.log('Clicking MrBeast card...');
  await cards.nth(1).click();
  await page.waitForTimeout(300);
  
  let isBeastChecked = await cards.nth(1).getAttribute('aria-checked');
  console.log('MrBeast card aria-checked:', isBeastChecked);
  assert.equal(isBeastChecked, 'true', 'MrBeast card must be selected');
  
  // Test clicking Clean Subtitles card (index 5)
  console.log('Clicking Clean Subtitles card...');
  await cards.nth(5).click();
  await page.waitForTimeout(300);
  
  let isCleanChecked = await cards.nth(5).getAttribute('aria-checked');
  console.log('Clean Subtitles card aria-checked:', isCleanChecked);
  assert.equal(isCleanChecked, 'true', 'Clean Subtitles card must be selected');
  
  // Click save
  const saveBtn = await page.locator('button[type="submit"]:has-text("Save Preferences")');
  console.log('Clicking Save Preferences...');
  await saveBtn.click();
  await page.waitForTimeout(1500);
  
  // Re-open settings to verify persistence from server
  await settingsBtn.click();
  await page.waitForTimeout(1000);
  const reloadedCards = await page.locator('[role="radio"]');
  const reloadedCleanChecked = await reloadedCards.nth(5).getAttribute('aria-checked');
  console.log('Reloaded Clean Subtitles checked:', reloadedCleanChecked);
  assert.equal(reloadedCleanChecked, 'true', 'Clean Subtitles selection must persist from backend');
  
  // Restore back to hormozi
  await reloadedCards.nth(0).click();
  await saveBtn.click();
  await page.waitForTimeout(1000);
  
  console.log('All interactive browser assertions passed!');
  await browser.close();
})().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
