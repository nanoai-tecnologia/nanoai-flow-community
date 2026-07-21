# Orquestração única — Nano Flow
.PHONY: bootstrap test check receipt audit e2e coverage
bootstrap: ; npm install -g .
test: ; node --test tests/*.test.js
check: ; node ./bin/nanoctl.js check
receipt: ; node ./bin/nanoctl.js receipt
audit: ; npm audit --audit-level=high
e2e: ; node tools/e2e-smoke.mjs
coverage: ; node --test --experimental-test-coverage --test-coverage-lines=80 --test-coverage-branches=80 --test-coverage-functions=80 tests/*.test.js
