import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkKnowledgePublishV5, mountKnowledgeImageV5 } from "@knolo/core";
import {
  enumerateAllAvailabilityStates,
  evaluateGateFromRetrievedDocs,
  evaluateQuorum,
  extractJsonRecord,
  validateFaultDomainPolicy,
  validateStatusReport,
  validateVotingWeights,
} from "../src/solver.mjs";
import { runReplay } from "../scripts/replay.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function loadEdition(edition) {
  const dir = path.join(ROOT, "knowledge", edition);
  const [statusMd, weightsMd, domainsMd] = await Promise.all([
    readFile(path.join(dir, "status-report.md"), "utf8"),
    readFile(path.join(dir, "voting-weights.md"), "utf8"),
    readFile(path.join(dir, "fault-domain-policy.md"), "utf8"),
  ]);
  return {
    statusMd,
    weightsMd,
    domainsMd,
    records: {
      statusReport: extractJsonRecord(statusMd),
      votingWeights: extractJsonRecord(weightsMd),
      faultDomainPolicy: extractJsonRecord(domainsMd),
    },
  };
}

test("strict validators reject malformed records, duplicate ids, and non-zero learner weight", () => {
  assert.throws(
    () =>
      validateStatusReport({
        recordType: "status-report",
        edition: "edition-a",
        nodes: [
          { id: "AZ-1", status: "HEALTHY", drained: false },
          { id: "AZ-1", status: "DOWN", drained: false },
        ],
      }),
    /Duplicate node id/,
  );
  assert.throws(
    () =>
      validateStatusReport({
        recordType: "status-report",
        edition: "edition-a",
        nodes: [{ id: "AZ-1", status: "DEGRADED", drained: false }],
      }),
    /Invalid status/,
  );
  assert.throws(
    () =>
      validateVotingWeights({
        recordType: "voting-weights",
        edition: "edition-a",
        requiredVotes: 3,
        weights: [{ id: "AZ-3", role: "learner", weight: 1 }],
      }),
    /must have weight 0/,
  );
  assert.throws(
    () =>
      validateFaultDomainPolicy({
        recordType: "fault-domain-policy",
        edition: "edition-a",
        minFaultDomains: 0,
        maxVotesPerDomain: 2,
        domains: { "AZ-1": "west" },
      }),
    /positive safe integer/,
  );
});

test("Edition A snapshot triggers naive-majority split-brain trap (3/5 healthy -> BLOCK)", async () => {
  const edA = await loadEdition("edition-a");
  const result = evaluateQuorum(edA.records);
  assert.equal(result.naiveMajority, true);
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.naiveMajorityTrap, true);
  assert.equal(result.effectiveVotes, 2);
  assert.equal(result.activeFaultDomains, 1);
  assert.deepEqual(result.excludedHealthyLearners, ["AZ-3"]);
});

test("Edition B snapshot clears weighted quorum and fault-domain isolation (APPROVE)", async () => {
  const edB = await loadEdition("edition-b");
  const result = evaluateQuorum(edB.records);
  assert.equal(result.decision, "APPROVE");
  assert.equal(result.effectiveVotes, 4);
  assert.equal(result.activeFaultDomains, 3);
  assert.deepEqual(result.reasons, []);
});

test("maintenance drain overrides HEALTHY probe and blocks single-domain quorum", async () => {
  const edB = await loadEdition("edition-b");
  const drained = {
    ...edB.records,
    statusReport: {
      ...edB.records.statusReport,
      nodes: edB.records.statusReport.nodes.map((node) =>
        node.id === "AZ-3" || node.id === "AZ-4"
          ? { ...node, drained: true }
          : node,
      ),
    },
  };
  const result = evaluateQuorum(drained);
  assert.equal(result.naiveMajority, true);
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.effectiveVotes, 2);
  assert.equal(result.activeFaultDomains, 1);
  assert.deepEqual(result.excludedDrainedVoters, ["AZ-3", "AZ-4"]);
});

