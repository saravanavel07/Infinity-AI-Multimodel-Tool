from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "INFINITY AI"
    app_env: str = "development"
    port: int = 8000
    gemini_api_key: str = ""
    huggingface_api_key: str = ""
    openai_api_key: str = ""
    anthropic_api_key: str = ""
    ollama_base_url: str = ""
    qdrant_url: str = ""
    qdrant_api_key: str = ""
    max_upload_bytes: int = 15 * 1024 * 1024
    allowed_origins: list[str] = ["http://localhost:3000"]

    class Config:
        env_file = ".env"
        extra = "ignore"


@lru_cache
def get_settings() -> Settings:
    return Settings()
