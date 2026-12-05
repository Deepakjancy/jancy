"""Swappable LLM provider interface (Anthropic Claude, Google Gemini, and deterministic fallback)."""

from __future__ import annotations

import json
import os
import re
from abc import ABC, abstractmethod
from typing import Any


def _extract_json(raw: str) -> dict[str, Any]:
    match = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw.strip(), re.IGNORECASE)
    text = match.group(1).strip() if match else raw.strip()
    return json.loads(text)


class LLMProvider(ABC):
    @property
    @abstractmethod
    def provider_name(self) -> str: ...

    @abstractmethod
    def generate_json(self, system_prompt: str, user_prompt: str) -> dict[str, Any]: ...


class AnthropicClaudeProvider(LLMProvider):
    def __init__(self, api_key: str, model: str = "claude-sonnet-4-20250514") -> None:
        self.api_key = api_key
        self.model = model

    @property
    def provider_name(self) -> str:
        return f"anthropic/{self.model}"

    def generate_json(self, system_prompt: str, user_prompt: str) -> dict[str, Any]:
        import anthropic  # type: ignore

        client = anthropic.Anthropic(api_key=self.api_key)
        last_err: Exception | None = None
        for attempt in range(2):
            try:
                prompt = (
                    user_prompt
                    if attempt == 0
                    else f"{user_prompt}\nRetry: return strictly valid JSON only ({last_err})."
                )
                msg = client.messages.create(
                    model=self.model,
                    max_tokens=1200,
                    system=f"{system_prompt}\nOutput strictly valid JSON.",
                    messages=[{"role": "user", "content": prompt}],
                )
                text = msg.content[0].text
                return _extract_json(text)
            except Exception as exc:
                last_err = exc
        raise RuntimeError(f"Anthropic JSON output failed after retry: {last_err}")


def build_llm_provider() -> LLMProvider | None:
    preferred = os.getenv("LLM_PROVIDER", "auto").lower()
    anthropic_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
    model = os.getenv("LLM_MODEL", "claude-sonnet-4-20250514").strip()
    if preferred in {"anthropic", "auto"} and anthropic_key:
        try:
            import anthropic  # type: ignore  # noqa: F401

            return AnthropicClaudeProvider(anthropic_key, model=model)
        except ImportError:
            return None
    return None
