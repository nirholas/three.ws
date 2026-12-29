GO ?= go
GO_LICENSES_VERSION ?= v2.0.1

.PHONY: build test vet generate contract-check license-notices license-check release-check verify-release

build:
	$(GO) build -trimpath -o bin/threews ./cmd/threews

test:
	$(GO) test ./...

vet:
	$(GO) vet ./...

# Regenerate internal/api/operations.gen.go from api/openapi.json and api/catalog.yaml.
generate:
	$(GO) run ./tools/generate

# Fail when the generated table no longer matches the pinned contract.
contract-check:
	$(GO) run ./tools/generate -check

.tools/go-licenses:
	GOBIN=$(CURDIR)/.tools $(GO) install github.com/google/go-licenses/v2@$(GO_LICENSES_VERSION)

license-notices: .tools/go-licenses
	$(GO) run ./tools/license-notices

license-check: .tools/go-licenses
	$(GO) run ./tools/license-notices -check

# Run after `goreleaser release --snapshot --clean`.
verify-release:
	$(GO) run ./tools/verify-release -dir dist

release-check: vet test contract-check license-check
