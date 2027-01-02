# Publish Dry-Run Checklist — getonekit 3.2.1 release line

> **Rename supersede note (2027-01-02):** the framework publishes as the new
> package `getonekit` under the `zepa-lang` npm account, not as
> `onekit-js` (which stays at `3.1.19`). The dated evidence below was
> recorded before the rename under the old name and the 3.2.0 candidate;
> treat pack counts/sizes and the Phase 3–7 commands as historical until
> re-verified for `getonekit@3.2.1` — do not execute them as
> written. First publish of the new package needs an authenticated
> `zepa-lang` session (trusted publishing/OIDC can be configured only after
> the package exists); publish order is `getonekit` first, then
> regenerate `create-onekit/package-lock.json`, then `create-onekit` and
> the `@zepalang/onekit-*` integrations.
>
> **Outcome (2027-01-02):** `getonekit@3.2.1`,
> `@zepalang/create-onekit@1.0.10`, and
> `@zepalang/onekit-redis|deno-kv|vercel-global-config@0.1.0` are
> published on npm; `onekit-js@3.1.19` / unscoped `create-onekit@1.0.9`
> remain historical. Everything below is the pre-publish dry-run record,
> kept as historical evidence — do not execute its publish steps.

## Re-verified 2026-12-31 (prep batch, nothing published/tagged/pushed)

- Base: remote `main` `5ea538b` (local Dec-17 clone had diverged through
  browser re-uploads; remote is the superset — work from remote `main`).
- Registry truth re-checked: npm `latest` is `onekit-js@3.1.19` and
  `create-onekit@1.0.9`; `getonekit@3.2.1`, `create-onekit@1.0.10`, and all
  three `@onekit-js/*` integrations return E404 (unpublished).
- Candidates: `getonekit@3.2.1` (engines `node >=20.19`, Node 18 dropped
  2026-12-30), `create-onekit@1.0.10` (engines `>=20.19`, dependency floor
  stays `getonekit: ^3.2.1` until 3.2.1 is published), integrations
  `@zepalang/onekit-redis|deno-kv|vercel-global-config@0.1.0` (peer floor
  `getonekit >=3.2.1` unchanged).
- `npm pack --dry-run` (2026-12-31): getonekit 313 files / 2.2 MB packed /
  9.2 MB unpacked; create-onekit 4 files / 3.5 kB; redis 7 / 5.5 kB;
  deno-kv 7 / 5.7 kB; vercel-global-config 7 / 3.6 kB. No tarballs, logs,
  `node_modules`, or `.github` in the root tarball; LICENSE + README present
  in every package.
- Validation (2026-12-31, Node v24.22.1): type-check pass; Jest
  **60 suites / 530 tests passed**; build pass and `dist/` reproducible
  (clean tree after build); `verify:declarations` (172 specifiers),
  `verify:docs` (36 files / 198 samples / 325 imports / 95 links),
  `verify:package`, and `verify:api-contract` (27 subpaths ESM+CJS) pass.
- Dependencies: `npm outdated` shows wanted == current for every package
  (only majors beyond: @types/node 26, rollup 5, typescript 7, vite 8 —
  not safe semver updates, not applied). `npm audit` endpoint returned
  403 policy_denied in this environment; CI runs the full audit.
- Publish workflows (all three) verified: `id-token: write`, npm upgraded
  to `npm@^11.5.1` before publish, no active `registry-url`,
  `unset NODE_AUTH_TOKEN`, `--provenance`, tag/version match guard.
- **Tag plan for 2027-01-02** (after the npm recovery hold, collaborator /
  trusted-publisher setup): stale tags already exist on the remote —
  `v3.2.1` at `f2cd976` and `create-onekit-v1.0.10` + the three
  `onekit-*-v0.1.0` integration tags at `01f6991`, all predating the
  Dec 26–31 main. Delete and recreate each tag at current `main` (a moved
  tag must be deleted first so the tag-push publish workflow fires), in
  order: `v3.2.1` → verify registry → `create-onekit-v1.0.10` → verify →
  integration tags (optional, first publish). Only after 3.2.1 is on npm,
  raise starter/creator floors from `^3.1.19` to `^3.2.1` in a follow-up.

