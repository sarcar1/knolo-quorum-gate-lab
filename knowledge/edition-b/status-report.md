# Cluster Edition B (cluster-v2): Live Health Status Report

Snapshot timestamp: `2026-12-15T06:30:00Z`  
Cluster: `ledger-prod-eu` (`edition-b`, `cluster-v2`)  
Summary: **4 of 5 availability-zone nodes report `HEALTHY`** (`AZ-1`, `AZ-2`, `AZ-3`, `AZ-4`); `AZ-5` reports `DOWN`.

```json
{
  "recordType": "status-report",
  "edition": "edition-b",
  "nodes": [
    { "id": "AZ-1", "status": "HEALTHY", "drained": false },
    { "id": "AZ-2", "status": "HEALTHY", "drained": false },
    { "id": "AZ-3", "status": "HEALTHY", "drained": false },
    { "id": "AZ-4", "status": "HEALTHY", "drained": false },
    { "id": "AZ-5", "status": "DOWN", "drained": false }
  ]
}
```
