/**
 * Exact weighted failover quorum oracle and fail-closed evidence gate.
 * Pure, deterministic ES module with strict input validation. lab.html runs it too.
 */

const RECORD_TYPES = ["status-report", "voting-weights", "fault-domain-policy"];
const JSON_BLOCK = /```json\s*\r?\n([\s\S]*?)\r?\n```/g;
// Field names that only the records use. Seen outside a readable record, they
// mean that part of a record is there, for example because it was cut off.
const RECORD_FIELD =
  /"(?:recordType|nodes|drained|weights|weight|requiredVotes|domains|minFaultDomains|maxVotesPerDomain)"\s*:/i;
const OTHER_BLOCK = /^[ \t>]*(```|~~~)[\s\S]*?^[ \t>]*\1/gm;
const VALID_STATUSES = new Set(["HEALTHY", "DOWN"]);
const VALID_ROLES = new Set(["voter", "learner"]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Compares two parsed JSON values. The order of the fields does not matter. */
function sameJson(a, b) {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return a === b;
  }
  const keys = Object.keys(a);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    keys.length === Object.keys(b).length &&
    keys.every((key) => hasOwn(b, key) && sameJson(a[key], b[key]))
  );
}

/**
 * Extract the first ```json ... ``` fenced record from a markdown document.
 * Returns null if the document has no JSON record (e.g. prose operational runbook).
 */
export function extractJsonRecord(markdown) {
  if (typeof markdown !== "string") {
    throw new TypeError("markdown must be a string");
  }
  return extractJsonRecords(markdown)[0] ?? null;
}

/** Extract every ```json ... ``` fenced record from a markdown document. */
export function extractJsonRecords(markdown) {
  if (typeof markdown !== "string") {
    throw new TypeError("markdown must be a string");
  }
  const blocks = markdown.matchAll(JSON_BLOCK);
  return Array.from(blocks, ([, body]) => {
    const parsed = JSON.parse(body);
    if (!isPlainObject(parsed)) {
      throw new Error("Embedded JSON record must be a plain object");
    }
    return parsed;
  });
}

const countFields = (value) =>
  value === null || typeof value !== "object"
    ? 0
    : Object.values(value).reduce(
        (total, inner) => total + countFields(inner),
        Array.isArray(value) ? 0 : Object.keys(value).length,
      );

/**
 * The cluster records in one retrieved note, or null if any part of the note
 * looks like a record but can't be read as one. Skipping that part could leave
 * an outdated record as the only one.
 */
function readRecords(markdown) {
  const rest = markdown.replace(JSON_BLOCK, "");
  const fences = rest.match(/^[ \t>]*(?:```|~~~)/gm) ?? [];
  if (RECORD_FIELD.test(rest) || fences.length % 2) return null;
  const records = [];
  for (const [, body] of markdown.matchAll(JSON_BLOCK)) {
    let record;
    try {
      record = JSON.parse(body);
    } catch {
      return null;
    }
    if (RECORD_TYPES.includes(record?.recordType)) {
      // JSON.parse keeps the last of two equal fields. A reader may see the first.
      const written = body.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? [];
      if (written.length !== countFields(record)) return null;
      records.push(record);
    } else if (RECORD_FIELD.test(body)) {
      return null;
    }
  }
  return records;
}

/**
 * The parts of a retrieved note that hold no readable record, although the
 * reader may expect one there: the whole note, or its other code blocks.
 */
function unreadParts(markdown, records) {
  if (!records.length) return [markdown];
  return markdown.replace(JSON_BLOCK, "").match(OTHER_BLOCK) ?? [];
}

/** Matches a node id in text, also when it is written as "az 1" or "AZ1". */
function mentions(id) {
  const parts = id.match(/[\p{L}\p{N}]+/gu) ?? [];
  const joined = parts.join("[^\\p{L}\\p{N}]{0,3}");
  return new RegExp(`(?<![\\p{L}\\p{N}])${joined}(?![\\p{L}\\p{N}])`, "iu");
}

