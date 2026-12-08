---
paths:
    - "manifest.json"
    - "versions.json"
    - "package.json"
    - "scripts/version-bump.mjs"
    - ".github/**"
    - "tests/repo/release-workflow.test.ts"
---

# Release

- The tag is exactly the version in the manifest, with no `v` in front. Since
  `1.0.0`, tags are annotated (docs/DECISIONS.md, D-039).
- `pnpm version` updates every file through `scripts/version-bump.mjs`. It makes
  no commit or tag: `--no-git-tag-version` (D-214).
- The workflow checks formatting, lint and coverage before it drafts the
  release. `tests/repo/release-workflow.test.ts` checks the workflow's steps.

## Release notes

- In plain words, say what a reader will notice. They follow the rules for
  users' text in **Documentation** in `CLAUDE.md`.
- List them under `### Changes`, then `### Fixes`, leaving out a heading with
  nothing under it. Describe each fix as the problem, in the past tense (D-261).
- Leave out what a user can't see, such as a change only to how the code is
  written.

## The plugin directory

- To clear warnings in the directory's scorecard, the user first runs **Review
  branch → Run preview scan** on the branch or tag, in the plugin's listing.
- After the release is published, **... → Check for new releases** finds it
  straight away.
