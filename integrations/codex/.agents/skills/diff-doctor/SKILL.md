---
name: diff-doctor
description: Diff Doctor. Use for portable CraftKit engineering workflows.
---

# Diff Doctor

## 1. Purpose
Diff Doctor provides a repeatable engineering check that works across coding agents without a model-provider dependency.

## 2. When to invoke
After generating code, before committing, or when independently reviewing an agent-authored change.

## 3. Expected inputs
A Git repository, optional base branch, task scope, and dependency/test context.

## 4. Workflow
Inspect `git diff` and run `craftkit diff --base main`. Review security, public APIs, deletions, dependency changes, error paths, and test coverage. Validate important findings against full source files.

## 5. Rules
Never equate no findings with safety. Keep unrelated refactors out. Do not auto-apply fixes or commit.

## 6. Expected output
A risk report with prioritized findings, locations, evidence, suggested fixes, and limitations.

## 7. Failure handling
Report invalid repositories and missing base branches explicitly. Analyze a supplied patch with `--diff` when available.

## 8. Examples
`craftkit diff --base main --json`. Investigate eval, credential changes, broad deletions, and missing tests.
