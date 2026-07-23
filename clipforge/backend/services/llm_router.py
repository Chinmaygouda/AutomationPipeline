"""
Unified Dynamic LLM Router — dynamically discovers, ranks, and queries
models across OpenRouter, Nvidia NIM, and local Ollama with automatic failover.
"""
import time
import httpx
import re
import json
from typing import Optional, List, Dict, Any
from backend.core.config import settings

# In-memory registry cache
_cached_models: Optional[List[Dict[str, Any]]] = None
_last_fetch_time: float = 0.0
CACHE_TTL = 3600  # 1 hour


async def fetch_openrouter_models() -> List[Dict[str, Any]]:
    """Fetch active models list from OpenRouter."""
    global _cached_models, _last_fetch_time
    now = time.time()

    if _cached_models and (now - _last_fetch_time < CACHE_TTL):
        return _cached_models

    url = "https://openrouter.ai/api/v1/models"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(url)
            if response.status_code == 200:
                data = response.json()
                models = data.get("data", [])
                if models:
                    _cached_models = models
                    _last_fetch_time = now
                    return _cached_models
    except Exception as e:
        print(f"[LLM Router] Failed to fetch OpenRouter models registry: {e}")

    # Return previous cache if network request failed, otherwise return empty list
    return _cached_models or []


