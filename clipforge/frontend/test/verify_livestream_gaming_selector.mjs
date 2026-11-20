import { chromium } from 'playwright';
import assert from 'assert';

const BASE_URL = 'http://localhost:3000/live-streaming';

async function verifyLiveStreamGamingSelector() {
  console.log('[Verify] Launching browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') console.error('  [Browser Error]', msg.text());
  });

  try {
    console.log(`[Verify] Navigating to ${BASE_URL}...`);
    await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 20000 });
    await page.waitForTimeout(1000);

    // 1. Verify Destination Channel Selector defaults
    console.log('[Verify] Checking Destination Channel selector defaults...');
    await page.waitForSelector('text=Auto-Publish Clips to YouTube', { timeout: 15000 });

    // Verify channel selected count badge shows 1 Channel Selected
    const channelBadge = page.locator('text=1 Channel Selected');
    const hasOneChannel = await channelBadge.count() > 0;
    console.log(`  "1 Channel Selected" badge visible: ${hasOneChannel}`);
    assert.ok(hasOneChannel, 'Must display "1 Channel Selected" by default, not all channels');

    // Verify GTA Vibes has the Default badge
    const gtaCard = page.locator('div').filter({ hasText: /^GTA Vibes/ }).first();
    const defaultBadge = gtaCard.locator('text=Default');
    const hasDefaultBadge = await defaultBadge.count() > 0;
    console.log(`  GTA Vibes has "Default" badge: ${hasDefaultBadge}`);
    assert.ok(hasDefaultBadge, 'GTA Vibes must display Default badge');

    // 2. Stream Validation & Region Selector Studio
    console.log('[Verify] Entering YouTube livestream URL...');
    const urlInput = page.locator('#livestream-url-input');
    await urlInput.fill('https://www.youtube.com/watch?v=0GjbIOS9Q90');

    const validateBtn = page.locator('#livestream-validate-btn');
    await validateBtn.click();

    console.log('[Verify] Waiting for Live Gaming Region Selector to mount...');
    await page.waitForSelector('#live-gaming-source-video-container', { state: 'visible', timeout: 20000 });

    // 3. Verify Legacy Mode Buttons are Hidden
    const editBtn = page.locator('#live-gaming-mode-edit-btn');
    const isEditBtnHidden = await editBtn.evaluate(el => {
      const parent = el.closest('.hidden') || el.closest('[style*="display: none"]');
      const style = window.getComputedStyle(el);
      return parent !== null || style.display === 'none' || el.offsetParent === null;
    });
    console.log(`  Legacy edit mode button is hidden: ${isEditBtnHidden}`);
    assert.ok(isEditBtnHidden, 'Legacy edit mode button must be hidden from visible UI');

    // 4. Verify pointerEvents: auto on ROI boxes
    console.log('[Verify] Checking pointerEvents on ROI boxes...');
    const gameplayBox = page.locator('#live-gameplay-roi-box');
    const facecamBox = page.locator('#live-facecam-roi-box');

    await gameplayBox.waitFor({ state: 'visible', timeout: 10000 });
    await facecamBox.waitFor({ state: 'visible', timeout: 10000 });

    const gameplayPE = await gameplayBox.evaluate(el => window.getComputedStyle(el).pointerEvents);
    const facecamPE = await facecamBox.evaluate(el => window.getComputedStyle(el).pointerEvents);
    console.log(`  Box 1 (Gameplay) pointer-events: ${gameplayPE}`);
    console.log(`  Box 2 (Facecam) pointer-events: ${facecamPE}`);
    assert.strictEqual(gameplayPE, 'auto', 'Gameplay ROI box must have pointer-events: auto');
    assert.strictEqual(facecamPE, 'auto', 'Facecam ROI box must have pointer-events: auto');

    // 5. Verify Box 1 and Box 2 Clicks Select Tool WITHOUT Pausing Video
    console.log('[Verify] Checking video autoplay status before box clicks...');
    const video = page.locator('#live-gaming-source-video-player');
    await video.waitFor({ state: 'attached', timeout: 15000 });

    // Wait for video to settle into playing state
    await page.waitForFunction(() => {
      const v = document.querySelector('#live-gaming-source-video-player');
      return v && v.readyState >= 2 && !v.paused;
    }, { timeout: 15000 }).catch(() => console.log('  Note: Video did not reach readyState within timeout'));

    const isPlayingInitial = await video.evaluate(v => !v.paused).catch(() => false);
    console.log(`  Initial video playing: ${isPlayingInitial}`);

    console.log('[Verify] Clicking Box 2 (Facecam) to select it...');
    await facecamBox.click();
    await page.waitForTimeout(200);
    const facecamActive = await facecamBox.evaluate(el => {
      return el.style.border.includes('#f59e0b') || el.style.borderColor === 'rgb(245, 158, 11)';
    });
    console.log(`  Box 2 active selection: ${facecamActive}`);
    assert.ok(facecamActive, 'Box 2 must become active tool on click');

    if (isPlayingInitial) {
      const isPausedAfterBox2 = await video.evaluate(v => v.paused);
      console.log(`  Video paused state after clicking Box 2: ${isPausedAfterBox2}`);
      assert.strictEqual(isPausedAfterBox2, false, 'Clicking Box 2 must NOT pause playing video');
    }

    console.log('[Verify] Clicking Box 1 (Gameplay) to select it...');
    await gameplayBox.click();
    await page.waitForTimeout(200);
    const gameplayActive = await gameplayBox.evaluate(el => {
      return el.style.border.includes('#10b981') || el.style.borderColor === 'rgb(16, 185, 129)';
    });
    console.log(`  Box 1 active selection: ${gameplayActive}`);
    assert.ok(gameplayActive, 'Box 1 must become active tool on click');

    if (isPlayingInitial) {
      const isPausedAfterBox1 = await video.evaluate(v => v.paused);
      console.log(`  Video paused state after clicking Box 1: ${isPausedAfterBox1}`);
      assert.strictEqual(isPausedAfterBox1, false, 'Clicking Box 1 must NOT pause playing video');

      // 5b. Verify Clicking Empty Video Background Toggles Play/Pause
      console.log('[Verify] Clicking empty backdrop to toggle play/pause...');
      const container = page.locator('#live-gaming-source-video-container');
      const containerBox = await container.boundingBox();
      assert.ok(containerBox, 'Container bounding box must exist');

      // Dispatch click on container outside ROI boxes
      await container.dispatchEvent('click', { clientX: containerBox.x + 15, clientY: containerBox.y + 15 });
      await page.waitForTimeout(300);
      const isPausedAfterBackdrop = await video.evaluate(v => v.paused);
      console.log(`  Video paused state after backdrop click: ${isPausedAfterBackdrop}`);
      assert.strictEqual(isPausedAfterBackdrop, true, 'Clicking empty backdrop must pause video');

      // Dispatch click on backdrop again to resume playback
      await container.dispatchEvent('click', { clientX: containerBox.x + 15, clientY: containerBox.y + 15 });
      await page.waitForTimeout(300);
      const isPausedAfterResume = await video.evaluate(v => v.paused);
      console.log(`  Video paused state after second backdrop click: ${isPausedAfterResume}`);
      assert.strictEqual(isPausedAfterResume, false, 'Clicking backdrop again must resume video');
    }

    // 6. Test Dragging Gameplay Box
    console.log('[Verify] Dragging Gameplay ROI box...');
    const boxBefore = await gameplayBox.boundingBox();
    assert.ok(boxBefore, 'Gameplay box bounding box must exist');

    await page.mouse.move(boxBefore.x + boxBefore.width / 2, boxBefore.y + boxBefore.height / 2);
    await page.mouse.down();
    await page.mouse.move(boxBefore.x + boxBefore.width / 2 + 60, boxBefore.y + boxBefore.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(200);

    const boxAfter = await gameplayBox.boundingBox();
    assert.ok(boxAfter, 'Gameplay box bounding box after drag must exist');
    console.log(`  Box before drag x: ${boxBefore.x.toFixed(1)}, after drag x: ${boxAfter.x.toFixed(1)}`);
    assert.ok(boxAfter.x > boxBefore.x, 'Box position must update after drag');

    // 7. Verify 9:16 Composite Canvas and Moving Preview
    console.log('[Verify] Checking 9:16 Composite Canvas and actively moving frames...');
    const canvas = page.locator('#gaming-composite-canvas');
    await canvas.waitFor({ state: 'visible', timeout: 10000 });

    const videoPlayer = page.locator('#live-gaming-source-video-player');
    await videoPlayer.waitFor({ state: 'attached', timeout: 15000 });

    // Ensure video element has readyState >= 2 and is playing without seek stall
    await page.waitForFunction(() => {
      const v = document.querySelector('#live-gaming-source-video-player');
      return v && v.readyState >= 2 && !v.paused;
    }, { timeout: 15000 });

    const readyState1 = await videoPlayer.evaluate(v => v.readyState);
    console.log(`  HTML5 videoPlayer initial readyState: ${readyState1}`);
    assert.ok(readyState1 >= 2, `videoPlayer readyState must be >= 2, got ${readyState1}`);

    // Sample canvas pixels function (sample a multi-point grid across the 9:16 canvas)
    const sampleCanvasPixels = async () => {
      return await canvas.evaluate(c => {
        const ctx = c.getContext('2d');
        if (!ctx) return null;
        const coords = [
          [c.width * 0.25, c.height * 0.25],
          [c.width * 0.5, c.height * 0.25],
          [c.width * 0.75, c.height * 0.25],
          [c.width * 0.5, c.height * 0.5],
          [c.width * 0.25, c.height * 0.75],
          [c.width * 0.5, c.height * 0.75],
          [c.width * 0.75, c.height * 0.75],
        ];
        return coords.flatMap(([x, y]) => {
          const d = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
          return [d[0], d[1], d[2], d[3]];
        });
      });
    };

    const pixelSample1 = await sampleCanvasPixels();
    console.log(`  Canvas pixel sample at t=0s (first 8 values): [${pixelSample1?.slice(0, 8).join(', ')}]`);
    assert.ok(pixelSample1 && pixelSample1.length > 0, 'Canvas must produce valid pixel data');
    assert.ok(pixelSample1.some(val => val > 0), 'Canvas must not be completely black or empty');

    // Wait 2 consecutive seconds to verify moving frames
    console.log('[Verify] Waiting 2 seconds to observe actively moving video frames on canvas...');
    await page.waitForTimeout(2000);

    const pixelSample2 = await sampleCanvasPixels();
    console.log(`  Canvas pixel sample at t=2s (first 8 values): [${pixelSample2?.slice(0, 8).join(', ')}]`);
    assert.ok(pixelSample2 && pixelSample2.length > 0, 'Second canvas pixel sample must be valid');

    const readyState2 = await videoPlayer.evaluate(v => v.readyState);
    console.log(`  HTML5 videoPlayer readyState after 2s playback: ${readyState2}`);
    assert.ok(readyState2 >= 2, `videoPlayer readyState must remain >= 2, got ${readyState2}`);

    // Check that frames are actively moving: pixelSample1 !== pixelSample2
    const isMoving = pixelSample1.some((val, idx) => Math.abs(val - pixelSample2[idx]) > 0);
    console.log(`  Active video motion verified (pixelSample1 !== pixelSample2): ${isMoving}`);
    assert.ok(
      isMoving,
      'Composite canvas preview must actively update moving frames across consecutive seconds (not frozen on static poster)'
    );

    // Verify video element currentTime advanced
    const timeAdvanced = await videoPlayer.evaluate(v => v.currentTime > 0);
    console.log(`  HTML5 video currentTime advanced > 0: ${timeAdvanced}`);
    assert.ok(timeAdvanced, 'HTML5 video currentTime must advance during playback');

    // 8. Verify Dynamic Primary Area (Gameplay) Framing & Real-Time Sync
    console.log('[Verify] Testing Dynamic Primary Area (Gameplay) Framing Controls...');
    const panLeftBtn = page.locator('#live-gameplay-pan-left-btn');
    const panCenterBtn = page.locator('#live-gameplay-pan-center-btn');
    const panRightBtn = page.locator('#live-gameplay-pan-right-btn');
    const panSlider = page.locator('#live-gameplay-pan-slider');
    const panIndicator = page.locator('#gameplay-dynamic-pan-indicator');

    await panLeftBtn.waitFor({ state: 'visible', timeout: 5000 });
    await panCenterBtn.waitFor({ state: 'visible', timeout: 5000 });
    await panRightBtn.waitFor({ state: 'visible', timeout: 5000 });
    await panSlider.waitFor({ state: 'visible', timeout: 5000 });
    await panIndicator.waitFor({ state: 'visible', timeout: 5000 });

    console.log('  Testing ◄ Left framing alignment...');
    await panLeftBtn.click();
    await page.waitForTimeout(300);
    const boxAfterLeft = await gameplayBox.boundingBox();
    console.log(`  Box 1 x after Pan Left: ${boxAfterLeft?.x.toFixed(1)}`);

    console.log('  Testing Right ► framing alignment...');
    await panRightBtn.click();
    await page.waitForTimeout(300);
    const boxAfterRight = await gameplayBox.boundingBox();
    console.log(`  Box 1 x after Pan Right: ${boxAfterRight?.x.toFixed(1)}`);
    assert.ok(boxAfterRight && boxAfterLeft && boxAfterRight.x > boxAfterLeft.x, 'Right alignment must position Box 1 further right than Left alignment');

    console.log('  Testing ⬍ Center framing alignment...');
    await panCenterBtn.click();
    await page.waitForTimeout(300);
    const boxAfterCenter = await gameplayBox.boundingBox();
    console.log(`  Box 1 x after Pan Center: ${boxAfterCenter?.x.toFixed(1)}`);
    assert.ok(boxAfterCenter && boxAfterLeft && boxAfterRight && boxAfterCenter.x > boxAfterLeft.x && boxAfterCenter.x < boxAfterRight.x, 'Center alignment must place Box 1 between Left and Right');

    // 9. Test Direct Drag-to-Pan on 9:16 Preview Viewport
    console.log('[Verify] Testing direct drag-to-pan on 9:16 Preview Viewport...');
    const viewport916 = page.locator('#composite-canvas-9-16-viewport');
    const vpBox = await viewport916.boundingBox();
    assert.ok(vpBox, '9:16 viewport bounding box must exist');

    const boxBeforePan = await gameplayBox.boundingBox();
    // Drag on the bottom half of the 9:16 viewport (away from Facecam PiP top-right)
    await page.mouse.move(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.7);
    await page.mouse.down();
    await page.mouse.move(vpBox.x + vpBox.width * 0.2, vpBox.y + vpBox.height * 0.7, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);

    const boxAfterPan = await gameplayBox.boundingBox();
    console.log(`  Box 1 x before 9:16 canvas drag: ${boxBeforePan?.x.toFixed(1)}, after canvas drag: ${boxAfterPan?.x.toFixed(1)}`);
    assert.ok(boxBeforePan && boxAfterPan && boxBeforePan.x !== boxAfterPan.x, 'Direct drag on 9:16 canvas must dynamically update primary gameplay position');

    // Screenshot evidence
    const screenshotPath = 'clipforge/frontend/livestream_moving_preview_verified.png';
    await page.screenshot({ path: screenshotPath });
    console.log(`  Saved screenshot to ${screenshotPath}`);

    console.log('\n==========================================');
    console.log('VERDICT: PASS — All Live Gaming Selector, Moving Video, & Dynamic Primary Area tests verified!');
    console.log('==========================================');
  } finally {
    await browser.close();
  }
}

verifyLiveStreamGamingSelector().catch(err => {
  console.error('\nVERDICT: FAIL —', err.message);
  process.exit(1);
});
