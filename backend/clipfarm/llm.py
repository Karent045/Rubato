"""LLM для заголовков/описаний/хэштегов роликов: OpenAI, Anthropic или OpenAI-совместимый сервер.

Ключ — в Диспетчере учётных данных (llm_api_key), провайдер и модель — в Настройках.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

import httpx

log = logging.getLogger("clipfarm.llm")


class LLMError(Exception):
    pass


class LLM:
    def __init__(self, provider: str, model: str, api_key: str, base_url: str | None = None,
                 http: httpx.Client | None = None) -> None:
        self.provider, self.model, self.key = provider, model, api_key
        self.base = (base_url or ("https://api.anthropic.com" if provider == "anthropic" else "https://api.openai.com/v1")).rstrip("/")
        self.http = http or httpx.Client(timeout=httpx.Timeout(20, read=120))

    def complete(self, system: str, user: str, max_tokens: int = 1500) -> str:
        try:
            if self.provider == "anthropic":
                r = self.http.post(f"{self.base}/v1/messages", headers={
                    "x-api-key": self.key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
                    json={"model": self.model, "max_tokens": max_tokens, "system": system,
                          "messages": [{"role": "user", "content": user}]})
                self._check(r)
                return "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text")
            body: dict[str, Any] = {"model": self.model,
                                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
            if self.provider == "openai":
                # Новые модели OpenAI (в т.ч. рассуждающие) не принимают max_tokens и temperature;
                # бюджет с запасом — часть токенов уходит на рассуждение.
                body["max_completion_tokens"] = max_tokens * 4
            else:  # Ollama, LM Studio, Groq и др. — классический формат
                body.update(max_tokens=max_tokens, temperature=0.8)
            headers = {"Authorization": f"Bearer {self.key}"} if self.key else {}
            r = self.http.post(f"{self.base}/chat/completions", headers=headers, json=body)
            self._check(r)
            return r.json()["choices"][0]["message"]["content"] or ""
        except httpx.HTTPError as e:
            raise LLMError(f"LLM недоступна: {e.__class__.__name__}") from e

    @staticmethod
    def _check(r: httpx.Response) -> None:
        if r.status_code >= 400:
            try:
                msg = r.json().get("error", {})
                msg = msg.get("message") if isinstance(msg, dict) else msg
            except ValueError:
                msg = r.text[:200]
            raise LLMError(f"LLM {r.status_code}: {msg}")

    def complete_json(self, system: str, user: str, max_tokens: int = 1500) -> Any:
        text = self.complete(system + "\nОтвечай только валидным JSON без пояснений.", user, max_tokens)
        m = re.search(r"\{.*\}|\[.*\]", text, re.S)
        if not m:
            raise LLMError("LLM вернула не JSON")
        try:
            return json.loads(m.group(0))
        except ValueError as e:
            raise LLMError(f"LLM вернула битый JSON: {e}") from e


TITLE_SYSTEM = """Ты — опытный редактор нарезок со стримов Twitch для TikTok/Shorts/Reels.
Для каждого момента у тебя есть: что говорил стример (speech, точная расшифровка — главный источник),
сообщения чата сразу после момента (chat), тип реакции (reaction), название стрима и игра.

Как писать заголовок (title):
- Опиши, ЧТО конкретно произошло или что сказал стример, а не эмоцию в общем виде.
  Хорошо: «StRoGo тащит клатч 1 в 3 на пистолетах», «Бустер забыл, что микрофон включён».
  Плохо: «ШОК: невероятный момент!», «Чат в шоке», «Это надо видеть».
- Если в речи есть яркая фраза — используй её (можно в «ёлочках»).
- До 60 символов, обычный регистр (НЕ КАПСОМ), без слов «шок», «жесть», «невероятно» в начале, максимум 1 эмодзи.
- Не выдумывай факты и слова. Мемные словечки из чата бери, только если их пишут многие и они понятны без контекста.
- Если смотрят турнир/видео — пиши о реакции стримера на него.
- Имя стримера ставь, если это помогает (лучше в начале).

description — 1 предложение до 150 символов, что происходит. hashtags — 4–6 штук без #, по-русски/латиницей, без пробелов.
"""


def titles_for_moments(llm: LLM, moments: list[dict], *, streamer: str, stream_title: str, game: str,
                       language: str) -> list[dict]:
    """moments: [{"id", "chat": [строки], "speech": str|None, "category"}] → [{"id","title","description","hashtags"}]"""
    payload = {
        "streamer": streamer, "stream_title": stream_title, "game": game, "language": language,
        "moments": [{"id": m["id"], "reaction": m.get("category"), "chat": m["chat"][:60], "speech": m.get("speech")}
                    for m in moments],
    }
    user = ("Язык ответа: " + ("русский" if language == "ru" else language) + ".\n"
            'Верни JSON: {"items":[{"id":..., "title":"...", "description":"...", "hashtags":["..."]}]}\n\n'
            + json.dumps(payload, ensure_ascii=False))
    data = llm.complete_json(TITLE_SYSTEM, user, max_tokens=2000)
    items = data.get("items", data) if isinstance(data, dict) else data
    out = []
    for it in items if isinstance(items, list) else []:
        if isinstance(it, dict) and "id" in it and it.get("title"):
            out.append({"id": it["id"], "title": str(it["title"])[:100], "description": str(it.get("description", ""))[:500],
                        "hashtags": [str(h).lstrip("#")[:40] for h in (it.get("hashtags") or [])][:8]})
    return out
