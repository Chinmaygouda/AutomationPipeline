# Phase 4: Keyword Emoji Injection Engine

## 🎯 Goal
Increase visual engagement by automatically identifying high-energy keywords in the transcript and injecting matching emojis next to the words in the burned captions (similar to Captions/Submagic).

---

## 🛠️ Implementation Tasks

### 1. Keyword-to-Emoji Dictionary
- Define a dictionary mapping common high-energy words to emojis in a configuration file or directly inside [clip_cutter.py](file:///d:/automation%20video%20clips/clipforge/backend/services/clip_cutter.py):
  ```python
  EMOJI_MAP = {
      "fire": "🔥", "lit": "🔥", "hot": "🔥",
      "money": "💰", "cash": "💰", "rich": "💰", "dollar": "💵",
      "mind": "🤯", "brain": "🤯", "crazy": "🤯", "insane": "🤯",
      "stop": "🛑", "wait": "⏱️",
      "heart": "❤️", "love": "❤️",
      "cry": "😭", "sad": "😢",
      "laugh": "😂", "lol": "😂", "funny": "😂",
      "warning": "⚠️", "danger": "⚠️",
      "target": "🎯", "goal": "🎯",
      "growth": "📈", "up": "📈", "down": "📉",
      "win": "🏆", "winner": "🏆", "trophy": "🏆",
      "time": "⏰", "watch": "⌚",
      "question": "❓", "idea": "💡", "light": "💡"
  }
  ```

### 2. Injector Integration in ASS Subtitle Generator
- Write an injector function `inject_emojis(words: list[dict]) -> list[dict]`:
  - Iterates over word-level objects.
  - Strips punctuation from the word to look it up in `EMOJI_MAP`.
  - If a match is found: append the corresponding emoji character to the word text (e.g. `word["word"] = f'{word["word"]} 💰'`).
- Call this function right before chunking the words in `generate_ass`.

---

## 🚀 Deployment Status
- **Post-Phase Action**: Do not deploy immediately. Combine with **Phase 5** (Brand Overlays & Layouts) for a major media processing update.
