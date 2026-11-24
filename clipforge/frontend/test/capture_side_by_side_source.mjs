import { chromium } from 'playwright';

const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f';
const BASE_URL = 'http://localhost:3000/automation';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  console.log('[Capture] Opening automation dashboard...');
  await page.goto(BASE_URL, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(2000);

  // Capture Monitoring Dashboard
  await page.screenshot({ path: `${ARTIFACT_DIR}/raw_present_monitoring_dashboard.png` });
  console.log('Saved raw_present_monitoring_dashboard.png');

  // Trigger Profile Settings Modal
  const settingsBtn = page.locator('button:has-text("Profile Settings")').first();
  if (await settingsBtn.count() > 0) {
    await settingsBtn.click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${ARTIFACT_DIR}/raw_present_profile_modal.png` });
    console.log('Saved raw_present_profile_modal.png');
  }

  await browser.close();
}

run().catch(err => console.error(err));

