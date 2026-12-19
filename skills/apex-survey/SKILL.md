---
name: apex-survey
description: Survey existing modules and anchor every finding to a verified path and exported symbol without requiring an external language server.
---

# Apex Survey

Map existing code boundaries before planning critical changes. Every factual claim must cite a verified `path:symbol` anchor.

## When to Use

- On critical lane changes before specification and criteria locking.
- Standalone whenever surveying unfamiliar modules or legacy directories.

## Workflow

1. Run `apex survey <paths...>` to extract exported symbols using the configured stack packs.
2. Confirm every cited file and symbol anchor exists on disk with `apex survey --verify <survey-file>`.
3. Avoid editing source files or protected configs during survey (enforced by `protect-config` and `phase-gate`).
4. Flag sensitive paths matching `.apex/risk-zones.yaml` so routing escalates to the critical lane (enforced by `lane-escalation`).
5. Save output to `changes/<change>/survey.md` in pipeline mode or `.apex/state/survey.md` standalone.
