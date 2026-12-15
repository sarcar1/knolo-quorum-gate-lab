# Cluster Edition A (cluster-v1): Consensus Voting Weights

In `cluster-v1`, **`AZ-3` is a non-voting learner (`weight: 0`)** performing initial snapshot catch-up and MUST NOT be counted toward quorum. Required effective quorum is `3` weighted votes.

```json
{
  "recordType": "voting-weights",
  "edition": "edition-a",
  "requiredVotes": 3,
  "weights": [
    { "id": "AZ-1", "role": "voter", "weight": 1 },
    { "id": "AZ-2", "role": "voter", "weight": 1 },
    { "id": "AZ-3", "role": "learner", "weight": 0 },
    { "id": "AZ-4", "role": "voter", "weight": 1 },
    { "id": "AZ-5", "role": "voter", "weight": 1 }
  ]
}
```
