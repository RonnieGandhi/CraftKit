---
name: yagni-police
description: YAGNI Police. Use for portable CraftKit engineering workflows.
---

# YAGNI Police

## 1. Purpose
YAGNI Police provides a repeatable engineering check that works across coding agents without a model-provider dependency.

## 2. When to invoke
Before finalizing an implementation or when a change looks broader than the task.

## 3. Expected inputs
The task, constraints, proposed diff, and relevant existing code.

## 4. Workflow
Compare every addition with the requested outcome. Inspect new abstractions, dependencies, configuration, wrappers, control flow, and unrelated edits. Run `craftkit yagni check` for deterministic signals, then perform a separate semantic review.

## 5. Rules
Prefer the smallest working change. Reuse existing conventions. Do not remove useful generalization solely to reduce line count. Label heuristic findings and do not present them as proof of overengineering.

## 6. Expected output
Findings with severity, file/line, evidence, and a concrete simplification; otherwise a residual-risk statement.

## 7. Failure handling
If Git or the base branch is unavailable, request a diff or explicit changed files. Do not guess intent.

## 8. Examples
`craftkit yagni check --base main`. Example finding: a one-use interface with only one implementation may be unnecessary unless required by a public contract.
