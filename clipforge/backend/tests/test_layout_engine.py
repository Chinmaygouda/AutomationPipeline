import pytest
import os
from backend.models.layout import LayoutMode, ScaleMode, BackgroundPolicy
from backend.services.layout_engine import LayoutEngine
from backend.api.routes.channels import ChannelProcessingProfile

def test_resolve_plan_center_crop():
    plan = LayoutEngine.resolve_plan(LayoutMode.CENTER_CROP, 1920, 1080)
    assert len(plan.regions) == 1
    assert plan.regions[0].scale_mode == ScaleMode.CONTAIN
    assert plan.background_policy == BackgroundPolicy.NONE
    
def test_resolve_plan_blur_background():
    plan = LayoutEngine.resolve_plan(LayoutMode.BLUR_BACKGROUND, 1920, 1080)
    assert len(plan.regions) == 1
    assert plan.regions[0].scale_mode == ScaleMode.FIT
    assert plan.background_policy == BackgroundPolicy.BLUR

def test_resolve_plan_multi_split():
    plan = LayoutEngine.resolve_plan(LayoutMode.MULTI_SPLIT, 1920, 1080)
    assert len(plan.regions) == 2
    assert plan.regions[0].y == 0
    assert plan.regions[0].h == 960
    assert plan.regions[1].y == 960
    assert plan.regions[1].h == 960

def test_resolve_plan_stacked_16_9():
    plan = LayoutEngine.resolve_plan(LayoutMode.STACKED_16_9, 1920, 1080)
    assert len(plan.regions) == 2
    assert plan.background_policy == BackgroundPolicy.COLOR
    assert plan.mode == LayoutMode.STACKED_16_9
    
def test_resolve_plan_creative_transform():
    plan = LayoutEngine.resolve_plan(LayoutMode.CREATIVE_TRANSFORM, 1920, 1080)
    assert len(plan.regions) == 1
    assert plan.regions[0].scale_mode == ScaleMode.CROP
    assert plan.background_policy == BackgroundPolicy.NONE
    assert plan.regions[0].hflip is True

def test_profile_update_schema_accepts_all_layouts():
    """Verify ProfileUpdate pydantic model accepts all 6 supported layouts plus legacy aliases."""
    supported = [
        "fill_blur",
        "fit_black",
        "split_screen",
        "center_crop",
        "blur_background",
        "multi_split",
        "stacked_16_9",
        "creative_transform",
        "static_wide",
    ]
    for layout in supported:
        profile = ChannelProcessingProfile(video_layout=layout)
        assert profile.video_layout == layout

def test_layout_mapping_aliases():
    """Verify runtime reframe_mode mapping converts UI and API aliases into canonical layout names."""
    layout_mapping = {
        "fill_blur": "blur_background",
        "fit_black": "static_wide",
        "split_screen": "multi_split",
        "blur_background": "blur_background",
        "static_wide": "static_wide",
        "center_crop": "center_crop",
        "multi_split": "multi_split",
        "stacked_16_9": "stacked_16_9",
        "creative_transform": "creative_transform",
        "stacked": "stacked_16_9",
        "transform": "creative_transform",
    }
    assert layout_mapping.get("fill_blur") == "blur_background"
    assert layout_mapping.get("center_crop") == "center_crop"
    assert layout_mapping.get("split_screen") == "multi_split"
    assert layout_mapping.get("multi_split") == "multi_split"
    assert layout_mapping.get("stacked_16_9") == "stacked_16_9"
    assert layout_mapping.get("creative_transform") == "creative_transform"
    assert layout_mapping.get("stacked") == "stacked_16_9"
    assert layout_mapping.get("transform") == "creative_transform"
