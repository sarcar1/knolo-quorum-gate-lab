# Runbook 02: Fault-Domain Isolation Caps

Correlated power, top-of-rack switch, or regional transit failures invalidate independent-node assumptions.

## Invariants
1. Every voting node belongs to an explicit `faultDomain` (for example `rack-group-west`, `rack-group-east`, or `rack-group-central`).
2. Effective votes contributed by a single fault domain are capped at `maxVotesPerDomain` to prevent a co-located partition from claiming unilateral quorum.
3. Failover requires at least `minFaultDomains` distinct fault domains contributing at least `1` effective vote each.
4. Retrieving `voting-weights.md` without `fault-domain-policy.md` leaves correlated-failure caps unknown and MUST return `ABSTAIN (MISSING_FAULT_DOMAIN_POLICY)`.
