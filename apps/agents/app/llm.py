"""LLM factory with automatic provider fallback and usage tracking.

Keys arrive per request from the web app (decrypted there) and are never stored here.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Protocol, TypeVar

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel

from .config import get_settings
from .pricing import estimate_cost
from .schemas import ProviderConfig, UsageEntry

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)

OPENCODE_BASE_URL = "https://opencode.ai/inference/openai/v1"
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
PROVIDER_LABEL = {"GEMINI": "Gemini", "OPENCODE": "OpenCode", "OPENROUTER": "OpenRouter"}
# OpenAI-compatible gateways: structured output goes through tool calling.
OPENAI_COMPATIBLE = ("OPENCODE", "OPENROUTER")


class AgentError(Exception):
    """An error with a message that is safe and useful to show the user."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.message = message
        self.status = status


def get_llm(provider: str, model: str, temperature: float, api_key: str, timeout: float | None = None) -> BaseChatModel:
    """Builds a LangChain chat model for one of the supported providers."""
    timeout = timeout or get_settings().llm_timeout_s
    if provider == "GEMINI":
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(
            model=model, google_api_key=api_key, temperature=temperature, timeout=timeout, max_retries=1
        )
    if provider == "OPENCODE":
        from langchain_openai import ChatOpenAI

        # OpenCode Zen is OpenAI-compatible and proxies the same reasoning models, so temperature is left unset too.
        return ChatOpenAI(model=model, api_key=api_key, base_url=OPENCODE_BASE_URL, timeout=timeout, max_retries=1)
    if provider == "OPENROUTER":
        from langchain_openai import ChatOpenAI

        # OpenRouter routes "<vendor>/<model>" ids (":free" ones cost nothing) through one OpenAI-compatible API.
        return ChatOpenAI(
            model=model, api_key=api_key, base_url=OPENROUTER_BASE_URL, temperature=temperature, timeout=timeout, max_retries=1
        )
    raise AgentError(f"Unknown provider {provider}", 400)


def explain_error(provider: str, exc: BaseException) -> str:
    """Turns SDK exceptions into messages a non-developer can act on."""
    name = PROVIDER_LABEL.get(provider, provider)
    status = getattr(exc, "status_code", None) or getattr(getattr(exc, "response", None), "status_code", None)
    text = str(exc).lower()
    if isinstance(exc, asyncio.TimeoutError | TimeoutError) or "timed out" in text or "timeout" in text:
        return f"{name} took too long to answer. Try again."
    if status == 401 or "invalid api key" in text or "api key not valid" in text or "invalid x-api-key" in text or "incorrect api key" in text:
        return f"Your {name} key is invalid. Check Settings → AI providers."
    if "can't call models" in text or "can’t call models" in text:
        return f"Your {name} key can't call models yet. In the OpenCode console add billing details (credits), then try again."
    if "freeusagelimit" in text or "subscribe to opencode" in text:
        return f"{name}'s free quota is used up for now. Pick a paid OpenCode model, or try again later."
    if "gousagelimit" in text:
        return f"Your {name} Go plan's usage limit is reached. Check your plan at opencode.ai."
    if "no endpoints found that support tool use" in text or ("support" in text and "tool" in text and status == 404):
        return f"That {name} model can't do structured output (no tool support). Pick a model with tool support in Settings → AI providers."
    if "insufficient credits" in text or ("openrouter" in text and status == 402):
        return f"Your {name} account is out of credit. Add credits at openrouter.ai, or pick a model ending in :free."
    if "free tier is not available" in text:
        return f"Google doesn't offer the free {name} tier for this key's project. Enable billing at aistudio.google.com/billing or use another key."
    if "insufficient_quota" in text or "credit balance" in text or "billing" in text or status == 402:
        return f"Your {name} key is out of credit. Add credits on the provider's site."
    if status == 404 or "model_not_found" in text or ("model" in text and "not found" in text):
        return f"{name} doesn't recognise that model name. Pick another in Settings → AI providers."
    if status == 429 or "rate limit" in text or "resource_exhausted" in text or "quota" in text:
        return f"{name} rate limit reached (or out of credit). Wait a minute or check billing."
    if status == 403 or "permission" in text:
        return f"Your {name} key isn't allowed to use this model."
    if status and status >= 500 or "overloaded" in text:
        return f"{name} is having problems right now. Try again shortly."
    if "connect" in text or "network" in text or "getaddrinfo" in text:
        return f"Couldn't reach {name}. Check your internet connection."
    return f"{name} error: {str(exc)[:200]}"


