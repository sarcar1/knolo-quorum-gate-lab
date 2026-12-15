import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkKnowledgePublishV5 } from "@knolo/core";
import { evaluateGateFromRetrievedDocs } from "../src/solver.mjs";
import { McpStdioClient } from "./mcp-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const KNOLO_BOX_BIN = path.join(ROOT, "node_modules", "@knolo", "box", "bin", "knolo-box.mjs");
const KNOLO_CLI_BIN = path.join(ROOT, "node_modules", "@knolo", "cli", "bin", "knolo.mjs");
const KNOLO_MCP_BIN = path.join(ROOT, "node_modules", "@knolo", "mcp", "bin", "knolo-mcp.mjs");

function runNode(scriptPath, args) {
  return execFileSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function buildEdition(editionName, tempRoot) {
  const stageFiles = path.join(tempRoot, `stage-${editionName}`, "files");
  const boxOut = path.join(tempRoot, `box-${editionName}`);
  const exportOut = path.join(tempRoot, `export-${editionName}`);
  const destDir = path.join(ROOT, "packs", editionName);

  await mkdir(path.join(stageFiles, "shared"), { recursive: true });
  await mkdir(path.join(stageFiles, "cluster"), { recursive: true });
  await cp(path.join(ROOT, "knowledge", "shared"), path.join(stageFiles, "shared"), {
    recursive: true,
  });
  await cp(path.join(ROOT, "knowledge", editionName), path.join(stageFiles, "cluster"), {
    recursive: true,
  });

  const configPath = path.join(tempRoot, `box-${editionName}.json`);
  await writeFile(
    configPath,
    `${JSON.stringify(
      {
        agentId: "quorum-lab",
        agents: ["quorum-lab"],
        grokHome: path.join(tempRoot, `empty-grok-${editionName}`),
        output: boxOut,
        scopes: {
          files: { roots: [stageFiles] },
          skills: { roots: [] },
          memory: { roots: [] },
          transcripts: { roots: [] },
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  runNode(KNOLO_BOX_BIN, ["build", "--config", configPath, "--strict"]);
  runNode(KNOLO_BOX_BIN, [
    "export",
    "--config",
    configPath,
    "--out",
    exportOut,
    "--license",
    "Apache-2.0",
    "--scope",
    "files",
  ]);

  const imageBytes = new Uint8Array(await readFile(path.join(exportOut, "files.v5")));
  const sha256 = createHash("sha256").update(imageBytes).digest("hex");
  const publishCheck = checkKnowledgePublishV5(imageBytes, {
    license: "Apache-2.0",
    allowPrivate: false,
  });

  if (!publishCheck.ok || publishCheck.findings.length !== 0) {
    throw new Error(
      `Publish check failed for ${editionName}: ${JSON.stringify(publishCheck)}`,
    );
  }

  const policyJson = JSON.parse(await readFile(path.join(boxOut, "policy.json"), "utf8"));
  await mkdir(destDir, { recursive: true });
  await writeFile(path.join(destDir, "files.v5"), imageBytes);
  await writeFile(
    path.join(destDir, "policy.json"),
    `${JSON.stringify(policyJson, null, 2)}\n`,
    "utf8",
  );

  return {
    edition: editionName,
    packPath: `packs/${editionName}/files.v5`,
    policyPath: `packs/${editionName}/policy.json`,
    byteSha256: sha256,
    stateRoot: publishCheck.stateRoot,
    bytes: publishCheck.bytes,
    chunks: publishCheck.chunks,
    publishFindings: publishCheck.findings.length,
  };
}

async function runScenario({
  id,
  mountId,
  editionInfo,
  query,
  limit,
  redact,
  mcpClient,
  auditDir,
  proofDir,
}) {
  const searchRes = await mcpClient.callTool("knolo_search", {
    imageIds: [mountId],
    query,
    limit,
  });
  const receiptEntry = Array.isArray(searchRes.receipts)
    ? searchRes.receipts.find((r) => r.imageId === mountId)
    : null;
  const receiptId = receiptEntry?.receiptId ?? searchRes.hits?.[0]?.receiptId;
  if (!receiptId) {
    throw new Error(`No receiptId returned for scenario ${id}: ${JSON.stringify(searchRes)}`);
  }

  const hits = Array.isArray(searchRes.hits) ? searchRes.hits : [];
  const retrievedDocs = [];
  for (const hit of hits) {
    const chunk = await mcpClient.callTool("knolo_get", {
      imageId: mountId,
      objectId: hit.objectId,
      stateRoot: hit.stateRoot,
    });
    const text =
      typeof chunk?.text === "string"
        ? chunk.text
        : typeof chunk?.content === "string"
          ? chunk.content
          : typeof hit?.excerpt === "string"
            ? hit.excerpt
            : null;
    if (text !== null) {
      retrievedDocs.push(text);
    }
  }

  const gateDecision = evaluateGateFromRetrievedDocs(retrievedDocs);
  const absPackPath = path.join(ROOT, editionInfo.packPath);
  const absPolicyPath = path.join(ROOT, editionInfo.policyPath);
  const bundleFile = path.join(proofDir, `${id}.receipt.json`);
  const verifyFile = path.join(proofDir, `${id}.verify.json`);
  const citeFile = path.join(proofDir, `${id}.cite.json`);

  const exportArgs = [
    "receipt",
    "export",
    receiptId,
    "--audit-dir",
    auditDir,
    "--policy",
    absPolicyPath,
    "--out",
    bundleFile,
    "--principal",
    "box:reader",
  ];
  if (redact) exportArgs.push("--redact");
  runNode(KNOLO_CLI_BIN, exportArgs);

  const verifyRaw = runNode(KNOLO_CLI_BIN, [
    "receipt",
    "verify",
    bundleFile,
    "--pack",
    absPackPath,
  ]);
  const verifyJson = JSON.parse(verifyRaw);
  if (!verifyJson.ok) {
    throw new Error(`Receipt verification failed for ${id}: ${verifyRaw}`);
  }
  await writeFile(verifyFile, `${JSON.stringify(verifyJson, null, 2)}\n`, "utf8");

  runNode(KNOLO_CLI_BIN, [
    "receipt",
    "cite",
    bundleFile,
    "--pack",
    absPackPath,
    "--out",
    citeFile,
  ]);
  const citeJson = JSON.parse(await readFile(citeFile, "utf8"));

  return {
    id,
    edition: editionInfo.edition,
    mountId,
    query,
    limit,
    redactedCaller: redact,
    hitCount: hits.length,
    gateDecision,
    verify: verifyJson,
    cite: citeJson,
  };
}

const tempRoot = await mkdtemp(path.join(os.tmpdir(), "knolo-quorum-build-"));
try {
  const proofDir = path.join(ROOT, "proof");
  await mkdir(proofDir, { recursive: true });

  const edA = await buildEdition("edition-a", tempRoot);
  const edB = await buildEdition("edition-b", tempRoot);

  const pins = {
    version: 1,
    license: "Apache-2.0",
    editions: {
      "edition-a": edA,
      "edition-b": edB,
    },
  };
  await writeFile(
    path.join(proofDir, "pins.json"),
    `${JSON.stringify(pins, null, 2)}\n`,
    "utf8",
  );

  const auditDir = path.join(tempRoot, "audit");
  await mkdir(auditDir, { recursive: true });
  const mcpConfigPath = path.join(tempRoot, "knolo-mcp.json");
  await writeFile(
    mcpConfigPath,
    `${JSON.stringify(
      {
        agentId: "quorum-lab",
        auditDir,
        mounts: [
          {
            id: "edition-a",
            path: path.join(ROOT, edA.packPath),
            sha256: edA.byteSha256,
            stateRoot: edA.stateRoot,
            policyPath: path.join(ROOT, edA.policyPath),
            agents: ["quorum-lab"],
            principal: "box:reader",
          },
          {
            id: "edition-b",
            path: path.join(ROOT, edB.packPath),
            sha256: edB.byteSha256,
            stateRoot: edB.stateRoot,
            policyPath: path.join(ROOT, edB.policyPath),
            agents: ["quorum-lab"],
            principal: "box:reader",
          },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const client = new McpStdioClient(process.execPath, [
    KNOLO_MCP_BIN,
    "--config",
    mcpConfigPath,
  ]);
  try {
    await client.initialize();

    const scenarios = [
      await runScenario({
        id: "01-edition-a-shadowed-learner",
        mountId: "edition-a",
        editionInfo: edA,
        query: "edition-a cluster-v1 status-report voting-weights fault-domain-policy AZ-3 learner",
        limit: 8,
        redact: false,
        mcpClient: client,
        auditDir,
        proofDir,
      }),
      await runScenario({
        id: "02-edition-a-partial-abstain",
        mountId: "edition-a",
        editionInfo: edA,
        query: "Live Health Status Report Naive majority check availability-zone",
        limit: 1,
        redact: true,
        mcpClient: client,
        auditDir,
        proofDir,
      }),
      await runScenario({
        id: "03-edition-b-quorum-cleared",
        mountId: "edition-b",
        editionInfo: edB,
        query: "edition-b cluster-v2 status-report voting-weights fault-domain-policy AZ-3 promoted",
        limit: 8,
        redact: false,
        mcpClient: client,
        auditDir,
        proofDir,
      }),
      await runScenario({
        id: "04-shared-runbook-abstain",
        mountId: "edition-b",
        editionInfo: edB,
        query: "Runbook 05 Receipt Integrity vs Claim Proof knolo-verified-answer-v1",
        limit: 1,
        redact: true,
        mcpClient: client,
        auditDir,
        proofDir,
      }),
    ];

    const expected = [
      ["01-edition-a-shadowed-learner", "BLOCK"],
      ["02-edition-a-partial-abstain", "ABSTAIN"],
      ["03-edition-b-quorum-cleared", "APPROVE"],
      ["04-shared-runbook-abstain", "ABSTAIN"],
    ];
    for (let i = 0; i < expected.length; i += 1) {
      const [id, wantDecision] = expected[i];
      if (scenarios[i].gateDecision.decision !== wantDecision) {
        throw new Error(
          `Scenario ${id} expected gate=${wantDecision}, got ${JSON.stringify(
            scenarios[i].gateDecision,
          )}`,
        );
      }
    }

    await writeFile(
      path.join(proofDir, "output.json"),
      `${JSON.stringify({ pins, scenarios }, null, 2)}\n`,
      "utf8",
    );

    console.log(
      JSON.stringify(
        {
          ok: true,
          editions: {
            "edition-a": { byteSha256: edA.byteSha256, stateRoot: edA.stateRoot },
            "edition-b": { byteSha256: edB.byteSha256, stateRoot: edB.stateRoot },
          },
          scenarios: scenarios.map((s) => ({
            id: s.id,
            decision: s.gateDecision.decision,
            reason: s.gateDecision.reason ?? s.gateDecision.reasons,
            receiptId: s.verify.receiptId,
            bundleSha256: s.cite.bundleSha256,
            redactedCaller: s.verify.redactedCaller,
          })),
        },
        null,
        2,
      ),
    );
  } finally {
    await client.close();
  }
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
