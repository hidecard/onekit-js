# Browser Matrix Evidence (todo 621 / 633)

Status: **evidence recorded, items NOT closed.** The matrix is configured and
has green CI behind it, but CI proof for the latest batch (local main
`08f0ee3`, which added `tests/browser/phase3.spec.js` and the annotation
fixes) is not in yet. Closure needs the next green CI run described at the
bottom of this file.

Todo items this covers:

- 621: "Run the complete Firefox/WebKit/Microsoft Edge matrix on CI runners
  with those browser executables installed before the next release."
- 633: "Execute the full Firefox/WebKit/Edge matrix on CI and verify the Edge
  channel installation on the hosted runner."

## Matrix configuration

`playwright.config.mjs` defines four projects over `tests/browser/**/*.spec.js`
(base URL `http://127.0.0.1:4173`, web server builds the library then serves
with Vite; CI retries 2, `forbidOnly` in CI, trace/screenshot on failure):

| Project | Device preset | Browser install in CI (`webpack.yml`) | Specs listed | Executed |
|---|---|---|---|---|
| chromium | Desktop Chrome | `playwright install --with-deps chromium` | 18 | 18 |
| firefox | Desktop Firefox | `playwright install --with-deps firefox` | 18 | 17 + 1 skipped (heap) |
| webkit | Desktop Safari | `playwright install --with-deps webkit` | 18 | 17 + 1 skipped (heap) |
| edge | Desktop Edge, `channel: 'msedge'` | `playwright install --with-deps msedge` | 18 | 17 + 1 skipped (heap) |

The `edge` matrix value is mapped to the `msedge` install target in the
workflow (`matrix.browser == 'edge' && 'msedge' || matrix.browser`), and the
project itself pins `channel: 'msedge'`, so the hosted runner exercises real
Microsoft Edge, not Chromium under an Edge label. The browser job runs
`npm run test:browser -- --project=<browser>` with `fail-fast: false`, so one
engine failing does not cancel the others, and the test step has **no**
`continue-on-error` — a failing spec fails that matrix job.

Verified locally with `playwright test --list` (Playwright 1.62.1):
**72 tests in 3 files** (18 per project), including all 4 `phase3.spec.js`
tests in every project. There is no project filter, `testIgnore`, or skip in
`phase3.spec.js` that would exclude it from any engine.

### Specs per browser

- `tests/browser/hydration.spec.js` — 13 tests, all engines: hydration
  contracts, controlled inputs, keyed reorder identity, disposal, and 7
  performance-budget workloads (keyed-list, dom-heavy, ssr-hydration,
  slot-heavy, slot-heavy-update, slot-heavy-reorder, controlled-inputs).
- `tests/browser/phase3.spec.js` — 4 tests, all engines (new in `08f0ee3`):
  history-mode router back/forward, guard-cancelled Back URL restore,
  dynamic focus trap, custom-element move/reconnect with attribute coercion.
- `tests/browser/heap-snapshot.spec.js` — 1 test, **Chromium-only by
  design**: it self-skips when `testInfo.project.name !== 'chromium'`
  because it drives CDP `HeapProfiler` / `Runtime.getHeapUsage` via
  `newCDPSession`, which Playwright only exposes for Chromium. It also runs
  standalone in `.github/workflows/browser-heap-snapshot.yml`
  (`npm run test:browser:heap`, Chromium only, 15-minute timeout).

### Performance budgets

One shared `scripts/browser-performance-budgets.json` applies the **same**
`maxDurationMs` thresholds to every engine (no per-browser overrides);
exceeding the budget fails the test, exceeding 80% (`warningRatio`) emits a
`::warning` annotation. The lifecycle-heap budget (max retained growth
8 MiB over 25 cycles) is Chromium-only along with its spec. Uniform budgets
mean slower engines are held to the Chromium-derived bar — intentional so
far, worth revisiting only if a non-Chromium engine flakes near a threshold.

### Performance history recording

