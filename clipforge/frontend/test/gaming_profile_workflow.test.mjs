import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

test('Milestone 2: Gaming Studio Profile-Based Workflow & Protected Invariants', async (t) => {
  const pagePath = path.join(rootDir, 'app/gaming/page.tsx');
  const settingsModalPath = path.join(rootDir, 'components/gaming/GamingProfileSettingsModal.tsx');
  const selectionModalPath = path.join(rootDir, 'components/gaming/GamingSelectionModal.tsx');

  assert.ok(fs.existsSync(pagePath), 'app/gaming/page.tsx must exist');
  assert.ok(fs.existsSync(settingsModalPath), 'GamingProfileSettingsModal.tsx must exist');
  assert.ok(fs.existsSync(selectionModalPath), 'GamingSelectionModal.tsx must exist');

  const pageSource = fs.readFileSync(pagePath, 'utf8');
  const settingsSource = fs.readFileSync(settingsModalPath, 'utf8');

  // ── CONTRACT 1: Channels Profiles Dock (Sidebar Rail) ──────────────────────
  await t.test('Contract 1: Channels Profiles Dock with collapsible rail, circular avatars, and one-click minus delete', () => {
    // 2-column layout with 260px expanded / 88px collapsed
    assert.match(pageSource, /260px 1fr/, 'Layout must support expanded 260px rail');
    assert.match(pageSource, /88px 1fr/, 'Layout must support collapsed 88px rail');
    assert.match(pageSource, /isRailExpanded/, 'Layout must support isRailExpanded state');

    // Dock header
    assert.match(pageSource, /Channels \(\{profiles\.length\}\)/, 'Dock header must show channels count');
    assert.match(pageSource, /\+ Add/, 'Dock must feature + Add button');

    // Circular avatar & clip count
    assert.match(pageSource, /width:\s*52,\s*height:\s*52/, 'Profiles must render 52x52 circular avatar');
    assert.match(pageSource, /totalClipsCount.*clips/, 'Profiles must render clips count');

    // One-click minus delete button with exact IDs
    assert.match(pageSource, /id=\{`delete-profile-\$\{p\.id\}`\}/, 'Expanded profile must have delete-profile ID');
    assert.match(pageSource, /id=\{`delete-profile-mini-\$\{p\.id\}`\}/, 'Collapsed profile must have delete-profile-mini ID');
    assert.match(pageSource, /−/, 'Minus symbol must be rendered on delete button');

    // Immediate deletion logic
    assert.match(pageSource, /handleDeleteProfile/, 'Must define handleDeleteProfile');
    assert.match(pageSource, /persistProfiles\(remaining\)/, 'Must persist remaining profiles to storage');
  });

  // ── CONTRACT 2: Minimalist Ingestion Bar ────────────────────────────────────
  await t.test('Contract 2: Minimalist Ingestion Bar creating and selecting channel profiles', () => {
    assert.match(pageSource, /id="gaming-youtube-url-input"/, 'Ingestion bar must have YouTube URL input');
    assert.match(pageSource, /id="open-gaming-studio-url-btn"/, 'Ingestion bar must have Load Video button');
    assert.match(pageSource, /id="gaming-file-dropzone"/, 'Ingestion bar must have file dropzone');
    assert.match(pageSource, /id="gaming-file-input"/, 'Ingestion bar must have hidden file input');

    // Submitting URL creates/selects profile
    assert.match(pageSource, /handleLaunchUrl/, 'Must define handleLaunchUrl');
    assert.match(pageSource, /extractYouTubeVideoId/, 'Must extract YouTube video ID');
    assert.match(pageSource, /setActiveProfileViewOpen\(true\)/, 'Submitting URL must open profile dashboard');
  });

  // ── CONTRACT 3: Dedicated In-Profile Profile Settings Hub Modal ────────────
  await t.test('Contract 3: GamingProfileSettingsModal contains all 6 required fields and explicitly excludes check interval timer', () => {
    // 1. Destination channels
    assert.match(settingsSource, /1\. Connected YouTube Destination Channel\(s\)/, 'Settings must include destination channels');

    // 2. Secondary Facecam Shape Selector with 4 shapes and IDs
    assert.match(settingsSource, /2\. Secondary Area \(Facecam\) Shape & Framing/, 'Settings must include secondary shape selector');
    assert.match(settingsSource, /key:\s*'squircle'/, 'Must support squircle shape');
    assert.match(settingsSource, /key:\s*'circle'/, 'Must support circle shape');
    assert.match(settingsSource, /key:\s*'chamfer'/, 'Must support chamfer shape');
    assert.match(settingsSource, /key:\s*'rectangle'/, 'Must support rectangle shape');
    assert.match(settingsSource, /id=\{`settings-shape-\$\{key\}`\}/, 'Shape buttons must have settings-shape ID');

    // 3. Target Clips Count & Duration
    assert.match(settingsSource, /3\. Target Clips & Duration/, 'Settings must include target clips & duration');
    assert.match(settingsSource, /\[3,\s*5,\s*10,\s*15,\s*20\]/, 'Must include target clips counts 3, 5, 10, 15, 20');
    assert.match(settingsSource, /\[30,\s*45,\s*60\]/, 'Must include target duration presets 30, 45, 60');

    // 4. Generation Strategy
    assert.match(settingsSource, /4\. Clip Generation Strategy/, 'Settings must include generation strategy');
    assert.match(settingsSource, /AI Highlights/, 'Must support AI Highlights');
    assert.match(settingsSource, /Hook Intro/, 'Must support Hook Intro');
    assert.match(settingsSource, /Equal Split/, 'Must support Equal Split');

    // 5. Caption Styling Presets & Custom Hashtags
    assert.match(settingsSource, /<CaptionPreviewSelector/, 'Settings modal must mount CaptionPreviewSelector');
    assert.match(settingsSource, /customHashtags/, 'Settings must include custom hashtags input');
    assert.match(settingsSource, /seoKeywords/, 'Settings must include SEO keywords input');

    // 6. Action buttons
    assert.match(settingsSource, /id="save-profile-settings-btn"/, 'Modal must have save-profile-settings-btn');
    assert.match(settingsSource, /id="close-profile-settings-btn"/, 'Modal must have close-profile-settings-btn');

    // 7. CRITICAL REQUIREMENT: EXCLUDE recurring check interval timer
    const forbiddenIntervalPatterns = [
      /Check & Download Interval/i,
      /Check Interval/i,
      /Check every/i,
      /monitoring_interval_minutes/i,
      /settingsIntervalMinutes/i,
    ];
    for (const pat of forbiddenIntervalPatterns) {
      assert.ok(
        !pat.test(settingsSource),
        `GamingProfileSettingsModal must NOT contain recurring interval timer pattern: ${pat}`
      );
    }
  });

  // ── CONTRACT 4: Inside Profile Dashboard ───────────────────────────────────
  await t.test('Contract 4: Inside Profile Dashboard with header controls, framing modal, generated clips grid, and delete', () => {
    // Header controls
    assert.match(pageSource, /Back to Studio/, 'Dashboard must have Back to Studio button');
    assert.match(pageSource, /id="open-adjust-framing-btn"/, 'Dashboard must have open-adjust-framing-btn');
    assert.match(pageSource, /id="open-profile-settings-btn"/, 'Dashboard must have open-profile-settings-btn');
    assert.match(pageSource, /id="delete-profile-header-btn"/, 'Dashboard must have delete-profile-header-btn');
    assert.match(pageSource, /id="generate-shorts-btn"/, 'Dashboard must have generate-shorts-btn');

    // Status banner & pipeline progress
    assert.match(pageSource, /Pipeline Status:/, 'Dashboard must have pipeline status');

    // Generated 9:16 Shorts Grid
    assert.match(pageSource, /Generated 9:16 Shorts/, 'Dashboard must display generated shorts');
    assert.match(pageSource, /aspectRatio:\s*'9\/16'/, 'Shorts cards must enforce 9:16 aspect ratio');
    assert.match(pageSource, /★/, 'Cards must display viral score badge');
    assert.match(pageSource, /Preview/, 'Cards must have Preview button');
    assert.match(pageSource, /Publish/, 'Cards must have Publish button');

    // Adjust Framing Modal mounting LiveGamingRegionSelector
    assert.match(pageSource, /id="adjust-framing-modal"/, 'Must render adjust-framing-modal');
    assert.match(pageSource, /<LiveGamingRegionSelector/, 'Framing modal must mount LiveGamingRegionSelector');
    assert.match(pageSource, /id="save-framing-btn"/, 'Framing modal must have save-framing-btn');
  });

  // ── CONTRACT 5: Protected Invariants (Strict 0 git diff & R5 Zero-Caption) ─
  await t.test('Contract 5: Protected invariants (0 git diff on GamingSelectionModal, Contract 6 mounting, R5 zero-caption in page.tsx)', () => {
    // Invariant 1: Strictly 0 git diff on GamingSelectionModal.tsx
    const gitDiff = execSync('git diff -- components/gaming/GamingSelectionModal.tsx', {
      cwd: rootDir,
      encoding: 'utf8',
    });
    assert.equal(gitDiff.trim(), '', 'GamingSelectionModal.tsx MUST have strictly 0 git diff!');

    // Invariant 2: Contract 6 - Mounted outside animate-fade-up
    const fadeUpSplit = pageSource.split('animate-fade-up');
    assert.ok(fadeUpSplit.length >= 2, 'Page must contain animate-fade-up container');
    const afterFadeUp = fadeUpSplit[fadeUpSplit.length - 1];
    assert.ok(
      afterFadeUp.includes('<GamingSelectionModal'),
      'GamingSelectionModal must be mounted outside the animate-fade-up container'
    );

    // Invariant 3: Contract 8 & TC-CHALLENGE-18 - Zero caption / subtitle tokens in app/gaming/page.tsx
    const forbiddenTokens = [
      /\bcaption\b/i,
      /\bcaptions\b/i,
      /\bsubtitle\b/i,
      /\bsubtitles\b/i,
      /\bdrawtext\b/i,
      /\b\.srt\b/i,
      /\b\.vtt\b/i,
      /\b\.ass\b/i,
      /caption/i,
      /subtitle/i,
    ];
    for (const pat of forbiddenTokens) {
      const match = pageSource.match(pat);
      assert.equal(
        match,
        null,
        `Strict R5 violation: forbidden token '${pat}' found in app/gaming/page.tsx: "${match?.[0]}"`
      );
    }
  });
});
