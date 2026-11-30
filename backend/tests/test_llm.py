import json

import httpx
import pytest

from clipfarm.llm import LLM, LLMError, titles_for_moments

ANSWER = {"items": [{"id": 0, "title": "Он не ожидал такого 😂", "description": "Чат лёг", "hashtags": ["#twitch", "смешное"]}]}


def _openai(req: httpx.Request) -> httpx.Response:
    assert req.url.path == "/v1/chat/completions" and req.headers["Authorization"] == "Bearer k"
    body = json.loads(req.content)
    assert body["model"] == "m" and "KEKW" in body["messages"][1]["content"]
    return httpx.Response(200, json={"choices": [{"message": {"content": "Вот:\n" + json.dumps(ANSWER, ensure_ascii=False)}}]})


def _anthropic(req: httpx.Request) -> httpx.Response:
    assert req.url.path == "/v1/messages" and req.headers["x-api-key"] == "k"
    return httpx.Response(200, json={"content": [{"type": "text", "text": json.dumps(ANSWER, ensure_ascii=False)}]})


@pytest.mark.parametrize("provider,handler", [("openai", _openai), ("anthropic", _anthropic)])
def test_titles(provider, handler):
    llm = LLM(provider, "m", "k", http=httpx.Client(transport=httpx.MockTransport(handler)))
    out = titles_for_moments(llm, [{"id": 0, "chat": ["u: KEKW", "v: ахах"], "category": "laugh"}],
                             streamer="S", stream_title="T", game="CS2", language="ru")
    assert out == [{"id": 0, "title": "Он не ожидал такого 😂", "description": "Чат лёг", "hashtags": ["twitch", "смешное"]}]


def test_llm_errors():
    llm = LLM("openai", "m", "bad", http=httpx.Client(transport=httpx.MockTransport(
        lambda r: httpx.Response(401, json={"error": {"message": "Invalid API key"}}))))
    with pytest.raises(LLMError, match="Invalid API key"):
        llm.complete("s", "u")
    llm2 = LLM("openai", "m", "k", http=httpx.Client(transport=httpx.MockTransport(
        lambda r: httpx.Response(200, json={"choices": [{"message": {"content": "не знаю"}}]}))))
    with pytest.raises(LLMError, match="не JSON"):
        llm2.complete_json("s", "u")