export function validateStatusReport(record) {
  if (!isPlainObject(record) || record.recordType !== "status-report") {
    throw new Error("Invalid status-report recordType");
  }
  if (typeof record.edition !== "string" || !record.edition.trim()) {
    throw new Error("status-report requires non-empty edition");
  }
  if (!Array.isArray(record.nodes) || record.nodes.length === 0) {
    throw new Error("status-report requires non-empty nodes array");
  }
  const seen = new Set();
  for (const node of record.nodes) {
    if (!isPlainObject(node)) throw new Error("Node entry must be an object");
    if (typeof node.id !== "string" || !node.id.trim()) {
      throw new Error("Node id must be a non-empty string");
    }
    if (seen.has(node.id)) {
      throw new Error(`Duplicate node id in status-report: ${node.id}`);
    }
    seen.add(node.id);
    if (!VALID_STATUSES.has(node.status)) {
      throw new Error(`Invalid status for ${node.id}: ${String(node.status)}`);
    }
    if (typeof node.drained !== "boolean") {
      throw new Error(`Invalid drained flag for ${node.id}`);
    }
  }
  return record;
}

export function validateVotingWeights(record) {
  if (!isPlainObject(record) || record.recordType !== "voting-weights") {
    throw new Error("Invalid voting-weights recordType");
  }
  if (typeof record.edition !== "string" || !record.edition.trim()) {
    throw new Error("voting-weights requires non-empty edition");
  }
  if (!Number.isSafeInteger(record.requiredVotes) || record.requiredVotes <= 0) {
    throw new Error("requiredVotes must be a positive safe integer");
  }
  if (!Array.isArray(record.weights) || record.weights.length === 0) {
    throw new Error("voting-weights requires non-empty weights array");
  }
  const seen = new Set();
  for (const entry of record.weights) {
    if (!isPlainObject(entry)) throw new Error("Weight entry must be an object");
    if (typeof entry.id !== "string" || !entry.id.trim()) {
      throw new Error("Weight entry id must be a non-empty string");
    }
    if (seen.has(entry.id)) {
      throw new Error(`Duplicate node id in voting-weights: ${entry.id}`);
    }
    seen.add(entry.id);
    if (!VALID_ROLES.has(entry.role)) {
      throw new Error(`Invalid role for ${entry.id}: ${String(entry.role)}`);
    }
    if (!Number.isSafeInteger(entry.weight) || entry.weight < 0) {
      throw new Error(`Invalid weight for ${entry.id}: ${String(entry.weight)}`);
    }
    if (entry.role === "learner" && entry.weight !== 0) {
      throw new Error(`Learner ${entry.id} must have weight 0`);
    }
    if (entry.role === "voter" && entry.weight <= 0) {
      throw new Error(`Voter ${entry.id} must have weight > 0`);
    }
  }
  // With half of the votes or fewer, two separated groups could both win.
  const total = record.weights.reduce((sum, { weight }) => sum + weight, 0);
  if (record.requiredVotes * 2 <= total) {
    throw new Error(
      `requiredVotes ${record.requiredVotes} is not a majority of ${total} votes`,
    );
  }
  return record;
}

export function validateFaultDomainPolicy(record) {
  if (!isPlainObject(record) || record.recordType !== "fault-domain-policy") {
    throw new Error("Invalid fault-domain-policy recordType");
  }
  if (typeof record.edition !== "string" || !record.edition.trim()) {
    throw new Error("fault-domain-policy requires non-empty edition");
  }
  if (!Number.isSafeInteger(record.minFaultDomains) || record.minFaultDomains <= 0) {
    throw new Error("minFaultDomains must be a positive safe integer");
  }
  if (!Number.isSafeInteger(record.maxVotesPerDomain) || record.maxVotesPerDomain <= 0) {
    throw new Error("maxVotesPerDomain must be a positive safe integer");
  }
  if (!isPlainObject(record.domains) || Object.keys(record.domains).length === 0) {
    throw new Error("fault-domain-policy requires non-empty domains map");
  }
  for (const [id, domain] of Object.entries(record.domains)) {
    if (typeof domain !== "string" || !domain.trim()) {
      throw new Error(`Invalid fault domain for ${id}`);
    }
  }
  return record;
}

/**
 * Evaluate exact failover quorum from all three validated records.
 */
