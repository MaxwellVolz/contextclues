# Changelog

All notable changes to ContextClues are documented here. This project follows
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

### Security

- **More credential formats are redacted:** secret-named JSON keys in quotes, the same inside
  a JSON-encoded tool input, passwords in URLs without a user (`redis://:pw@host`),
  `Authorization: Basic` headers and Slack `xapp-` tokens. The URL of a fetch was stored
  unredacted as the entry's file path; it is now redacted like the preview. The first start
  after upgrading discards the index written by earlier versions, which may hold such values,
  and rebuilds it from your transcripts.
- The server refuses requests whose `Host` is not `localhost`, an IP address, or the name given
  with `--host`. Until now a website could read the API by pointing its own domain at
  127.0.0.1 (DNS rebinding).

### Fixed

- Sessions already running when ContextClues starts now update in real time, instead of on a
  15 second poll.
- The meter no longer drops to 0 after an interruption or API error (`<synthetic>` records),
  and shows the compacted size right after a compaction.
- An API request counts once. It was counted once per content block, which inflated the
  request count and filled the activity feed with duplicates.
- Summaries replaced by a later compaction no longer count as in context.
- A session that was replaced in the same process is no longer shown as live, and the
  dashboard follows the active one.
- Recently closed sessions show their directory and last activity, and stay on the list.
- A session with transcripts in two project directories no longer mixes them.
- The CLI keeps running on machines without a browser opener, and stops its server
  when it exits.

### Changed

- Indexing a large transcript takes much less CPU, and long sessions refresh faster.
- contextclues-transcript: events carry `cwd` and `extra.messageId`; `findTranscript` returns
  the most recently modified match.
- contextclues-transcript 0.2.0: `parseRecord`/`parseRecords` expose full record content (prompts, tool inputs, tool results) and `mungeCwd` names the project directory.
- **The transcript parser is now its own package, `contextclues-transcript`,** living in
  `packages/transcript` of this repository and consumed by the app through an npm workspace
  link. `parseTranscriptLine`, session discovery (`readSessionRegistry`, `findTranscript`,
  `listRecentTranscripts`, `claudeDir`), token estimation and secret redaction moved there
  unchanged, so a second tool can depend on the same parser instead of writing its own. The
  app's published artifact is unchanged: `next build` bundles the package into the server
  chunks and the root `files` list is untouched. It is therefore only a development dependency
  of the app, and does not have to be on npm for a `contextclues` release.
- Session discovery accepts `CLAUDE_DIR` as a generic override of `~/.claude`.
  `CONTEXTCLUES_CLAUDE_DIR` is still checked first and still wins.

## 0.2.2 — 2026-09-01

### Fixed

- The sponsor link shipped as an unreplaced `REPLACE_ME` placeholder in 0.2.1, so the
  link npm renders on the package page, and the `funding` field `npm fund` reads, both
  pointed at a Stripe URL that does not exist. Both now carry the real link. Code is
  unchanged; this release exists only because npm metadata cannot be edited in place.

## 0.2.1 — 2026-09-01

### Fixed

- **The declared Node floor was wrong.** `node:sqlite` appeared in Node 22.5.0 but
  stayed behind `--experimental-sqlite` until 22.13.0, so ContextClues could not run
  unflagged on 22.5 through 22.12 despite claiming to. `engines`, the startup check,
  the README and the website now all say 22.13. Anyone on an affected version was
  waved past the version guard and then hit a confusing module error; they now get a
  clear message naming the required version.

  Found by a new CI job that installs the published tarball on the declared floor and
  boots the server, rather than assuming the floor is whatever the manifest claims.

### Added

- The dashboard now has a favicon. Previously the tab at `localhost:4310` showed the
  browser's blank default, which is easy to lose among other tabs. Served as SVG with
  an `.ico` fallback for browsers that do not render SVG icons.

## 0.2.0 — 2026-09-01

### Security

- **Secret redaction covered far less than intended.** Previews are written to the local
  SQLite index and rendered in the browser, and ten common credential formats were passing
  through unredacted. All are now scrubbed, each with a regression test:
  - Modern OpenAI keys (`sk-proj-…`, `sk-svcacct-…`, `sk-admin-…`). The old pattern required
    unbroken alphanumerics after `sk-`, so every current-format OpenAI key survived it.
  - Passwords embedded in connection strings (`postgres://user:pw@host`, `mongodb+srv://…`,
    and any `scheme://user:pw@host`). The scheme, host and user stay readable; the password
    is replaced.
  - Google API keys (`AIza…`), Stripe keys (`sk_live_…`, `pk_test_…`), GitLab PATs,
    npm tokens, HuggingFace tokens, and AWS temporary access key ids (`ASIA…`).
  - Lowercase secret assignments such as `aws_secret_access_key = …`, which the
    uppercase-only rule missed.

  If you have run an earlier version, the index at `~/.contextclues/` may contain
  unredacted values. Delete that directory to discard it; it rebuilds from your
  transcripts on next launch.

### Fixed

- Re-ingesting a transcript line no longer erases the `file_path` resolved from its
  matching `tool_use` record, so evidence rows keep their file attribution.
- A tool result stays linked to its call when the call record is written again.

### Added

- Custom 404 pages for the dashboard and the website.
- Loading skeletons that mirror the real dashboard grid, and an empty state that
  distinguishes "still scanning" from "no sessions found". Earlier versions showed
  "Scanning ~/.claude…" indefinitely when no sessions existed.
- A clear message when the port is already in use, instead of an `EADDRINUSE` stack trace.
- A Node version check naming `node:sqlite` as the reason, instead of a module-resolution
  error on Node older than the supported floor.
- Continuous integration across Ubuntu and macOS on Node 22.x and 24.x, including a
  job that installs the packed tarball and runs its CLI.
- A privacy page at https://ctxclues.com/privacy.

### Changed

- The `node:sqlite` experimental warning is suppressed on startup. It was expected and not
  actionable.
- Prepared statements are cached, so a large backfill no longer re-prepares the same
  statement once per transcript line.
- The case list computes event counts in one grouped query rather than one `COUNT(*)`
  per session.
- The website self-hosts its fonts, so it makes no third-party requests.

### Removed

- Dead columns, fields and type variants that were written but never read
  (`git_branch`, `parent_uuid`, `input_chars`, and several parsed-but-unused
  transcript fields). No user-visible change.

## 0.1.0 — 2026-08-25

Initial release.
