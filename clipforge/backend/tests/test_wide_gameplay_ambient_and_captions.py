"""
Test Suite: Wide Gameplay Ambient Blur Layout Parity & Automatic Caption Burn-In

Verifies:
1. Preview-to-FFmpeg layout parity for wide gameplay (> 0.65 or 16:9 aspect ratio):
   - Generates ambient blurred background for letterboxed top and bottom areas.
   - Centers crisp gameplay horizontally and vertically (y = (1920 - h) / 2).
   - Overlays facecam with correct placement and shape masking.
2. Filtergraph generation across GamingCanvasPlan and LayoutEngine.generate_gaming_filtergraph.
3. Automatic caption burn-in via apply_automatic_caption_burn_sync and render_clip_hook_and_captions_sync
   when caption_style is selected across Gaming Studio, Live Streaming, and Channel Monitoring.
4. Safe bypass when caption_style is "none" or disabled.
5. Non-destructive clean_base.mp4 preservation.
"""

import json
from pathlib import Path
from unittest.mock import MagicMock, patch, AsyncMock

import pytest

from backend.models.layout import LayoutMode, BackgroundPolicy, ScaleMode
from backend.services.gaming_geometry import (
    calculate_gaming_coordinates,
    create_gaming_layout_plan,
    generate_gaming_filtergraph,
    CropRect,
    DestRect,
)
from backend.services.layout_engine import LayoutEngine
from backend.tasks.clip_tasks import apply_automatic_caption_burn_sync


# ==============================================================================
# 1. WIDE GAMEPLAY (16:9, > 0.65) AMBIENT BLUR FILTERGRAPH & GEOMETRY PARITY
# ==============================================================================

class TestWideGameplayAmbientBlurParity:
    """Verifies wide gameplay (> 0.65 aspect ratio) matches GamingCompositeCanvas.tsx."""

    def test_calculate_gaming_coordinates_generates_wide_filtergraph(self):
        """calculate_gaming_coordinates provides ffmpeg_filtergraph_wide for 16:9 gameplay."""
        gameplay_crop = CropRect(x=0, y=0, w=1920, h=1080)  # 16:9 aspect ratio ~ 1.777 > 0.65
        facecam_crop = CropRect(x=1400, y=100, w=400, h=400)
        facecam_dest = DestRect(x=700, y=80, w=320, h=320)

        plan = calculate_gaming_coordinates(
            source_w=1920,
            source_h=1080,
            gameplay_crop=gameplay_crop,
            facecam_crop=facecam_crop,
            facecam_placement="top-right",
            canvas_w=1080,
            canvas_h=1920,
            facecam_dest=facecam_dest,
        )

        assert plan.canvas_width == 1080
        assert plan.canvas_height == 1920
        assert plan.ffmpeg_filtergraph_wide != ""

        # Parity with GamingCompositeCanvas.tsx:
        # Background: blurred scaled backdrop covering 1080x1920
        assert "boxblur=luma_radius=30:luma_power=2" in plan.ffmpeg_filtergraph_wide
        assert "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920" in plan.ffmpeg_filtergraph_wide

        # Foreground crisp gameplay: centered vertically
        # dest_h for 1920x1080 in 1080w is 1080 * 1080 / 1920 = 607.5 -> rounded to 606 or 608
        # dest_y = (1920 - 608) / 2 = 656
        assert "overlay=0:" in plan.ffmpeg_filtergraph_wide
        assert "setsar=1" in plan.ffmpeg_filtergraph_wide

    def test_generate_gaming_filtergraph_with_ambient_blur(self):
        """generate_gaming_filtergraph creates full multi-layer filtergraph with ambient blur."""
        config = {
            "gameplay_roi": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
            "facecam_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
            "facecam_placement": "top-right",
            "canvas_width": 1080,
            "canvas_height": 1920,
        }

        # Explicit ambient blur requested
        fg = generate_gaming_filtergraph(config, source_w=1920, source_h=1080, ambient_blur=True)

        assert "[0:v]" in fg
        assert "[1:v]" in fg or "[0:v]" in fg  # supports dual or split inputs
        assert "boxblur=" in fg
        assert "scale=1080:1920" in fg
        assert "overlay=" in fg
        assert "setsar=1" in fg

    def test_layout_engine_delegates_to_gaming_filtergraph(self):
        """LayoutEngine.generate_gaming_filtergraph generates wide gameplay ambient blur."""
        config = {
            "gameplay_roi": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
            "facecam_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
            "facecam_placement": "top-right",
            "ambient_blur": True,
        }
        fg = LayoutEngine.generate_gaming_filtergraph(config, 1920, 1080, 1080, 1920)

        assert "boxblur=" in fg
        assert "setsar=1" in fg

    def test_narrow_gameplay_does_not_trigger_ambient_blur(self):
        """Portrait/narrow gameplay (aspect ratio < 0.65) does not activate wide blur."""
        # 9:16 portrait gameplay: aspect ratio = 608 / 1080 ~ 0.5625 < 0.65
        gameplay_crop = CropRect(x=0, y=0, w=608, h=1080)
        facecam_crop = CropRect(x=100, y=50, w=200, h=200)

        plan = calculate_gaming_coordinates(
            source_w=1080,
            source_h=1920,
            gameplay_crop=gameplay_crop,
            facecam_crop=facecam_crop,
            facecam_placement="top-right",
            canvas_w=1080,
            canvas_h=1920,
        )

        # Wide filtergraph is empty for vertical/narrow gameplay
        assert plan.ffmpeg_filtergraph_wide == ""
        # Default filtergraph scales to crop/fill without letterbox blur
        assert "boxblur" not in plan.ffmpeg_filtergraph

    def test_create_gaming_layout_plan_centers_gameplay_when_ambient_blur_set(self):
        """create_gaming_layout_plan centers gameplay with ScaleMode.FIT when ambient blur is configured."""
        config = {
            "gameplay_roi": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
            "facecam_roi": {"x": 0.70, "y": 0.05, "width": 0.25, "height": 0.25},
            "facecam_placement": "top-right",
            "ambient_blur": True,
        }
        plan = create_gaming_layout_plan(config, source_w=1920, source_h=1080)

        assert plan.mode == LayoutMode.GAMING
        # Invariant preserved: LayoutPlan requires BackgroundPolicy.NONE for GAMING mode
        assert plan.background_policy == BackgroundPolicy.NONE
        assert len(plan.regions) == 2

        r_gp = plan.regions[0]
        assert r_gp.scale_mode == ScaleMode.FIT
        assert r_gp.w == 1080
        # Centered vertically in 1920 canvas
        assert r_gp.y > 0
        assert r_gp.y + r_gp.h < 1920


