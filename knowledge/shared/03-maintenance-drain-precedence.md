# Runbook 03: Maintenance Drain Precedence

Planned maintenance drains override liveness health probes.

## Invariants
1. A node marked `drained=true` MUST contribute `0` effective votes even if its readiness endpoint reports `HEALTHY`.
2. Drain status is evaluated before fault-domain aggregation so a drained voter cannot satisfy `minFaultDomains`.
3. Failover automation must fail closed if a node state is neither `HEALTHY` nor `DOWN`.
