"""
Unit and Integration Tests for Dynamic AI Clip Duration (15-60s)
Covers:
- Dynamic AI Duration Bounds (15s-60s) in candidate generation
- Safe auto/None/0 duration parsing without ValueError
- ai_decide_clips handling
- Fixed duration bounds enforcement
- Semantic story arc preservation up to 60.0s
- API validation accepting 'auto' in ai_highlights mode while rejecting it in equal_split mode
"""
import pytest
import json
import uuid
import tempfile
from contextlib import contextmanager
from unittest.mock import patch, MagicMock
from fastapi import HTTPException

from backend.api.routes.videos import validate_clip_mode_and_duration
from backend.services.segmentation import generate_semantic_story_arcs
from backend.tasks.analysis_tasks import candidate_generation_task


class TestDynamicDurationAPIValidation:
    """Verifies that API route validation accepts 'auto' for AI Highlights mode."""

    def test_api_validate_clip_mode_and_duration_accepts_auto(self):
        with patch("backend.services.llm_router.is_ai_provider_configured", return_value=True):
            mode = validate_clip_mode_and_duration("ai_highlights", max_clip_duration=None, target_duration="auto")
            assert mode == "ai_highlights"

            mode2 = validate_clip_mode_and_duration("ai_highlights", max_clip_duration="auto", target_duration=None)
            assert mode2 == "ai_highlights"

            mode3 = validate_clip_mode_and_duration("ai_highlights", max_clip_duration=None, target_duration=0)
            assert mode3 == "ai_highlights"

            mode4 = validate_clip_mode_and_duration("ai_highlights", max_clip_duration=None, target_duration=None)
            assert mode4 == "ai_highlights"

    def test_equal_split_mode_rejects_auto_duration(self):
        with pytest.raises(HTTPException) as exc_info:
            validate_clip_mode_and_duration("equal_split", max_clip_duration=None, target_duration="auto")
        assert exc_info.value.status_code == 400
        assert "Equal Splits maximum clip duration" in exc_info.value.detail or "mandatory" in exc_info.value.detail

        with pytest.raises(HTTPException) as exc_info2:
            validate_clip_mode_and_duration("equal_split", max_clip_duration="auto", target_duration=None)
        assert exc_info2.value.status_code == 400


class TestSemanticStoryArcsDurationRange:
    """Verifies generate_semantic_story_arcs retains arcs up to 60.0s."""

    def test_semantic_story_arcs_generate_full_range_up_to_60s(self):
        # Create transcript segments spanning 70 seconds total with multiple sentences
        segments = [
            {"start": 0.0, "end": 10.0, "text": "This is the shocking setup for the entire experiment."},
            {"start": 10.0, "end": 25.0, "text": "Next we poured the liquid into the chamber and watched the bubbles rise rapidly."},
            {"start": 25.0, "end": 40.0, "text": "The pressure kept building and the temperature gauge went completely red."},
            {"start": 40.0, "end": 55.0, "text": "Suddenly the entire lid blew off with an enormous explosion of smoke and cheers!"},
            {"start": 55.0, "end": 70.0, "text": "Everyone could not believe what had just happened in the lab today."}
        ]

        # With max_dur=60.0, story arcs spanning > 40s (up to 60s) should be captured
        arcs_60 = generate_semantic_story_arcs(segments, min_dur=15.0, max_dur=60.0)
        assert len(arcs_60) > 0

        # Verify that we have arcs whose duration exceeds 40s (e.g. 50s-55s)
        durations = [arc["duration"] for arc in arcs_60]
        assert any(d > 40.0 and d <= 60.0 for d in durations), f"Expected arcs > 40s up to 60s, got: {durations}"
        assert all(d <= 60.0 for d in durations), "No arc should exceed 60.0s"
        assert all(d >= 15.0 for d in durations), "No arc should be below 15.0s"

    def test_semantic_story_arcs_clamped_when_max_dur_is_low(self):
        segments = [
            {"start": 0.0, "end": 10.0, "text": "First sentence here."},
            {"start": 10.0, "end": 25.0, "text": "Second sentence continuing here."},
            {"start": 25.0, "end": 45.0, "text": "Third sentence completing payoff."}
        ]
        # With max_dur=30.0, no arc over 30s can exist
        arcs_30 = generate_semantic_story_arcs(segments, min_dur=15.0, max_dur=30.0)
        for arc in arcs_30:
            assert arc["duration"] <= 30.0


