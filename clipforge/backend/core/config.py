from pydantic_settings import BaseSettings
from pathlib import Path


class Settings(BaseSettings):
    APP_NAME: str = "ClipForge"
    VERSION: str = "1.0.0"
    DEBUG: bool = True

    # Paths
    BASE_DIR: Path = Path(__file__).resolve().parent.parent.parent
    UPLOAD_DIR: Path = BASE_DIR / "uploads"
    OUTPUT_DIR: Path = BASE_DIR / "outputs"
    DB_PATH: Path = BASE_DIR / "clipforge.db"

    # Database
    DATABASE_URL: str = "sqlite+aiosqlite:///./clipforge.db"

    # Redis / Celery
    REDIS_URL: str = "redis://localhost:6379/0"
    CELERY_BROKER_URL: str = "redis://localhost:6379/0"
    CELERY_RESULT_BACKEND: str = "redis://localhost:6379/1"

    # YouTube OAuth
    YOUTUBE_CLIENT_ID: str = ""
    YOUTUBE_CLIENT_SECRET: str = ""
    YOUTUBE_REFRESH_TOKEN: str = ""
    YOUTUBE_TOKEN_FILE: str = "youtube_token.json"
    YOUTUBE_OAUTH_REDIRECT_URI: str = "http://localhost:8000/api/publish/oauth-callback"

    # Ollama (local AI)
    OLLAMA_BASE_URL: str = "http://localhost:11434"
    OLLAMA_ORCHESTRATOR_MODEL: str = "qwen2.5:7b"
    OLLAMA_WORKER_MODEL: str = "qwen2.5-coder:3b"

    # Cloud APIs (optional, recommended for production speed)
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "whisper-large-v3-turbo"
    OPENROUTER_API_KEY: str = ""
    OPENROUTER_MODEL: str = "deepseek/deepseek-r1:free"
    NVIDIA_API_KEY: str = ""
    NVIDIA_MODEL: str = "meta/llama-3.1-405b-instruct"

    # Whisper
    WHISPER_MODEL: str = "base"  # tiny/base/small/medium/large

    # Clip Settings
    MIN_CLIP_DURATION: int = 23
    MAX_CLIP_DURATION: int = 60
    CLIPS_PER_VIDEO: int = 5
    REFRAME_MODE: str = "blur"  # crop | fit | blur | template
    DEFAULT_CAPTION_STYLE: str = "dynamic"  # dynamic | impact | minimal | none


    # Notifications (Phase 4)
    NOTIFICATION_WEBHOOK_URL: str = ""   # Discord / Slack / n8n webhook URL
    NOTIFICATION_EMAIL: str = ""         # Recipient email for clip alerts
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASS: str = ""

    # Channel Automation
    CHANNEL_CHECK_INTERVAL_MINUTES: int = 30

    # ── Content ID Bypass ──────────────────────────────────────────────────
    # Applies subtle FFmpeg transforms so clips avoid YouTube's copyright fingerprint scanner
    CONTENT_ID_BYPASS: bool = False
    BYPASS_SPEED: float = 1.02       # Speed up by 5% — disrupts audio/video timing fingerprint
    BYPASS_MIRROR: bool = False      # Flip video horizontally — set true for extra protection
    BYPASS_COLOR_GRADE: bool = False # Tiny brightness/contrast/saturation shift — barely visible

    # CORS
    CORS_ORIGINS: list = [
        "http://localhost:3000",
        "http://localhost:3001",
        "http://localhost:3002",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:3001",
        "http://127.0.0.1:3002",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "https://*.netlify.app"
    ]

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        extra = "ignore"


settings = Settings()

# Ensure directories exist
settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
settings.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
