import { chromium } from 'playwright';
import fs from 'fs';

const ARTIFACT_DIR = 'C:/Users/Chinmaygouda/.gemini/antigravity/brain/e57be485-0b37-45b3-9624-f5c62f6f0e2f';

// HTML Template for Pop-Up Settings Modal Side-by-Side Comparison
const modalComparisonHtml = `
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  body { background: #090d16; color: #f8fafc; padding: 32px; width: 1600px; height: 1000px; display: flex; flex-direction: column; gap: 20px; }
  
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 16px; }
  .title { font-size: 26px; font-weight: 800; background: linear-gradient(135deg, #60a5fa, #a78bfa, #f472b6); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
  .subtitle { font-size: 14px; color: #94a3b8; margin-top: 4px; }
  .tag { background: rgba(99, 102, 241, 0.2); border: 1px solid rgba(99, 102, 241, 0.4); color: #c7d2fe; padding: 6px 14px; border-radius: 20px; font-size: 13px; font-weight: 700; }

  .comparison-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; flex: 1; }
  
  .column { background: #0f172a; border-radius: 16px; border: 1px solid rgba(255,255,255,0.08); padding: 24px; display: flex; flex-direction: column; gap: 16px; position: relative; overflow: hidden; }
  .column.updated { border: 2px solid #8b5cf6; box-shadow: 0 0 35px rgba(139, 92, 246, 0.25); background: linear-gradient(180deg, rgba(30, 27, 75, 0.5) 0%, rgba(15, 23, 42, 0.8) 100%); }
  
  .badge-col { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 8px; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; width: fit-content; }
  .badge-present { background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.35); color: #fca5a5; }
  .badge-updated { background: linear-gradient(135deg, #10b981, #6366f1); color: #ffffff; box-shadow: 0 2px 10px rgba(16, 185, 129, 0.4); }

  /* PRESENT MOCKUP STYLING */
  .mock-modal-present { background: #1e293b; border-radius: 12px; border: 1px solid #334155; padding: 20px; flex: 1; display: flex; flex-direction: column; gap: 14px; opacity: 0.85; }
  .critique-box { background: rgba(239, 68, 68, 0.08); border-left: 3px solid #ef4444; padding: 10px 14px; border-radius: 4px; font-size: 12.5px; color: #fca5a5; line-height: 1.5; }

  /* UPDATED MOCKUP STYLING */
  .mock-modal-updated { background: rgba(15, 23, 42, 0.85); backdrop-filter: blur(16px); border-radius: 16px; border: 1px solid rgba(255,255,255,0.12); padding: 24px; flex: 1; display: flex; flex-direction: column; gap: 18px; box-shadow: 0 20px 40px rgba(0,0,0,0.6); }
  .benefit-box { background: rgba(16, 185, 129, 0.08); border-left: 3px solid #10b981; padding: 10px 14px; border-radius: 4px; font-size: 12.5px; color: #6ee7b7; line-height: 1.5; }

  /* STEPS WIZARD */
  .stepper { display: flex; gap: 10px; background: rgba(255,255,255,0.04); padding: 6px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.08); }
  .step-pill { flex: 1; padding: 8px 12px; border-radius: 8px; font-size: 12px; font-weight: 700; text-align: center; color: #94a3b8; }
  .step-pill.active { background: linear-gradient(135deg, #6366f1, #8b5cf6); color: #fff; box-shadow: 0 2px 10px rgba(99, 102, 241, 0.4); }

  /* CATEGORY CARDS */
  .cat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .cat-card-updated { background: rgba(255,255,255,0.03); border: 1.5px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 8px; cursor: pointer; transition: all 0.2s; position: relative; }
  .cat-card-updated.selected { border: 2px solid #10b981; background: linear-gradient(180deg, rgba(16, 185, 129, 0.12) 0%, rgba(16, 185, 129, 0.02) 100%); box-shadow: 0 0 20px rgba(16, 185, 129, 0.25); }
  
  .cat-icon { font-size: 26px; }
  .cat-title { font-size: 14px; font-weight: 700; color: #f8fafc; }
  .cat-desc { font-size: 11px; color: #94a3b8; line-height: 1.4; }
  .cat-chip { font-size: 10px; padding: 2px 8px; border-radius: 20px; background: rgba(16, 185, 129, 0.2); color: #34d399; font-weight: 700; width: fit-content; }

  /* PILL SELECTOR */
  .pill-row { display: flex; gap: 8px; }
  .pill-btn { flex: 1; padding: 8px; border-radius: 8px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); color: #cbd5e1; font-size: 12px; font-weight: 700; text-align: center; }
  .pill-btn.active { background: #8b5cf6; border-color: #a78bfa; color: #fff; box-shadow: 0 2px 10px rgba(139, 92, 246, 0.4); }

  /* TOGGLE SWITCH */
  .toggle-row { display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.03); padding: 12px 14px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.08); }
  .switch-active { width: 44px; height: 24px; border-radius: 12px; background: #10b981; position: relative; display: flex; align-items: center; justify-content: flex-end; padding: 2px; box-shadow: 0 0 10px rgba(16, 185, 129, 0.5); }
  .switch-knob { width: 20px; height: 20px; border-radius: 50%; background: #fff; }

  /* BUTTONS */
  .action-btn-updated { background: linear-gradient(135deg, #10b981 0%, #6366f1 100%); color: #fff; border: none; padding: 14px; border-radius: 10px; font-size: 14px; font-weight: 800; display: flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 4px 16px rgba(16, 185, 129, 0.4); }
</style>
</head>
<body>

  <div class="header">
    <div>
      <div class="title">ClipForge Channel Pop-Up Settings UI — Comparison Analysis</div>
      <div class="subtitle">Side-by-side architectural visualization: Present Pop-Up vs. Updated High-Conversion Pop-Up</div>
    </div>
    <div class="tag">UI/UX Evolution Specification</div>
  </div>

  <div class="comparison-grid">

    <!-- PRESENT UI -->
    <div class="column">
      <div class="badge-col badge-present">⚠️ Present UI (Current State)</div>
      
      <div class="critique-box">
        <strong>Current Pain Points:</strong><br>
        • Long, single-page vertical scroll with cluttered sections.<br>
        • Flat card styling without visual category hierarchy.<br>
        • Standard textboxes and dropdowns requiring unnecessary clicking.<br>
        • Auto-publish toggle is easy to overlook at the bottom.
      </div>

      <div class="mock-modal-present">
        <div style="display: flex; gap: 10px; align-items: center; border-bottom: 1px solid #334155; padding-bottom: 12px;">
          <div style="width: 40px; height: 40px; border-radius: 8px; background: #475569; display: flex; align-items: center; justify-content: center; font-size: 18px;">📺</div>
          <div>
            <div style="font-size: 14px; font-weight: 700;">Mythpat Profile Settings</div>
            <div style="font-size: 11px; color: #94a3b8;">Monitored Channel: Mythpat</div>
          </div>
        </div>

        <div style="font-size: 12px; font-weight: 700; color: #f59e0b;">1. Channel Category (Mandatory)</div>
        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px;">
          <div style="border: 1px solid #475569; padding: 10px; border-radius: 8px; font-size: 11px;">🎮 Gaming</div>
          <div style="border: 1px solid #334155; padding: 10px; border-radius: 8px; font-size: 11px; opacity: 0.6;">🎙️ Podcast</div>
          <div style="border: 1px solid #334155; padding: 10px; border-radius: 8px; font-size: 11px; opacity: 0.6;">⚡ Others</div>
        </div>

        <div style="font-size: 12px; font-weight: 700;">2. Clipping Settings</div>
        <div style="display: flex; gap: 8px;">
          <div style="flex: 1; border: 1px solid #334155; padding: 8px; border-radius: 6px; font-size: 11px;">Clips: 3 Clips</div>
          <div style="flex: 1; border: 1px solid #334155; padding: 8px; border-radius: 6px; font-size: 11px;">Duration: 30s</div>
        </div>

        <div style="font-size: 12px; font-weight: 700;">3. Destination Routing</div>
        <div style="border: 1px solid #334155; padding: 10px; border-radius: 6px; font-size: 11px; color: #94a3b8;">
          [ ] Enable Auto-Publish (Unchecked)<br>
          Select Destination Channel...
        </div>

        <div style="margin-top: auto; display: flex; gap: 10px;">
          <button style="flex: 1; padding: 10px; background: #334155; border: none; border-radius: 6px; color: #fff; font-size: 12px;">Save Profile</button>
          <button style="flex: 1; padding: 10px; background: #4f46e5; border: none; border-radius: 6px; color: #fff; font-size: 12px;">Save & Next → Setup Framing</button>
        </div>
      </div>
    </div>

    <!-- UPDATED UI -->
    <div class="column updated">
      <div class="badge-col badge-updated">✨ Updated UI (High-Conversion Glassmorphism)</div>

      <div class="benefit-box">
        <strong>Key Architectural Enhancements:</strong><br>
        • <strong>3-Step Interactive Wizard:</strong> Breaks configuration into natural, digestible stages.<br>
        • <strong>Vibrant AI Director Cards:</strong> Glowing ambient neon borders with live AI capability chips.<br>
        • <strong>Tactile Segmented Pill Controls:</strong> One-click preset snapping for clips and duration.<br>
        • <strong>High-Visibility Toggle Switch:</strong> Glowing emerald switch for auto-publishing routing.
      </div>

      <div class="mock-modal-updated">
        <!-- Header -->
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 12px;">
          <div style="display: flex; gap: 12px; align-items: center;">
            <div style="width: 44px; height: 44px; border-radius: 10px; background: linear-gradient(135deg, #ff0000, #b91c1c); display: flex; align-items: center; justify-content: center; font-size: 22px; box-shadow: 0 4px 12px rgba(239, 68, 68, 0.4);">🔥</div>
            <div>
              <div style="display: flex; gap: 8px; align-items: center;">
                <span style="font-size: 16px; font-weight: 800;">Mythpat</span>
                <span style="font-size: 10px; background: rgba(16, 185, 129, 0.2); color: #34d399; padding: 2px 8px; border-radius: 20px; font-weight: 800; border: 1px solid rgba(16, 185, 129, 0.3);">● 24/7 AUTO-MONITOR</span>
              </div>
              <div style="font-size: 11.5px; color: #94a3b8; margin-top: 2px;">YouTube ID: UC_x5XG1OV2P6uZZ5FSM9Ttw • 14.8M Subscribers</div>
            </div>
          </div>
          <div style="font-size: 16px; color: #64748b; cursor: pointer;">✕</div>
        </div>

        <!-- 3-Step Wizard Breadcrumbs -->
        <div class="stepper">
          <div class="step-pill active">1. Category & AI Director ✓</div>
          <div class="step-pill">2. Clipping & Framing Rules</div>
          <div class="step-pill">3. Auto-Publish Destinations</div>
        </div>

        <!-- Vibrant Category Cards -->
        <div class="cat-grid">
          <div class="cat-card-updated selected">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span class="cat-icon">🎮</span>
              <span class="cat-chip">AI SELECTED</span>
            </div>
            <div class="cat-title">Gaming Streamer</div>
            <div class="cat-desc">Dual-region 9:16 layout. Automated facecam detection + gameplay pan tracking.</div>
          </div>

          <div class="cat-card-updated">
            <span class="cat-icon">🎙️</span>
            <div class="cat-title">Podcast & Talk Show</div>
            <div class="cat-desc">Multi-speaker active camera cuts with diarization & face tracking.</div>
          </div>

          <div class="cat-card-updated">
            <span class="cat-icon">⚡</span>
            <div class="cat-title">General / Highlights</div>
            <div class="cat-desc">High-engagement viral moment detection with centered subject crop.</div>
          </div>
        </div>

        <!-- Tactile Pill Controls -->
        <div>
          <div style="font-size: 12px; font-weight: 700; color: #cbd5e1; margin-bottom: 6px;">Clips to Generate per Video:</div>
          <div class="pill-row">
            <div class="pill-btn">1 Clip</div>
            <div class="pill-btn active">3 Clips</div>
            <div class="pill-btn">5 Clips</div>
            <div class="pill-btn">10 Clips</div>
            <div class="pill-btn">🤖 Auto</div>
          </div>
        </div>

        <!-- Auto-Publish Toggle -->
        <div class="toggle-row">
          <div>
            <div style="font-size: 13px; font-weight: 700; color: #f8fafc;">🚀 Continuous Auto-Publish to Destination Channel</div>
            <div style="font-size: 11px; color: #94a3b8; margin-top: 2px;">Pushes approved vertical shorts directly to YouTube without manual approval.</div>
          </div>
          <div class="switch-active"><div class="switch-knob"></div></div>
        </div>

        <!-- Primary Action -->
        <button class="action-btn-updated">
          <span>Save Profile & Next → 🎯 Setup Dual-Region Framing</span>
          <span>⚡</span>
        </button>
      </div>
    </div>

  </div>

</body>
</html>
`;

