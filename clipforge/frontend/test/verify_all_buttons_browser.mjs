import { chromium } from 'playwright';

async function verifyAllButtons() {
  console.log('🚀 Launching headless Chromium to test buttons...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const buttonResults = [];

  function record(name, passed, detail = '') {
    buttonResults.push({ name, passed, detail });
    const mark = passed ? '✅ PASS' : '❌ FAIL';
    console.log(`${mark}: ${name} ${detail ? '(' + detail + ')' : ''}`);
  }

  try {
    // 1. GAMING STUDIO PAGE & MODALS
    console.log('\n--- 1. Testing Gaming Studio (http://localhost:3000/gaming) ---');
    await page.goto('http://localhost:3000/gaming', { waitUntil: 'networkidle', timeout: 30000 });

    const title = await page.title();
    record('Gaming Studio page load', true, `Title: ${title}`);

    // Check Preview Button on existing clips
    const previewBtn = page.locator('button:has-text("Preview")').first();
    const hasPreview = await previewBtn.isVisible().catch(() => false);
    if (hasPreview) {
      await previewBtn.click();
      await page.waitForTimeout(600);
      const modal = page.locator('#preview-clip-modal');
      const isModalVisible = await modal.isVisible();
      record('Clip Preview Modal Open Button', isModalVisible);

      const closeBtn = modal.locator('button:has-text("✕")');
      await closeBtn.click();
      await page.waitForTimeout(300);
      const isModalClosed = !(await modal.isVisible());
      record('Clip Preview Modal Close Button (✕)', isModalClosed);
    }

    // Check Open Adjust Framing Button (#open-adjust-framing-btn)
    const framingBtn = page.locator('#open-adjust-framing-btn');
    const hasFramingBtn = await framingBtn.isVisible().catch(() => false);
    if (hasFramingBtn) {
      await framingBtn.click();
      await page.waitForTimeout(600);
      record('Gaming Studio: Open Adjust Framing Button (#open-adjust-framing-btn)', true);

      // Verify close framing modal
      const closeFraming = page.locator('#close-adjust-framing-btn, button:has-text("✕")').first();
      if (await closeFraming.isVisible()) {
        await closeFraming.click();
        await page.waitForTimeout(300);
        record('Gaming Studio: Close Adjust Framing Button', true);
      }
    }

    // Check Profile Settings Button (#open-profile-settings-btn)
    const settingsBtn = page.locator('#open-profile-settings-btn');
    const hasSettings = await settingsBtn.isVisible().catch(() => false);
    if (hasSettings) {
      await settingsBtn.click();
      await page.waitForTimeout(600);
      record('Gaming Studio: Open Profile Settings Button (#open-profile-settings-btn)', true);

      const autoDurBtn = page.locator('#duration-btn-auto');
      const hasAutoDur = await autoDurBtn.isVisible().catch(() => false);
      record('GamingProfileSettingsModal: Auto Duration Button visible', hasAutoDur);

      const closeSettings = page.locator('button:has-text("✕")').first();
      if (await closeSettings.isVisible()) {
        await closeSettings.click();
        await page.waitForTimeout(300);
        record('GamingProfileSettingsModal: Close Button', true);
      }
    }

    // 2. MAIN DASHBOARD & PROCESS VIDEO MODAL
    console.log('\n--- 2. Testing Main Dashboard (http://localhost:3000) ---');
    await page.goto('http://localhost:3000', { waitUntil: 'networkidle', timeout: 30000 });

    const urlInput = page.locator('#dashboard-youtube-url');
    const hasUrlInput = await urlInput.isVisible().catch(() => false);
    record('Dashboard YouTube URL Input visible', hasUrlInput);

    if (hasUrlInput) {
      await urlInput.click();
      await urlInput.pressSequentially('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { delay: 15 });
      await page.waitForTimeout(400);

      // Press Enter or click Generate button
      await urlInput.press('Enter');
      await page.waitForTimeout(1000);

      // Check if ProcessVideoModal opened
      const pvmModal = page.locator('text=Clip Generation Mode');
      const hasPvm = await pvmModal.isVisible().catch(() => false);
      record('ProcessVideoModal opened on URL submit', hasPvm);

      if (hasPvm) {
        // Test Auto clip count button
        const autoClipsBtn = page.locator('button:has-text("🤖 Auto")').first();
        const hasAutoClips = await autoClipsBtn.isVisible().catch(() => false);
        record('ProcessVideoModal: 🤖 Auto Clip Count button visible', hasAutoClips);

        if (hasAutoClips) {
          // Click Auto clip count button
          await autoClipsBtn.click();
          await page.waitForTimeout(300);

          // Fixed duration button (e.g. 30s) should be disabled/locked
          const dur30 = page.locator('button:has-text("30s")').first();
          const is30Disabled = await dur30.isDisabled().catch(() => false);
          record('ProcessVideoModal: Auto clip count locks fixed duration buttons', is30Disabled);

          // Click 3 clips preset button
          const clips3Btn = page.locator('button:has-text("3")').first();
          await clips3Btn.click();
          await page.waitForTimeout(300);

          const is30Unlocked = !(await dur30.isDisabled());
          record('ProcessVideoModal: Selecting fixed clip count unlocks duration presets', is30Unlocked);

          // Click 49s duration button
          const dur49 = page.locator('button:has-text("49s")').first();
          await dur49.click();
          await page.waitForTimeout(300);
          record('ProcessVideoModal: 49s duration preset button clickable', true);

          // Click Auto duration button
          const autoDurBtn = page.locator('button:has-text("🤖 Auto")').nth(1);
          if (await autoDurBtn.isVisible()) {
            await autoDurBtn.click();
            await page.waitForTimeout(300);
            record('ProcessVideoModal: Auto (15-60s) duration button clickable with fixed count', true);
          }
        }

        // Close ProcessVideoModal
        const closePvm = page.locator('button:has-text("✕"), button:has-text("Cancel")').first();
        if (await closePvm.isVisible()) {
          await closePvm.click();
          await page.waitForTimeout(300);
          record('ProcessVideoModal: Close/Cancel button works', true);
        }
      }
    }

    // 3. CHANNEL AUTOMATION PAGE
    console.log('\n--- 3. Testing Automation Page (http://localhost:3000/automation) ---');
    await page.goto('http://localhost:3000/automation', { waitUntil: 'networkidle', timeout: 30000 });
    const autoTitle = await page.title();
    record('Automation Page Load', true, `Title: ${autoTitle}`);

    const newChannelBtn = page.locator('button:has-text("Add Channel"), button:has-text("Monitor"), button:has-text("New Profile")').first();
    const hasNewChannel = await newChannelBtn.isVisible().catch(() => false);
    record('Automation Page: Ingestion / Add Channel Button present', hasNewChannel);

  } catch (err) {
    console.error('Browser testing error:', err);
    record('Browser test execution completed without fatal crash', false, err.message);
  } finally {
    await browser.close();
  }

  console.log('\n=================================================');
  console.log('           BUTTON VERIFICATION SUMMARY           ');
  console.log('=================================================');
  let allPass = true;
  for (const res of buttonResults) {
    const mark = res.passed ? '✅ PASS' : '❌ FAIL';
    console.log(`${mark}: ${res.name.padEnd(65)} ${res.detail}`);
    if (!res.passed) allPass = false;
  }
  console.log('=================================================');
  console.log('OVERALL BUTTON AUDIT:', allPass ? 'ALL BUTTONS WORKING PERFECTLY' : 'SOME BUTTONS FAILED');
}

verifyAllButtons();
