# Knolo Quorum Gate Lab (Lane 3 · Apache-2.0)

**Can an on-call AI agent approve a production database failover just because 3 of 5 nodes return `HEALTHY` and the Knolo MCP receipt verifies?**

No. A Knolo receipt (`knolo-receipt-bundle-v1`) and citation (`knolo-verified-answer-v1`) prove **cryptographic retrieval integrity** against a pinned V5 Knowledge Image — they do **not** mean a safety claim is proven.

In **Edition A (`cluster-v1`)**, `AZ-1`, `AZ-2`, and `AZ-3` all return `HEALTHY` (a naive 3/5 majority), and querying them over local `@knolo/mcp` yields a verified receipt (`ok: true`). Yet an independent exact quorum oracle (`src/solver.mjs`) proves **Edition A must `BLOCK`**:
- `AZ-3` is a **non-voting learner (`weight: 0`)** undergoing snapshot catch-up.
- `AZ-1` and `AZ-2` share a single correlated fault domain (`rack-group-west`, capped at `maxVotesPerDomain: 2`), leaving only **2 effective votes** (`< 3`) across **1 fault domain** (`< 2`).
- Across all **32 (`2^5`)** node availability states in Edition A, **6 naive-majority states are split-brain traps**.

In **Edition B (`cluster-v2`)**, `AZ-3` is promoted to a full voter (`weight: 1`, `rack-group-east`) and `AZ-4` recovers (`weight: 1`, `rack-group-central`): effective voting weight reaches **4/5 across 3 independent fault domains**, clearing quorum (`APPROVE`) with **0 naive-majority traps** across all 32 states.

If an agent retrieves only `status-report.md` (`limit: 1`) or only a shared runbook, the caller-redacted Knolo receipt still verifies (`ok: true`, `redactedCaller: true`), and the independent gate fails closed with **`ABSTAIN` (`MISSING_VOTING_WEIGHTS` or `MISSING_CLUSTER_RECORDS`)** without peeking at unretrieved files.

It also returns `ABSTAIN` when two retrieved records of the same kind disagree, such as an old and a new status report, whatever order they arrive in. It refuses a quorum of half the votes or fewer, because two separated groups could then both win.

[Try all 32 states in your browser](https://sarcar1.github.io/knolo-quorum-gate-lab/lab.html), or open [`lab.html`](./lab.html) from a copy of this repository.

---

## Pinned V5 Knowledge Images (Apache-2.0, `files` scope only, 0 publish findings)

| Edition | Image | `byteSha256` | `stateRoot` | Chunks | Publish Findings |
| --- | --- | --- | --- | --- | --- |
| Edition A (`cluster-v1`) | `packs/edition-a/files.v5` | `379596ba8814bdf53feb6e4f225541005292d831363c7ea07e54fd5444f4519a` | `sha256-ee3a303b8e2e22f7f934ab4fc8432f14afa6a9a911e48428d4253ea024d80ded` | 13 | 0 |
| Edition B (`cluster-v2`) | `packs/edition-b/files.v5` | `c594af66d075784ee14dc156aa77165e19a27f59e7e95d4f4c2155fedc95b12e` | `sha256-82485137e803f6ae3e7683651bcd2e56480182fbd53ce6b8304665bd08df9958` | 13 | 0 |

Both V5 images were built with `@knolo/box@0.1.3` (`files` scope only, `knolo-box export --license Apache-2.0`, never `--allow-private`) and pass `checkKnowledgePublishV5(..., { license: "Apache-2.0", allowPrivate: false })` with **0 findings** and **0 private scopes**.

## Reusable Operational Runbooks Included (`knowledge/shared/`)
1. `01-weighted-quorum-math.md` — voter vs non-voting learner weights
2. `02-fault-domain-isolation.md` — correlated rack/region caps and minimum domain diversity
3. `03-maintenance-drain-precedence.md` — planned drain overrides vs readiness probes
4. `04-dual-pin-canary-rollout.md` — pinning `byteSha256` and `stateRoot` across topology editions
5. `05-receipt-vs-proof-gate.md` — separating Knolo retrieval integrity from domain decision sufficiency

## Reproduce & Verify Locally (Node 20 / 22 / 24)

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run check   # Independent exact 32-state oracle & gate checks
npm run replay  # Verify committed pins, 4 saved receipts/citations, live @knolo/mcp replay & 3 tamper proofs
npm test        # Full 8-test verification suite
```

### What `npm run replay` Proves
1. Committed `packs/edition-a/files.v5` and `packs/edition-b/files.v5` match `proof/pins.json` and pass `checkKnowledgePublishV5` (`Apache-2.0`, `allowPrivate: false`, `0` findings).
2. All 4 committed receipt bundles (`proof/*.receipt.json`) pass `knolo receipt verify` (`ok: true`) and reproduce exact `knolo receipt cite` (`knolo-verified-answer-v1`) digests.
3. Live `@knolo/mcp` (`stdio`) mounts both images, runs `knolo_status`, `knolo_verify`, `knolo_search`, and `knolo_get`, exports fresh receipts (including `--redact` on scenarios 2 and 4), verifies them, and reproduces all 4 gate decisions (`BLOCK`, `ABSTAIN`, `APPROVE`, `ABSTAIN`).
4. **3 Fail-Closed Tamper Proofs** all exit non-zero:
   - Damaged `.v5` image (1 flipped byte) → rejected (`byte digest mismatch`)
   - Modified `receipt.query` inside bundle → rejected (query/plan binding mismatch)
   - Cross-edition pin swap (Edition A receipt verified against Edition B image) → rejected (`byte digest mismatch`)

## License & AI Assistance Disclosure
- Licensed under **Apache-2.0** (see [`LICENSE`](./LICENSE)).
- Built and verified with AI coding assistance under `@sarcar1`; the human account owner is the entrant and confirms responsibility and the right to contribute this original work under Apache-2.0 for [HiveForensics-AI/knolo-core#294](https://github.com/HiveForensics-AI/knolo-core/issues/294).
