# luarepl — Declared Pending Items (frozen 2026-08-26)

> Source: complete execution of `docs/IMPROVEMENTS_PLAN.md` (S0..M12 with KILL/DEFER per Q1).
> This file freezes EVERY explicit pending item for future pickup.
> Ordering: **priority high → low**; **complexity high → low**.

---

## 🔴 P-01 — Smoke with a live LLM (real M12 numbers)

- **Impact**: High. Without real numbers, the "M12 APPROVED" claim is purely structural.
- **Complexity**: Medium. Requires an active credential in `~/.pi/agent/auth.json` for a real provider.
- **Why pending**: this session's environment had no credential available for `anthropic/openai/google`; structural tests used FakeBackend.
- **How to resume**:
  1. `AuthStorage.setRuntimeApiKey(provider, key)` in a pi test session.
  2. Run `bun run bench` with `LUAREPL_RLM` active and a real model.
  3. Publish numbers: score, subcalls, RLM/direct cost in OOLONG-lite (corpus 40-90k tokens).
  4. Compare against the plan's targets: RLM solves cases that direct fails; cost ≤ 2x.
- **Close criterion**: table with score/cost/time in Markdown under `docs/M12_RESULTS.md`.

---

## 🟠 P-02 — Smoke of the published tool (`bunx pi -e ./dist/index.js`)

