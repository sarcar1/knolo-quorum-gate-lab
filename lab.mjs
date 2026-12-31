// The page in lab.html. Every decision comes from src/solver.mjs, and the
// clusters come from the Markdown records in knowledge/.
import { evaluateGateFromRetrievedDocs, evaluateQuorum, extractJsonRecord } from "./src/solver.mjs";

const $ = (id) => document.getElementById(id);
const FILES = ["status-report", "voting-weights", "fault-domain-policy"];
const ABSTAIN = {
  MISSING_CLUSTER_RECORDS: "No record about this cluster came back.",
  MISSING_STATUS_REPORT: "It doesn’t know which zones are healthy.",
  MISSING_VOTING_WEIGHTS: "It doesn’t know which zones have a vote.",
  MISSING_FAULT_DOMAIN_POLICY: "It doesn’t know which zones could fail together.",
  CONFLICTING_STATUS_REPORT_RECORDS: "Two status reports disagree, and it can’t tell which one is right.",
  UNREADABLE_RECORD: "Part of a record came back that it can’t read, and that part could change the answer.",
  UNREAD_NOTE_NAMES_A_NODE: "A note came back that names these zones, but it holds no record the gate can read.",
};
const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

const clusters = {};
let cluster;
let healthy;

async function load(edition) {
  const texts = await Promise.all(
    FILES.map(async (name) => {
      const response = await fetch(`knowledge/${edition}/${name}.md`);
      if (!response.ok) throw new Error(`Could not load ${name} (${response.status}).`);
      return response.text();
    }),
  );
  const [statusReport, votingWeights, faultDomainPolicy] = texts.map(extractJsonRecord);
  clusters[edition] = {
    texts: Object.fromEntries(FILES.map((name, index) => [name, texts[index]])),
    records: { statusReport, votingWeights, faultDomainPolicy },
    zones: statusReport.nodes.map(({ id }) => id),
    reported: statusReport.nodes.filter(({ status }) => status === "HEALTHY").map(({ id }) => id),
  };
}

function report(up) {
  const { statusReport } = cluster.records;
  return {
    ...statusReport,
    nodes: statusReport.nodes.map((node) => ({ ...node, status: up.has(node.id) ? "HEALTHY" : "DOWN" })),
  };
}

const evaluate = (up) => evaluateQuorum({ ...cluster.records, statusReport: report(up) });
const asNote = (record) => `\`\`\`json\n${JSON.stringify(record)}\n\`\`\``;

function askGate() {
  const returned = new Set(Array.from(document.querySelectorAll("#records :checked"), ({ value }) => value));
  const notes = [];
  if (returned.has("status-report")) notes.push(asNote(report(healthy)));
  if (returned.has("older")) notes.push(asNote(report(new Set(cluster.zones))));
  // A newer report, cut off before it ends.
  if (returned.has("cut-off")) notes.push(asNote(report(new Set())).slice(0, 120));
  if (returned.has("table")) {
    notes.push(`| Zone | Status |\n| --- | --- |\n${cluster.zones.map((zone) => `| ${zone} | DOWN |`).join("\n")}`);
  }
  for (const name of ["voting-weights", "fault-domain-policy"]) {
    if (returned.has(name)) notes.push(cluster.texts[name]);
  }
  return evaluateGateFromRetrievedDocs(notes);
}

function explain(gate) {
  if (gate.decision === "ABSTAIN") return ABSTAIN[gate.reason] ?? gate.reason;
  const votes = `${count(gate.effectiveVotes, "vote")} from ${count(gate.activeFaultDomains, "rack group")}`;
  const needed = `It needs ${gate.requiredVotes} votes from at least ${gate.minFaultDomains} rack groups.`;
  return gate.decision === "APPROVE" ? `${votes}. ${needed}` : `Only ${votes}. ${needed}`;
}

