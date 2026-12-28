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

## Steps

1. On a branch from `dev`:
   `pnpm version <patch|minor|major> --no-git-tag-version`, committed as
   `chore: release <version>`.
2. On that branch, take again the README screenshots the release changes
   (D-260). If a directory image changed, run `capture:screenshots:ios` and
   `capture:listing`, and ask me to upload them.
3. Squash-merge into `dev`, and push it. A failed CI run stops the release.
4. On `main`, `git merge --ff-only dev`, and push it. Wait for its CI run too.
5. `git tag -a <version> -m <version>` on `main`, and push the tag (D-214). The
   workflow drafts the release.
6. Write the notes from `git log --first-parent <last tag>..`, following
   **Release notes** below. Publish only once I approve them (D-115).

## Version and workflow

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
  nothing under it. For each fix, say what works now (D-261).
- Leave out what a user can't see, such as a change only to how the code is
  written.

## The plugin directory

- To clear warnings in the directory's scorecard, the user first runs **Review
  branch → Run preview scan** on the branch or tag, in the plugin's listing.
- After the release is published, **... → Check for new releases** finds it
  straight away.
