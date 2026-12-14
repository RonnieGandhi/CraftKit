# Security policy

## Supported versions
CraftKit is pre-1.0. Security fixes are applied to the latest main branch; there is no published release yet.

## Reporting a vulnerability
Do not open a public issue containing exploitable details or credentials. Once the project has a public repository, use GitHub private vulnerability reporting. If that is unavailable, request a private maintainer contact through a non-sensitive issue. Include affected versions, reproduction steps, impact, and proposed mitigations. Do not test against systems you do not own.

## Trust boundaries
CraftKit reads local source, Git metadata, logs, and explicitly provided HTTP traffic. Static analysis is heuristic and is not a sandbox. Seatbelt validates commands only when an integration invokes it; it does not intercept arbitrary agent tool calls. Network servers bind to loopback by default, but users must protect recordings and logs as sensitive artifacts. Never commit `.env`, recordings, or audit logs.

See [docs/security.md](docs/security.md) for package-specific controls.
