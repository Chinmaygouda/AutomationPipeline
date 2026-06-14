import uuid
from datetime import datetime
from sqlalchemy import String, Integer, Float, DateTime, Text, Boolean, Enum
from sqlalchemy.orm import Mapped, mapped_column
from backend.models.database import Base
import enum


class JobStatus(str, enum.Enum):
    PENDING = "pending"
    DOWNLOADING = "downloading"
    TRANSCRIBING = "transcribing"
    ANALYZING = "analyzing"
    CLIPPING = "clipping"
    REFRAMING = "reframing"
    CAPTIONING = "captioning"
    DONE = "done"
    FAILED = "failed"


class PublishStatus(str, enum.Enum):
    DRAFT = "draft"
    QUEUED = "queued"
    PUBLISHED = "published"
    FAILED = "failed"


class Video(Base):
    __tablename__ = "videos"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    title: Mapped[str] = mapped_column(String(500), nullable=False, default="Untitled")
    youtube_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    youtube_id: Mapped[str | None] = mapped_column(String(50), nullable=True)
    local_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    duration: Mapped[float | None] = mapped_column(Float, nullable=True)
    thumbnail_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    channel_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    transcript: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class Clip(Base):
    __tablename__ = "clips"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    video_id: Mapped[str] = mapped_column(String, nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False, default="Untitled Clip")
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    start_time: Mapped[float] = mapped_column(Float, nullable=False)
    end_time: Mapped[float] = mapped_column(Float, nullable=False)
    duration: Mapped[float] = mapped_column(Float, nullable=False)
    score: Mapped[float] = mapped_column(Float, default=0.0)
    output_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    thumbnail_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    transcript_segment: Mapped[str | None] = mapped_column(Text, nullable=True)
    publish_status: Mapped[str] = mapped_column(String(50), default=PublishStatus.DRAFT)
    youtube_short_id: Mapped[str | None] = mapped_column(String(50), nullable=True)
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    privacy: Mapped[str] = mapped_column(String(50), default="public")
    made_for_kids: Mapped[bool] = mapped_column(Boolean, default=False)
    age_restricted: Mapped[bool] = mapped_column(Boolean, default=False)
    tags: Mapped[str | None] = mapped_column(Text, nullable=True)          # JSON array string
    category: Mapped[str | None] = mapped_column(String(100), default="22")
    license: Mapped[str | None] = mapped_column(String(100), default="youtube")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    # ── Feature 1: PreUpload Metadata ──────────────────────────────────────
    pinned_comment: Mapped[str | None] = mapped_column(String(200), nullable=True)
    srt_path: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    metadata_status: Mapped[str] = mapped_column(String(50), default="pending")
    # "pending" = not yet generated, "ready" = generated, awaiting review,
    # "approved" = user clicked Publish
    
    # ── Feature 3: Caption Overlay ─────────────────────────────────────────
    caption: Mapped[str | None] = mapped_column(String(500), nullable=True)        # Assigned caption text
    caption_style: Mapped[str | None] = mapped_column(String(100), default="top")  # Position: "top" or "bottom"
    caption_font_size: Mapped[int] = mapped_column(Integer, default=24)            # Font size in pixels
    caption_duration: Mapped[float | None] = mapped_column(Float, nullable=True)   # Duration to show caption (None = full video)

    # ── Feature 2: PostUpload Optimization ─────────────────────────────────
    analytics_views: Mapped[int] = mapped_column(Integer, default=0)
    analytics_likes: Mapped[int] = mapped_column(Integer, default=0)
    analytics_comments: Mapped[int] = mapped_column(Integer, default=0)
    analytics_engagement_rate: Mapped[float] = mapped_column(Float, default=0.0)
    analytics_view_score: Mapped[float] = mapped_column(Float, default=0.0)
    analytics_last_checked: Mapped[str | None] = mapped_column(String(50), nullable=True)
    analytics_check_count: Mapped[int] = mapped_column(Integer, default=0)
    optimization_attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_optimized_at: Mapped[str | None] = mapped_column(String(50), nullable=True)



class Job(Base):
    __tablename__ = "jobs"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    video_id: Mapped[str | None] = mapped_column(String, nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(500), nullable=True)   # YouTube URL or filename
    source_title: Mapped[str | None] = mapped_column(String(500), nullable=True) # Display name shown in UI
    status: Mapped[str] = mapped_column(String(50), default=JobStatus.PENDING)
    progress: Mapped[int] = mapped_column(Integer, default=0)
    current_step: Mapped[str | None] = mapped_column(String(200), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    celery_task_id: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Channel(Base):
    __tablename__ = "channels"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    youtube_channel_id: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    channel_name: Mapped[str] = mapped_column(String(200), nullable=False)
    channel_url: Mapped[str] = mapped_column(String(500), nullable=False)
    thumbnail_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    auto_clip: Mapped[bool] = mapped_column(Boolean, default=True)
    auto_publish: Mapped[bool] = mapped_column(Boolean, default=False)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_video_id: Mapped[str | None] = mapped_column(String(50), nullable=True)
    clips_generated: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