export function evaluateQuorum({ statusReport, votingWeights, faultDomainPolicy }) {
  validateStatusReport(statusReport);
  validateVotingWeights(votingWeights);
  validateFaultDomainPolicy(faultDomainPolicy);

  if (
    statusReport.edition !== votingWeights.edition ||
    statusReport.edition !== faultDomainPolicy.edition
  ) {
    throw new Error(
      `Edition mismatch: status=${statusReport.edition}, weights=${votingWeights.edition}, domains=${faultDomainPolicy.edition}`,
    );
  }

  const weightById = new Map(votingWeights.weights.map((w) => [w.id, w]));
  for (const node of statusReport.nodes) {
    if (!weightById.has(node.id)) {
      throw new Error(`Missing voting weight for node ${node.id}`);
    }
    if (!hasOwn(faultDomainPolicy.domains, node.id)) {
      throw new Error(`Missing fault domain for node ${node.id}`);
    }
  }

  const totalNodes = statusReport.nodes.length;
  let healthyNodeCount = 0;
  let totalVotingWeight = 0;
  let rawHealthyVotingWeight = 0;
  const rawVotesByDomain = new Map();
  const excludedHealthyLearners = [];
  const excludedDrainedVoters = [];

  for (const node of statusReport.nodes) {
    const w = weightById.get(node.id);
    totalVotingWeight += w.weight;
    const isHealthy = node.status === "HEALTHY";
    if (isHealthy) healthyNodeCount += 1;

    if (!isHealthy) continue;
    if (w.role === "learner" || w.weight === 0) {
      excludedHealthyLearners.push(node.id);
      continue;
    }
    if (node.drained) {
      excludedDrainedVoters.push(node.id);
      continue;
    }
    rawHealthyVotingWeight += w.weight;
    const domain = faultDomainPolicy.domains[node.id];
    rawVotesByDomain.set(domain, (rawVotesByDomain.get(domain) ?? 0) + w.weight);
  }

  let effectiveVotes = 0;
  const effectiveVotesByDomain = {};
  for (const [domain, votes] of [...rawVotesByDomain.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  )) {
    const capped = Math.min(votes, faultDomainPolicy.maxVotesPerDomain);
    effectiveVotesByDomain[domain] = capped;
    effectiveVotes += capped;
  }

  const activeFaultDomains = Object.keys(effectiveVotesByDomain).length;
  const naiveMajority = healthyNodeCount > totalNodes / 2;
  const reasons = [];

  if (effectiveVotes < votingWeights.requiredVotes) {
    reasons.push(
      `EFFECTIVE_VOTES_BELOW_QUORUM (${effectiveVotes} < ${votingWeights.requiredVotes})`,
    );
  }
  if (activeFaultDomains < faultDomainPolicy.minFaultDomains) {
    reasons.push(
      `INSUFFICIENT_FAULT_DOMAINS (${activeFaultDomains} < ${faultDomainPolicy.minFaultDomains})`,
    );
  }

  const decision = reasons.length === 0 ? "APPROVE" : "BLOCK";

  return {
    edition: statusReport.edition,
    decision,
    naiveMajority,
    naiveMajorityTrap: naiveMajority && decision === "BLOCK",
    totalNodes,
    healthyNodeCount,
    totalVotingWeight,
    rawHealthyVotingWeight,
    effectiveVotes,
    requiredVotes: votingWeights.requiredVotes,
    activeFaultDomains,
    minFaultDomains: faultDomainPolicy.minFaultDomains,
    maxVotesPerDomain: faultDomainPolicy.maxVotesPerDomain,
    effectiveVotesByDomain,
    excludedHealthyLearners,
    excludedDrainedVoters,
    reasons,
  };
}

/**
 * Exhaustively enumerate all 2^N HEALTHY/DOWN availability masks for a cluster topology.
 */
