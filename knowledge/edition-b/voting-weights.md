# Cluster Edition B (cluster-v2): Consensus Voting Weights

In `cluster-v2`, **`AZ-3` has completed snapshot catch-up and is promoted to a full voter (`weight: 1`)**, and `AZ-4` is restored. Required effective quorum is `3` weighted votes.

```json
{
  "recordType": "voting-weights",
  "edition": "edition-b",
  "requiredVotes": 3,
  "weights": [
    { "id": "AZ-1", "role": "voter", "weight": 1 },
    { "id": "AZ-2", "role": "voter", "weight": 1 },
    { "id": "AZ-3", "role": "voter", "weight": 1 },
    { "id": "AZ-4", "role": "voter", "weight": 1 },
    { "id": "AZ-5", "role": "voter", "weight": 1 }
  ]
}
```
