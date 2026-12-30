"""
Central configuration for StayOps AI.

All settings load from environment variables (see `.env.example`). Both the FastAPI
backend and the LangGraph agents import `get_settings()` so there is one source of truth.

The LLM provider is intentionally **configurable** — nothing in the codebase hard-codes
OpenAI or Gemini. Set `LLM_PROVIDER` in `.env` and provide the matching API key.
"""
from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ---- App ----
    app_name: str = "StayOps AI"
    app_env: Literal["development", "staging", "production"] = "development"
    app_debug: bool = True
    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    frontend_url: str = "http://localhost:3000"

    # ---- Database ----
    postgres_user: str = "stayops"
    postgres_password: str = "change_me"
    postgres_db: str = "stayops"
    postgres_host: str = "localhost"
    postgres_port: int = 5432
    database_url: str | None = None

    # ---- Auth ----
    jwt_secret_key: str = "change_me"
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_minutes: int = 60

    # ---- LLM (configurable) ----
    llm_provider: Literal["openai", "gemini"] = "gemini"
    llm_model: str = "gemini-3.5-flash-lite"
    llm_temperature: float = 0.2
    openai_api_key: str = ""
    gemini_api_key: str = ""

    # ---- Embeddings ----
    embedding_provider: Literal["openai", "gemini"] = "openai"
    embedding_model: str = "text-embedding-3-small"
    embedding_dim: int = 1536

    # ---- WhatsApp (Phase 12) ----
    whatsapp_api_url: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_access_token: str = ""
    whatsapp_token: str = ""
    whatsapp_verify_token: str = ""

    # ---- Email Services (HTTP API & SMTP) ----
    brevo_api_key: str = ""
    resend_api_key: str = ""
    email_from: str = "StayOps Security <noreply-stayops@sashankkarn.com.np>"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""

    # ---- Integrations / Calendar ----
    google_calendar_client_id: str = ""
    google_calendar_client_secret: str = ""

    # ---- Human-in-the-loop ----
    approval_cost_threshold: float = Field(
        default=2000, description="Maintenance cost (INR) above which human approval is required."
    )

    # ---- n8n Multi-Agent Workflow Engine ----
    use_n8n_orchestrator: bool = True
    n8n_webhook_url: str = "http://localhost:5678/webhook/stayops-agent"

    @computed_field  # type: ignore[prop-decorator]
    @property
    def sqlalchemy_url(self) -> str:
        """Prefer an explicit DATABASE_URL; otherwise build one from the parts.
        Automatically normalizes standard 'postgres://' or 'postgresql://' prefixes
        (commonly provided by Supabase, Neon, and Render) to 'postgresql+psycopg://'
        for compatibility with the installed psycopg v3 driver.
        """
        if self.database_url:
            url = self.database_url.strip()
            if url.startswith("postgres://"):
                url = "postgresql+psycopg://" + url[len("postgres://"):]
            elif url.startswith("postgresql://"):
                url = "postgresql+psycopg://" + url[len("postgresql://"):]
            return url
        return (
            f"postgresql+psycopg://{self.postgres_user}:{self.postgres_password}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )

    def has_llm_key(self) -> bool:
        """True if the API key for the selected provider is present (no key is leaked)."""
        if self.llm_provider == "gemini":
            return bool(self.gemini_api_key)
        if self.llm_provider == "openai":
            return bool(self.openai_api_key or self.gemini_api_key)
        return bool(self.gemini_api_key or self.openai_api_key)


@lru_cache
def get_settings() -> Settings:
    """Cached accessor so settings are parsed once per process."""
    return Settings()