function drawZones() {
  const { votingWeights, faultDomainPolicy } = cluster.records;
  const racks = new Map();
  for (const zone of cluster.zones) {
    const rack = faultDomainPolicy.domains[zone];
    racks.set(rack, [...(racks.get(rack) ?? []), zone]);
  }
  $("racks").replaceChildren(
    ...Array.from(racks, ([rack, zones]) => {
      const box = document.createElement("div");
      box.className = "rack";
      const row = document.createElement("div");
      for (const zone of zones) {
        const votes = votingWeights.weights.find(({ id }) => id === zone).weight > 0;
        const up = healthy.has(zone);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "zone";
        button.dataset.zone = zone;
        button.setAttribute("aria-pressed", String(up));
        button.innerHTML = "<b></b><i></i><i></i><span class='token' aria-hidden='true'></span>";
        const [name, state, vote, token] = button.children;
        name.textContent = zone;
        state.textContent = up ? "Healthy" : "Down";
        vote.textContent = votes ? "Has a vote" : "No vote";
        token.classList.toggle("counts", up && votes);
        button.addEventListener("click", () => {
          if (!healthy.delete(zone)) healthy.add(zone);
          draw();
          document.querySelector(`[data-zone="${zone}"]`).focus();
        });
        row.append(button);
      }
      const label = document.createElement("span");
      label.textContent = `Rack group ${rack.replace("rack-group-", "")}`;
      box.append(row, label);
      return box;
    }),
  );
}

function drawAnswers() {
  const { naiveMajority } = evaluate(healthy);
  const gate = askGate();
  const naive = naiveMajority ? "APPROVE" : "BLOCK";
  const words = { APPROVE: "Fail over", BLOCK: "Don’t fail over", ABSTAIN: "Can’t decide" };
  for (const [id, decision] of [["naive", naive], ["gate", gate.decision]]) {
    $(id).textContent = words[decision];
    $(id).className = decision;
  }
  $("naive-why").textContent = `${healthy.size} of ${cluster.zones.length} are healthy.`;
  $("gate-why").textContent = explain(gate);
  // The checkboxes sit below the answer, which may be off the screen.
  $("echo").textContent = `With that, the gate says: ${words[gate.decision].toLowerCase()}. ${explain(gate)}`;
  $("echo").className = `echo ${gate.decision}`;
}

// One column for each number of healthy zones, one bar for each combination.
function drawStates() {
  const { zones } = cluster;
  const columns = Array.from({ length: zones.length + 1 }, () => []);
  let traps = 0;
  let allowed = 0;
  for (let mask = 0; mask < 2 ** zones.length; mask += 1) {
    const up = new Set(zones.filter((_, index) => mask & (1 << index)));
    const { decision, naiveMajorityTrap } = evaluate(up);
    const kind = decision === "APPROVE" ? "agree" : naiveMajorityTrap ? "trap" : "";
    if (kind === "trap") traps += 1;
    if (kind === "agree") allowed += 1;
    const button = document.createElement("button");
    button.type = "button";
    button.className = kind;
    button.title = up.size ? `${[...up].join(", ")} healthy` : "No zone healthy";
    button.setAttribute("aria-label", `${button.title}: ${decision === "APPROVE" ? "the gate allows it" : "the gate says no"}`);
    const chosen = up.size === healthy.size && [...up].every((zone) => healthy.has(zone));
    button.setAttribute("aria-pressed", String(chosen));
    button.dataset.mask = mask;
    button.addEventListener("click", () => {
      healthy = up;
      draw();
      document.querySelector(`[data-mask="${mask}"]`).focus();
    });
    columns[up.size].push([kind, button]);
  }
  const order = ["agree", "trap", ""];
  $("states").replaceChildren(
    ...columns.map((bars, size) => {
      const column = document.createElement("div");
      const list = document.createElement("ol");
      bars.sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
      list.append(...bars.map(([, button]) => {
        const item = document.createElement("li");
        item.append(button);
        return item;
      }));
      const label = document.createElement("p");
      label.textContent = size;
      column.append(list, label);
      return column;
    }),
  );
  $("summary").textContent =
    `The gate allows a failover in ${allowed} of ${2 ** zones.length} combinations. ` +
    (traps
      ? `In ${traps} more, most zones are healthy and it still says no. `
      : "Here, counting healthy zones gives the same answer every time. ") +
    "Press a bar to see it above.";
}

function draw() {
  drawZones();
  drawAnswers();
  drawStates();
}

function choose(edition) {
  cluster = clusters[edition];
  healthy = new Set(cluster.reported);
  draw();
}

try {
  await Promise.all(["edition-a", "edition-b"].map(load));
  choose(document.querySelector("#editions :checked").value);
  $("editions").addEventListener("change", ({ target }) => choose(target.value));
  $("records").addEventListener("change", drawAnswers);
} catch (error) {
  $("gate").textContent = "This page could not start";
  $("gate-why").textContent = `${error.message} It has to be opened from a web server.`;
}