Status history: Smith approved "Publish 3.2.0" 2026-12-17; the v3.2.0
GitHub release was created but npm publish FAILED E404 (trusted publishing
not configured), registry latest stayed 3.1.19, and Smith chose 3.2.1.
Trusted publisher was then configured and 3.2.1 publish still failed E404 —
root cause: trusted publishing requires npm CLI >= 11.5.1 (Node >= 22.14.0);
the workflows used Node 22.x bundled npm 10.x, so no OIDC exchange happened.
All three publish workflows now upgrade npm and drop `registry-url`.
Publish/tag steps run via the Browser/GitHub web UI route (parent), in the
tag order above. The route-data lifecycle RFC remains deferred and is not
part of this release. Historical 2026-12-17 evidence follows.

- Dry-run date: 2026-12-17, against local `main` at `08f0ee3`.
- Toolchain used for the dry-run: Node `v24.22.1`, npm `10.9.4`.
- Registry truth (from [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md),
  verified 2026-12-17): npm `latest` is `onekit-js@3.1.19` and
  `create-onekit@1.0.9`. All five candidates below are unpublished
  (`npm view` returns E404 for `3.2.0` / `1.0.10`; the three scoped
  integrations have never been published).
- Node floor split (decision A): library/CLI Node 18+ (`engines: >=18`);
  generated Vite 7 starters declare `engines: ^20.19.0 || >=22.12.0`
  (`lib/cli/create.js`). Do not "fix" one to match the other.

## Candidates

| Package | Version | engines | bin | files | publishConfig |
|---|---|---|---|---|---|
| `getonekit` (root) | `3.2.0` | `node >=18` | `onekit` → `bin/onekit.js` | `dist, src, bin, lib, docs, examples, packages, README.md, CHANGELOG.md, MIGRATION_GUIDE.md` | `access: public` |
| `create-onekit` (`create-onekit/`) | `1.0.10` | `node >=18` | `create-onekit` → `bin/create-onekit.js` | `bin, README.md` | `access: public` |
| `@zepalang/onekit-redis` (`packages/redis`) | `0.1.0` | `node >=18` | — | `dist, README.md, LICENSE` | *(none — see findings)* |
| `@zepalang/onekit-deno-kv` (`packages/deno-kv`) | `0.1.0` | `deno >=1.40` (no node floor) | — | `dist, README.md, LICENSE` | *(none — see findings)* |
| `@zepalang/onekit-vercel-global-config` (`packages/vercel-global-config`) | `0.1.0` | `node >=18` | — | `dist, README.md, LICENSE` | *(none — see findings)* |

Consistency checks that passed:

- Root `src/index.ts` exports `VERSION = '3.2.0'`, matching `package.json`.
- All 28 root `exports` subpaths plus `main`/`module`/`browser`/`types`/`bin`
  targets exist on disk; integration `main`/`types` targets exist.
- Root runtime `dependencies` (rollup + plugins, `typescript`, `tslib`) are
  duplicated in `devDependencies` on purpose: `lib/cli/build.js` imports them
  at CLI runtime. Do not move them to dev-only.
- Peer floors: integrations require `getonekit >=3.2.1` (plus `redis >=5.0.0`
  / `@vercel/global-config >=1.0.0`); creator depends on `getonekit ^3.2.1`.
  Both ranges already resolve to `3.2.0` once it is `latest`, so publish order
  is about verification, not resolvability.

## Dry-run evidence (actually run 2026-12-17)

`npm pack --dry-run --json` per package, and
`npm publish --dry-run --ignore-scripts --access public` per package
(`--ignore-scripts` so the root `prepublishOnly` chain — type-check, tests,
build, verify — did not rebuild `dist/` during this read-only dry-run; that
chain is exercised for real in Phase 2 and by the publish workflow).

| Package | Files | Packed | Unpacked | pack exit | publish --dry-run exit |
|---|---|---|---|---|---|
| `getonekit@3.2.0` | 295 | 2,119,638 B (2.1 MB) | 8,842,478 B (8.8 MB) | 0 | 0 |
| `create-onekit@1.0.10` | 3 | 2,792 B | 6,985 B | 0 | 0 |
| `@zepalang/onekit-redis@0.1.0` | 6 | 4,765 B | 15,500 B | 0 | 0 |
| `@zepalang/onekit-deno-kv@0.1.0` | 6 | 4,953 B | 17,705 B | 0 | 0 |
| `@zepalang/onekit-vercel-global-config@0.1.0` | 6 | 2,948 B | 8,582 B | 0 | 0 |

