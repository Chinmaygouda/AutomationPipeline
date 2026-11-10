import { chromium } from 'playwright';
import assert from 'assert/strict';

async function verifyPauseSync() {
  console.log('[VERIFY PAUSE] Launching browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  page.on('console', (msg) => {
    const text = msg.text();
    if (text.includes('[PAUSE_DIAG]')) console.log(text);
  });

  await page.goto('http://localhost:3001/gaming', { waitUntil: 'networkidle' });

  // 1. Play video
  console.log('[VERIFY PAUSE] Step 1: Starting playback...');
  await page.evaluate(() => {
    const iframe = document.getElementById('gaming-youtube-preview-frame');
    iframe?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
  });

  await page.waitForTimeout(2000);

  const playingState = await page.evaluate(() => {
    const video = document.getElementById('gaming-source-video-player');
    return {
      paused: video?.paused,
      currentTime: video?.currentTime,
    };
  });
  console.log('[VERIFY PAUSE] State while playing:', playingState);
  assert.equal(playingState.paused, false, 'Video must be playing');

  // 2. Pause video
  console.log('[VERIFY PAUSE] Step 2: Sending pause command to YouTube...');
  await page.evaluate(() => {
    const iframe = document.getElementById('gaming-youtube-preview-frame');
    iframe?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), '*');
  });

  await page.waitForTimeout(1000);

  const pausedState1 = await page.evaluate(() => {
    const video = document.getElementById('gaming-source-video-player');
    const canvas = document.getElementById('gaming-composite-canvas');
    const ctx = canvas?.getContext('2d');
    const pixel = ctx ? Array.from(ctx.getImageData(540, 960, 1, 1).data) : null;
    return {
      paused: video?.paused,
      currentTime: video?.currentTime,
      pixel,
    };
  });
  console.log('[VERIFY PAUSE] State immediately after pause:', pausedState1);
  assert.equal(pausedState1.paused, true, 'Video must be paused');

  // Wait 2 full seconds while paused
  console.log('[VERIFY PAUSE] Step 3: Waiting 2 seconds while paused to verify it stays paused...');
  await page.waitForTimeout(2000);

  const pausedState2 = await page.evaluate(() => {
    const video = document.getElementById('gaming-source-video-player');
    const canvas = document.getElementById('gaming-composite-canvas');
    const ctx = canvas?.getContext('2d');
    const pixel = ctx ? Array.from(ctx.getImageData(540, 960, 1, 1).data) : null;
    return {
      paused: video?.paused,
      currentTime: video?.currentTime,
      pixel,
    };
  });
  console.log('[VERIFY PAUSE] State after 2 seconds of pause:', pausedState2);

  // Assertions:
  assert.equal(pausedState2.paused, true, 'Video must remain paused');
  assert.equal(pausedState2.currentTime, pausedState1.currentTime, 'Current time must NOT advance while paused');
  assert.deepEqual(pausedState2.pixel, pausedState1.pixel, 'Canvas pixels must be identical and frozen while paused');

  console.log('[VERIFY PAUSE] ALL PAUSE SYNCHRONIZATION ASSERTIONS PASSED!');
  await browser.close();
}

verifyPauseSync().catch((err) => {
  console.error('[VERIFY PAUSE FAILED]', err);
  process.exit(1);
});
