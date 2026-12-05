# `evalvcr` (Python Companion)

Local-first AI-agent & MCP evaluation and deterministic VCR cassette testing suite — pure Python (`>= 3.10`, zero required external runtime dependencies) with a guarded `pytest11` plugin.

Shares exact byte-level `evalvcr.cassette.v1` and `evalvcr.report.v1` camelCase + JCS canonical JSON + SHA-256 parity with the TypeScript `evalvcr` packages so cassettes recorded in TypeScript replay strictly in Python and vice versa.

## Installation

```bash
pip install evalvcr
# With optional pytest plugin support:
pip install "evalvcr[pytest]"
```

## Quick Start (`pytest`)

```python
import pytest
from evalvcr import CassetteVCR, exact_match


@pytest.mark.evalvcr(mode="auto", cassette="weather-agent")
def test_agent_replay(evalvcr_cassette: CassetteVCR) -> None:
    interaction = evalvcr_cassette.interact(
        kind="llm.chat",
        provider="anthropic",
        request={"method": "POST", "target": "/v1/messages", "body": {"prompt": "hi"}},
        execute=lambda: {"response": {"status": 200, "sdk": {"text": "hello"}}},
    )
    res = exact_match()({"output": interaction["response"]["sdk"]["text"], "expected": "hello"})
    assert res["score"] == 1.0
```

## CLI

```bash
python -m evalvcr --help
python -m evalvcr run ./evals --mode replay
python -m evalvcr inspect .evalvcr/cassettes/demo.evalvcr.json
python -m evalvcr scrub .evalvcr/cassettes/demo.evalvcr.json --write
```

## License

MIT — see https://github.com/evalvcr/evalvcr
