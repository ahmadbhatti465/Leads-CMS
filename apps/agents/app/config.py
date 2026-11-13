from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[1]
# In the Docker image the app sits at /app with no repo around it; env vars come from compose there.
REPO_ROOT = ROOT.parents[1] if len(ROOT.parents) > 1 else ROOT


class Settings(BaseSettings):
    """Agents service configuration (read from env or the repo-root .env)."""

    model_config = SettingsConfigDict(env_file=(REPO_ROOT / ".env", ROOT / ".env"), extra="ignore")

    agents_internal_secret: str = Field(default="", alias="AGENTS_INTERNAL_SECRET")
    database_url: str = Field(default="", alias="DATABASE_URL")
    embedding_model: str = Field(default="BAAI/bge-small-en-v1.5", alias="EMBEDDING_MODEL")
    # Command used to run Lighthouse. Defaults to the copy installed in apps/agents/lighthouse.
    lighthouse_cmd: str = Field(default="", alias="LIGHTHOUSE_CMD")
    chrome_path: str = Field(default="", alias="CHROME_PATH")
    lighthouse_timeout_s: int = Field(default=120, alias="LIGHTHOUSE_TIMEOUT_S")
    # Free OpenRouter models are slow and uneven: an email + follow-ups can take 100-250 s.
    llm_timeout_s: int = Field(default=300, alias="LLM_TIMEOUT_S")
    # Allows auditing localhost/private IPs (off by default to prevent SSRF).
    allow_private_urls: bool = Field(default=False, alias="ALLOW_PRIVATE_URLS")
    host: str = Field(default="127.0.0.1", alias="AGENTS_HOST")
    port: int = Field(default=8000, alias="AGENTS_PORT")


@lru_cache
def get_settings() -> Settings:
    return Settings()
