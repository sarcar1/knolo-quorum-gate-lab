# Cluster Edition B (cluster-v2): Fault-Domain Isolation Policy

`AZ-1` and `AZ-2` remain in `rack-group-west` (`maxVotesPerDomain: 2`), while `AZ-3` (`rack-group-east`) and `AZ-4` (`rack-group-central`) provide independent fault domains (`minFaultDomains: 2`).

```json
{
  "recordType": "fault-domain-policy",
  "edition": "edition-b",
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
