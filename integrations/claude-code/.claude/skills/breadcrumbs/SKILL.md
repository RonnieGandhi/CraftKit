---
name: breadcrumbs
description: Breadcrumbs. Use for portable CraftKit engineering workflows.
---

# Breadcrumbs

## 1. Purpose
Breadcrumbs provides a repeatable engineering check that works across coding agents without a model-provider dependency.

## 2. When to invoke
When making a consequential technical decision or when future maintainers need rationale not visible in code.

## 3. Expected inputs
Decision, rationale, alternatives, tradeoffs, relevant files, limitations, and human approver when available.

## 4. Workflow
Use `craftkit decision add`; include alternatives and tradeoffs. Record decisions as proposed until a named human approves them. Link commits only when known. Search records during future changes.

## 5. Rules
Never infer approval from merged code or agent output. Do not rewrite history silently. Preserve uncertainty and limitations.

## 6. Expected output
A repository-local decision record in JSON and Markdown with date, status, and links.

## 7. Failure handling
Require missing decision/rationale fields instead of inventing them. Report corrupt records and preserve originals.

## 8. Examples
`craftkit decision add --title "Retry only 5xx" --reason "4xx retries repeat caller errors" --alternative "Retry all errors" --tradeoff "Some transient 429s need separate handling"`.
