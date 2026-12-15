# Runbook 04: Dual-Edition V5 Pin Rollout

When a cluster topology changes (such as promoting a learner to a full voter), publish a new Knolo V5 Knowledge Image and pin both `byteSha256` and `stateRoot`.

## Invariants
1. Edition A (`cluster-v1`) and Edition B (`cluster-v2`) have distinct `byteSha256` and `stateRoot` pins.
2. A receipt exported from Edition A MUST fail verification against Edition B (`knolo receipt verify --pack ...`).
3. Never mix unpinned runbooks from one topology edition with health snapshots from another.
