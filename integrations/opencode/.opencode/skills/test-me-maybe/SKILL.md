---
name: test-me-maybe
description: Test Me Maybe. Use for portable CraftKit engineering workflows.
---

# Test Me Maybe

## 1. Purpose
Test Me Maybe provides a repeatable engineering check that works across coding agents without a model-provider dependency.

## 2. When to invoke
After implementation and before declaring a task complete; especially for changed behavior or failure paths.

## 3. Expected inputs
Changed files or diff, existing tests, and known acceptance criteria.

## 4. Workflow
Run `craftkit test suggest --base main`. Map behavior to boundary, null/empty, invalid, failure, retry, idempotency, concurrency, authorization, partial failure, and state-transition scenarios. Remove scenarios already covered by reading the tests.

## 5. Rules
Do not rewrite source or tests without approval. Do not claim a test ran unless its command and result were recorded.

## 6. Expected output
Prioritized missing scenarios and optional skeleton suggestions, with rationale and target files.

## 7. Failure handling
For unsupported languages or unavailable diffs, provide a manual behavior checklist and state the limitation.

## 8. Examples
`craftkit test suggest --skeleton`. An idempotent payment retry needs duplicate-request and retry-exhaustion coverage.
