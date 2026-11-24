import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test('Automation Channel Ingestion, Mandatory Category Modal & Telemetry Dashboard Cards', async (t) => {
  const pagePath = path.resolve(__dirname, '../app/automation/page.tsx');
  const modalPath = path.resolve(__dirname, '../components/automation/ChannelProfileSettingsModal.tsx');
  const cardPath = path.resolve(__dirname, '../components/automation/ChannelTelemetryCard.tsx');
  const apiPath = path.resolve(__dirname, '../lib/api.ts');
  const selectorPath = path.resolve(__dirname, '../components/livestream/LiveGamingRegionSelector.tsx');
  const protectedModalPath = path.resolve(__dirname, '../components/gaming/GamingSelectionModal.tsx');

  const pageSrc = fs.readFileSync(pagePath, 'utf8');
  const modalSrc = fs.readFileSync(modalPath, 'utf8');
  const cardSrc = fs.readFileSync(cardPath, 'utf8');
  const apiSrc = fs.readFileSync(apiPath, 'utf8');
  const selectorSrc = fs.readFileSync(selectorPath, 'utf8');
  const protectedSrc = fs.readFileSync(protectedModalPath, 'utf8');

  await t.test('Contract 1: Sequential Modal Auto-Trigger upon Channel Ingestion', () => {
    // Verify that handleAdd immediately opens ChannelProfileSettingsModal upon channel creation
    assert.match(
      pageSrc,
      /const res = await addChannel\(\{[\s\S]*?const createdChannel = \{[\s\S]*?id: res\.id,[\s\S]*?setProfileModalChannel\(createdChannel\);[\s\S]*?setIsProfileModalOnboarding\(true\);[\s\S]*?setIsProfileModalOpen\(true\);/,
      'handleAdd must auto-trigger ChannelProfileSettingsModal in onboarding mode upon creation'
    );

    // Verify ChannelProfileSettingsModal is mounted at the root of page.tsx
    assert.match(
      pageSrc,
      /<ChannelProfileSettingsModal[\s\S]*?isOpen=\{isProfileModalOpen\}[\s\S]*?channel=\{profileModalChannel\}[\s\S]*?isOnboarding=\{isProfileModalOnboarding\}/,
      'ChannelProfileSettingsModal must be mounted with state bindings in page.tsx'
    );
  });

  await t.test('Contract 2: Mandatory 3-Way Category Selection & Disabled Save Enforcement', () => {
    // 3 categories: Gaming, Podcast, Others
    assert.match(
      modalSrc,
      /setCategory\('gaming'\)/,
      'Modal must provide Gaming category card selection'
    );
    assert.match(
      modalSrc,
      /setCategory\('podcast'\)/,
      'Modal must provide Podcast category card selection'
    );
    assert.match(
      modalSrc,
      /setCategory\('others'\)/,
      'Modal must provide Others category card selection'
    );

    // Save button disabled enforcement when category is null
    assert.match(
      modalSrc,
      /disabled=\{!category \|\| isSaving\}/,
      'Save button must be disabled until a category is explicitly selected'
    );

    // Clear validation prompt when category is unselected
    assert.match(
      modalSrc,
      /Mandatory Step:[\s\S]*?Please select a channel category above before saving profile settings/,
      'Modal must display a mandatory category selection validation warning'
    );
  });

  await t.test('Contract 3: Dynamic Category Sub-Configuration Panels', () => {
    // Destination channel selector & auto-publish controls
    assert.match(
      modalSrc,
      /Auto-Publish to YouTube/,
      'Modal must provide Auto-Publish to YouTube toggle'
    );
    assert.match(
      modalSrc,
      /Select Destination Channels/,
      'Modal must provide destination channel checkboxes'
    );

    // Gaming & Podcast: Interactive visual framing banner for Step 2
    assert.match(
      modalSrc,
      /Visual Setup in Next Step/,
      'Gaming and Podcast categories must indicate visual setup in next step'
    );

    // Others: Standard clipping pattern
    assert.match(
      modalSrc,
      /Standard Clipping Pattern[\s\S]*?center_crop[\s\S]*?blur_background[\s\S]*?creative_transform/,
      'Others sub-config must support center_crop, blur_background, creative_transform'
    );
  });

  await t.test('Contract 4: Telemetry Dashboard Card Layout & Complete Avatar Dock Differentiation', () => {
    // Rectangular Channel Identity Badge (Strictly NOT circular 50%)
    assert.match(
      cardSrc,
      /borderRadius: 8, \/\/ Rectangular badge, 0% circular/,
      'ChannelTelemetryCard must use rectangular 8px border radius for channel identity badge'
    );
    assert.doesNotMatch(
      cardSrc,
      /borderRadius: ['"]50%['"][\s\S]*?initials/,
      'ChannelTelemetryCard must NEVER use circular borderRadius 50% for channel identity'
    );

    // Strictly NO collapsible left sidebar dock or 88px/260px rail
    assert.doesNotMatch(
      pageSrc,
      /'88px 1fr'|'260px 1fr'/,
      'page.tsx must strictly NOT use the 88px/260px avatar dock rail used in /gaming'
    );

    // Live Telemetry Status Pill
    assert.match(
      cardSrc,
      /ACTIVE MONITORING/,
      'ChannelTelemetryCard must display live ACTIVE MONITORING telemetry readout'
    );
    assert.match(
      cardSrc,
      /MONITORING PAUSED/,
      'ChannelTelemetryCard must display MONITORING PAUSED when inactive'
    );

    // Category Badge
    assert.match(
      cardSrc,
      /🎮 Gaming|🎙️ Podcast|🌐 Others/,
      'ChannelTelemetryCard must display category badge'
    );

    // Action Controls Toolbar
    assert.match(cardSrc, /⚙️ Profile/, 'Toolbar must have Profile button');
    assert.match(cardSrc, /🔍 Scan RSS/, 'Toolbar must have Scan RSS button');
    assert.match(cardSrc, /🎬 Videos/, 'Toolbar must have Discovered Videos toggle button');
    assert.match(cardSrc, /⏳ Batch/, 'Toolbar must have Historical Batch button');
    assert.match(cardSrc, /🗑️/, 'Toolbar must have Delete button');
  });

  await t.test('Contract 5: Zero Caption Burn-In Invariant', () => {
    assert.match(
      modalSrc,
      /caption_burn_in: false, \/\/ Strict zero caption burn-in invariant/,
      'Modal profile builder must enforce caption_burn_in: false'
    );
  });

  await t.test('Contract 6: Immutable File Diff Invariant (GamingSelectionModal.tsx)', () => {
    // Verify SHA-256 hash matches the baseline exactly
    const sha256 = crypto.createHash('sha256').update(protectedSrc).digest('hex');
    assert.strictEqual(
      sha256,
      '414152f1b8695897fa05d1eaae8f6a17489ae257e4b76cbc28d5ef1d943d8490',
      'GamingSelectionModal.tsx must maintain exact SHA-256 hash (0 git diff invariant)'
    );
  });

  await t.test('Contract 7: Atomic Destination Sync with Auto-Publish', () => {
    // Verify destination_channel_ids is included in updates before updateChannel call
    assert.match(
      pageSrc,
      /updates\.destination_channel_ids = destinationIds;[\s\S]*?await updateChannel\(channelId, updates\);/,
      'page.tsx must include destination_channel_ids in updates payload to prevent HTTP 422 race condition'
    );
    // Verify Auto clips count display label
    assert.match(
      modalSrc,
      /Target Clips Count \{clipsCount !== null \?/,
      'Modal must check clipsCount !== null before formatting clip count'
    );
    assert.match(
      modalSrc,
      /\(Auto — AI Decides\)/,
      'Modal must render (Auto — AI Decides) instead of empty ( clips) when clipsCount is null'
    );
  });

  await t.test('Contract 8: Channel Profile Logo & Channel Name Identity', () => {
    // Modal renders channel logo using channel.thumbnail_url
    assert.match(
      modalSrc,
      /\{channel\.thumbnail_url \? \(\s*<img\s*src=\{channel\.thumbnail_url\}\s*alt=\{channel\.channel_name\}/,
      'Modal header must render channel logo image using channel.thumbnail_url'
    );

    // Modal renders channel name as profile title
    assert.match(
      modalSrc,
      /\{channel\.channel_name\} Profile/,
      'Modal header must render {channel.channel_name} Profile as profile name'
    );

    // Profile builder stores profile_name and channel_logo_url
    assert.match(
      modalSrc,
      /profile_name:\s*channel\.channel_name/,
      'Modal buildProfile must persist profile_name matching channel_name'
    );
  });

  await t.test('Contract 9: Ascending Tab Progression in Area Setup (Clean Framing in Tab 1, Progressive Hook & Captions)', () => {
    // Tab 1 must hide hook heading
    assert.match(
      selectorSrc,
      /activeWorkflowTab === 'area'[\s\S]*?hookHeadingEnabled=\{(?:activeWorkflowTab === 'area' \? false : Boolean\(hookHeadingEnabled\)|false)\}/,
      'LiveGamingRegionSelector must hide hook heading when activeWorkflowTab is area'
    );

    // Tab 3 must enable captions
    assert.match(
      selectorSrc,
      /activeWorkflowTab === 'captions'[\s\S]*?captionEnabled=\{(?:activeWorkflowTab === 'captions'|true)\}/,
      'LiveGamingRegionSelector must enable captions only in captions tab'
    );

    // Caption rect handler wired
    assert.match(
      selectorSrc,
      /onChangeCaptionRect=\{handleSelectCaptionRect\}/,
      'LiveGamingRegionSelector must wire handleSelectCaptionRect'
    );
  });

  await t.test('Contract 10: Rich Caption Studio Selection & Unobstructed 9:16 Canvas Live Preview', () => {
    const canvasPath = path.resolve(__dirname, '../components/gaming/GamingCompositeCanvas.tsx');
    const overlayPath = path.resolve(__dirname, '../components/livestream/LiveCaptionPreviewOverlay.tsx');
    const canvasSrc = fs.readFileSync(canvasPath, 'utf8');
    const overlaySrc = fs.existsSync(overlayPath) ? fs.readFileSync(overlayPath, 'utf8') : '';
    const captionComponentSrc = overlaySrc || canvasSrc;

    // Selector mounts CaptionPreviewSelector without quick position shortcuts
    assert.match(
      selectorSrc,
      /<CaptionPreviewSelector[\s\S]*?value=\{activeCaptionStyle\}[\s\S]*?onChange=\{handleSelectCaptionStyle\}/,
      'LiveGamingRegionSelector Tab 3 must mount CaptionPreviewSelector with activeCaptionStyle and handleSelectCaptionStyle'
    );
    assert.doesNotMatch(
      selectorSrc,
      /Caption Quick Position/,
      'LiveGamingRegionSelector Tab 3 must not include Caption Quick Position shortcuts'
    );

    // Canvas renders live animated demo statement inside the box without any header badge
    assert.doesNotMatch(
      canvasSrc,
      /💬 Captions/,
      'GamingCompositeCanvas must have removed the header badge completely'
    );
    assert.match(
      captionComponentSrc,
      /\{renderLiveCaptionPreview\(captionStyle,\s*demoPhraseIdx\)\}/,
      'GamingCompositeCanvas / LiveCaptionPreviewOverlay must render live animated caption preview with demoPhraseIdx inside the box'
    );
    assert.match(
      captionComponentSrc,
      /CLIPFORGE_DEMO_PHRASES[\s\S]*?CLIPFORGE[\s\S]*?AUTOMATION/,
      'GamingCompositeCanvas / LiveCaptionPreviewOverlay must render the ClipForge demo statement inside caption styles'
    );

    // Canvas handleCaptionPointerDown has e.preventDefault()
    assert.match(
      captionComponentSrc,
      /const handleCaptionPointerDown = \(e: React\.PointerEvent[\s\S]*?e\.preventDefault\(\);[\s\S]*?e\.stopPropagation\(\);/,
      'GamingCompositeCanvas / LiveCaptionPreviewOverlay handleCaptionPointerDown must call e.preventDefault() and e.stopPropagation()'
    );
  });
});
