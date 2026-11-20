import pytest
from unittest.mock import patch, AsyncMock
from backend.services.seo_engine import (
    _sanitize_title,
    _build_fallback_seo,
    generate_shorts_seo,
    generate_shorts_seo_sync,
)


def test_sanitize_title_basic():
    title = "Insane GTA 6 Drift"
    sanitized = _sanitize_title(title)
    assert sanitized.endswith("#Shorts")
    assert len(sanitized) <= 70
    assert "Insane GTA 6 Drift" in sanitized


def test_sanitize_title_removes_markdown_and_enforces_max_length():
    long_title = "**INCREDIBLE** Unbelievable moment where player defeats the biggest boss in the entire realm of GTA 6 with only one punch!!"
    sanitized = _sanitize_title(long_title, max_chars=70)
    assert "**" not in sanitized
    assert sanitized.endswith("#Shorts")
    assert len(sanitized) <= 70


def test_sanitize_title_empty_fallback():
    sanitized = _sanitize_title("")
    assert sanitized.endswith("#Shorts")
    assert len(sanitized) <= 70


def test_build_fallback_seo_structure():
    transcript = "I literally cannot believe what happened when we jumped out of the helicopter over Los Santos!"
    result = _build_fallback_seo(
        transcript_text=transcript,
        source_title="GTA 6 Ultra Realistic Live Gameplay",
        channel_name="GamerKing",
        category="gaming",
        custom_hashtags="#GTA6 #GamingMoments",
    )
    assert "title" in result
    assert "description" in result
    assert "tags" in result
    assert "hashtags" in result

    # Check title constraint
    assert len(result["title"]) <= 70
    assert result["title"].endswith("#Shorts")

    # Check description has hashtags and keywords
    assert "#GTA6" in result["description"]
    assert "GamerKing" in result["description"]

    # Check tags tiering
    tags = result["tags"]
    assert isinstance(tags, list)
    assert len(tags) >= 5
    assert "Shorts" in tags
    assert "viral" in tags
    assert any("GTA 6" in t for t in tags)


def test_build_fallback_seo_podcast_category():
    transcript = "The number one secret to success is radical discipline and focus every single morning."
    result = _build_fallback_seo(
        transcript_text=transcript,
        source_title="Deep Mindset Podcast Episode 42",
        channel_name="Mindset Hub",
        category="podcast",
    )
    assert result["title"].endswith("#Shorts")
    assert "#podcast" in result["hashtags"]
    assert len(result["tags"]) <= 15


@pytest.mark.asyncio
async def test_generate_shorts_seo_heuristic_fallback():
    with patch("backend.services.seo_engine.settings") as mock_settings:
        mock_settings.GROQ_API_KEY = None
        mock_settings.OPENROUTER_API_KEY = None

        result = await generate_shorts_seo(
            transcript_text="Look at that incredible stunt off Mount Chiliad!",
            source_title="GTA 5 Chaos Mode",
            channel_name="ChaosStreamer",
        )
        assert isinstance(result, dict)
        assert result["title"].endswith("#Shorts")
        assert len(result["title"]) <= 70
        assert len(result["tags"]) >= 4


@pytest.mark.asyncio
async def test_generate_shorts_seo_mocked_groq():
    import httpx
    import json
    fake_groq_resp = {
        "title": "He Actually Survived THIS in GTA 6?! 😱 #Shorts",
        "description": "Watch this insane impossible jump in GTA 6! #Shorts #GTA6 #gaming",
        "tags": ["Shorts", "GTA 6", "gaming", "viral", "impossible jump"],
        "hashtags": ["#Shorts", "#GTA6", "#gaming"],
    }
    mock_resp = httpx.Response(
        status_code=200,
        json={"choices": [{"message": {"content": json.dumps(fake_groq_resp)}}]},
        request=httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    )
    with patch("backend.services.seo_engine.settings") as mock_settings:
        mock_settings.GROQ_API_KEY = "gsk_fake_key_12345"
        mock_settings.OPENROUTER_API_KEY = None
        with patch("httpx.AsyncClient.post", new_callable=AsyncMock) as mock_post:
            mock_post.return_value = mock_resp

            result = await generate_shorts_seo(
                transcript_text="He jumped off the building and lived!",
                source_title="GTA 6 Live",
            )
            assert result["title"] == "He Actually Survived THIS in GTA 6?! 😱 #Shorts"
            assert "impossible jump" in result["tags"]


def test_generate_shorts_seo_sync_wrapper():
    with patch("backend.services.seo_engine.settings") as mock_settings:
        mock_settings.GROQ_API_KEY = None
        mock_settings.OPENROUTER_API_KEY = None

        result = generate_shorts_seo_sync(
            transcript_text="Sync test for Celery execution context.",
            source_title="Sync Video Title",
        )
        assert isinstance(result, dict)
        assert result["title"].endswith("#Shorts")
        assert len(result["title"]) <= 70
        assert "hook_headline" in result
        assert len(result["hook_headline"]) > 0


def test_hook_headline_generation():
    from backend.services.seo_engine import generate_hook_headline_sync, _sanitize_hook_headline

    # Test sanitization
    dirty = "  \"\"**Speed can't believe GTA Added Family Shop #Shorts**\"\"  "
    cleaned = _sanitize_hook_headline(dirty)
    assert "**" not in cleaned
    assert '"' not in cleaned
    assert "#shorts" not in cleaned.lower()
    assert "Speed can't believe GTA Added Family Shop" in cleaned

    # Test generator helper
    hook = generate_hook_headline_sync(
        transcript_text="Look at the chickens fighting over here bro this is insane",
        source_title="Speed Plays GTA 6",
        channel_name="IShowSpeed",
    )
    assert isinstance(hook, str)
    assert len(hook) > 0
    assert len(hook) <= 80