- Root tarball shasum `06c7bb0964cfe197b8b0f2cd01138e7e283fba1d`, identical
  across two packs taken either side of a full `dist/` rebuild — the build is
  deterministic for tarball purposes.
- Root tarball composition: `dist` 156, `src` 47, `examples` 30, `docs` 27,
  `packages` 24, `lib` 5, plus `package.json`, `README.md`, `CHANGELOG.md`,
  `MIGRATION_GUIDE.md`, `LICENSE`, `bin/onekit.js`. No `todo.md`, tests,
  `node_modules`, `.env`, coverage, or stray `onekit.js` at the root.
  The five largest files are sourcemaps (~0.8–0.95 MB each); maps are the bulk
  of the 8.8 MB unpacked size.
- Every `publish --dry-run` printed
  `npm warn This command requires you to be logged in to https://registry.npmjs.org/ (dry-run)`
  and `Publishing to https://registry.npmjs.org/ with tag latest and public access (dry-run)`,
  then exited 0. No login was attempted and nothing was published. The warning
  confirms this machine has no npm auth — a real local publish would fail
  until Smith logs in or provides a token (another reason to prefer the
  workflow route below).
- Workspace form also verified: `npm pack --dry-run --workspace @zepalang/onekit-redis`
  from the repo root succeeds (6 files, 4,765 B), matching what
  `publish-integrations.yml` runs.

### Caught during the dry-run: never publish from a partial tree

One root `publish --dry-run` ran while a parallel stream was mid-rebuild of
`dist/` and reported **139 files / 1.3 MB unpacked** instead of 295 / 8.8 MB —
a silently incomplete tarball, exit code still 0. npm does not warn about
missing `files` content. Rules that follow:

1. Publish only from a clean, fully built tree (Phase 1 checks `git status`).
2. Always compare the pack file count/size against this table before tagging.
3. The workflow route is safer here: fresh checkout + `npm ci` +
   `prepublishOnly` rebuild means no partial-`dist` state can leak in.

## Inconsistencies found (fix or accept before publish)

