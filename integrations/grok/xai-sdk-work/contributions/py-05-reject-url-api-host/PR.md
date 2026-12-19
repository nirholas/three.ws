# Raise a clear error when api_host is a URL

## Checklist
- [x] I have read both the [CONTRIBUTING.md](CONTRIBUTING.md) and [Contributor License Agreement](CLA.md) documents.
- [ ] I have created an issue or feature request and received approval from xAI maintainers. (minor changes like fixing typos can skip this step) — small input-validation fix; happy to open an issue first if you prefer.
- [x] I have tested my changes locally and they pass all CI checks.
- [x] I have added necessary documentation or updated existing documentation.

## Description

The REST docs, the TypeScript SDK (`baseURL`) and the OpenAI SDK all take the endpoint as a URL, such as `https://us.api.grok.com/v1` for the [US regional endpoint](https://docs.grok.com/developers/advanced-api-usage/regions). The Python SDK takes a bare host (`api_host="us.api.grok.com"`), and the regions page has to call that out. Passing the URL form today creates the client without complaint, and then every request fails with:

```
grpc.RpcError: StatusCode.UNAVAILABLE
DNS resolution failed for https://us.api.grok.com/v1: C-ares status is not ARES_SUCCESS qtype=A name=https is_balancer=0: Domain name not found
```

That points at DNS or the network rather than at the argument.

With this change, `Client` and `AsyncClient` raise right away when `api_host` or `management_api_host` starts with `http://` or `https://` (any case):

```
ValueError: `api_host` must be a host name such as 'api.x.ai' (optionally with ':port'), not a URL: got 'https://us.api.grok.com/v1'. Leave out the 'https://' scheme and any path such as '/v1'.
```

Only the HTTP(S) schemes are rejected. Those values can never work over gRPC; other gRPC target forms such as `dns:///api.x.ai:443` or `unix:` paths still pass through unchanged. I chose an error rather than stripping the scheme silently, so the SDK doesn't guess what a path like `/v1` should mean. The `api_host` / `management_api_host` docstrings now give the expected form.

## Related Issue
N/A

## Type of Change
- [x] Bug fix
- [ ] New feature
- [ ] Documentation update
- [ ] Other (please specify)

## Additional Notes

- New parametrized `test_client_rejects_url_as_host` in `tests/sync/client_test.py` and `tests/aio/client_test.py` (4 URL forms x both host arguments) fail on `main` and pass with the change; `test_client_accepts_bare_hosts` (sync and async) checks that `us.api.grok.com`, `api.x.ai:443` and `dns:///api.x.ai:443` are still accepted.
- `ruff format --check`, `ruff check`, `pyright` (0 errors) and `pytest -n auto` pass locally (Python 3.12).
- Changelog entry under `[Unreleased]` / `### Fixed`.