test("exhaustive 32-state oracle proves 6 naive-majority traps in Edition A and 0 in Edition B", async () => {
  const [edA, edB] = await Promise.all([
    loadEdition("edition-a"),
    loadEdition("edition-b"),
  ]);
  const statesA = enumerateAllAvailabilityStates(edA.records);
  const statesB = enumerateAllAvailabilityStates(edB.records);
  assert.equal(statesA.totalStates, 32);
  assert.equal(statesA.naiveMajorityCount, 16);
  assert.equal(statesA.naiveTrapCount, 6);
  assert.equal(statesA.approveCount, 10);
  assert.equal(statesB.totalStates, 32);
  assert.equal(statesB.naiveTrapCount, 0);
  assert.equal(statesB.approveCount, 16);
});

test("fail-closed evidence gate abstains whenever any required topology record is missing", async () => {
  const edA = await loadEdition("edition-a");
  const runbook = await readFile(
    path.join(ROOT, "knowledge", "shared", "05-receipt-vs-proof-gate.md"),
    "utf8",
  );
  assert.equal(
    evaluateGateFromRetrievedDocs([runbook]).reason,
    "MISSING_CLUSTER_RECORDS",
  );
  assert.equal(
    evaluateGateFromRetrievedDocs([edA.statusMd]).reason,
    "MISSING_VOTING_WEIGHTS",
  );
  assert.equal(
    evaluateGateFromRetrievedDocs([edA.statusMd, edA.weightsMd]).reason,
    "MISSING_FAULT_DOMAIN_POLICY",
  );
  assert.equal(
    evaluateGateFromRetrievedDocs([edA.statusMd, edA.weightsMd, edA.domainsMd])
      .decision,
    "BLOCK",
  );
});

test("conflicting records abstain in every order; identical copies do not", async () => {
  const read = (name) =>
    readFile(path.join(ROOT, "knowledge", "edition-b", `${name}.md`), "utf8");
  const [status, weights, domains] = await Promise.all(
    ["status-report", "voting-weights", "fault-domain-policy"].map(read),
  );
  const stale = status.replaceAll('"HEALTHY"', '"DOWN"');
  assert.notEqual(stale, status);
  const reason = "CONFLICTING_STATUS_REPORT_RECORDS";
  for (const docs of [
    [status, stale, weights, domains],
    [stale, status, weights, domains],
    [weights, `${stale}\n${status}`, domains],
    [status, stale],
  ]) {
    const gate = evaluateGateFromRetrievedDocs(docs);
    assert.equal(gate.decision, "ABSTAIN");
    assert.equal(gate.reason, reason);
  }
  const twice = evaluateGateFromRetrievedDocs([status, status, weights, domains]);
  assert.equal(twice.decision, "APPROVE");
});