Both workflows restore/record/save per-browser history under
`benchmark-results/browser-history`, cache key
`onekit-browser-history-<browser>-<run_id>-<run_attempt>` with restore prefix
`onekit-browser-history-<browser>-` (shared across refs so release tags can
compare percentiles; the record script excludes branch/PR records from
release comparisons). `scripts/record-browser-history.mjs` scans
`test-results/**` for `*-performance.json` reports and throws if none exist.

Masking audit: in `webpack.yml` the record and cache-save steps are
`continue-on-error: true` (history problems annotate but do not fail the
browser job; test failures still do). In `browser-heap-snapshot.yml` the
record step has **no** `continue-on-error`, so a history-recording failure
there would fail the heap job even if the heap test passed — an asymmetry to
be aware of, not currently a reproduced defect. The heap workflow shares the
`chromium` history cache namespace with the smoke matrix's chromium job; the
record script de-duplicates by run id + browser.

## Evidence so far

- **CI #248** (head `d1dae8c`): SUCCESS. Browser smoke jobs for chromium,
  firefox, edge, and webkit all succeeded — i.e. the full four-engine matrix,
  including the `msedge` channel install on the hosted runner, has executed
  green. The run carried `::error` annotations from the history-record /
  cache-save steps in the firefox, edge, and webkit jobs (masked by
  `continue-on-error`, jobs still green).
- **CI #239**: also SUCCESS.
- Root cause of the #248 annotations (fixed in `08f0ee3`, awaiting CI
  proof): the hydration spec attached performance reports as body-only
  attachments, which never land on disk. On firefox/webkit/edge the
  Chromium-only heap spec is skipped, so no `*-performance.json` existed,
  `record-browser-history.mjs` threw, and the follow-up cache save failed on
  the never-created history directory. `08f0ee3` writes the reports to
  `testInfo.outputPath(...)` and attaches by path, guards the cache save
  with `hashFiles(...) != ''`, includes `run_attempt` in cache keys, and sets
  an explicit `github-actions[bot]` git identity (env + `git config`) on the
  record steps in both workflows. Note the record script itself does not
  invoke git (commit comes from `GITHUB_SHA`), so the identity is defensive.
- Local check at `08f0ee3`: `playwright test --list` shows 72 tests across
  the 4 projects with `phase3.spec.js` present in each. A local Chromium
  execution attempt was blocked by a browser-version mismatch on this
  machine (installed `chromium-1148`; Playwright 1.62.1 expects
  `chromium_headless_shell-1234`), so no local pass/fail claim is made here.
  (todo.md line 391 records an earlier local Chromium 4/4 phase3 pass from
  the batch that added the spec.)

## Non-Chromium heap blocker (summary)

Cross-browser heap collection remains blocked by platform APIs, not by
configuration: Playwright's CDP session (`HeapProfiler.takeHeapSnapshot`,
`collectGarbage`, `Runtime.getHeapUsage`) is Chromium-only. Firefox and
WebKit expose no equivalent heap-snapshot/forced-GC API through Playwright,
so retained-heap regression can only be measured on Chromium today; the
other engines still cover lifecycle *cleanup* behavior (listener/ref/vnode
disposal, residual-host assertions in the cross-browser suite) without heap
numbers. Edge is Chromium-based and could in principle accept a CDP session,
but the spec's project-name guard skips it; enabling Edge heap would be a
separate reviewed change, not assumed here.

## What remains to close 621 / 633

1. Push `08f0ee3` (or a descendant containing it) and get a green CI run of
   `webpack.yml` where all four browser jobs (chromium, firefox, webkit,
   edge) succeed **with `phase3.spec.js` executing in each** (18 listed per
   project; 17 executed + heap skipped outside Chromium).
2. Confirm that run's annotations are clean: no history-record or cache-save
   `::error` annotations in the firefox/edge/webkit jobs (the `08f0ee3`
   fixes proven), and the per-browser history artifacts are uploaded.
3. Confirm `browser-heap-snapshot.yml` is green on the same head.
4. Only then check off todo 621 and 633, citing that run number and head
   SHA. Until then both stay open: #248/#239 prove the matrix and Edge
   channel work, but they predate `phase3.spec.js` and the annotation fixes.
