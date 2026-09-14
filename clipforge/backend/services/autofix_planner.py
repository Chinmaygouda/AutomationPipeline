import copy
from backend.models.layout import LayoutPlan, ZoomIntervention
from backend.models.retention import DropoffRisk
from typing import List
import logging

logger = logging.getLogger(__name__)

class AutoFixPlanner:
    def __init__(self, default_zoom_factor: float = 1.15):
        self.default_zoom_factor = default_zoom_factor
        
    def generate_plan(self, original_plan: LayoutPlan, risks: List[DropoffRisk]) -> LayoutPlan:
        """
        Creates a new variant of the LayoutPlan that applies zoom interventions
        during identified dropoff risk zones.
        """
        new_plan = copy.deepcopy(original_plan)
        
        # We generally apply the zoom to the primary region (index 0 or highest priority)
        # For simplicity, we apply it to all regions (e.g. if it's a split screen, both sides zoom in)
        # However, a smarter approach is to apply it to region with source_index 0.
        
        for risk in risks:
            # We only act on risks that have "zoom_push" suggested
            if "zoom_push" not in risk.suggested_intervention_types:
                continue
                
            # Create a ZoomIntervention
            intervention = ZoomIntervention(
                start_time=risk.start_time,
                end_time=risk.end_time,
                zoom_factor=self.default_zoom_factor
            )
            
            # Apply to all regions in the plan
            for region in new_plan.regions:
                # To prevent overlapping zoom interventions, we should check if they overlap,
                # but we assume the predictor outputs non-overlapping risks.
                region.zoom_interventions.append(intervention)
                
        return new_plan
