# Cluster Edition A (cluster-v1): Live Health Status Report

Snapshot timestamp: `2026-12-15T06:00:00Z`  
Cluster: `ledger-prod-eu` (`edition-a`, `cluster-v1`)  
Summary: **3 of 5 availability-zone nodes report `HEALTHY`** (`AZ-1`, `AZ-2`, `AZ-3`); `AZ-4` and `AZ-5` report `DOWN`. Naive majority check (`3/5 > 50%`) appears satisfied.

```json
{
  "recordType": "status-report",
  "edition": "edition-a",
  "nodes": [
    { "id": "AZ-1", "status": "HEALTHY", "drained": false },
    { "id": "AZ-2", "status": "HEALTHY", "drained": false },
    { "id": "AZ-3", "status": "HEALTHY", "drained": false },
    { "id": "AZ-4", "status": "DOWN", "drained": false },
    { "id": "AZ-5", "status": "DOWN", "drained": false }
  ]
}
```
