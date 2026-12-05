### Summary

<!-- Briefly describe what this PR changes and why. -->

### Verification

```bash
pnpm run ci
pnpm demo
```

<!-- If Python or Action files were touched, also include:
PYTHONPATH=python/evalvcr/src python -m unittest discover -s python/evalvcr/tests -t python/evalvcr/tests -v
PYTHONPATH=python/evalvcr/src pytest -p evalvcr.pytest_plugin python/evalvcr/tests examples/python-pytest/test_support_agent.py -v
node --test action/test/action.test.mjs
-->

### Checklist

- [ ] Tests added/updated and passing locally
- [ ] `README.md` / `docs/` updated if CLI flags, exports, or schemas changed
- [ ] Zero secrets, API keys, or unscrubbed PII committed in fixtures or cassettes
- [ ] Preserves `evalvcr`'s zero-runtime-dependency and local-first MIT principles