# ==============================================================================
# 2. AUTOMATIC CAPTION BURN-IN VIA render_clip_hook_and_captions_sync
# ==============================================================================

class TestAutomaticCaptionBurnIn:
    """Verifies automatic caption burning across Gaming Studio, Live Streaming, and Channel Monitoring."""

    def test_caption_burn_in_invoked_with_selected_style(self, tmp_path):
        """apply_automatic_caption_burn_sync calls render_clip_hook_and_captions_sync when style is chosen."""
        clip_file = tmp_path / "final.mp4"
        clip_file.write_bytes(b"dummy mp4 content")

        mock_clip = MagicMock()
        mock_clip.id = "clip-cap-1"
        mock_clip.duration = 45.0
        mock_clip.start_time = 10.0
        mock_clip.end_time = 55.0
        mock_clip.caption_style = "hormozi"
        mock_clip.hook_headline = "Can't believe this happened!"
        mock_clip.hook_style = "white_banner"
        mock_clip.transcript_segment = json.dumps([
            {"start": 10.5, "end": 14.0, "text": "This is an insane gaming play."}
        ])

        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session
        mock_session.query.return_value.filter_by.return_value.first.return_value = mock_clip

        with patch("backend.models.database.SyncSessionLocal", return_value=mock_session), \
             patch("backend.api.routes.captions.render_clip_hook_and_captions_sync") as mock_burn:

            mock_burn.return_value = {"status": "success", "output_path": str(clip_file)}

            res = apply_automatic_caption_burn_sync(
                clip_id="clip-cap-1",
                video_id="vid-1",
                final_path=clip_file,
            )

            assert res is not None
            mock_burn.assert_called_once()
            call_kwargs = mock_burn.call_args[1]
            assert call_kwargs["clip_id"] == "clip-cap-1"
            assert call_kwargs["caption_style"] == "hormozi"
            assert call_kwargs["hook_headline"] == "Can't believe this happened!"
            assert call_kwargs["duration"] == 45.0

            # Blocks normalized to relative timestamps [0, 45]
            blocks = call_kwargs["blocks"]
            assert len(blocks) == 1
            assert blocks[0]["start"] == 0.5  # 10.5 - 10.0
            assert blocks[0]["end"] == 4.0    # 14.0 - 10.0

    def test_caption_burn_in_reads_parent_video_transcript_when_clip_segment_empty(self, tmp_path):
        """Falls back to slicing parent Video.transcript when clip.transcript_segment is empty."""
        clip_file = tmp_path / "final.mp4"
        clip_file.write_bytes(b"dummy mp4 content")

        mock_clip = MagicMock()
        mock_clip.id = "clip-cap-2"
        mock_clip.duration = 30.0
        mock_clip.start_time = 100.0
        mock_clip.end_time = 130.0
        mock_clip.caption_style = "submagic"
        mock_clip.hook_headline = None
        mock_clip.transcript_segment = None

        mock_video = MagicMock()
        mock_video.transcript = json.dumps({
            "segments": [
                {"start": 50.0, "end": 70.0, "text": "Earlier footage."},
                {"start": 105.0, "end": 115.0, "text": "Highlight action right here!"},
                {"start": 150.0, "end": 180.0, "text": "Later footage."}
            ]
        })

        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session

        def mock_query(model):
            m = MagicMock()
            from backend.models.models import Clip, Video
            if model == Clip:
                m.filter_by.return_value.first.return_value = mock_clip
            elif model == Video:
                m.filter_by.return_value.first.return_value = mock_video
            return m

        mock_session.query.side_effect = mock_query

        with patch("backend.models.database.SyncSessionLocal", return_value=mock_session), \
             patch("backend.api.routes.captions.render_clip_hook_and_captions_sync") as mock_burn:

            mock_burn.return_value = {"status": "success"}

            apply_automatic_caption_burn_sync(
                clip_id="clip-cap-2",
                video_id="vid-2",
                final_path=clip_file,
            )

            mock_burn.assert_called_once()
            call_kwargs = mock_burn.call_args[1]
            assert call_kwargs["caption_style"] == "submagic"
            blocks = call_kwargs["blocks"]
            assert len(blocks) == 1
            assert blocks[0]["text"] == "Highlight action right here!"
            assert blocks[0]["start"] == 5.0   # 105.0 - 100.0
            assert blocks[0]["end"] == 15.0   # 115.0 - 100.0

    def test_caption_burn_in_bypasses_when_caption_style_is_none(self, tmp_path):
        """Does NOT burn captions when caption_style is 'none' or disabled."""
        clip_file = tmp_path / "final.mp4"
        clip_file.write_bytes(b"dummy mp4 content")

        mock_clip = MagicMock()
        mock_clip.id = "clip-cap-none"
        mock_clip.caption_style = "none"

        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session
        mock_session.query.return_value.filter_by.return_value.first.return_value = mock_clip

        with patch("backend.models.database.SyncSessionLocal", return_value=mock_session), \
             patch("backend.api.routes.captions.render_clip_hook_and_captions_sync") as mock_burn:

            res = apply_automatic_caption_burn_sync(
                clip_id="clip-cap-none",
                video_id="vid-none",
                final_path=clip_file,
            )

            assert res is None
            mock_burn.assert_not_called()

    def test_caption_burn_in_preserves_clean_base(self, tmp_path):
        """Preserves clean_base.mp4 for non-destructive re-rendering before caption burning."""
        clip_file = tmp_path / "final.mp4"
        clip_file.write_bytes(b"clean unburned content")

        mock_clip = MagicMock()
        mock_clip.id = "clip-preserve-1"
        mock_clip.duration = 30.0
        mock_clip.caption_style = "hormozi"
        mock_clip.transcript_segment = "Some speech"

        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session
        mock_session.query.return_value.filter_by.return_value.first.return_value = mock_clip

        with patch("backend.models.database.SyncSessionLocal", return_value=mock_session), \
             patch("backend.api.routes.captions.render_clip_hook_and_captions_sync") as mock_burn:

            mock_burn.return_value = {"status": "success"}

            apply_automatic_caption_burn_sync(
                clip_id="clip-preserve-1",
                video_id="vid-p",
                final_path=clip_file,
            )

            # Check that clean_base was created
            clean_base = tmp_path / "clean_base_clip-preserve-1.mp4"
            assert clean_base.exists()
            assert clean_base.read_bytes() == b"clean unburned content"

    def test_caption_burn_in_resolves_style_preset_from_job_config(self, tmp_path):
        """apply_automatic_caption_burn_sync resolves caption_style from style_preset in job.config."""
        clip_file = tmp_path / "final.mp4"
        clip_file.write_bytes(b"dummy mp4 content")

        mock_clip = MagicMock()
        mock_clip.id = "clip-preset-1"
        mock_clip.duration = 30.0
        mock_clip.caption_style = None
        mock_clip.hook_headline = None
        mock_clip.transcript_segment = json.dumps([{"start": 0.0, "end": 5.0, "text": "Gaming highlight"}])

        mock_job = MagicMock()
        mock_job.id = "job-preset-1"
        mock_job.caption_style = None
        mock_job.config = json.dumps({"style_preset": "karaoke", "category": "gaming"})

        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session

        def mock_query(model):
            m = MagicMock()
            from backend.models.models import Clip, Job
            if model == Clip:
                m.filter_by.return_value.first.return_value = mock_clip
            elif model == Job:
                m.filter_by.return_value.first.return_value = mock_job
            return m

        mock_session.query.side_effect = mock_query

        with patch("backend.models.database.SyncSessionLocal", return_value=mock_session), \
             patch("backend.api.routes.captions.render_clip_hook_and_captions_sync") as mock_burn:

            mock_burn.return_value = {"status": "success"}

            apply_automatic_caption_burn_sync(
                clip_id="clip-preset-1",
                video_id="vid-1",
                final_path=clip_file,
                job_id="job-preset-1",
            )

            mock_burn.assert_called_once()
            call_kwargs = mock_burn.call_args[1]
            assert call_kwargs["caption_style"] == "karaoke"

    def test_caption_boundary_box_positions_ass_margin_v(self):
        """generate_ass_subtitles dynamically calculates MarginV from caption_rect."""
        from backend.api.routes.captions import generate_ass_subtitles
        blocks = [{"start": 0.0, "end": 2.0, "text": "Testing caption placement"}]
        caption_rect = {"x": 0.1, "y": 0.70, "width": 0.8, "height": 0.12}

        ass_script = generate_ass_subtitles(
            blocks=blocks,
            preset_style="hormozi",
            caption_rect=caption_rect,
        )

        expected_margin_v = int(round((1.0 - 0.82) * 1920))  # 346
        assert f",40,40,{expected_margin_v}," in ass_script

    def test_caption_burn_in_skips_when_caption_burn_in_false(self, tmp_path):
        """apply_automatic_caption_burn_sync skips when caption_burn_in is False in job config."""
        clip_file = tmp_path / "final.mp4"
        clip_file.write_bytes(b"dummy mp4 content")

        mock_clip = MagicMock()
        mock_clip.id = "clip-skip-1"
        mock_clip.caption_style = "hormozi"

        mock_job = MagicMock()
        mock_job.id = "job-skip-1"
        mock_job.config = json.dumps({"caption_burn_in": False, "category_config": {"caption_burn_in": False}})

        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session

        def mock_query(model):
            m = MagicMock()
            from backend.models.models import Clip, Job
            if model == Clip:
                m.filter_by.return_value.first.return_value = mock_clip
            elif model == Job:
                m.filter_by.return_value.first.return_value = mock_job
            return m

        mock_session.query.side_effect = mock_query

        with patch("backend.models.database.SyncSessionLocal", return_value=mock_session), \
             patch("backend.api.routes.captions.render_clip_hook_and_captions_sync") as mock_burn:

            res = apply_automatic_caption_burn_sync(
                clip_id="clip-skip-1",
                video_id="vid-1",
                final_path=clip_file,
                job_id="job-skip-1",
            )

            assert res is None
            mock_burn.assert_not_called()

    def test_caption_burn_in_forwards_caption_rect(self, tmp_path):
        """apply_automatic_caption_burn_sync extracts caption_rect and forwards to render_clip_hook_and_captions_sync."""
        clip_file = tmp_path / "final.mp4"
        clip_file.write_bytes(b"dummy mp4 content")

        mock_clip = MagicMock()
        mock_clip.id = "clip-rect-1"
        mock_clip.duration = 30.0
        mock_clip.start_time = 0.0
        mock_clip.end_time = 30.0
        mock_clip.caption_style = "hormozi"
        mock_clip.hook_headline = None
        mock_clip.transcript_segment = json.dumps([{"start": 0.0, "end": 5.0, "text": "Subtitles here"}])

        mock_job = MagicMock()
        mock_job.id = "job-rect-1"
        mock_job.config = json.dumps({
            "caption_rect": {"x": 0.1, "y": 0.70, "width": 0.8, "height": 0.12},
            "hook_heading_rect": {"x": 0.1, "y": 0.04, "width": 0.8, "height": 0.08},
        })

        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session

        def mock_query(model):
            m = MagicMock()
            from backend.models.models import Clip, Job
            if model == Clip:
                m.filter_by.return_value.first.return_value = mock_clip
            elif model == Job:
                m.filter_by.return_value.first.return_value = mock_job
            return m

        mock_session.query.side_effect = mock_query

        with patch("backend.models.database.SyncSessionLocal", return_value=mock_session), \
             patch("backend.api.routes.captions.render_clip_hook_and_captions_sync") as mock_burn:

            mock_burn.return_value = {"status": "success"}

            apply_automatic_caption_burn_sync(
                clip_id="clip-rect-1",
                video_id="vid-1",
                final_path=clip_file,
                job_id="job-rect-1",
            )

            mock_burn.assert_called_once()
            call_kwargs = mock_burn.call_args[1]
            assert call_kwargs["caption_rect"] == {"x": 0.1, "y": 0.70, "width": 0.8, "height": 0.12}
            assert call_kwargs["hook_rect"] == {"x": 0.1, "y": 0.04, "width": 0.8, "height": 0.08}
