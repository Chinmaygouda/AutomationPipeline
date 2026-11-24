"""
Focused verification suite for Domain 1: AI Router & Scoring Reliability
Tests:
1. Reasoning model stripping and unclosed <think> tag handling.
2. Groq model list active status.
3. OpenRouter instruction model preference and fallback ranking.
4. Scalar/invalid items in rankings handled without AttributeError.
"""
import inspect
import pytest
import re
from unittest.mock import patch, AsyncMock, MagicMock

from backend.services.llm_router import (
    rank_models,
    get_ranked_openrouter_models,
    query_openrouter,
    query_groq,
    route_and_generate,
)
from backend.services.clip_scorer import ai_score_candidates


# ==============================================================================
# 1. Reasoning model stripping and unclosed <think> tag handling
# ==============================================================================
class TestReasoningTagStripping:
    """Verifies regex and parser handling of closed and unclosed <think> tags."""

    def test_think_tag_regex_closed(self):
        regex = r'<think>(?:.*?</think>|.*$)'
        raw = '<think>Let me reason about this\nsegment 1 is great</think>[{"segment_index": 1, "viral_score": 9.0}]'
        cleaned = re.sub(regex, '', raw, flags=re.DOTALL).strip()
        assert cleaned == '[{"segment_index": 1, "viral_score": 9.0}]'

    def test_think_tag_regex_unclosed_truncation(self):
        regex = r'<think>(?:.*?</think>|.*$)'
        raw = '<think>I am reasoning and token limit cut me off before closing...'
        cleaned = re.sub(regex, '', raw, flags=re.DOTALL).strip()
        assert cleaned == ''

    def test_think_tag_regex_multiline_unclosed(self):
        regex = r'<think>(?:.*?</think>|.*$)'
        raw = 'Intro <think>Line 1\nLine 2\nUnclosed end of string'
        cleaned = re.sub(regex, '', raw, flags=re.DOTALL).strip()
        assert cleaned == 'Intro'

    @pytest.mark.asyncio
    async def test_ai_score_candidates_with_closed_think_tag(self):
        candidates = [
            {"start": 10.0, "end": 40.0, "duration": 30.0, "text": "Clip 1", "score": 0.5},
            {"start": 45.0, "end": 75.0, "duration": 30.0, "text": "Clip 2", "score": 0.5},
        ]
        llm_output = (
            "<think>\nAnalyzing candidate clips...\nSegment 1 has high action.\n</think>\n"
            "```json\n"
            '[{"segment_index": 1, "viral_score": 9.2, "reason": "Great hook", '
            '"title": "Epic Win", "hashtags": ["#win"], "pinned_comment": "Check it out"}]\n'
            "```"
        )
        with patch("backend.services.clip_scorer.route_and_generate", AsyncMock(return_value=llm_output)):
            clips = await ai_score_candidates(candidates, top_n=1)
            assert len(clips) == 1
            assert clips[0].score == 9.2
            assert clips[0].title == "Epic Win"

    @pytest.mark.asyncio
    async def test_ai_score_candidates_with_unclosed_think_tag_raises_cleanly(self):
        """When an unclosed <think> tag consumes the entire text due to token truncation, raises RuntimeError."""
        candidates = [
            {"start": 10.0, "end": 40.0, "duration": 30.0, "text": "Clip 1", "score": 0.5},
        ]
        # Token truncation in reasoning tag
        truncated_output = "<think>Let me analyze segment 1. The transcript says Clip 1 and"
        with patch("backend.services.clip_scorer.route_and_generate", AsyncMock(return_value=truncated_output)):
            with pytest.raises(RuntimeError) as exc_info:
                await ai_score_candidates(candidates, top_n=1)
            assert "ai scoring failed" in str(exc_info.value).lower()
            assert "Heuristic scoring fallback is strictly forbidden" in str(exc_info.value)


# ==============================================================================
# 2. Groq model list active status
# ==============================================================================
class TestGroqActiveModels:
    """Verifies that query_groq targets active production models in correct order."""

    def test_groq_models_source_inspection(self):
        source = inspect.getsource(query_groq)
        expected_models = [
            "llama-3.3-70b-versatile",
            "llama-3.1-8b-instant",
            "mixtral-8x7b-32768",
            "gemma2-9b-it"
        ]
        for m in expected_models:
            assert f'"{m}"' in source, f"Expected Groq model {m} not found in query_groq"

        # Deprecated / legacy Groq models must NOT be present
        deprecated = ["llama3-70b-8192", "llama3-8b-8192", "llama-3.2-90b-text-preview"]
        for d in deprecated:
            assert f'"{d}"' not in source, f"Deprecated model {d} should not be in query_groq"

    @pytest.mark.asyncio
    async def test_groq_cascade_order(self):
        """Verify query_groq attempts models in prioritized order."""
        attempted_models = []

        async def fake_post(url, headers, json):
            attempted_models.append(json.get("model"))
            mock_resp = MagicMock()
            if json.get("model") == "mixtral-8x7b-32768":
                mock_resp.status_code = 200
                mock_resp.json.return_value = {
                    "choices": [{"message": {"content": "Groq successful content"}}]
                }
            else:
                mock_resp.status_code = 429
                mock_resp.text = "Rate limited"
            return mock_resp

        with patch("backend.core.config.settings.GROQ_API_KEY", "test-key"), \
             patch("httpx.AsyncClient.post", side_effect=fake_post):
            res = await query_groq("test prompt")
            assert res == "Groq successful content"
            assert attempted_models == [
                "llama-3.3-70b-versatile",
                "llama-3.1-8b-instant",
                "mixtral-8x7b-32768"
            ]


