import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkKnowledgePublishV5 } from "@knolo/core";
import { evaluateGateFromRetrievedDocs } from "../src/solver.mjs";
import { McpStdioClient } from "./mcp-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const KNOLO_CLI_BIN = path.join(ROOT, "node_modules", "@knolo", "cli", "bin", "knolo.mjs");
const KNOLO_MCP_BIN = path.join(ROOT, "node_modules", "@knolo", "mcp", "bin", "knolo-mcp.mjs");

function runNode(scriptPath, args) {
  return execFileSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function expectCliFailure(args, label) {
  try {
    runNode(KNOLO_CLI_BIN, args);
  } catch (err) {
    return {
      label,
      rejected: true,
      exitCode: err.status ?? 1,
      stderr: String(err.stderr || err.message).trim().slice(0, 240),
    };
  }
  throw new Error(`Expected ${label} to fail closed, but CLI exited 0`);
}

export async function runReplay() {
  const proofDir = path.join(ROOT, "proof");
  const pins = JSON.parse(await readFile(path.join(proofDir, "pins.json"), "utf8"));
  const output = JSON.parse(await readFile(path.join(proofDir, "output.json"), "utf8"));

  // 1. Verify committed V5 images match pins.json and pass zero-finding publish check.
  for (const [editionName, info] of Object.entries(pins.editions)) {
    const absPack = path.join(ROOT, info.packPath);
    const bytes = new Uint8Array(await readFile(absPack));
    const actualSha = createHash("sha256").update(bytes).digest("hex");
    if (actualSha !== info.byteSha256) {
      throw new Error(`SHA mismatch on ${editionName}: ${actualSha} !== ${info.byteSha256}`);
    }
    const publish = checkKnowledgePublishV5(bytes, {
      license: "Apache-2.0",
      allowPrivate: false,
    });
    if (!publish.ok || publish.findings.length !== 0 || publish.stateRoot !== info.stateRoot) {
      throw new Error(`Publish/stateRoot check failed on ${editionName}`);
    }
  }

  // 2. Verify all 4 committed receipt bundles and citations against local V5 images.
  const verifiedSaved = [];
  for (const scenario of output.scenarios) {
    const absPack = path.join(ROOT, pins.editions[scenario.edition].packPath);
    const bundlePath = path.join(proofDir, `${scenario.id}.receipt.json`);
    const verifyOut = JSON.parse(
      runNode(KNOLO_CLI_BIN, ["receipt", "verify", bundlePath, "--pack", absPack]),
    );
    if (!verifyOut.ok) {
      throw new Error(`Saved bundle verify failed for ${scenario.id}`);
    }
    const citeOut = JSON.parse(
      runNode(KNOLO_CLI_BIN, ["receipt", "cite", bundlePath, "--pack", absPack]),
    );
    if (
      citeOut.version !== "knolo-verified-answer-v1" ||
      citeOut.bundleSha256 !== scenario.cite.bundleSha256 ||
      citeOut.pack.byteSha256 !== pins.editions[scenario.edition].byteSha256 ||
      citeOut.pack.stateRoot !== pins.editions[scenario.edition].stateRoot
    ) {
      throw new Error(`Saved citation mismatch for ${scenario.id}`);
    }
    verifiedSaved.push({ id: scenario.id, ok: true, bundleSha256: citeOut.bundleSha256 });
  }

  // 3. Live @knolo/mcp stdio replay + fresh receipt export/verify + tamper proofs.
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "knolo-quorum-replay-"));
  try {
    const auditDir = path.join(tempDir, "audit");
    await mkdir(auditDir, { recursive: true });
    const edA = pins.editions["edition-a"];
    const edB = pins.editions["edition-b"];
    const mcpConfigPath = path.join(tempDir, "knolo-mcp.json");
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
    const liveChecks = [];
    try {
      await client.initialize();
      const status = await client.callTool("knolo_status", {});
      const statusMounts = Array.isArray(status?.mounts)
        ? status.mounts
        : Array.isArray(status?.images)
          ? status.images
          : [];
      if (statusMounts.length !== 2) {
        throw new Error(`Unexpected knolo_status output: ${JSON.stringify(status)}`);
      }
      const verifyMcp = await client.callTool("knolo_verify", {});
      if (!Array.isArray(verifyMcp?.results) || verifyMcp.results.length !== 2) {
        throw new Error(`Unexpected knolo_verify output: ${JSON.stringify(verifyMcp)}`);
      }

      for (const scenario of output.scenarios) {
        const searchRes = await client.callTool("knolo_search", {
          imageIds: [scenario.mountId],
          query: scenario.query,
          limit: scenario.limit,
        });
        const receiptEntry = Array.isArray(searchRes.receipts)
          ? searchRes.receipts.find((r) => r.imageId === scenario.mountId)
          : null;
        const freshReceiptId =
          receiptEntry?.receiptId ?? searchRes.hits?.[0]?.receiptId;
        if (!freshReceiptId) {
          throw new Error(`No fresh receiptId for ${scenario.id}`);
        }
        const docs = [];
        for (const hit of searchRes.hits ?? []) {
          const chunk = await client.callTool("knolo_get", {
            imageId: scenario.mountId,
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
          if (text !== null) docs.push(text);
        }
        const gate = evaluateGateFromRetrievedDocs(docs);
        if (gate.decision !== scenario.gateDecision.decision) {
          throw new Error(
            `Live replay decision drift on ${scenario.id}: got ${gate.decision}, expected ${scenario.gateDecision.decision}`,
          );
        }

        const freshBundle = path.join(tempDir, `${scenario.id}.fresh.receipt.json`);
        const exportArgs = [
          "receipt",
          "export",
          freshReceiptId,
          "--audit-dir",
          auditDir,
          "--policy",
          path.join(ROOT, pins.editions[scenario.edition].policyPath),
          "--out",
          freshBundle,
          "--principal",
          "box:reader",
        ];
        if (scenario.redactedCaller) exportArgs.push("--redact");
        runNode(KNOLO_CLI_BIN, exportArgs);

        const freshVerify = JSON.parse(
          runNode(KNOLO_CLI_BIN, [
            "receipt",
            "verify",
            freshBundle,
            "--pack",
            path.join(ROOT, pins.editions[scenario.edition].packPath),
          ]),
        );
        if (!freshVerify.ok) {
          throw new Error(`Fresh receipt verify failed for ${scenario.id}`);
        }
        liveChecks.push({
          id: scenario.id,
          decision: gate.decision,
          freshReceiptId: freshVerify.receiptId,
          verified: true,
        });
      }
    } finally {
      await client.close();
    }

    // 4. Fail-closed tamper & pin-swap proofs.
    const bundle1Path = path.join(proofDir, "01-edition-a-shadowed-learner.receipt.json");
    const absPackA = path.join(ROOT, edA.packPath);
    const absPackB = path.join(ROOT, edB.packPath);

    // 4a. Damaged image (1 flipped byte).
    const damagedPackPath = path.join(tempDir, "damaged.v5");
    const damagedBytes = new Uint8Array(await readFile(absPackA));
    damagedBytes[damagedBytes.length - 1] ^= 0x01;
    await writeFile(damagedPackPath, damagedBytes);
    const tamperImage = expectCliFailure(
      ["receipt", "verify", bundle1Path, "--pack", damagedPackPath],
      "damaged-v5-image",
    );

    // 4b. Modified query inside receipt bundle.
    const tamperedBundlePath = path.join(tempDir, "tampered-query.receipt.json");
    const bundleObj = JSON.parse(await readFile(bundle1Path, "utf8"));
    if (typeof bundleObj?.receipt?.query !== "string") {
      throw new Error("Expected string receipt.query in bundle");
    }
    bundleObj.receipt.query = `${bundleObj.receipt.query} tampered`;
    await writeFile(tamperedBundlePath, `${JSON.stringify(bundleObj, null, 2)}\n`, "utf8");
    const tamperQuery = expectCliFailure(
      ["receipt", "verify", tamperedBundlePath, "--pack", absPackA],
      "tampered-query-bundle",
    );

    // 4c. Cross-edition pin swap (Edition A receipt against Edition B image).
    const crossEditionSwap = expectCliFailure(
      ["receipt", "verify", bundle1Path, "--pack", absPackB],
      "cross-edition-pin-swap",
    );

    return {
      ok: true,
      verifiedSaved,
      liveChecks,
      tamperProofs: [tamperImage, tamperQuery, crossEditionSwap],
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runReplay();
  console.log(JSON.stringify(result, null, 2));
}
