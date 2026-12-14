---
name: handoff
description: Handoff. Use for portable CraftKit engineering workflows.
---

# Handoff

## 1. Purpose
Handoff provides a repeatable engineering check that works across coding agents without a model-provider dependency.

## 2. When to invoke
When switching agents, pausing work, resuming a task, or reaching a context limit.

## 3. Expected inputs
Task/objective, completed and remaining work, decisions, constraints, files, discoveries, risks, and actual test results.

## 4. Workflow
Inspect the workspace. Save with `craftkit handoff save`; distinguish agent-reported claims from recorded evidence. Validate with `handoff inspect`. On resume use `handoff load`, then verify important claims against the repository.

## 5. Rules
Never fabricate completed work or executed tests. Include failures and rejected alternatives. Do not upload handoffs or include credentials. Keep unknown fields when possible.

## 6. Expected output
Validated HANDOFF.json and HANDOFF.md with version, status, evidence, and next steps.

## 7. Failure handling
Do not overwrite corrupt handoffs. Report schema errors precisely. Ask for missing task/objective only if it cannot be inferred safely.

## 8. Examples
`craftkit handoff save --task "Implement retries" --objective "Make transient failures recoverable" --remaining "Add idempotency tests"`.