class TestCandidateGenerationDynamicBounds:
    """Verifies candidate_generation_task bounds configuration."""

    def _run_candidate_generation_with_config(self, config_dict):
        from backend.models.models import Video, Job

        video_id = str(uuid.uuid4())
        job_id = f"job_test_{uuid.uuid4().hex[:8]}"

        mock_job = MagicMock()
        mock_job.id = job_id
        mock_job.config = json.dumps(config_dict)
        mock_job.video_id = video_id

        segments = [
            {"start": 0.0, "end": 10.0, "text": "Opening hook line."},
            {"start": 10.0, "end": 30.0, "text": "Building tension and drama."},
            {"start": 30.0, "end": 55.0, "text": "Massive emotional payoff."}
        ]

        mock_video = MagicMock()
        mock_video.id = video_id
        mock_video.local_path = "uploads/test/video.mp4"
        mock_video.transcript = json.dumps({"segments": segments})

        with tempfile.NamedTemporaryFile("w+", delete=False, suffix=".json") as cand_file:
            cand_path = cand_file.name

        @contextmanager
        def fake_download(*args, **kwargs):
            # For scenes download, yield empty scenes list file
            with tempfile.NamedTemporaryFile("w+", delete=False, suffix=".json") as scn_file:
                json.dump([], scn_file)
                scn_path = scn_file.name
            yield scn_path

        @contextmanager
        def fake_upload(*args, **kwargs):
            yield cand_path

        captured_args = {}

        def fake_build_candidate_windows(segs, min_dur=15, max_dur=60, **kwargs):
            captured_args["min_dur"] = min_dur
            captured_args["max_dur"] = max_dur
            return [{"start": 0.0, "end": 30.0, "duration": 30.0, "text": "Sample"}]

        def mock_query(model):
            q = MagicMock()
            if model == Video:
                q.filter_by.return_value.first.return_value = mock_video
            elif model == Job:
                q.filter_by.return_value.first.return_value = mock_job
            else:
                q.filter_by.return_value.first.return_value = None
            return q

        mock_source_meta = MagicMock()
        mock_source_meta.primary_category = "general"
        mock_source_meta.seo_tags = ["#test"]

        with patch("backend.models.database.SyncSessionLocal") as mock_session_cls, \
             patch("backend.tasks.analysis_tasks.managed_download_sync", side_effect=fake_download), \
             patch("backend.tasks.analysis_tasks.managed_upload_sync", side_effect=fake_upload), \
             patch("backend.models.artifact_sync.managed_download_sync", side_effect=fake_download), \
             patch("backend.models.artifact_sync.managed_upload_sync", side_effect=fake_upload), \
             patch("backend.models.db_sync.update_job_sync"), \
             patch("backend.services.source_metadata_engine.get_or_analyze_source_seo_metadata", return_value=mock_source_meta), \
             patch("backend.services.clip_scorer.build_candidate_windows", side_effect=fake_build_candidate_windows):
            session = MagicMock()
            session.query.side_effect = mock_query
            mock_session_cls.return_value.__enter__.return_value = session

            res = candidate_generation_task([{"video_id": video_id, "job_id": job_id}])
            assert res is not None

        return captured_args

    def test_candidate_generation_configures_15_to_60_when_target_duration_is_auto(self):
        bounds = self._run_candidate_generation_with_config({
            "clip_mode": "ai_highlights",
            "target_duration": "auto"
        })
        assert bounds["min_dur"] == 15
        assert bounds["max_dur"] == 60

    def test_candidate_generation_configures_15_to_60_when_target_duration_is_none(self):
        bounds = self._run_candidate_generation_with_config({
            "clip_mode": "ai_highlights",
            "target_duration": None
        })
        assert bounds["min_dur"] == 15
        assert bounds["max_dur"] == 60

    def test_candidate_generation_configures_15_to_60_when_target_duration_is_zero(self):
        bounds = self._run_candidate_generation_with_config({
            "clip_mode": "ai_highlights",
            "target_duration": 0
        })
        assert bounds["min_dur"] == 15
        assert bounds["max_dur"] == 60

    def test_candidate_generation_configures_15_to_60_when_ai_decide_clips_is_true(self):
        bounds = self._run_candidate_generation_with_config({
            "clip_mode": "ai_highlights",
            "ai_decide_clips": True
        })
        assert bounds["min_dur"] == 15
        assert bounds["max_dur"] == 60

    def test_candidate_generation_respects_fixed_duration(self):
        bounds = self._run_candidate_generation_with_config({
            "clip_mode": "ai_highlights",
            "target_duration": 30.0
        })
        assert bounds["min_dur"] == 15
        assert bounds["max_dur"] == 30