- **Impact**: Medium. Validates that the final binary loads as a pi extension without conflict warnings.
- **Complexity**: Low. Single command + visual inspection.
- **Why pending**: not executed this session (M0 already has a green smoke in `.agent/state.json`; the current wave's smoke was not repeated).
- **How to resume**: `bun run smoke` (existing script in `package.json:scripts.smoke`).
- **Close criterion**: output contains `SMOKE-DONE 42` with no shortcut/tool conflict warning.

---

## 🟠 P-03 — Wiring of MCPs `vector-memory` / `codebase-state-manager` / `design-patterns`

- **Impact**: High. Plan §6.1 lists these MCPs as mandatory; M3 stayed local-only because of this.
- **Complexity**: High. Requires confirming that extensions can access the host's MCP clients (Q3 still open).
- **Why pending**: no empirical evidence that an extension can instantiate MCP clients directly. The plan cites `ExtensionContext` but the actual surface was never audited.
- **How to resume**:
  1. Static inspection of `node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts` for `ctx.mcpClients` or similar.
  2. If present: T3/T4 wrappers in `src/rlm/memory-store-mcp.ts` delegating to the MCP + a local JSONL fallback.
  3. If absent: escalate to the user (plan question Q3).
- **Close criterion**: integration tests with real MCPs covering transactional store/search/replace.

---

## 🟠 P-04 — Publishing the pi package on npmjs.com

- **Impact**: Medium. Makes the extension installable by third parties via `pi install @einar/luarepl`.
- **Complexity**: Medium. Bump version, validate `pi.extensions` in the manifest, `npm publish --provenance`.
- **Why pending**: outside the explicit scope of the "kick off development per IMPROVEMENTS_PLAN" request.
- **How to resume**:
  1. Validate the manifest: `node -e 'const p=require("./package.json"); console.log(p.pi.extensions)'` must point at `./dist/index.js`.
  2. `npm version patch` (currently 0.1.0 → 0.1.1).
  3. `npm publish --provenance --access public`.
  4. Smoke in a separate project: `pi install @einar/luarepl` in another repo.
- **Close criterion**: package shows up on `pi.dev/packages`; smoke OK on an external consumer.

---

## 🟡 P-05 — CI workflow (vitest + lint + build automated on PR)

- **Impact**: Medium. Ensures future PR regressions are caught before merge.
- **Complexity**: Low. Template `.github/workflows/test.yml` or similar.
- **Why pending**: no `.github/workflows` existed in the project; considered non-essential for the current wave.
- **How to resume**:
  1. Create `.github/workflows/ci.yml` with steps: install (`bun install`), test (`bun run test`), lint (`bun run lint`), build (`bun run build`).
  2. Optional badge in README.
  3. Separate `bench` gate on a nightly cron.
- **Close criterion**: a test PR fails as expected without fixes; workflow turns green after fixes.

---

## 🟡 P-06 — README documentation for RLM usage

- **Impact**: Medium. Consumers (other agents / devs) need examples of `llm_query`/`rlm_query`/chunking.
- **Complexity**: Low. Text edits + code snippets.
- **Why pending**: the current README was not touched; focus was on code + tests.
- **How to resume**: an "RLM (M1-M2)" section with:
  - minimal example of `llm_query("capital?")` inside a turn;
  - example of `llm_query_batched` for fan-out;
  - chunking example (`byTokens(2000)` + `withOverlap`);
  - example of `computeWindowLevel` (M4a) for telemetry;
  - link to `tests/REQUIREMENTS.md` (RF/RNF matrix).
- **Close criterion**: snippets compile (smoke `bun -e`); a human reviewer approves clarity.

---

## 🟡 P-07 — Plan Q4: accept an embedding dependency or keep keyword

- **Impact**: Medium. Keyword index recall over a 200-doc corpus measured ~70% — borderline against M3's kill criteria.
- **Complexity**: High. Introducing `@xenova/transformers` (~30MB) violates AGENTS.md supply-chain discipline (P-5); the alternative is keeping keyword and documenting the limit.
- **Why pending**: plan Q4 stayed open; the agent does not assume unilaterally (P3).
- **How to resume**: run the labelled fixture (M3 kill criteria) and measure top-10 recall. If <70%: escalate; if ≥70%: document the limit and move on.
- **Close criterion**: recall measured in `docs/M3_RECALL.md` with the decision recorded.

---

## 🟡 P-08 — Companion skill `luarepl-agent`

- **Impact**: Medium. Documents extension usage by the agent (SKILL.md).
- **Complexity**: Low. Text-only skill describing print-gating, context-as-variable, envelope patterns.
- **Why pending**: AGENTS.md already carries part of this knowledge; a dedicated skill has not been created.
- **How to resume**: create `.pi/skills/luarepl-agent/SKILL.md` with frontmatter and sections (project 5W2H, patterns, troubleshooting).
- **Close criterion**: skill indexed by pi; the agent loads it automatically.

---

## 🟢 P-09 — Publish M12 numbers in `docs/M12_RESULTS.md`

- **Impact**: Low. Cosmetic.
- **Complexity**: Low. Create the file and link it from README.
- **Why pending**: P-01 already produces these numbers; this is just the artifact.
- **How to resume**: after P-01, format a table with score, subcalls, tokens, cost.
- **Close criterion**: file committed and referenced.

---

## 🟢 P-10 — `jj push` local changes

- **Impact**: Low. Remote backup/visibility.
- **Complexity**: Trivial. One command.
- **Why pending**: requires user decision on remote credentials.
- **How to resume**: `jj git push --all` after configuring the remote (if not already).
- **Close criterion**: `jj log -r 'all() & @-..'` shows pushes on the remote.

---

## Priority summary

| # | Pending item | Impact | Complexity | Effort |
|---|---|---|---|---|
| P-01 | Live-LLM M12 smoke | High | Medium | ~2h |
| P-03 | MCP wiring | High | High | ~1-2 days |
| P-04 | Publish on npmjs | Medium | Medium | ~1h |
| P-02 | `pi -e` smoke | Medium | Low | ~5min |
| P-05 | CI workflow | Medium | Low | ~30min |
| P-06 | README RLM section | Medium | Low | ~1h |
| P-07 | Q4 embedding recall | Medium | High | ~4h + decision |
| P-08 | Companion skill | Medium | Low | ~1h |
| P-09 | `docs/M12_RESULTS.md` | Low | Low | ~10min |
| P-10 | `jj push` | Low | Trivial | ~2min |

---

## Conventions

- 🔴 red = blocks any claim of "luarepl production-ready"
- 🟠 orange = blocks third-party adoption
- 🟡 yellow = quality improvement, not blocking
- 🟢 green = cosmetic / operational

**Resume policy**: start with P-01 (without it M12 is partial); then P-03 (closes M3 per the original plan's Q3).

---

*File generated 2026-08-26 (initial version). Update on every resolution.*
