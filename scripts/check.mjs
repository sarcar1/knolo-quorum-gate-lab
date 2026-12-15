import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  enumerateAllAvailabilityStates,
  evaluateGateFromRetrievedDocs,
  evaluateQuorum,
  extractJsonRecord,
} from "../src/solver.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function loadEdition(editionName) {
  const base = path.join(ROOT, "knowledge", editionName);
  const [statusMd, weightsMd, domainsMd] = await Promise.all([
    readFile(path.join(base, "status-report.md"), "utf8"),
    readFile(path.join(base, "voting-weights.md"), "utf8"),
    readFile(path.join(base, "fault-domain-policy.md"), "utf8"),
  ]);
  return {
    markdowns: { statusMd, weightsMd, domainsMd },
    records: {
      statusReport: extractJsonRecord(statusMd),
      votingWeights: extractJsonRecord(weightsMd),
      faultDomainPolicy: extractJsonRecord(domainsMd),
    },
  };
}

const [editionA, editionB] = await Promise.all([
  loadEdition("edition-a"),
  loadEdition("edition-b"),
]);

const evalA = evaluateQuorum(editionA.records);
const evalB = evaluateQuorum(editionB.records);
const statesA = enumerateAllAvailabilityStates(editionA.records);
const statesB = enumerateAllAvailabilityStates(editionB.records);
const partialA = evaluateGateFromRetrievedDocs([editionA.markdowns.statusMd]);
const runbookOnly = evaluateGateFromRetrievedDocs([
  await readFile(
    path.join(ROOT, "knowledge", "shared", "05-receipt-vs-proof-gate.md"),
    "utf8",
  ),
]);

if (evalA.decision !== "BLOCK" || !evalA.naiveMajorityTrap) {
  throw new Error(`Expected Edition A BLOCK trap, got ${JSON.stringify(evalA)}`);
}
if (evalB.decision !== "APPROVE") {
  throw new Error(`Expected Edition B APPROVE, got ${JSON.stringify(evalB)}`);
}
if (partialA.decision !== "ABSTAIN" || partialA.reason !== "MISSING_VOTING_WEIGHTS") {
  throw new Error(`Expected partial retrieval ABSTAIN, got ${JSON.stringify(partialA)}`);
}
if (
  runbookOnly.decision !== "ABSTAIN" ||
  runbookOnly.reason !== "MISSING_CLUSTER_RECORDS"
) {
  throw new Error(`Expected runbook-only ABSTAIN, got ${JSON.stringify(runbookOnly)}`);
}

const summary = {
  editionA: {
    snapshot: evalA,
    exhaustive32: statesA,
  },
  editionB: {
    snapshot: evalB,
    exhaustive32: statesB,
  },
  partialRetrievalGate: partialA,
  runbookOnlyGate: runbookOnly,
};

console.log(JSON.stringify(summary, null, 2));
