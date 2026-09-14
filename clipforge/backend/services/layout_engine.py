import math
from pathlib import Path
from backend.models.layout import LayoutPlan, RegionModel, AudioPolicy, BackgroundPolicy, ScaleMode

class LayoutEngine:
    @staticmethod
    def create_vertical_plan(source_w: int, source_h: int, canvas_w: int = 1080, canvas_h: int = 1920, crop_coords: tuple[int, int, int, int] = None) -> LayoutPlan:
        """
        Creates a canonical single-source vertical plan.
        Preserves aspect ratio, fits inside the canvas, defaults to black padding.
        """
        region = RegionModel(
            source_index=0,
            x=0,
            y=0,
            w=canvas_w,
            h=canvas_h,
            scale_mode=ScaleMode.CONTAIN, # Fit within the canvas
            z_order=1,
            crop_coords=crop_coords
        )
        return LayoutPlan(
            canvas_width=canvas_w,
            canvas_height=canvas_h,
            regions=[region],
            background_policy=BackgroundPolicy.NONE,
            audio_policy=AudioPolicy.PRIMARY_ONLY
        )

    @staticmethod
    def create_blur_plan(source_w: int, source_h: int, canvas_w: int = 1080, canvas_h: int = 1920) -> LayoutPlan:
        """
        Creates a single-source vertical plan with a blurred backdrop.
        """
        region = RegionModel(
            source_index=0,
            x=0,
            y=0,
            w=canvas_w,
            h=canvas_h,
            scale_mode=ScaleMode.CONTAIN,
            z_order=1
        )
        return LayoutPlan(
            canvas_width=canvas_w,
            canvas_height=canvas_h,
            regions=[region],
            background_policy=BackgroundPolicy.BLUR,
            audio_policy=AudioPolicy.PRIMARY_ONLY
        )

    @staticmethod
    def create_split_plan(
        orientation: str = "top_bottom",
        canvas_w: int = 1080,
        canvas_h: int = 1920,
        divider_thickness: int = 10
    ) -> LayoutPlan:
        """
        Creates a two-source split layout (or same source split).
        Default behavior uses AudioPolicy.PRIMARY_ONLY (so it doesn't double audio).
        """
        if orientation == "top_bottom":
            region_h = (canvas_h - divider_thickness) // 2
            region1 = RegionModel(
                source_index=0,
                x=0, y=0, w=canvas_w, h=region_h,
                scale_mode=ScaleMode.CONTAIN,
                z_order=1
            )
            region2 = RegionModel(
                source_index=1,
                x=0, y=region_h + divider_thickness, w=canvas_w, h=region_h,
                scale_mode=ScaleMode.CONTAIN,
                z_order=1
            )
        elif orientation == "left_right":
            region_w = (canvas_w - divider_thickness) // 2
            region1 = RegionModel(
                source_index=0,
                x=0, y=0, w=region_w, h=canvas_h,
                scale_mode=ScaleMode.CONTAIN,
                z_order=1
            )
            region2 = RegionModel(
                source_index=1,
                x=region_w + divider_thickness, y=0, w=region_w, h=canvas_h,
                scale_mode=ScaleMode.CONTAIN,
                z_order=1
            )
        else:
            raise ValueError(f"Unsupported orientation: {orientation}")

        return LayoutPlan(
            canvas_width=canvas_w,
            canvas_height=canvas_h,
            regions=[region1, region2],
            background_policy=BackgroundPolicy.COLOR, # Divider color
            audio_policy=AudioPolicy.PRIMARY_ONLY
        )

    @staticmethod
    def build_render_graph(plan: LayoutPlan, inputs: list[Path]) -> str:
        """
        Constructs the precise, validated FFmpeg filtergraph string dynamically based on the plan.
        Raises ValueError if layout is invalid before touching ffmpeg.
        """
        if not inputs:
            raise ValueError("No input files provided")
        for r in plan.regions:
            if r.source_index < 0 or r.source_index >= len(inputs):
                raise ValueError(f"Region references invalid source index {r.source_index}")

        # Check which inputs are used multiple times (including by the background blur)
        from collections import defaultdict
        source_usage = defaultdict(int)
        
        if plan.background_policy == BackgroundPolicy.BLUR:
            source_usage[0] += 1
            
        for r in plan.regions:
            source_usage[r.source_index] += 1
            
        # Basic setup
        filters = []
        
        # Pre-split inputs
        split_names = defaultdict(list)
        for src_idx, count in source_usage.items():
            if count > 1:
                splits = [f"src_{src_idx}_{i}" for i in range(count)]
                filters.append(f"[{src_idx}:v]split={count}" + "".join([f"[{s}]" for s in splits]))
                split_names[src_idx] = splits
        
        def get_source_label(idx: int) -> str:
            if source_usage[idx] > 1:
                return split_names[idx].pop(0)
            return f"{idx}:v"
            
        out_labels = []

        # Background generation
        bg_label = "bg"
        if plan.background_policy == BackgroundPolicy.BLUR:
            # Assumes source 0 is used for blur
            bg_in = get_source_label(0)
            filters.append(f"[{bg_in}]scale={plan.canvas_width}:{plan.canvas_height}:force_original_aspect_ratio=increase,crop={plan.canvas_width}:{plan.canvas_height},boxblur=luma_radius=30:luma_power=2[{bg_label}]")
        elif plan.background_policy == BackgroundPolicy.COLOR:
            filters.append(f"color=c=black:s={plan.canvas_width}x{plan.canvas_height}[{bg_label}]")
        else: # NONE
            filters.append(f"color=c=black:s={plan.canvas_width}x{plan.canvas_height}[{bg_label}]")
            
        current_bg = bg_label

        # Process each region
        # Sort regions by z-order
        sorted_regions = sorted(plan.regions, key=lambda r: r.z_order)

        for i, r in enumerate(sorted_regions):
            v_in = get_source_label(r.source_index)
            # 1. Apply crop if crop_coords or dynamic_crop_file is present
            if r.dynamic_crop_file:
                # Use sendcmd for dynamic crop (w and h must be provided to initialize the crop filter correctly)
                # Note: We need initial width and height, usually they are set by the first crop command,
                # but ffmpeg crop requires initial w/h strings. If r.crop_coords is given alongside dynamic_crop_file, we use that for initialization.
                init_w = r.crop_coords[2] if r.crop_coords else r.w
                init_h = r.crop_coords[3] if r.crop_coords else r.h
                init_x = r.crop_coords[0] if r.crop_coords else 0
                init_y = r.crop_coords[1] if r.crop_coords else 0
                cmd_path_str = r.dynamic_crop_file.replace("\\", "/").replace(":", "\\:")
                filters.append(f"[{v_in}]sendcmd=f='{cmd_path_str}',crop={init_w}:{init_h}:{init_x}:{init_y}[cropped_{i}]")
                v_in = f"cropped_{i}"
            elif r.crop_coords:
                cx, cy, cw, ch = r.crop_coords
                filters.append(f"[{v_in}]crop={cw}:{ch}:{cx}:{cy}[cropped_{i}]")
                v_in = f"cropped_{i}"

            # 2. Zoom Interventions (Dynamic Crop)
            if r.zoom_interventions:
                zoom_expr = "1.0"
                for z in r.zoom_interventions:
                    zoom_expr += f"+({z.zoom_factor}-1.0)*between(t,{z.start_time},{z.end_time})"
                # Crop to center based on zoom factor
                crop_filter = f"crop=iw/({zoom_expr}):ih/({zoom_expr}):(iw-iw/({zoom_expr}))/2:(ih-ih/({zoom_expr}))/2:exact=1"
                filters.append(f"[{v_in}]{crop_filter}[zoomed_{i}]")
                v_in = f"zoomed_{i}"

            # 3. Scale
            if r.scale_mode == ScaleMode.CONTAIN:
                filters.append(f"[{v_in}]scale={r.w}:{r.h}:force_original_aspect_ratio=decrease,pad={r.w}:{r.h}:(ow-iw)/2:(oh-ih)/2:color=black[scaled_{i}]")
            elif r.scale_mode == ScaleMode.FILL:
                filters.append(f"[{v_in}]scale={r.w}:{r.h}[scaled_{i}]")
            elif r.scale_mode == ScaleMode.CROP:
                filters.append(f"[{v_in}]scale={r.w}:{r.h}:force_original_aspect_ratio=increase,crop={r.w}:{r.h}[scaled_{i}]")
            
            # 4. Temporal Fades
            v_overlay = f"scaled_{i}"
            if getattr(r, 'start_time', None) is not None and getattr(r, 'end_time', None) is not None:
                if getattr(r, 'fade_duration', 0) > 0:
                    v_faded = f"faded_{i}"
                    filters.append(f"[{v_overlay}]format=rgba,fade=t=in:st={r.start_time}:d={r.fade_duration}:alpha=1,fade=t=out:st={r.end_time-r.fade_duration}:d={r.fade_duration}:alpha=1[{v_faded}]")
                    v_overlay = v_faded
            
            # 5. Overlay
            next_bg = f"overlayed_{i}"
            # Use shortest=1 to prevent infinite rendering if background is infinite color
            overlay_cmd = f"overlay=x={r.x}:y={r.y}:shortest=1"
            if getattr(r, 'start_time', None) is not None and getattr(r, 'end_time', None) is not None:
                overlay_cmd += f":enable='between(t,{r.start_time},{r.end_time})'"
            filters.append(f"[{current_bg}][{v_overlay}]{overlay_cmd}[{next_bg}]")
            current_bg = next_bg

        # Final video output
        filters.append(f"[{current_bg}]setsar=1[outv]")

        # Audio handling
        if plan.audio_policy == AudioPolicy.PRIMARY_ONLY:
            # Map audio from source 0
            pass # We don't need a complex filter for audio if we just use -map 0:a later, but we can do an amix if we want
        elif plan.audio_policy == AudioPolicy.MUTE_SECONDARY:
            pass # Same as PRIMARY_ONLY if source 0 is primary
        elif plan.audio_policy == AudioPolicy.MIX:
            # Mix all distinct sources
            unique_sources = list(set([r.source_index for r in plan.regions]))
            if len(unique_sources) > 1:
                amix_inputs = "".join([f"[{src}:a]" for src in unique_sources])
                filters.append(f"{amix_inputs}amix=inputs={len(unique_sources)}:duration=first:dropout_transition=2[outa]")

        return ";".join(filters)