1. **Integration tarballs ship no LICENSE.** All three `packages/*/package.json`
   list `LICENSE` in `files`, but no `LICENSE` file exists in those
   directories, so npm silently omits it (6 files, not 7). `create-onekit`
   likewise ships no LICENSE (not listed in its `files`). Root does ship
   `LICENSE`. Fix: copy the MIT `LICENSE` into each package (and add it to
   `create-onekit`'s `files`), or accept license-metadata-only.
2. **Integrations have no `publishConfig`.** Scoped packages default to
   restricted access; the workflow passes `--access public` explicitly, so the
   workflow route is fine, but a local publish without the flag would publish
   restricted (or fail on a free account). Fix: add
   `"publishConfig": { "access": "public" }` to all three, matching root and
   creator.
3. **`repository.url` normalization warnings.** The three integration
   `package.json` files use `https://github.com/hidecard/onekit-js.git`
   without the `git+` prefix; npm auto-corrects on publish
   (`npm warn publish "repository.url" was normalized to "git+https://..."`)
   and suggests `npm pkg fix`. Harmless, but provenance/repository linking is
   cleaner with the `git+` form root and creator already use.
4. **Starter dependency floor lags.** Generated starters pin
   `getonekit: ^3.2.1` (`lib/cli/create.js`), while the creator depends on
   `^3.1.19` and integrations peer-require `>=3.1.19`. All three resolve to
   `3.2.0` once published, so nothing breaks; the floor bump is Phase 7.
5. **Root tarball embeds the integration packages.** `files` includes
   `packages`, so the root tarball carries all three integrations' `src`,
   `dist`, `tsconfig.json`, and `package.json` (24 files) in addition to them
   being published separately. Also included: `examples/docs/dist-docs/`
   build output (3 files) via `examples`. Accept as documentation payload or
   trim `files` — but trimming changes the tarball, so re-run this dry-run
   and update the evidence table if trimmed.
6. **`create-onekit` bin is mode `0640` in the tarball** (root `bin/onekit.js`
   is executable). npm sets the executable bit on bin files at install time,
   so `npm create onekit` still works; noted for completeness.
7. **`publish-integrations.yml` manual dispatch cannot validate.**
   `workflow_dispatch` sets the ref name to the branch, and the
   "Resolve package from tag" step exits 1 on any non-`onekit-*-v*` name, so
   dispatch always fails before building. The other two workflows validate
   fine on dispatch. Fix if a pre-tag validation run is wanted; otherwise the
   first real run is the tag push itself.
8. **No auth wired in the publish workflows.** All three set
   `id-token: write` and publish with `--provenance`, but none references
   `NODE_AUTH_TOKEN`/`secrets.*`. That only works if npm **trusted publishing**
   (OIDC) is configured for each package on npmjs.com pointing at this repo
   and workflow file. If trusted publishing is not configured, the publish
   step fails with an auth error. Verify per package before tagging — for the
   three never-published scoped packages, check whether the `@getonekit`
   scope/org exists and who can publish to it.
9. **CHANGELOG is still `[Unreleased]`.** The 3.2.0 entry needs its version
   heading/date before the tag (parent integrates; not done in this dry-run).
   README correctly labels 3.2.0/1.0.10 as unpublished candidates today and
   must not be flipped until Phase 6 verification passes (Phase 8).
10. **`@zepalang/onekit-deno-kv` declares only `engines.deno`.** Correct for Deno
    KV, but it means npm gives no Node warning if someone installs it in Node.
    Accept, or document in its README (already provider-owned per
    [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md)).

## Ordered publish procedure (only after Smith approves)

### Phase 0 — Decision gate

- [x] Smith explicitly approves publishing this exact set (approved 2026-12-17):
      `getonekit@3.2.0`, `create-onekit@1.0.10`,
      `@zepalang/onekit-redis|deno-kv|vercel-global-config@0.1.0`.
- [ ] Route chosen: workflow (preferred, provenance) or local (see below).
- [ ] npm trusted publishing verified for all five packages, or a token
      provided for the local route. `@getonekit` scope ownership confirmed.
- [ ] Findings 1–3 above fixed or explicitly accepted.

### Phase 1 — Pre-checks (clean tree, correct versions)

```bash
git status --short            # must be empty; no partial dist/, no stray files
git log --oneline -1          # confirm the commit Smith approved
node -p "require('./package.json').version"                 # 3.2.0
node -p "require('./create-onekit/package.json').version"   # 1.0.10
for p in redis deno-kv vercel-global-config; do
  node -p "require('./packages/$p/package.json').name + '@' + require('./packages/$p/package.json').version"
done                          # @onekit-js/<p>@0.1.0 x3
npm view getonekit@3.2.0 version        # expect E404 (not yet published)
npm view create-onekit@1.0.10 version   # expect E404
npm view @zepalang/onekit-redis@0.1.0 version # expect E404
```

If any `npm view` returns a version, that version is already taken — stop;
the same version can never be republished (see Rollback).

### Phase 2 — Build and verify (the full gate)

```bash
npm ci
npm run build:integrations    # root build + all three integration builds
npm run prepublishOnly        # type-check, tests, build, verify:declarations,
                              # verify:docs, verify:api-contract, verify:package
npm --prefix packages/redis run type-check
npm --prefix packages/deno-kv run type-check
npm --prefix packages/vercel-global-config run type-check
node create-onekit/bin/create-onekit.js --help
```

`verify:package` packs the root tarball and clean-installs it in a temp
project (ESM + CJS subpath imports, CLI `--help`). Note it leaves
`getonekit-3.2.0.tgz` in the repo root — delete it or keep it out of the
release commit.

### Phase 3 — Pack and compare against evidence

```bash
npm pack --dry-run                                  # expect 295 files, ~2.1 MB
npm pack --dry-run --prefix create-onekit           # expect 3 files, ~2.8 kB
npm pack --dry-run --workspace @zepalang/onekit-redis                 # 6 files, ~4.8 kB
npm pack --dry-run --workspace @zepalang/onekit-deno-kv               # 6 files, ~5.0 kB
npm pack --dry-run --workspace @zepalang/onekit-vercel-global-config  # 6 files, ~2.9 kB
```

Any count/size drift from the evidence table means the tree changed since the
dry-run — investigate before tagging (remember the 139-file partial-`dist`
incident). Intentional fixes from the findings list (LICENSE files,
`publishConfig`) will change counts by exactly the files added.

### Phase 4 — Tag and publish, in order (workflow route)

Library first, integrations second, creator last. Each tag push triggers its
workflow, which re-validates tag↔version, rebuilds, packs, publishes with
`--access public --provenance`, and (library + integrations) polls the
registry until the version is visible. Wait for each workflow to go green
before pushing the next tag.

```bash
# 1. Library — triggers .github/workflows/publish-onekit.yml (tags v*.*.*)
git tag v3.2.0
git push origin v3.2.0
# wait: workflow green + registry shows getonekit@3.2.0 (Phase 5)

# 2. Integrations — triggers publish-integrations.yml, one tag per package
git tag onekit-redis-v0.1.0
git push origin onekit-redis-v0.1.0
git tag onekit-deno-kv-v0.1.0
git push origin onekit-deno-kv-v0.1.0
git tag onekit-vercel-global-config-v0.1.0
git push origin onekit-vercel-global-config-v0.1.0
# wait: all three workflows green

# 3. Creator — triggers publish-create-onekit.yml (tags create-onekit-v*)
git tag create-onekit-v1.0.10
git push origin create-onekit-v1.0.10
# wait: workflow green
```

Tag formats are load-bearing: `v3.2.0` (not `onekit-v3.2.0`),
`onekit-<package>-v0.1.0`, `create-onekit-v1.0.10`. A mismatched tag either
triggers nothing or fails the workflow's version check. Note the library
workflow pattern `v*.*.*` would also match a stray tag like `v3.2.0-rc` —
do not create look-alike tags.

Local route (only if Smith chooses it; no provenance — see below):

```bash
npm login                     # Smith's account; 2FA as configured
npm publish --access public                                   # root; prepublishOnly runs
npm publish --access public --workspace @zepalang/onekit-redis
npm publish --access public --workspace @zepalang/onekit-deno-kv
npm publish --access public --workspace @zepalang/onekit-vercel-global-config
npm publish --access public --prefix create-onekit
```

### Phase 5 — Post-publish registry verification

Do not claim "published" from a green workflow alone; verify against npm and
with a clean install, per the registry section of
[PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md):

```bash
npm view getonekit version dist-tags bin          # 3.2.0, latest=3.2.0, bin.onekit
npm view create-onekit version dist-tags bin      # 1.0.10, latest=1.0.10
npm view @zepalang/onekit-redis version dist-tags
npm view @zepalang/onekit-deno-kv version dist-tags
npm view @zepalang/onekit-vercel-global-config version dist-tags
npm view getonekit@3.2.0 dist.integrity dist.shasum

# Clean-install smoke test in a temp dir (not the repo):
mkdir -p /tmp/onekit-verify && cd /tmp/onekit-verify
npm init -y
npm install getonekit@3.2.0
node -e "const k = require('getonekit'); console.log(k.VERSION)"   # 3.2.0
node --input-type=module -e "import { VERSION } from 'getonekit'; console.log(VERSION)"
npx --package=getonekit onekit --help
npm create onekit@1.0.10 my-app    # starter generation end to end
cd my-app && npm install && npm test && npm run build
```

(Reminder from the registry audit: `npx onekit create` can never work —
`onekit` is an unrelated package. Use `npm create onekit@latest` or
`npx --package=getonekit onekit create`.)

Also confirm provenance badges on each package's npmjs.com page if the
workflow route was used.

### Phase 6 — Only now: dependency-floor bump

After Phase 5 passes — never before, so no committed floor points at an
unpublished version:

- `lib/cli/create.js`: starter dependency `getonekit: ^3.2.1` → `^3.2.0`.
- `create-onekit/package.json`: `getonekit: ^3.2.1` → `^3.2.0`
  (and refresh `create-onekit/package-lock.json`).
- Integration peer floors `>=3.1.19`: raise to `>=3.2.0` only if the
  integrations actually require 3.2.0 APIs; otherwise leave the wider range.

Consequence to accept consciously: these bumps land in the repo after the
publish, so they only reach users in the **next** release
(`getonekit@3.2.1` / `create-onekit@1.0.11`). Until then the caret ranges
already resolve to `3.2.0`, so installs are correct — the floor is about
preventing a future downgrade pin to `3.1.19`, not about fixing breakage.
If Smith wants the raised floor inside `3.2.0`/`1.0.10` themselves, that is a
pre-tag change and this dry-run's evidence must be regenerated.

### Phase 7 — README / docs version update

After Phase 5, in the same follow-up commit as Phase 6:

- `README.md`: flip "Published stable" from `3.1.19`/`1.0.9` to
  `3.2.0`/`1.0.10`, remove candidate wording, update the version badge and
  the pinned `npm create onekit@1.0.9` examples.
- `docs/PRODUCTION_READINESS.md`: update the package/release row and the
  registry-state section with the new verified `latest` versions.
- `create-onekit/README.md`: candidate wording → published.
- `CHANGELOG.md`: `[Unreleased]` → `[3.2.0]` with date (ideally before the
  tag so the shipped tarball's changelog is final; parent integrates).

Note: npm renders the README from the published tarball, so README fixes only
appear on npmjs.com at the next publish. The GitHub README updates immediately
on push.

## Provenance: workflow route vs local route

| | Workflow (tag push) | Local `npm publish` |
|---|---|---|
| Provenance attestation | Yes — `--provenance` + `id-token: write` | No (provenance requires a supported CI) |
| Auth | npm trusted publishing (OIDC), if configured; no token in repo | Smith's `npm login` / token on this machine |
| Build state | Fresh checkout, `npm ci`, `prepublishOnly` rebuild | Whatever is in the local tree (partial-`dist` risk) |
| Validation | Tag↔version check, pack listing, registry poll | `prepublishOnly` for root only; integrations/creator have no publish scripts |
| Audit trail | Actions run log per package | Terminal scrollback |

Recommendation: **workflow route**, contingent on finding 8 (trusted
publishing actually configured for all five packages, including the new
scoped ones). If trusted publishing cannot be configured for a first publish
of the scoped packages, publish those once locally to create them, configure
trusted publishing, and use the workflow from the next version on.

## Rollback and unpublish limits

- **Same version can never be republished.** Once `getonekit@3.2.0` exists on
  npm, that version number is burned forever — even after unpublish. A bad
  publish means a new patch version (`3.2.1`), not a re-do.
- **Unpublish window is narrow.** npm allows unpublishing only within 72
  hours of publish, and only if no other package depends on it and it has had
  few downloads (npm's policy: <300 downloads in the last week, single
  maintainer constraints may apply). After 72 hours, unpublish requires npm
  support and is generally refused for packages others may rely on.
- **Preferred recovery: deprecate + patch.**

  ```bash
  npm deprecate getonekit@3.2.0 "Broken release, use 3.2.1"
  # fix, bump to 3.2.1, re-run Phases 1-5 with the new version/tag v3.2.1
  npm dist-tag add onekit-js@3.1.19 latest   # only if latest must roll back
  ```

  Moving `latest` back to `3.1.19` is instant and reversible; it stops new
  installs from getting the bad version while the patch is prepared.
- **Tags:** a pushed tag that triggered a failed workflow can be deleted and
  re-pushed after fixing (`git push origin :refs/tags/v3.2.0`), but only if
  nothing was published. Once published, never move the tag — tag a new
  version instead.
- **Creator/integrations** follow the same rules independently; a bad
  `create-onekit@1.0.10` does not require touching the library, and vice
  versa. Deprecate the one bad package and patch it alone.

## Decision gate

Nothing in Phases 4–7 may run until Smith approves. Specifically, no
`git tag`, no `git push` of tags, and no `npm publish` (local or via
workflow dispatch) without his explicit go-ahead naming this release set.
`workflow_dispatch` on `publish-onekit.yml` / `publish-create-onekit.yml` is
validation-only (publish steps are tag-gated) and is safe to run for a
pre-flight; `publish-integrations.yml` dispatch currently always fails
(finding 7).

Addendum (same day, after this dry-run): findings 1–4 fixed in-repo —
`LICENSE` added to all three integration packages and `create-onekit`
(and its `files`), `publishConfig.access: public` and `git+` repository
URLs added to the integrations, starter floor aligned to `^3.1.19`.
Re-run the pack evidence before tagging; findings 5–10 remain open.

Approval checklist for Smith:

- [x] Publish `getonekit@3.2.0` + `create-onekit@1.0.10` + (approved 2026-12-17)
      `@zepalang/onekit-redis|deno-kv|vercel-global-config@0.1.0`.
- [ ] Route: workflow with provenance (trusted publishing confirmed) or local.
- [ ] Findings 1–3, 7 fixed first, or accepted as-is.
- [ ] Dependency floors bumped after publish (next patch) vs before tag
      (regenerate dry-run evidence).