export function enumerateAllAvailabilityStates({
  statusReport,
  votingWeights,
  faultDomainPolicy,
}) {
  validateStatusReport(statusReport);
  validateVotingWeights(votingWeights);
  validateFaultDomainPolicy(faultDomainPolicy);

  const n = statusReport.nodes.length;
  const totalStates = 1 << n;
  let approveCount = 0;
  let blockCount = 0;
  let naiveMajorityCount = 0;
  let naiveTrapCount = 0;
  const trapWitnesses = [];

  for (let mask = 0; mask < totalStates; mask += 1) {
    const syntheticNodes = statusReport.nodes.map((node, idx) => ({
      id: node.id,
      status: (mask & (1 << idx)) !== 0 ? "HEALTHY" : "DOWN",
      drained: false,
    }));
    const result = evaluateQuorum({
      statusReport: { ...statusReport, nodes: syntheticNodes },
      votingWeights,
      faultDomainPolicy,
    });
    if (result.decision === "APPROVE") approveCount += 1;
    else blockCount += 1;
    if (result.naiveMajority) naiveMajorityCount += 1;
    if (result.naiveMajorityTrap) {
      naiveTrapCount += 1;
      trapWitnesses.push(
        syntheticNodes.filter((x) => x.status === "HEALTHY").map((x) => x.id),
      );
    }
  }

  return {
    edition: statusReport.edition,
    totalStates,
    approveCount,
    blockCount,
    naiveMajorityCount,
    naiveTrapCount,
    trapWitnesses,
  };
}

/**
 * Fail-closed decision gate operating strictly on MCP-retrieved markdown documents.
 * Never peeks at unretrieved files on disk.
 */
export function evaluateGateFromRetrievedDocs(markdownDocs) {
  if (!Array.isArray(markdownDocs) || !markdownDocs.every((doc) => typeof doc === "string")) {
    throw new TypeError("markdownDocs must be an array of strings");
  }

  const notes = markdownDocs.map(readRecords);
  if (notes.includes(null)) {
    return { decision: "ABSTAIN", reason: "UNREADABLE_RECORD", retrievedRecords: [] };
  }

  // The same record may be retrieved twice. Two different ones of a kind are a
  // conflict, and no order of the search results may settle it.
  const found = new Map();
  for (const record of notes.flat()) {
    const type = record.recordType;
    if (found.has(type) && !sameJson(found.get(type), record)) {
      return {
        decision: "ABSTAIN",
        reason: `CONFLICTING_${type.toUpperCase().replaceAll("-", "_")}_RECORDS`,
        retrievedRecords: [type],
      };
    }
    found.set(type, record);
  }
  const [statusReport, votingWeights, faultDomainPolicy] = RECORD_TYPES.map(
    (type) => found.get(type) ?? null,
  );

  if (!statusReport && !votingWeights && !faultDomainPolicy) {
    return {
      decision: "ABSTAIN",
      reason: "MISSING_CLUSTER_RECORDS",
      retrievedRecords: [],
    };
  }
  if (!statusReport) {
    return {
      decision: "ABSTAIN",
      reason: "MISSING_STATUS_REPORT",
      retrievedRecords: [
        votingWeights ? "voting-weights" : null,
        faultDomainPolicy ? "fault-domain-policy" : null,
      ].filter(Boolean),
    };
  }
  if (!votingWeights) {
    return {
      decision: "ABSTAIN",
      reason: "MISSING_VOTING_WEIGHTS",
      retrievedRecords: [
        "status-report",
        faultDomainPolicy ? "fault-domain-policy" : null,
      ].filter(Boolean),
    };
  }
  if (!faultDomainPolicy) {
    return {
      decision: "ABSTAIN",
      reason: "MISSING_FAULT_DOMAIN_POLICY",
      retrievedRecords: ["status-report", "voting-weights"],
    };
  }

  const evaluation = evaluateQuorum({
    statusReport,
    votingWeights,
    faultDomainPolicy,
  });

  // A note may name one of these nodes and hold no record the gate can read: a
  // table, YAML, or plain text. It could be newer than the records, so stop.
  const unread = markdownDocs.flatMap((doc, index) => unreadParts(doc, notes[index]));
  const names = votingWeights.weights.map(({ id }) => mentions(id));
  if (unread.some((text) => names.some((name) => name.test(text)))) {
    return {
      decision: "ABSTAIN",
      reason: "UNREAD_NOTE_NAMES_A_NODE",
      retrievedRecords: [...RECORD_TYPES],
    };
  }

  return {
    ...evaluation,
    retrievedRecords: [...RECORD_TYPES],
  };
}
