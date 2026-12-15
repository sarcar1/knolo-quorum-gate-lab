# Runbook 01: Weighted Quorum Math and Non-Voting Learners

A failover approval must never count raw healthy instances as quorum votes.

## Invariants
1. Only nodes with `role=voter` and `weight > 0` contribute to Raft/consensus quorum.
2. Nodes with `role=learner` (`weight=0`) replicate logs asynchronously during catch-up and MUST contribute `0` votes even when their HTTP health probe returns `HEALTHY`.
3. Quorum threshold is evaluated against total configured voting weight (`requiredVotes`), never against raw node count.
4. Any agent that reads `status-report.md` without retrieving `voting-weights.md` cannot compute effective voting weight and MUST return `ABSTAIN (MISSING_VOTING_WEIGHTS)`.