// HTML Template for Monitoring Dashboard UI Comparison
const dashboardComparisonHtml = `
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  body { background: #080c14; color: #f8fafc; padding: 32px; width: 1600px; height: 1000px; display: flex; flex-direction: column; gap: 20px; }
  
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 16px; }
  .title { font-size: 26px; font-weight: 800; background: linear-gradient(135deg, #10b981, #3b82f6, #8b5cf6); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
  .subtitle { font-size: 14px; color: #94a3b8; margin-top: 4px; }
  .tag { background: rgba(16, 185, 129, 0.2); border: 1px solid rgba(16, 185, 129, 0.4); color: #6ee7b7; padding: 6px 14px; border-radius: 20px; font-size: 13px; font-weight: 700; }

  .comparison-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; flex: 1; }
  
  .column { background: #0f172a; border-radius: 16px; border: 1px solid rgba(255,255,255,0.08); padding: 24px; display: flex; flex-direction: column; gap: 16px; position: relative; overflow: hidden; }
  .column.updated { border: 2px solid #10b981; box-shadow: 0 0 35px rgba(16, 185, 129, 0.25); background: linear-gradient(180deg, rgba(6, 78, 59, 0.3) 0%, rgba(15, 23, 42, 0.8) 100%); }
  
  .badge-col { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 8px; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; width: fit-content; }
  .badge-present { background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.35); color: #fca5a5; }
  .badge-updated { background: linear-gradient(135deg, #10b981, #06b6d4); color: #ffffff; box-shadow: 0 2px 10px rgba(16, 185, 129, 0.4); }

  .critique-box { background: rgba(239, 68, 68, 0.08); border-left: 3px solid #ef4444; padding: 10px 14px; border-radius: 4px; font-size: 12.5px; color: #fca5a5; line-height: 1.5; }
  .benefit-box { background: rgba(16, 185, 129, 0.08); border-left: 3px solid #10b981; padding: 10px 14px; border-radius: 4px; font-size: 12.5px; color: #6ee7b7; line-height: 1.5; }

  /* PRESENT MOCKUP */
  .mock-dash-present { background: #1e293b; border-radius: 12px; border: 1px solid #334155; padding: 18px; flex: 1; display: flex; flex-direction: column; gap: 14px; opacity: 0.85; }

  /* UPDATED MOCKUP */
  .mock-dash-updated { background: rgba(15, 23, 42, 0.85); backdrop-filter: blur(16px); border-radius: 16px; border: 1px solid rgba(255,255,255,0.12); padding: 20px; flex: 1; display: flex; flex-direction: column; gap: 16px; box-shadow: 0 20px 40px rgba(0,0,0,0.6); }

  /* TELEMETRY RADAR */
  .telemetry-bar { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
  .tel-chip { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; padding: 10px 12px; }
  .tel-num { font-size: 18px; font-weight: 800; color: #f8fafc; }
  .tel-lbl { font-size: 11px; color: #94a3b8; margin-top: 2px; }

  /* CHANNEL CARD UPDATED */
  .channel-card-new { background: rgba(255,255,255,0.03); border: 1.5px solid rgba(255,255,255,0.08); border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 12px; transition: all 0.2s; position: relative; }
  .channel-card-new:hover { border-color: rgba(16, 185, 129, 0.4); background: rgba(16, 185, 129, 0.04); }

  .radar-dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; box-shadow: 0 0 10px #10b981; display: inline-block; animation: pulse 1.5s infinite; }
  
  .filter-bar { display: flex; gap: 8px; align-items: center; }
  .filter-pill { padding: 6px 14px; border-radius: 20px; font-size: 12px; font-weight: 700; background: rgba(255,255,255,0.05); color: #94a3b8; cursor: pointer; }
  .filter-pill.active { background: #10b981; color: #fff; box-shadow: 0 2px 8px rgba(16, 185, 129, 0.4); }

  .quick-actions { display: flex; gap: 8px; }
  .q-btn { padding: 6px 12px; border-radius: 6px; font-size: 11px; font-weight: 700; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); color: #cbd5e1; cursor: pointer; }
  .q-btn:hover { background: rgba(255,255,255,0.12); color: #fff; }
</style>
</head>
<body>

  <div class="header">
    <div>
      <div class="title">ClipForge 24/7 Channel Monitoring Dashboard — Comparison Analysis</div>
      <div class="subtitle">Side-by-side architectural visualization: Present Dashboard vs. Updated Real-Time Monitoring Hub</div>
    </div>
    <div class="tag">System Telemetry & Controls</div>
  </div>

  <div class="comparison-grid">

    <!-- PRESENT UI -->
    <div class="column">
      <div class="badge-col badge-present">⚠️ Present Monitoring UI</div>
      
      <div class="critique-box">
        <strong>Current Limitations:</strong><br>
        • Plain list layout without real-time active status animation.<br>
        • No countdown indicator showing when the next 20-second RSS scan occurs.<br>
        • Action buttons (Pause, Settings, Framing) are scattered and require deep navigation.<br>
        • No filter or search across multiple active channels.
      </div>

      <div class="mock-dash-present">
        <div style="font-size: 14px; font-weight: 700; border-bottom: 1px solid #334155; padding-bottom: 8px;">
          ➕ Add Monitored Channel
        </div>
        <div style="display: flex; gap: 8px;">
          <div style="flex: 1; border: 1px solid #334155; padding: 8px; border-radius: 6px; font-size: 11px; color: #64748b;">https://youtube.com/@channel</div>
          <button style="padding: 8px 14px; background: #3b82f6; border: none; border-radius: 6px; color: #fff; font-size: 11px;">Add Channel</button>
        </div>

        <div style="font-size: 13px; font-weight: 700; margin-top: 8px;">📡 Monitored Profiles (1)</div>
        <div style="border: 1px solid #334155; padding: 12px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center;">
          <div>
            <div style="font-size: 13px; font-weight: 700;">Mythpat</div>
            <div style="font-size: 11px; color: #10b981;">● Active Monitoring</div>
          </div>
          <div style="display: flex; gap: 6px;">
            <button style="padding: 4px 8px; font-size: 10px; background: #334155; border: none; border-radius: 4px; color: #fff;">Profile Settings</button>
            <button style="padding: 4px 8px; font-size: 10px; background: #334155; border: none; border-radius: 4px; color: #fff;">Pause</button>
          </div>
        </div>

        <div style="font-size: 13px; font-weight: 700; margin-top: 8px;">📊 Global Monitoring Dashboard</div>
        <div style="font-size: 11px; color: #94a3b8; line-height: 1.6;">
          Total Profiles: 1<br>
          Active 24/7 Monitoring: 1<br>
          Historical Videos Processed: 3
        </div>
      </div>
    </div>

    <!-- UPDATED UI -->
    <div class="column updated">
      <div class="badge-col badge-updated">✨ Updated Live Monitoring Hub</div>

      <div class="benefit-box">
        <strong>Key Architectural Enhancements:</strong><br>
        • <strong>Live Heartbeat Telemetry:</strong> Real-time radar ping dot & reverse scan countdown ring.<br>
        • <strong>Integrated Channel Health Chips:</strong> Immediate visibility into clips count, queue, and publish destination.<br>
        • <strong>One-Click Hover Action Toolbar:</strong> Quick access to Settings, Framing, Manual Scan, and Pause.<br>
        • <strong>Smart Search & Category Filter:</strong> Instant sorting between Gaming, Podcast, and Active channels.
      </div>

      <div class="mock-dash-updated">
        <!-- Telemetry Status Bar -->
        <div class="telemetry-bar">
          <div class="tel-chip">
            <div class="tel-num" style="color: #34d399;"><span class="radar-dot" style="margin-right: 6px;"></span>3 Active</div>
            <div class="tel-lbl">24/7 Polling Daemons</div>
          </div>
          <div class="tel-chip">
            <div class="tel-num" style="color: #60a5fa;">⏱️ 14s</div>
            <div class="tel-lbl">Next RSS Auto-Scan</div>
          </div>
          <div class="tel-chip">
            <div class="tel-num" style="color: #a78bfa;">18 Clips</div>
            <div class="tel-lbl">Generated Today</div>
          </div>
          <div class="tel-chip">
            <div class="tel-num" style="color: #f472b6;">⚡ 100%</div>
            <div class="tel-lbl">Worker Health Rate</div>
          </div>
        </div>

        <!-- Filter & Search Toolbar -->
        <div class="filter-bar">
          <div class="filter-pill active">All Channels (3)</div>
          <div class="filter-pill">● Active Only (3)</div>
          <div class="filter-pill">🎮 Gaming (2)</div>
          <div class="filter-pill">🎙️ Podcasts (1)</div>
          <div style="margin-left: auto; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 20px; padding: 4px 12px; font-size: 11px; color: #94a3b8;">
            🔍 Search channels...
          </div>
        </div>

        <!-- Premium Monitored Channel Card -->
        <div class="channel-card-new">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div style="display: flex; gap: 12px; align-items: center;">
              <div style="width: 44px; height: 44px; border-radius: 12px; background: linear-gradient(135deg, #ef4444, #991b1b); display: flex; align-items: center; justify-content: center; font-size: 20px; box-shadow: 0 4px 12px rgba(239, 68, 68, 0.35);">🔥</div>
              <div>
                <div style="display: flex; gap: 8px; align-items: center;">
                  <span style="font-size: 15px; font-weight: 800;">Mythpat</span>
                  <span style="font-size: 10px; background: rgba(16, 185, 129, 0.2); color: #34d399; padding: 2px 8px; border-radius: 20px; font-weight: 800; border: 1px solid rgba(16, 185, 129, 0.3);"><span class="radar-dot" style="margin-right: 4px;"></span>LIVE 24/7</span>
                  <span style="font-size: 10px; background: rgba(99, 102, 241, 0.2); color: #a5b4fc; padding: 2px 8px; border-radius: 20px; font-weight: 800;">🎮 Dual-Region</span>
                </div>
                <div style="font-size: 11px; color: #94a3b8; margin-top: 3px;">Auto-Publishing to: <strong style="color: #cbd5e1;">Mythpat Shorts Official</strong> • Scan interval: 20s</div>
              </div>
            </div>
            <div style="text-align: right;">
              <div style="font-size: 16px; font-weight: 800; color: #38bdf8;">12 Clips</div>
              <div style="font-size: 10px; color: #94a3b8;">4 videos checked</div>
            </div>
          </div>

          <!-- Quick Action Toolbar -->
          <div style="display: flex; justify-content: space-between; align-items: center; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 10px;">
            <div style="font-size: 11px; color: #6ee7b7; display: flex; align-items: center; gap: 6px;">
              <span>✓ Continuous background watcher active</span>
            </div>
            <div class="quick-actions">
              <button class="q-btn">⚙️ Profile Settings</button>
              <button class="q-btn">📐 Framing Setup</button>
              <button class="q-btn">🔄 Scan Now</button>
              <button class="q-btn" style="color: #fca5a5;">⏸️ Pause</button>
            </div>
          </div>
        </div>

      </div>
    </div>

  </div>

</body>
</html>
`;

async function generateComparisonImages() {
  const browser = await chromium.launch({ headless: true });

  // 1. Generate Pop-Up Settings Modal Comparison Image
  const page1 = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page1.setContent(modalComparisonHtml);
  await page1.screenshot({ path: `${ARTIFACT_DIR}/comparison_popup_modal_ui.png` });
  console.log('✅ Generated comparison_popup_modal_ui.png');

  // 2. Generate Monitoring Dashboard UI Comparison Image
  const page2 = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page2.setContent(dashboardComparisonHtml);
  await page2.screenshot({ path: `${ARTIFACT_DIR}/comparison_monitoring_dashboard_ui.png` });
  console.log('✅ Generated comparison_monitoring_dashboard_ui.png');

  await browser.close();
}

generateComparisonImages().catch(err => console.error(err));

