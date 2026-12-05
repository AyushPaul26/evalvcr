# python/evalvcr/src/evalvcr/interceptors.py
# language: Python >= 3.10 | zero external deps | MCP JSON-RPC, HTTP, and LLM client wrappers

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any, Callable

from evalvcr.cassette import CassetteVCR


def _default_http_transport(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    body: Any = None,
    timeout: float = 30.0,
) -> dict[str, Any]:
    data_bytes: bytes | None = None
    req_headers = dict(headers or {})
    if body is not None:
        if isinstance(body, (bytes, bytearray)):
            data_bytes = bytes(body)
        elif isinstance(body, str):
            data_bytes = body.encode("utf-8")
        else:
            data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
            req_headers.setdefault("content-type", "application/json")

    req = urllib.request.Request(
        url=url,
        data=data_bytes,
        headers=req_headers,
        method=method.upper(),
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_text = resp.read().decode("utf-8", errors="replace")
            try:
                parsed_body: Any = json.loads(raw_text)
            except json.JSONDecodeError:
                parsed_body = raw_text
            return {
                "status": resp.status,
                "headers": {k.lower(): v for k, v in resp.headers.items()},
                "body": parsed_body,
            }
    except urllib.error.HTTPError as err:
        raw_text = err.read().decode("utf-8", errors="replace") if err.fp else ""
        try:
            parsed_err: Any = json.loads(raw_text) if raw_text else raw_text
        except json.JSONDecodeError:
            parsed_err = raw_text
        return {
            "status": err.code,
            "headers": {k.lower(): v for k, v in err.headers.items()} if err.headers else {},
            "body": parsed_err,
        }


def wrap_http_call(
    vcr: CassetteVCR,
    transport: Callable[..., dict[str, Any]] | None = None,
    *,
    provider: str = "http",
) -> Callable[..., dict[str, Any]]:
    sender = transport or _default_http_transport

    def _call(
        url: str,
        *,
        method: str = "GET",
        headers: dict[str, str] | None = None,
        body: Any = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        req_payload: dict[str, Any] = {
            "method": method.upper(),
            "target": url,
        }
        if headers is not None:
            req_payload["headers"] = dict(headers)
        if body is not None:
            req_payload["body"] = body

        def _execute() -> dict[str, Any]:
            res = sender(method.upper(), url, headers=headers, body=body, **kwargs)
            return {
                "response": {
                    "status": res.get("status", 200),
                    "headers": res.get("headers", {}),
                    "body": res.get("body"),
                }
            }

        interaction = vcr.interact("http.fetch", provider, req_payload, _execute)
        return dict(interaction["response"])

    return _call


def _wrap_mcp(
    vcr: CassetteVCR,
    handler: Callable[[dict[str, Any]], dict[str, Any]],
    *,
    kind: str,
    transport_name: str,
    provider: str,
    target: str,
) -> Callable[..., dict[str, Any]]:
    next_id = 0

    def _call(
        method: str,
        params: Any = None,
        *,
        request_id: str | int | None = None,
    ) -> dict[str, Any]:
        nonlocal next_id
        if request_id is None:
            next_id += 1
            rpc_id: str | int = next_id
        else:
            rpc_id = request_id

        rpc_payload: dict[str, Any] = {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "method": method,
        }
        if params is not None:
            rpc_payload["params"] = params

        req_record: dict[str, Any] = {
            "method": "POST",
            "target": target,
            "mcp": {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "method": method,
                **({"params": params} if params is not None else {}),
                "transport": transport_name,
            },
        }

        def _execute() -> dict[str, Any]:
            raw_resp = handler(rpc_payload)
            mcp_resp: dict[str, Any] = {
                "jsonrpc": "2.0",
                "id": raw_resp.get("id", rpc_id),
            }
            if "error" in raw_resp and raw_resp["error"] is not None:
                mcp_resp["error"] = raw_resp["error"]
            else:
                mcp_resp["result"] = raw_resp.get("result")
            return {"response": {"mcp": mcp_resp}}

        interaction = vcr.interact(kind, provider, req_record, _execute)
        mcp_out = dict(interaction["response"].get("mcp") or {})
        mcp_out["id"] = rpc_id
        return mcp_out

    return _call


def wrap_mcp_stdio(
    vcr: CassetteVCR,
    handler: Callable[[dict[str, Any]], dict[str, Any]],
    *,
    provider: str = "mcp-stdio",
    target: str = "stdio://mcp",
) -> Callable[..., dict[str, Any]]:
    return _wrap_mcp(
        vcr,
        handler,
        kind="mcp.stdio",
        transport_name="stdio",
        provider=provider,
        target=target,
    )


def wrap_mcp_http(
    vcr: CassetteVCR,
    handler: Callable[[dict[str, Any]], dict[str, Any]],
    *,
    provider: str = "mcp-http",
    target: str = "http://localhost/mcp",
) -> Callable[..., dict[str, Any]]:
    return _wrap_mcp(
        vcr,
        handler,
        kind="mcp.http",
        transport_name="streamable-http",
        provider=provider,
        target=target,
    )


def _extract_usage(resp: Any) -> dict[str, Any] | None:
    if not isinstance(resp, dict):
        return None
    usage = resp.get("usage")
    if not isinstance(usage, dict):
        return None
    in_tok = usage.get("inputTokens", usage.get("input_tokens", usage.get("prompt_tokens", 0)))
    out_tok = usage.get("outputTokens", usage.get("output_tokens", usage.get("completion_tokens", 0)))
    total_tok = usage.get("totalTokens", usage.get("total_tokens", int(in_tok) + int(out_tok)))
    out: dict[str, Any] = {
        "inputTokens": int(in_tok),
        "outputTokens": int(out_tok),
        "totalTokens": int(total_tok),
    }
    if "costUsd" in usage or "cost_usd" in usage:
        out["costUsd"] = float(usage.get("costUsd", usage.get("cost_usd", 0.0)))
    return out


class _WrappedNamespace:
    def __init__(self, attrs: dict[str, Any]) -> None:
        for k, v in attrs.items():
            setattr(self, k, v)


def wrap_client(
    vcr: CassetteVCR,
    client: Any,
    *,
    adapter: str = "custom",
    provider: str | None = None,
) -> Any:
    """Wrap an OpenAI, Anthropic, or generic callable LLM client with CassetteVCR."""
    resolved_provider = provider or adapter

    def _invoke(
        fn: Callable[..., Any],
        *,
        kind: str,
        operation: str,
        target: str,
        kwargs: dict[str, Any],
    ) -> Any:
        model = kwargs.get("model")
        req_record: dict[str, Any] = {
            "method": "POST",
            "target": target,
            "body": kwargs,
            "sdk": {
                "adapter": adapter,
                "model": model,
                "operation": operation,
            },
        }

        def _execute() -> dict[str, Any]:
            raw = fn(**kwargs)
            usage = _extract_usage(raw)
            sdk_resp: dict[str, Any] = {}
            if isinstance(raw, dict):
                if isinstance(raw.get("text"), str):
                    sdk_resp["text"] = raw["text"]
                if isinstance(raw.get("toolCalls"), list):
                    sdk_resp["toolCalls"] = raw["toolCalls"]
                if isinstance(raw.get("finishReason"), str):
                    sdk_resp["finishReason"] = raw["finishReason"]
            return {
                "response": {
                    "body": raw,
                    **({"sdk": sdk_resp} if sdk_resp else {}),
                },
                **({"usage": usage} if usage is not None else {}),
            }

        interaction = vcr.interact(kind, resolved_provider, req_record, _execute)
        return interaction["response"].get("body")

    if callable(client) and not (
        hasattr(client, "messages") or hasattr(client, "chat") or hasattr(client, "responses")
    ):
        def _wrapped_callable(**kwargs: Any) -> Any:
            return _invoke(
                client,
                kind="llm.chat",
                operation="generate",
                target=f"sdk://{resolved_provider}/generate",
                kwargs=kwargs,
            )

        return _wrapped_callable

    attrs: dict[str, Any] = {}
    if hasattr(client, "messages") and hasattr(client.messages, "create"):
        msg_create = client.messages.create
        attrs["messages"] = _WrappedNamespace(
            {
                "create": lambda **kwargs: _invoke(
                    msg_create,
                    kind="llm.chat",
                    operation="messages.create",
                    target="https://api.anthropic.com/v1/messages",
                    kwargs=kwargs,
                )
            }
        )

    if hasattr(client, "chat") and hasattr(client.chat, "completions") and hasattr(
        client.chat.completions, "create"
    ):
        comp_create = client.chat.completions.create
        attrs["chat"] = _WrappedNamespace(
            {
                "completions": _WrappedNamespace(
                    {
                        "create": lambda **kwargs: _invoke(
                            comp_create,
                            kind="llm.chat",
                            operation="chat.completions.create",
                            target="https://api.openai.com/v1/chat/completions",
                            kwargs=kwargs,
                        )
                    }
                )
            }
        )

    if hasattr(client, "responses") and hasattr(client.responses, "create"):
        resp_create = client.responses.create
        attrs["responses"] = _WrappedNamespace(
            {
                "create": lambda **kwargs: _invoke(
                    resp_create,
                    kind="llm.responses",
                    operation="responses.create",
                    target="https://api.openai.com/v1/responses",
                    kwargs=kwargs,
                )
            }
        )

    return _WrappedNamespace(attrs)
