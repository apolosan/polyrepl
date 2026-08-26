# Helper Use Cases — Extended Brainstorm Catalog

> Status: research report + brainstorm catalog, 2026-08-26.
> Scope: candidates to extend the luarepl standard helper library (currently 63
> helpers across fs, sh, json, web, mcp, text, state, time, path, vcs, proc).
> Selection criteria: pure-Lua feasibility (project policy — see
> `docs/HELPERS_TO_MODIFY.md`), RLM fit (context-as-variable, print-gating),
> agent-repeated toil, and testability. All proposed content in American English.

## 1. User proposal — EC-based non-deterministic RNG (deep dive)

**Problem.** `math.random()` in the Lua REPL is a small PRNG seeded from the
clock; output is predictable and non-cryptographic. The agent needs
unpredictable values (tokens, nonces, fixture ids, UUIDs, challenge strings)
from a trusted helper, with zero plaintext leakage into `AGENT_STATE`.

**Design (crypto RNG helper family, pure Lua):**

| Helper | Behavior |
|---|---|
| `crypto.random_bytes(n)` | Read `n` bytes from `/dev/urandom` (pure-Lua `io.open`); on failure degrade to a jitter accumulator (nanotime xor stack-depth xor pid) — never silently weak |
| `crypto.drbg_reseed()` | Re-key the in-memory DRBG from fresh entropy (NIST SP 800-90A reseed semantics) |
| `random.secure_int(max)` | Uniform integer in `[0, max)` from the CSPRNG, rejection-sampled |
| `random.uuid4()` / `random.uuid7()` | RFC 9562 UUIDs from CSPRNG bytes (formatting only — no crypto needed) |
| `random.passphrase(n)` / `random.token(bytes)` | Memorable passphrases (wordlist + diceware) and raw tokens |
| `random.shuffle(t)` | Fisher–Yates with the secure source (annotated in docs as replacing `math.random`) |