def rank_models(models: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Ranks the models according to viral moment application requirements.
    Rules:
    - Prefer completely FREE models (pricing prompt == 0.00 and pricing completion == 0.00).
    - Prefer reasoning / instruction-dense models (deepseek-r1, llama-3.3, qwen-2.5-72b, gemini-2.5-flash).
    - Exclude models with tiny context windows (< 4096 tokens).
    """
    ranked_list = []

    for m in models:
        model_id = m.get("id", "").lower()
        context_length = m.get("context_length", 2048)

        # 1. Filter out models with low context window
        if context_length < 4096:
            continue

        pricing = m.get("pricing", {})
        prompt_price = float(pricing.get("prompt", 0.0))
        completion_price = float(pricing.get("completion", 0.0))

        score = 0.0

        # 2. Prefer Free Models (massive boost)
        is_free = (prompt_price == 0.0 and completion_price == 0.0)
        if is_free:
            score += 1000.0
        else:
            # Penalize price (higher cost = lower score)
            score -= (prompt_price + completion_price) * 100000.0

        # 3. Boost reasoning & quality instruction models
        if "deepseek-r1" in model_id or "reasoning" in model_id:
            score += 300.0
        elif "llama-3.3" in model_id or "llama-3-70b" in model_id:
            score += 150.0
        elif "qwen" in model_id and "72b" in model_id:
            score += 150.0
        elif "gemini-2.5" in model_id or "gemini-flash" in model_id:
            score += 120.0
        elif "llama-3" in model_id or "mistral-7b" in model_id or "gemma-2" in model_id:
            score += 50.0

        # Keep track of key metadata
        ranked_list.append({
            "id": m.get("id"),
            "name": m.get("name"),
            "score": score,
            "is_free": is_free,
            "context_window": context_length,
            "prompt_price": prompt_price,
            "completion_price": completion_price
        })

    # Sort in descending order of score
    ranked_list.sort(key=lambda x: x["score"], reverse=True)
    return ranked_list


async def get_ranked_openrouter_models() -> List[Dict[str, Any]]:
    """Retrieve and rank OpenRouter models."""
    models = await fetch_openrouter_models()
    if not models:
        # Hardcoded fallback list if OpenRouter models registry API is down
        return [
            {"id": "deepseek/deepseek-r1:free",              "name": "DeepSeek R1 (Free)",        "is_free": True,  "score": 1300},
            {"id": "meta-llama/llama-3.3-70b-instruct:free", "name": "Llama 3.3 70B (Free)",      "is_free": True,  "score": 1150},
            {"id": "google/gemini-2.5-flash",                "name": "Gemini 2.5 Flash",          "is_free": False, "score": 120},
            {"id": "meta-llama/llama-3.3-70b-instruct",      "name": "Llama 3.3 70B Instruct",   "is_free": False, "score": 150},
        ]
    return rank_models(models)


async def query_openrouter(prompt: str, model_id: str) -> str:
    """Send chat completion to OpenRouter API."""
    url = "https://openrouter.ai/api/v1/chat/completions"
    headers = {
        "Authorization": f"Bearer {settings.OPENROUTER_API_KEY}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://clipforge.net",
        "X-Title": "ClipForge App"
    }
    payload = {
        "model": model_id,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.3
    }

    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.post(url, headers=headers, json=payload)
        response.raise_for_status()
        res_json = response.json()
        return res_json["choices"][0]["message"]["content"]


async def query_nvidia_nim(prompt: str) -> str:
    """Send chat completion to Nvidia NIM API."""
    url = "https://integrate.api.nvidia.com/v1/chat/completions"
    headers = {
        "Authorization": f"Bearer {settings.NVIDIA_API_KEY}",
        "Content-Type": "application/json"
    }
    payload = {
        "model": settings.NVIDIA_MODEL,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.3
    }

    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.post(url, headers=headers, json=payload)
        response.raise_for_status()
        res_json = response.json()
        return res_json["choices"][0]["message"]["content"]


async def query_local_ollama(prompt: str) -> str:
    """Send generation request to local Ollama."""
    url = f"{settings.OLLAMA_BASE_URL}/api/generate"
    payload = {
        "model": settings.OLLAMA_ORCHESTRATOR_MODEL,
        "prompt": prompt,
        "stream": False,
        "options": {"temperature": 0.3, "num_predict": 500}
    }

    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await client.post(url, json=payload)
        response.raise_for_status()
        result = response.json()
        return result.get("response", "")


async def route_and_generate(prompt: str) -> str:
    """
    Main orchestration entry point:
    1. Try OpenRouter — free models first, then top ranked as fallback.
    2. Try Nvidia NIM (if key set).
    3. Try local Ollama only if it responds to a ping within 2 s.
    4. Raise RuntimeError with full per-provider diagnostics.
    """
    errors = []

    # ── 1. OpenRouter ─────────────────────────────────────────────────────────
    if settings.OPENROUTER_API_KEY and settings.OPENROUTER_API_KEY.strip():
        ranked = await get_ranked_openrouter_models()

        # Free models first, then top paid as fallback
        free_models = [m for m in ranked if m.get("is_free")]
        paid_models = [m for m in ranked if not m.get("is_free")]
        candidates  = free_models[:3] + paid_models[:2]

        if not candidates:
            print("[LLM Router] ⚠  No OpenRouter models in registry — using hardcoded fallback.")
            candidates = [
                {"id": "deepseek/deepseek-r1:free",              "is_free": True,  "score": 1300},
                {"id": "meta-llama/llama-3.3-70b-instruct:free", "is_free": True,  "score": 1150},
                {"id": "google/gemini-2.5-flash",                "is_free": False, "score": 120},
            ]

        for model_info in candidates:
            model_id = model_info["id"]
            label    = "FREE" if model_info.get("is_free") else "PAID"
            try:
                print(f"[LLM Router] → Trying OpenRouter [{label}]: {model_id}")
                result = await query_openrouter(prompt, model_id)
                if not result or not result.strip():
                    raise ValueError("Model returned empty or null content.")
                print(f"[LLM Router] ✅  OpenRouter '{model_id}' OK.")
                return result
            except httpx.HTTPStatusError as e:
                body = e.response.text[:300]
                msg  = f"HTTP {e.response.status_code} — {body}"
                print(f"[LLM Router] ❌  OpenRouter '{model_id}' failed: {msg}")
                errors.append(f"OpenRouter/{model_id}: {msg}")
            except Exception as e:
                print(f"[LLM Router] ❌  OpenRouter '{model_id}' error: {e}")
                errors.append(f"OpenRouter/{model_id}: {e}")
    else:
        print("[LLM Router] ⚠  OPENROUTER_API_KEY not set — skipping OpenRouter.")
        errors.append("OpenRouter: key not configured")

    # ── 2. Nvidia NIM ─────────────────────────────────────────────────────────
    if settings.NVIDIA_API_KEY and settings.NVIDIA_API_KEY.strip():
        try:
            print(f"[LLM Router] → Trying Nvidia NIM: {settings.NVIDIA_MODEL}")
            result = await query_nvidia_nim(prompt)
            if not result or not result.strip():
                raise ValueError("Model returned empty or null content.")
            print(f"[LLM Router] ✅  Nvidia NIM OK.")
            return result
        except httpx.HTTPStatusError as e:
            body = e.response.text[:300]
            msg  = f"HTTP {e.response.status_code} — {body}"
            print(f"[LLM Router] ❌  Nvidia NIM failed: {msg}")
            errors.append(f"Nvidia NIM: {msg}")
        except Exception as e:
            print(f"[LLM Router] ❌  Nvidia NIM error: {e}")
            errors.append(f"Nvidia NIM: {e}")
    else:
        print("[LLM Router] ⚠  NVIDIA_API_KEY not set — skipping Nvidia NIM.")
        errors.append("Nvidia NIM: key not configured")

    # ── 3. Ollama — ping first (2 s timeout), skip if not running ─────────────
    ollama_url = getattr(settings, "OLLAMA_BASE_URL", "http://localhost:11434").strip()
    ollama_reachable = False
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            ping = await client.get(f"{ollama_url}/api/tags")
        if ping.status_code == 200:
            ollama_reachable = True
    except Exception:
        pass

    if ollama_reachable:
        try:
            print(f"[LLM Router] → Ollama reachable — trying: {settings.OLLAMA_ORCHESTRATOR_MODEL}")
            result = await query_local_ollama(prompt)
            if not result or not result.strip():
                raise ValueError("Model returned empty or null content.")
            print(f"[LLM Router] ✅  Ollama OK.")
            return result
        except Exception as e:
            print(f"[LLM Router] ❌  Ollama failed: {e}")
            errors.append(f"Ollama: {e}")
    else:
        print(f"[LLM Router] ⚠  Ollama not reachable at {ollama_url} — skipping.")
        errors.append("Ollama: not running")

    # ── 4. All providers failed — print full diagnostics ──────────────────────
    print("\n[LLM Router] 🔴  ALL PROVIDERS FAILED:")
    for err in errors:
        print(f"  • {err}")
    print()
    raise RuntimeError(
        "All AI providers failed. Errors: " + " | ".join(errors)
    )
