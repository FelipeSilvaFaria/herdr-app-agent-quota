# Agent Quota publication readiness

> Use the Superpowers parallel threads for independent implementation. Verify the integrated branch before publishing it.

**Goal** Make the published mod safe to install and make its quota display reliable.

**Design** Use the signed-in Codex and Antigravity CLIs directly. Keep executable selection out of pane properties. Store only Codex quota windows in private state and keep Antigravity quota windows in memory. Apply verified fixes to the local sidebar and maintain the repository's pull-request workflow.

## Work in parallel

- [x] **Codex** Replace the external collector with a Python standard-library adapter to Codex App Server. Query account and rate limits, enforce bounded execution, migrate the old Desktop cache, and confirm private file modes and an allowlisted report. Test with fixtures and an authenticated Linux smoke test.
- [x] **Antigravity** Use the official `agy usage --json` command. Keep Gemini and third-party quotas distinguishable, retain eligible windows independently, and expire stale values. Test incomplete reports and reset expiry. The published mod needs no Antigravity hook or on-disk cache.
- [x] **Repository checks** Add credential-free regression checks and a Linux, macOS and Windows test matrix. Verify the supported install surface and identify any parts that need native Herdr App validation.

## Integration and release

- [x] Connect both adapters to the existing panel and sidebar. Pane properties cannot choose commands or local report paths.
- [x] Update the README and recipe with supported platforms, requirements, and upgrade instructions.
- [x] Verify the complete mod and clean installation. Exercise the local sidebar and address its legacy Codex cache. Preserve third-party plugin settings and state during migration unless an explicitly scoped action is safe.
- [ ] Publish through a pull request. Verify GitHub checks and protection where administrative access is available, and distinguish platform tests from native app smoke tests in the release assessment.