# ==============================================================================
# 3. OpenRouter instruction model preference and fallback ranking
# ==============================================================================
class TestOpenRouterModelRanking:
    """Verifies ranking favors instruction models and deprioritizes reasoning models."""

    def test_rank_models_deprioritizes_reasoning_models(self):
        test_models = [
            {"id": "deepseek/deepseek-r1:free", "name": "DeepSeek R1", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "openai/o1-reasoning:free", "name": "O1 Reasoning", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "meta-llama/llama-3.3-70b-instruct:free", "name": "LLaMA 3.3 70B", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "google/gemini-2.5-flash:free", "name": "Gemini 2.5 Flash", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
        ]
        ranked = rank_models(test_models)
        ranked_ids = [m["id"] for m in ranked]

        # Top 2 must be instruction models (Gemini +350, LLaMA +320)
        assert ranked_ids[0] == "google/gemini-2.5-flash:free"
        assert ranked_ids[1] == "meta-llama/llama-3.3-70b-instruct:free"

        # Reasoning models (-400) must rank at the bottom
        assert ranked_ids[2] in ["deepseek/deepseek-r1:free", "openai/o1-reasoning:free"]
        assert ranked_ids[3] in ["deepseek/deepseek-r1:free", "openai/o1-reasoning:free"]

    def test_rank_models_boost_hierarchy(self):
        models = [
            {"id": "test/model-mistral", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "test/model-llama-3.1", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "test/model-qwen-72b", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "test/model-llama-3.3", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "test/model-gemini-2.5", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
            {"id": "test/model-deepseek-r1", "context_length": 8192, "pricing": {"prompt": "0", "completion": "0"}},
        ]
        ranked = rank_models(models)
        ids = [m["id"] for m in ranked]
        # Order should strictly be: gemini (+350), llama-3.3 (+320), qwen (+300), llama-3.1 (+200), mistral (+150), r1 (-400)
        expected_order = [
            "test/model-gemini-2.5",
            "test/model-llama-3.3",
            "test/model-qwen-72b",
            "test/model-llama-3.1",
            "test/model-mistral",
            "test/model-deepseek-r1"
        ]
        assert ids == expected_order

    @pytest.mark.asyncio
    async def test_fallback_models_are_verified_instruction_models(self):
        with patch("backend.services.llm_router.fetch_openrouter_models", AsyncMock(return_value=[])):
            fallback = await get_ranked_openrouter_models()
            assert len(fallback) == 4
            expected_fallbacks = [
                ("meta-llama/llama-3.3-70b-instruct:free", 1400),
                ("qwen/qwen-2.5-72b-instruct:free", 1350),
                ("google/gemini-2.0-flash-lite:free", 1300),
                ("meta-llama/llama-3.1-8b-instruct:free", 1200),
            ]
            for i, (m_id, score) in enumerate(expected_fallbacks):
                assert fallback[i]["id"] == m_id
                assert fallback[i]["score"] == score
                assert fallback[i]["is_free"] is True

    @pytest.mark.asyncio
    async def test_query_openrouter_raises_on_empty_content(self):
        """Verify query_openrouter never substitutes reasoning for empty content; raises RuntimeError."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.raise_for_status = MagicMock()
        mock_response.json.return_value = {
            "choices": [{
                "message": {"content": None, "reasoning": "Thinking monologue here"},
                "finish_reason": "stop"
            }]
        }

        with patch("backend.core.config.settings.OPENROUTER_API_KEY", "test-key"), \
             patch("httpx.AsyncClient.post", AsyncMock(return_value=mock_response)):
            with pytest.raises(RuntimeError) as exc_info:
                await query_openrouter("test prompt", "meta-llama/llama-3.3-70b-instruct:free")
            assert "null content" in str(exc_info.value)


# ==============================================================================
# 4. Scalar/invalid items in rankings handled without AttributeError
# ==============================================================================
class TestDefensiveRankingsParsing:
    """Verifies that non-dict or malformed items in ranking array do not crash scoring."""

    @pytest.mark.asyncio
    async def test_scalar_items_in_rankings_handled_safely(self):
        candidates = [
            {"start": 0.0, "end": 30.0, "duration": 30.0, "text": "Segment 1", "score": 0.5},
            {"start": 35.0, "end": 65.0, "duration": 30.0, "text": "Segment 2", "score": 0.5},
        ]
        # Array contains scalar strings, numbers, None, empty dicts, and valid item
        malformed_json_response = (
            '[\n'
            '  "Justification notes here",\n'
            '  42,\n'
            '  null,\n'
            '  [],\n'
            '  {"invalid_key": "no segment index"},\n'
            '  {"segment_index": 2, "viral_score": 9.5, "title": "Surviving Malformed", "reason": "Valid", "hashtags": [], "pinned_comment": ""},\n'
            '  "trailing string item"\n'
            ']'
        )

        with patch("backend.services.clip_scorer.route_and_generate", AsyncMock(return_value=malformed_json_response)):
            # Should not raise AttributeError: 'str' object has no attribute 'get' or 'int' object has no attribute 'get'
            clips = await ai_score_candidates(candidates, top_n=2)
            assert len(clips) == 1
            assert clips[0].title == "Surviving Malformed"
            assert clips[0].score == 9.5
            assert clips[0].start == 35.0