def _usage_from(raw: object) -> tuple[int, int]:
    meta = getattr(raw, "usage_metadata", None) or {}
    return int(meta.get("input_tokens", 0) or 0), int(meta.get("output_tokens", 0) or 0)


class LLMRunner(Protocol):
    async def structured(
        self,
        *,
        agent: str,
        schema: type[T],
        system: str,
        user: str,
        providers: list[ProviderConfig],
        temperature: float = 0.4,
        images: list[str] | None = None,
    ) -> tuple[T, list[UsageEntry]]: ...


class LangChainRunner:
    """Calls providers in order until one returns a valid structured result."""

    async def structured(
        self,
        *,
        agent: str,
        schema: type[T],
        system: str,
        user: str,
        providers: list[ProviderConfig],
        temperature: float = 0.4,
        images: list[str] | None = None,
    ) -> tuple[T, list[UsageEntry]]:
        """`images` are data URLs (screenshots); every supported provider accepts this format."""
        if not providers:
            raise AgentError("No AI provider is set up. Add an API key in Settings → AI providers.", 400)

        usage: list[UsageEntry] = []
        errors: list[str] = []
        content: str | list = (
            [{"type": "text", "text": user}, *({"type": "image_url", "image_url": {"url": url}} for url in images)] if images else user
        )
        messages = [SystemMessage(content=system), HumanMessage(content=content)]
        settings = get_settings()

        for cfg in providers:
            # Tokens of an answer we couldn't use are still billed, so they're logged with the failure.
            tin = tout = 0
            try:
                llm = get_llm(cfg.provider, cfg.model, temperature, cfg.api_key.get_secret_value())
                method = "function_calling" if cfg.provider in OPENAI_COMPATIBLE else None
                kwargs = {"include_raw": True}
                if method:
                    kwargs["method"] = method
                chain = llm.with_structured_output(schema, **kwargs)
                out = await asyncio.wait_for(chain.ainvoke(messages), timeout=settings.llm_timeout_s + 10)
                tin, tout = _usage_from(out.get("raw"))
                parsed = out.get("parsed")
                if parsed is None:
                    err = out.get("parsing_error")
                    raise ValueError(f"Malformed structured output: {err}")
                usage.append(
                    UsageEntry(
                        agent=agent,
                        provider=cfg.provider,
                        model=cfg.model,
                        input_tokens=tin,
                        output_tokens=tout,
                        cost_usd=estimate_cost(cfg.model, tin, tout),
                    )
                )
                return parsed, usage
            except Exception as exc:  # noqa: BLE001 — every failure falls through to the next provider
                message = (
                    f"{PROVIDER_LABEL.get(cfg.provider)} returned an answer in the wrong format."
                    if isinstance(exc, ValueError) and "Malformed" in str(exc)
                    else explain_error(cfg.provider, exc)
                )
                log.warning("LLM call failed agent=%s provider=%s model=%s: %s", agent, cfg.provider, cfg.model, exc)
                usage.append(
                    UsageEntry(
                        agent=agent,
                        provider=cfg.provider,
                        model=cfg.model,
                        input_tokens=tin,
                        output_tokens=tout,
                        cost_usd=estimate_cost(cfg.model, tin, tout),
                        ok=False,
                        error=message,
                    )
                )
                errors.append(message)

        raise AgentFailed(" / ".join(dict.fromkeys(errors)), usage)


class AgentFailed(AgentError):
    """All providers failed; carries the usage log so failed attempts are still recorded."""

    def __init__(self, message: str, usage: list[UsageEntry]):
        super().__init__(message, 502)
        self.usage = usage
