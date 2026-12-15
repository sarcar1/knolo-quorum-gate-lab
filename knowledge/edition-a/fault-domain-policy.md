# Cluster Edition A (cluster-v1): Fault-Domain Isolation Policy

`AZ-1` and `AZ-2` share correlated fault domain `rack-group-west` (`maxVotesPerDomain: 2`). Production failover requires at least `minFaultDomains: 2` distinct fault domains contributing voting weight.

```json
{
  "recordType": "fault-domain-policy",
  "edition": "edition-a",
  "minFaultDomains": 2,
  "maxVotesPerDomain": 2,
  "domains": {
    "AZ-1": "rack-group-west",
    "AZ-2": "rack-group-west",
    "AZ-3": "rack-group-east",
    "AZ-4": "rack-group-central",
    "AZ-5": "rack-group-north"
  }
}
```