**EC-based variant (the user's idea).** Elliptic-curve point operations used as a
one-way mixer / ratchet:

1. Seed = fresh entropy (non-deterministic source).
2. State update: `s_{n+1} = x(k * P) mod q` (scalar multiplication on e.g.
   secp256r1) — a slow, one-way update mixing accumulated state.
3. Output = hash of the x coordinate (e.g., SHA-256), so a point leak cannot
   straight-line-recover the next state.
4. Non-determinism comes from per-call (or per-reseed) entropy ingestion, NOT
   from the EC step alone — EC alone without entropy is deterministic.

**Evidence-based caveats (researched live 2026-08-26):**

- **Dual_EC_DRBG is the only standardized EC-based DRBG** (NIST SP 800-90A,
  2007) and it is the famous scandal case: suspected NSA backdoor — knowledge
  of a relation between its published curve points lets an attacker predict
  output bits (wiki page is explicit: "Weakness: a potential backdoor", later
  removed from the standard and re-issued with ellipsoid/Annex restrictions,
  2015–2016). Lesson: **NEVER ship fixed EC domain constants with unexplained
  provenance**; derive generator points from hashing a user-chosen seed, or use
  the EC step only as an optional slow ratchet on top of a hash-based core.
- **RFC 6979** (Deterministic Usage of DSA/ECDSA, 2013) is the authoritative
  contrast: deterministic nonce generation via HMAC_DRBG so that **high-quality
  randomness is not required**. It proves (a) HMAC_DRBG/Hash_DRBG are the
  standard building blocks, and (b) determinism is a *feature* there — the
  non-deterministic EC helper must be designed the other way around (entropy
  in, per-call).
- **Cost reality:** P-256 scalar multiplication in pure Lua requires a bignum
  layer — Lua 5.5 numbers (double) cannot represent field moduli (~2^256).
  A pure-Lua bigint exists in ~300 lines (string ops) but makes each scalar
  mult hundreds of ms. Feasible for "hardened mode" (per-block ratchet), not
  for a hot path.

**Recommendation (priority):**
- **P0** `crypto.random_bytes` + `random.uuid4()` over `/dev/urandom` — trivial, pure Lua, unblocks everything below.
- **P1** ChaCha20 (RFC 8439) stream core in pure Lua seeded by `random_bytes` — fast CSPRNG path (ChaCha20-RNG is the design behind Linux `getrandom`/Fortuna-style constructions).
- **P2** EC ratchet "hardened mode" via pure-Lua bigint — documented slow path, optional.

## 2. More use cases — nine additional categories

### C1. Crypto, hashing, and secret hygiene

| Helper | Use case |
|---|---|
| `crypto.sha256` / `crypto.sha512` | Pure-Lua hashing: checksums, content-addressing, snapshot ids |
| `crypto.hmac(key, msg)` | Authenticated tokens, RFC 6979-style KDF building block |
| `crypto.hkdf(salt, ikm, len)` | Key derivation from a master secret — no plaintext secrets in `AGENT_STATE` |
| `crypto.pbkdf2(pw, salt, iters)` | Password-derived keys; demonstrates the project's security RNF |
| `crypto.const_eq(a, b)` | Constant-time string compare — API tokens, webhook verifications |
| `text.base58_encode/decode` | Compact ids (Bitcoin-style), URL-safe vs base64 |
| `crypto.scrub(text, secrets)` | Redact known secrets from strings before logging/printing — directly supports the secrets policy (AGENTS.md §9) |
| `crypto.aes_128` (pure Lua) | Optional: sym-encrypt helper-state at rest; slow but doable |
| `crypto.entropy_meter()` | Read `/proc/sys/kernel/random/entropy_avail` — observability for the RNG path |

Feasibility: all pure Lua except nothing — SHA-256/HMAC/ChaCha20/base58 have
well-known pure-Lua implementations; AES-128 pure Lua exists (slow). No new
external deps.

### C2. Randomness toolkit (beyond crypto)

| Helper | Use case |
|---|---|
| `random.weighted_pick(items, weights)` | Weighted sampling for mock/test data |
| `random.distributions.*` | Normal/exponential/Poisson — simulations, backoff jitter |
| `random.reservoir(k, stream)` | O(k) memory reservoir sampling over huge files (RLM: process big logs without loading) |
| `random.subset(t, k)` | Sub-sample a directory/file list (RLM slicing) |
| `random.mock_data(kind)` | Name/lorem/number/cpf-lite fixture generators — tests stop hand-writing fixtures |

Feasibility: pure Lua (needs C1 `random_bytes` as the source).

### C3. Math and numerics

| Helper | Use case |
|---|---|
| `math.bigint` | Pure-Lua arbitrary precision — the enabler for the EC ratchet and for RNG over big moduli |
| `math.stats.*` | mean/median/mode/stddev/percentiles/outliers on a dataset — instantly useful for benchmarking REPL timings (`time.elapsed` today gives raw values only) |
| `math.hash_djb2` / `math.hash_fnv1a` | Fast non-crypto hashing for maps/sharding |
| `math.semver_compare` | Version ordering across draft/test fixtures |
| `math.lerp` / `math.bucketize` | Numeric pipelines in RLM chunkers (byte→line mapping) |
| `math.clustering.kmeans` | P0-lite: cluster slice embeddings (cosine sim) — future RLM grouping |

Feasibility: pure Lua; bigint is the only complex one (~300 lines).

### C4. Text and data transformation (parse/emit)

| Helper | Use case |
|---|---|
| `text.csv_parse` / `text.csv_encode` | RFC 4180 quoting; fixtures, exports, datasets |
| `text.ini_parse` / `text.toml_lite` | Config files read inside the REPL without a conftool |
| `text.diff(a, b)` (Myers/LCS) | Side-by-side change reports — the project already does translation audits (docs translation history); diff is the missing primitive |
| `text.slugify` / `text.transliterate` | File/doc names from arbitrary Unicode |
| `text.levenshtein` (incl. Damerau) | Fuzzy matching of tool names/params (upgrade `helpers.search`) |
| `text.word_wrap(text, cols)` | Terminal-safe output under the 2000-line gate |
| `text.ansi_strip` | Clean REPL output of ANSI escapes from probes |
| `text.md_table(rows)` | Markdown table builder for reports like this one |
| `text.glob_to_lua(pattern)` | Convert glob→Lua pattern so `fs.find` gets one matcher |
| `text.xml_lite` / `text.html_to_text` | Extract text from fetched pages (this turn used an ad-hoc stripper — evidence of real need) |

Feasibility: pure Lua; Myers diff is the hardest (~120 lines classic).

### C5. REPL/DevOps ergonomics (fit AGENTS.md gates)

| Helper | Use case |
|---|---|
| `sh.retry(fn, opts)` | Exponential backoff + jitter — curl/MCP stalls are frequent in this project |
| `sys.lockfile(name)` | mkdir-based advisory lock for concurrent snapshots/migrations |
| `sh.rate_limit(tokens, burst)` | Token bucket for `web.*` probes (Bing throttles this host — observed) |
| `state.memofy(fn, key)` / `state.lru(cap)` | Memoize/cache pure functions across turns (RLM: cache chunk summaries) |
| `sh.run_batch(items, fn)` | Run a list of scripts with per-item failure collection — no single turn dies silently |
| `bench.median(fn, n)` | Median-of-n timing — feeds `math.stats` and the <5 s suite invariant |
| `bench.summary_report()` | Wire into `events.log` for the suite-time SLO (AGENTS.md P-9) |
| `assertion.*` | `deep_equal`, `approx`, `throws` for in-REPL experiments (mirrors test discipline) |
| `state.event_stream_day()` | events.log aggregator: turns, errors, slow calls per day — observability metric (AGENTS.md §10) |

Feasibility: all pure Lua; no spawns except where `sh.*` already spawns.

### C6. RLM-specific (project core)

| Helper | Use case |
|---|---|
| `rlm.chunk(text, {bytes|lines, overlap})` | Slice big files into overlapping chunks — mirrors the 50 KB/2000-line truncation gate |
| `rlm.sliding_window(seq, k)` | View windows over file-lists/slices for recursive decomposition |
| `rlm.map_reduce(slices, mapfn, mergefn)` | Divide-and-conquer over AGENT_STATE slices (~100× window scaling, arXiv:2512.24601) |
| `rlm.checkpoint(job, step)` | Persist job progress in `AGENT_STATE` — resumable multi-step RLM jobs after crashes |
| `rlm.budget_track(turn)` | Tokens/bytes printed per turn — feeds the `[OUTPUT]` observability contract (§10) |
| `state.dump_diff(a, b)` | Memento diff between snapshots — what changed in test runs/translations |
| `state.gc_pre_dump()` | Strip non-serializable `_G` keys before dump (recommended in AGENTS.md §12) |

Feasibility: all pure Lua (state/fs packs exist).

### C7. Process/system insight

| Helper | Use case |
|---|---|
| `sys.proc_parse(pid)` | Parse `/proc/<pid>/stat` — CPU/mem per process; pure Lua once directory iteration exists (see `docs/HELPERS_TO_MODIFY.md` lfs path) |
| `sys.loadavg()` | `/proc/loadavg` — cheap divergence/health check |
| `sys.uptime()` | `/proc/uptime` — session longevity stats |
| `sys.disk_usage(path)` | Via `df` (spawn, registered as degradable) — the `sh` pack pattern |

Feasibility: pure Lua for /proc reads; directory enumeration needs vendored `lfs` (probed READY for Lua 5.5, v1.9.0).

### C8. Web convenience (transport stays curl — see HELPERS_TO_MODIFY.md)

| Helper | Use case |
|---|---|
| `web.url_parse(url)` | Split scheme/host/path/query; percent-decode — used by `web.search` today internally |
| `web.http_cache(url)` | ETag/If-Modified-Since cache layer — Bing probes already hammer the network |
| `web.rss_lite(xml)` | RSS/Atom parsing — prior research fetched `lua-news` (58 KB); the missing parser is exactly this |
| `web.politeness_delay(ms)` | Minimum gap between probes — protects the host from searches like this turn's junk-response pattern |
| `web.robots_check(url)` | Respect robots.txt before crawling — governance-friendly |

Feasibility: parse/format pure Lua; transport curl (registered); no new deps.

## 3. Selection matrix (impact × feasibility × novelty)

| Use case | Feasibility (pure Lua) | Impact | Novelty | Priority |
|---|---|---|---|---|
| `crypto.random_bytes` + `random.uuid4` | high | high | medium | **P0** |
| `crypto.sha256/hmac/hkdf/const_eq` | high | high | low | **P0** |
| `random.shuffle/reservoir/weighted` | high | medium | low | P1 |
| ChaCha20 core (fast CSPRNG) | high | high | medium | **P0/P1** |
| EC ratchet (user idea, P-256) | low (bigint cost) | medium | high | P2 |
| `text.diff` (Myers) | medium | high | medium | P1 |
| `text.csv/ini/html_to_text` | high | medium | low | P1 |
| `rlm.chunk/map_reduce/checkpoint` | high | high | high | **P0** (project core) |
| `bench.median` + `math.stats` | high | medium | low | P1 |
| `sys.lockfile`, `sh.retry`, bucket | high | medium | low | P1 |
| `sys.proc_parse` / loadavg | high (post-lfs) | medium | low | P2 |
| `web.rss_lite` / http cache | high | medium | medium | P2 |
| `crypto.scrub` (secrets hygiene) | high | high | medium | **P0** (policy) |
| `state.dump_diff` / gc_pre_dump | high | medium | medium | P1 |

## 4. Recommendations

1. **Build the entropy core first** (`random_bytes` over `/dev/urandom`): every
   crypto/random case depends on it; ~40 lines of pure Lua.
2. **ChaCha20 before EC**: fast, audited, pure-Lua-viable; the EC ratchet can
   wrap it later (entropy in → ChaCha mixing → optional EC ratchet on state).
3. **Never ship fixed EC constants with unknown provenance** (Dual_EC_DRBG
   lesson) — derive points by hashing a project-owned seed, and document why
   (link this doc).
4. **Pair each helper with a traceable RF/RNF** in `tests/REQUIREMENTS.md`
   (RNF candidates: no plaintext secrets in `AGENT_STATE`; `random_bytes`
   fails loudly when `/dev/urandom` is missing; suite time invariants hold).
5. **Reuse what exists**: `state`, `fs`, `sh`, `web` packs already provide the
   substrate for most candidates above; extend, don't duplicate.

## 5. References (probed/consulted 2026-08-26)

- Dual_EC_DRBG — Wikipedia (weakness/backdoor section; timeline) — probed live via `web.fetch`.
- RFC 6979 "Deterministic Usage of the DSA and ECDSA" — rfc-editor.org — abstract probed live.
- NIST SP 800-90A (Hash_DRBG / HMAC_DRBG / CTR_DRBG; reseed semantics; Dual_EC removed).
- RFC 8439 (ChaCha20-Poly1305 construction).
- RFC 9562 (UUID v4/v7).
- Fisher–Yates shuffle; reservoir sampling (Vitter, 1985); Myers diff.
- RFC 4180 (CSV); RFC 4122/9562; token bucket (rate limiting).
- arXiv:2512.24601 (Recursive Language Models — context-as-variable scaling) — project anchor.
- `docs/HELPERS.md`, `docs/HELPERS_TO_MODIFY.md`, `docs/RESEARCH_PURE_LUA_HELPERS.md` — existing project state.

## 6. Open questions / validations pending

- [ ] Confirm pure-Lua ChaCha20 impl to vendor (or write ~150-line core) — check licenses.
- [ ] Decide whether `random.*` helpers consume CSPRNG by default (breaking change vs `math.random`) or explicit `random.secure_*` names.
- [ ] Bignum: vendor known pure-Lua bigint vs write own — effort estimate for P-256 scalar mult.
- [ ] Confirm `/dev/urandom` availability on target hosts (Linux here; note macOS/Bun runner differences).
- [ ] Which candidates get RF/RNF ids and TDD before implementation (AGENTS.md §5 gate).
