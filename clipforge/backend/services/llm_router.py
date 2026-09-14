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

        # Identify models with negative pricing (usually meta-routers like openrouter/auto)
        is_dynamic_pricing = (prompt_price < 0 or completion_price < 0)

        # 2. Prefer Free Models (massive boost)
        is_free = (prompt_price == 0.0 and completion_price == 0.0)
        if is_free:
            score += 1000.0
        elif is_dynamic_pricing:
            score -= 500.0
        else:
            score -= (prompt_price + completion_price) * 100000.0

        # 3. Boost reasoning & quality instruction models (user prefers accuracy over speed)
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
    """Send chat completion to OpenRouter API with detailed progress logging."""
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

    start_time = time.time()
    print(f"[LLM Router] Sending request to OpenRouter ({model_id})...")
    print(f"[LLM Router] Waiting for response (Reasoning models like DeepSeek-R1 can take up to 90 seconds to think)...")

    # Increase timeout to 120s to allow full thinking time for reasoning models
    async with httpx.AsyncClient(timeout=120.0) as client:
        response = await client.post(url, headers=headers, json=payload)
        elapsed = time.time() - start_time
        print(f"[LLM Router] Response received in {elapsed:.1f} seconds (Status code: {response.status_code})")
        response.raise_for_status()
        res_json = response.json()
        
        # Check for OpenRouter API error payloads returned with 200 OK status
        if "error" in res_json:
            err_msg = res_json["error"].get("message", str(res_json["error"]))
            raise RuntimeError(f"OpenRouter API Error: {err_msg}")
            
        choices = res_json.get("choices")
        if not choices:
            raise RuntimeError(f"OpenRouter returned no choices. Response: {res_json}")
            
        content = choices[0].get("message", {}).get("content")
        if content is None:
            raise RuntimeError(f"OpenRouter returned null content (likely refusal or limit). Response: {res_json}")
            
        return content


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


async def route_and_generate(prompt: str, max_tokens: int = 1000) -> str:
    """
    Main orchestration entry point:
    1. Try user-configured model first.
    2. Try remaining ranked OpenRouter models (free first, then paid).
    3. Try Nvidia NIM (if key set).
    4. Raise RuntimeError with full per-provider diagnostics if all fail.
    """
    errors = []

    # ── 1. OpenRouter ─────────────────────────────────────────────────────────
    if settings.OPENROUTER_API_KEY and settings.OPENROUTER_API_KEY.strip():
        user_model = getattr(settings, "OPENROUTER_MODEL", None)
        if user_model and user_model.strip():
            try:
                print(f"[LLM Router] Trying user-configured model: {user_model}")
                return await query_openrouter(prompt, user_model)
            except Exception as e:
                print(f"[LLM Router] User model {user_model} failed: {e}. Trying fallback models...")
                errors.append(f"User model ({user_model}): {e}")

        ranked = await get_ranked_openrouter_models()
        free_models = [m for m in ranked if m.get("is_free")]
        paid_models = [m for m in ranked if not m.get("is_free")]
        candidates = free_models[:3] + paid_models[:2]

        for model_info in candidates:
            model_id = model_info["id"]
            if user_model and model_id == user_model:
                continue
            label = "FREE" if model_info.get("is_free") else "PAID"
            try:
                print(f"[LLM Router] -> Trying OpenRouter [{label}]: {model_id}")
                result = await query_openrouter(prompt, model_id)
                if not result or not result.strip():
                    raise ValueError("Model returned empty or null content.")
                print(f"[LLM Router] [OK] OpenRouter '{model_id}' OK.")
                return result
            except Exception as e:
                print(f"[LLM Router] [ERR] OpenRouter '{model_id}' error: {e}")
                errors.append(f"OpenRouter/{model_id}: {e}")

    # ── 2. Nvidia NIM ─────────────────────────────────────────────────────────
    if settings.NVIDIA_API_KEY and settings.NVIDIA_API_KEY.strip():
        try:
            print(f"[LLM Router] -> Trying Nvidia NIM: {settings.NVIDIA_MODEL}")
            result = await query_nvidia_nim(prompt)
            if not result or not result.strip():
                raise ValueError("Model returned empty or null content.")
            print(f"[LLM Router] ✅ Nvidia NIM OK.")
            return result
        except Exception as e:
            print(f"[LLM Router] ❌ Nvidia NIM error: {e}")
            errors.append(f"Nvidia NIM: {e}")

    raise RuntimeError(
        "All cloud AI providers failed. Errors: " + (" | ".join(errors) if errors else "API keys not set")
    )