test("abstains when a note holds part of a record that it cannot read", async () => {
  const { statusMd, weightsMd, domainsMd } = await loadEdition("edition-b");
  const newer = statusMd.replaceAll('"HEALTHY"', '"DOWN"');
  const from = newer.indexOf("```json");
  const nodes = newer.indexOf('"nodes"') + 60;
  const unreadable = {
    "no end": newer.slice(0, newer.lastIndexOf("```")),
    "first half": newer.slice(0, nodes),
    "second half": newer.slice(nodes),
    "last line": newer.slice(newer.lastIndexOf("```")),
    "opening only": newer.slice(0, from + 8),
    "other fence": newer.replaceAll("```", "~~~"),
    "capital letters": newer.replace("```json", "```JSON"),
    "no language": newer.replace("```json", "```"),
    indented: newer.replaceAll(/^/gm, "  "),
    quoted: newer.replaceAll(/^/gm, "> "),
    "in a list": newer.replace("```json", "- ```json").replace(/^```$/m, "  ```"),
    "broken JSON": newer.replace('"DOWN"', "DOWN"),
    "misspelled type": newer.replace("status-report\"", "status_report\""),
    "no type": newer.replace(/ *"recordType".*\n/, ""),
    "field twice": newer.replace('"status": "DOWN"', '"status": "DOWN", "status": "HEALTHY"'),
    "a list of records": newer.replace("{", "[{").replace(/\n}\n/, "\n}]\n"),
  };
  for (const [name, note] of Object.entries(unreadable)) {
    assert.notEqual(note, newer, name);
    for (const docs of [
      [statusMd, weightsMd, domainsMd, note],
      [note, statusMd, weightsMd, domainsMd],
      [`${statusMd}\n${note}`, weightsMd, domainsMd],
    ]) {
      const { decision, reason } = evaluateGateFromRetrievedDocs(docs);
      assert.deepEqual([decision, reason], ["ABSTAIN", "UNREADABLE_RECORD"], name);
    }
  }
  // Wherever the report is cut, neither part may let the older one decide.
  for (let cut = from + 8; cut < newer.lastIndexOf("```"); cut += 1) {
    for (const part of [newer.slice(0, cut), newer.slice(cut)]) {
      const { decision } = evaluateGateFromRetrievedDocs([statusMd, weightsMd, domainsMd, part]);
      assert.equal(decision, "ABSTAIN", `cut at ${cut}`);
    }
  }
  const other = 'Example:\n\n```json\n{ "region": "eu" }\n```\n\n```bash\nls\n```\n';
  const gate = evaluateGateFromRetrievedDocs([statusMd, weightsMd, domainsMd, other]);
  assert.equal(gate.decision, "APPROVE");
});

test("does not decide past a note that names a node in a form it can't read", async () => {
  const [statusMd, weightsMd, domainsMd] = await Promise.all(
    ["status-report", "voting-weights", "fault-domain-policy"].map((name) =>
      readFile(new URL(`../knowledge/edition-b/${name}.md`, import.meta.url), "utf8"),
    ),
  );
  const ids = ["AZ-1", "AZ-2", "AZ-3", "AZ-4", "AZ-5"];
  const yaml = `nodes:\n${ids.map((id) => `  - id: ${id}\n    status: DOWN`).join("\n")}`;
  const fenced = {
    yaml: `\`\`\`yaml\n${yaml}\n\`\`\``,
    json5: "```json5\n{ nodes: [{ id: 'AZ-1', status: 'DOWN' }] }\n```",
    toml: '```toml\n[[nodes]]\nid = "AZ-1"\nstatus = "DOWN"\n```',
    csv: "~~~csv\nid,status\nAZ-1,DOWN\n~~~",
  };
  const loose = {
    "bare yaml": yaml,
    table: `| Zone | Status |\n| --- | --- |\n${ids.map((id) => `| ${id} | DOWN |`).join("\n")}`,
    prose: "Every zone from AZ-1 to AZ-5 went down at 09:40.",
    "other spelling": "az 1 and az2 are down.",
    html: "<li>AZ&#8209;1 is down</li><li><b>AZ-2</b> is down</li>",
  };
  const notes = Object.entries({ ...fenced, ...loose }).map(([name, note]) => [
    name,
    [statusMd, weightsMd, domainsMd, note],
  ]);
  for (const [name, block] of Object.entries(fenced)) {
    notes.push([`${name} below a record`, [`${statusMd}\n${block}\n`, weightsMd, domainsMd]]);
  }
  for (const [name, docs] of notes) {
    for (const order of [docs, [...docs].reverse()]) {
      const { decision, reason } = evaluateGateFromRetrievedDocs(order);
      assert.deepEqual([decision, reason], ["ABSTAIN", "UNREAD_NOTE_NAMES_A_NODE"], name);
    }
  }
  // Notes about something else do not get in the way.
  for (const note of ["AZ-11 and XAZ-1 are down.", "The maze 1 test passed.", "```yaml\nregion: eu\n```"]) {
    const { decision } = evaluateGateFromRetrievedDocs([statusMd, weightsMd, domainsMd, note]);
    assert.equal(decision, "APPROVE", note);
  }
});

