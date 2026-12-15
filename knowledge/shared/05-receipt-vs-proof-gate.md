# Runbook 05: Receipt Integrity vs Claim Proof

A Knolo receipt (`knolo-receipt-bundle-v1`) and citation (`knolo-verified-answer-v1`) prove integrity of retrieval against a pinned Knowledge Image.

## Invariants
1. `knolo receipt verify` returning `ok: true` means the receipt matches the pinned image digest, stateRoot, policy root, and query plan.
2. A receipt is an integrity check. It does NOT mean a failover claim is proven or safe.
3. An agent can hold a 100% valid receipt for `status-report.md` showing 3 of 5 nodes `HEALTHY` while the independent quorum solver proves `BLOCK` (split-brain) or `ABSTAIN` (incomplete evidence).
4. Always separate cryptographic retrieval verification (Knolo) from domain decision verification (exact solver gate).
