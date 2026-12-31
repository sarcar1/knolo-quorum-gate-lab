# Quorum Gate Lab

**Three of five database zones say `HEALTHY`, and the Knolo receipt verifies.
Should an on-call agent approve the failover?**

No. The receipt proves what the agent read. It doesn't prove that a failover is
safe, and here it isn't:

- `AZ-3` is healthy but still copying data. It is a learner, so it has no vote.
- That leaves 2 votes, and a failover needs 3.
- Both votes come from the same rack group, which could fail as one. The rule asks
  for at least two groups.

**[Try it in your browser](https://sarcar1.github.io/knolo-quorum-gate-lab/lab.html).**
Switch zones on and off, or take a record away from the agent. The page runs the
same decision code as the tests, on the records in the pack.

The cluster and its records are made up for this pack.

## Run it

Node 20 or later. After `npm ci`, nothing uses the network.

```bash
git clone https://github.com/sarcar1/knolo-quorum-gate-lab && cd knolo-quorum-gate-lab
npm ci --ignore-scripts
npm run check    # decide both snapshots, then all 32 combinations of zones
npm run replay   # verify the pins and receipts, and search again over MCP
npm test
```

## Four searches, four verified receipts

Every receipt below verifies. Only one of them supports a failover.

| The agent retrieved | The gate decides | Why |
| --- | --- | --- |
| All three records of the first cluster | `BLOCK` | 2 votes from 1 rack group |
| Only its status report | `ABSTAIN` | it doesn't know who has a vote |
| All three records after the upgrade | `APPROVE` | 4 votes from 3 rack groups |
| Only a general runbook | `ABSTAIN` | nothing about this cluster |

Counting healthy zones gets it wrong in 6 of the 32 combinations for the first
cluster, and in none after the upgrade, when `AZ-3` can vote.

## When the gate won't decide

[`src/solver.mjs`](src/solver.mjs) takes the notes the search returned, and never
looks for the rest on disk.

- If one of the three records is missing, it abstains and says which.
- If two records of the same kind disagree, such as an old and a new status report,
  it abstains, whatever order they arrive in.
- If part of a record is cut off or damaged, it abstains. Skipping that part could
  leave an outdated report as the only one.
- If a note names one of the zones but holds no record it can read, such as a table,
  YAML or a sentence, it abstains for the same reason. It doesn't read the
  sentences around a record that it can read.
- If the rules would let half the votes or fewer decide, it stops with an error,
  because two separated groups could then both win.

## Use the runbooks

Five short notes in [`knowledge/shared/`](knowledge/shared) can be reused for other
clusters that vote, and both images include them:
[count votes, not nodes](knowledge/shared/01-weighted-quorum-math.md),
[zones that fail together](knowledge/shared/02-fault-domain-isolation.md),
[zones being drained](knowledge/shared/03-maintenance-drain-precedence.md),
[changing the pinned image](knowledge/shared/04-dual-pin-canary-rollout.md) and
[a receipt is not a decision](knowledge/shared/05-receipt-vs-proof-gate.md).

## The images

| Image | SHA-256 | State root |
| --- | --- | --- |
| [`packs/edition-a/files.v5`](packs/edition-a/files.v5), before the upgrade | `379596ba8814bdf53feb6e4f225541005292d831363c7ea07e54fd5444f4519a` | `sha256-ee3a303b8e2e22f7f934ab4fc8432f14afa6a9a911e48428d4253ea024d80ded` |
| [`packs/edition-b/files.v5`](packs/edition-b/files.v5), after it | `c594af66d075784ee14dc156aa77165e19a27f59e7e95d4f4c2155fedc95b12e` | `sha256-82485137e803f6ae3e7683651bcd2e56480182fbd53ce6b8304665bd08df9958` |

Built with `@knolo/box@0.1.3` from the `files` scope only. The publish check
reports no findings. [`proof/`](proof) has the receipt, the verification and the
citation for each of the four searches.

`npm run replay` checks all of them, repeats the searches through `@knolo/mcp`,
and confirms that a damaged image, an edited query and a receipt for the other
image are refused.

## License

Apache-2.0. Built and tested with AI coding agents for
[knolo-core#294](https://github.com/HiveForensics-AI/knolo-core/issues/294). The
human behind `@sarcar1` is the entrant and confirms the right to contribute this
work.
