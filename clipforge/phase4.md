# Phase 4: NLP Keyword Sentiment & Animated Contextual Auto-Emoji Engine

## 🎯 Goal
Analyze transcript sentiment and entity keywords across multiple languages (English, Spanish, Hindi, German, Japanese, Portuguese) using NLP to automatically inject energetic visual color palettes, keyphrase font scale pops, and contextually matched vector emojis into subtitle streams—providing head-to-head feature parity with Submagic and OpusClip while eliminating Linux/Docker font glyph rendering glitches.

---

## 🛠️ Implementation Tasks

### 1. Multi-Language NLP Sentiment & Entity Keyword Classifier
- **Target Files:** `backend/services/sentiment_analyzer.py` (NEW), `backend/services/caption_tokenizer.py`
- Build a multi-language NLP classifier supporting English (`en`), Spanish (`es`), Hindi (`hi`), German (`de`), Japanese (`ja`), and Portuguese (`pt`):
  - Maps multi-lingual keywords to high-visibility viral color profiles:
    - **`DANGER` / `ALERT` (Red `#FF0055`):** "stop", "never", "secret", "peligro", "zukunft", "khatra", "秘密"
    - **`MONEY` / `SUCCESS` (Gold Yellow `#FFE500`):** "money", "rich", "dinero", "geld", "paisa", "sucesso"
    - **`TECH` / `FUTURE` (Electric Cyan `#00F0FF`):** "ai", "future", "tech", "tecnología", "zukunft", "teknoloji"
    - **`ENERGY` / `GROWTH` (Neon Green `#00FF66`):** "growth", "rocket", "crecimiento", "waktu", "tarakki"
  - Generates scale-pop multipliers ($1.25\times$) and subtle text rotation ($\pm 3^\circ$) for keyphrase tokens.

### 2. Contextual Vector Emoji Mapping & Injection Engine
- **Target Files:** `backend/services/emoji_injector.py` (NEW), `backend/services/overlay_engine.py`
- Create a multi-lingual dictionary mapping 300+ viral keywords to high-resolution vector SVG / transparent PNG emoji assets:
  - "money" / "dinero" / "paisa" $\rightarrow$ `emoji_money_bag.png` (💰)
  - "fire" / "fuego" / "aag" $\rightarrow$ `emoji_fire.png` (🔥)
  - "idea" / "thought" $\rightarrow$ `emoji_lightbulb.png` (💡)
  - "rocket" / "growth" $\rightarrow$ `emoji_rocket.png` (🚀)
- Inject vector emoji graphics cleanly into the transparent PNG/WebM overlay engine alongside word tokens.
- **Cross-Platform Glitch Prevention:** Rendering emojis as explicit vector/PNG graphics completely eliminates Linux/Docker server "tofu box" font glyph bugs caused by unconfigured system TTF fonts.

### 3. Animated Emoji Pop & Floating Physics
- **Target File:** `backend/services/overlay_engine.py`
- Add entry animations for emojis:
  - **Pop-In:** Emoji scales from $0.0\times$ to $1.2\times$ then settles at $1.0\times$ over 100ms when phrase chunk appears.
  - **Bounce Float:** Subtle 4px vertical sine-wave bounce during phrase display time $[t_{start}, t_{end}]$.

---

## 🧪 Verification & Acceptance Criteria

1. **Multi-Language Sentiment Test:** Test Spanish and Hindi video clips. Confirm words like "dinero" and "khatra" trigger correct yellow/red color highlights.
2. **Emoji Rendering Test:** Verify emojis render as crisp transparent graphics in Linux/Docker containers without unrendered glyph boxes ("tofu boxes").
3. **Density Control Inspection:** Ensure emoji injections occur only on matched context words (maximum 1 emoji per 3-word phrase).
