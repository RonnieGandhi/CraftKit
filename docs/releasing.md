# Release preparation

The primary artifact is `craftkit`. Only `@craftkit/diff-doctor`, `@craftkit/handoff`, `@craftkit/yagni-police`, and `@craftkit/seatbelt` are independent release candidates. Other workspace packages are private and bundled. No package has been published and the release workflow has not run.

## Before changing a release version

1. Review [CHANGELOG](../CHANGELOG.md), [final release handoff](../FINAL_RELEASE_READINESS.md), [independent audit](../AUDIT_REPORT.md), [release checklist](../RELEASE_CHECKLIST.md), protocol compatibility, and the actual Git diff.
2. Resolve the canonical repository and naming/package ownership. A 404 is not trademark or ownership clearance.
3. Ensure required Ubuntu/Windows/macOS CI has actually passed for Node 20.19, 22, and 24. Local macOS checks do not verify other platforms.
4. Run `pnpm release:version -- <semver>` to update all manifests, exact/caret workspace ranges, CLI-reported versions, version tests, and lockfile. It does not commit or tag.
5. Review generated changes and run `pnpm install --frozen-lockfile` to verify reproducibility.
6. Run `pnpm release:check` from a clean authorized source state. It includes tarball installation, strict TypeScript consumers, security scanning, and dependency audit.
7. Inspect `artifacts/*.tgz` contents and SHA-256 checksums. `test:install` runs the direct archive validator: exactly five candidates, allowed regular-file payloads, registry-only dependency ranges, exports/declarations/assets, no private workspace runtime imports, no embedded source text, and a decompressed-payload secret scan. Heuristic scanning is not proof of no secrets.
8. A maintainer with release authority manually starts `.github/workflows/release.yml`, supplies the exact manifest version, and types `PUBLISH`. The protected `npm-production` environment and publishing credential/trusted configuration must be configured externally. Before the first publish, the workflow queries every exact package@version and stops on an existing coordinate or registry/network uncertainty. The workflow uses npm provenance; actual attestations still require post-publication verification.

Never run `pnpm publish`, create a Git tag, create a GitHub release, or publish a package during ordinary development. Homebrew and standalone native binaries are future work; protocols remain standalone source JSON files.

## Artifact handling

`artifacts/` is the local release-output directory. `pack:release` intentionally regenerates it. `test:install` creates fresh temporary prefixes and leaves them to normal OS cleanup; it never uses the developer's normal global npm prefix. Tarball names are version-derived; do not assume artifacts from different source states are interchangeable.

## Partial publication recovery

Publishing five packages is not an atomic registry transaction. If one publish fails after an earlier package succeeded, **stop; do not rerun the whole workflow blindly**.

1. Record which exact versions are public with `npm view <package>@<version> version` and inspect the registry failure.
2. Coordinate with the npm organization owner and explicitly authorize recovery.
3. Publish only missing artifacts. Already-published npm versions cannot be replaced.
4. Any content correction requires a new patch/minor version and a fresh checklist.
5. Confirm all five packages resolve to the same intended version before announcing release.

## Authorization and external gates

Ordinary pushes cannot publish: the workflow is `workflow_dispatch` only, requires `PUBLISH`, and targets a protected environment. A valid confirmation does not replace environment reviewers or ownership policy. See [release checklist](../RELEASE_CHECKLIST.md) for the remaining owner/external actions and [audit release-engineering findings](../AUDIT_REPORT.md#release-engineering-findings) for evidence.