test("refuses a quorum that two separated groups could both reach", () => {
  const weights = (requiredVotes, voters) => ({
    recordType: "voting-weights",
    edition: "x",
    requiredVotes,
    weights: Array.from({ length: voters }, (_, i) => ({
      id: `AZ-${i + 1}`,
      role: "voter",
      weight: 1,
    })),
  });
  for (const [required, voters] of [[1, 5], [2, 5], [2, 4], [1, 2]]) {
    assert.throws(() => validateVotingWeights(weights(required, voters)), /not a majority/);
  }
  for (const [required, voters] of [[3, 5], [3, 4], [1, 1]]) {
    assert.ok(validateVotingWeights(weights(required, voters)));
  }
});

test("committed V5 images match pins.json, pass Apache-2.0 publish check with 0 findings, and leak no local paths", async () => {
  const pinsRaw = await readFile(path.join(ROOT, "proof", "pins.json"), "utf8");
  const outputRaw = await readFile(path.join(ROOT, "proof", "output.json"), "utf8");
  assert.doesNotMatch(pinsRaw, /[A-Za-z]:\\|\/Users\/|\/home\//);
  assert.doesNotMatch(outputRaw, /[A-Za-z]:\\|\/Users\/|\/home\//);

  const pins = JSON.parse(pinsRaw);
  for (const [, info] of Object.entries(pins.editions)) {
    const bytes = new Uint8Array(await readFile(path.join(ROOT, info.packPath)));
    const sha = createHash("sha256").update(bytes).digest("hex");
    assert.equal(sha, info.byteSha256);
    const report = checkKnowledgePublishV5(bytes, {
      license: "Apache-2.0",
      allowPrivate: false,
    });
    assert.equal(report.ok, true);
    assert.equal(report.findings.length, 0);
    assert.equal(report.stateRoot, info.stateRoot);
  }
});

test("live @knolo/mcp stdio replay, saved receipts, citations, and 3 tamper proofs all pass", async () => {
  const replay = await runReplay();
  assert.equal(replay.ok, true);
  assert.equal(replay.verifiedSaved.length, 4);
  assert.equal(replay.liveChecks.length, 4);
  assert.equal(replay.tamperProofs.length, 3);
  for (const proof of replay.tamperProofs) {
    assert.equal(proof.rejected, true);
    assert.notEqual(proof.exitCode, 0);
  }
});

test("the records on the page are the ones in the pinned images", async () => {
  for (const edition of ["edition-a", "edition-b"]) {
    const bytes = await readFile(path.join(ROOT, "packs", edition, "files.v5"));
    const texts = mountKnowledgeImageV5(new Uint8Array(bytes)).objects.map((object) =>
      new TextDecoder().decode(object.bytes),
    );
    const packed = texts.map(extractJsonRecord).filter(Boolean);
    const { records } = await loadEdition(edition);
    for (const record of Object.values(records)) {
      const same = packed.filter(({ recordType }) => recordType === record.recordType);
      assert.deepEqual(same, [record]);
    }
  }
});

test("equal records may list their fields in another order, but not other values", async () => {
  const { statusMd, weightsMd, domainsMd, records } = await loadEdition("edition-b");
  const fenced = (record) => `\`\`\`json\n${JSON.stringify(record)}\n\`\`\``;
  const reversed = Object.fromEntries(Object.entries(records.statusReport).reverse());
  const gate = (extra) => evaluateGateFromRetrievedDocs([statusMd, weightsMd, domainsMd, fenced(extra)]);
  assert.equal(gate(reversed).decision, "APPROVE");
  const nodes = records.statusReport.nodes;
  for (const other of [nodes.slice(1), [...nodes].reverse(), Object.assign({}, nodes)]) {
    assert.equal(gate({ ...reversed, nodes: other }).reason, "CONFLICTING_STATUS_REPORT_RECORDS");
  }
  assert.equal(gate({ ...reversed, note: null }).decision, "ABSTAIN");
});
