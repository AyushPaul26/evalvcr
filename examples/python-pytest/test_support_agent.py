# examples/python-pytest/test_support_agent.py
# language: Python >= 3.10 | pure stdlib offline VCR replay demo

from __future__ import annotations

import tempfile

from evalvcr import CassetteVCR, secret_leak_guard, tool_call_accuracy


def test_deterministic_offline_replay() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        # 1. Record once against a real or stubbed agent transport
        with CassetteVCR(name="order-agent", cassette_dir=tmp, mode="record") as vcr:
            recorded = vcr.interact(
                kind="mcp.stdio",
                provider="orders-mcp",
                request={
                    "method": "POST",
                    "target": "mcp://orders-mcp/tools/call",
                    "mcp": {
                        "jsonrpc": "2.0",
                        "method": "tools/call",
                        "transport": "stdio",
                        "params": {"name": "lookup_order", "arguments": {"orderId": "ORD-94821"}},
                    },
                },
                execute=lambda: {
                    "response": {
                        "status": 200,
                        "mcp": {
                            "result": {
                                "orderId": "ORD-94821",
                                "status": "delivered",
                                "eligibleForRefund": True,
                            }
                        },
                    }
                },
            )

        # 2. Replay strictly in CI (zero network / execute callback never invoked)
        def _must_not_run() -> dict[str, object]:
            raise AssertionError("Strict replay must never invoke live transport")

        with CassetteVCR(name="order-agent", cassette_dir=tmp, mode="strict") as vcr:
            replayed = vcr.interact(
                kind="mcp.stdio",
                provider="orders-mcp",
                request={
                    "method": "POST",
                    "target": "mcp://orders-mcp/tools/call",
                    "mcp": {
                        "jsonrpc": "2.0",
                        "method": "tools/call",
                        "transport": "stdio",
                        "params": {"name": "lookup_order", "arguments": {"orderId": "ORD-94821"}},
                    },
                },
                execute=_must_not_run,
            )

        assert replayed["response"] == recorded["response"]
        acc = tool_call_accuracy()(
            {
                "output": {"toolCalls": [{"name": "lookup_order", "args": {"orderId": "ORD-94821"}}]},
                "expected": {"toolCalls": [{"name": "lookup_order", "args": {"orderId": "ORD-94821"}}]},
            }
        )
        sec = secret_leak_guard()({"output": "Order ORD-94821 is eligible for a full refund."})
        assert acc["passed"] is True and acc["score"] == 1.0
        assert sec["passed"] is True and sec["score"] == 1.0


if __name__ == "__main__":
    test_deterministic_offline_replay()
    print("Python evalvcr offline strict replay demo passed.")
