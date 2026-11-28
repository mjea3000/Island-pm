// Headless balance check: plays whole terms with simple strategies and prints the outcome.
// Run with: npm test
import * as fs from "fs";
import * as path from "path";
import { Game } from "./engine";
import { GameData, PolicyId } from "./types";

const dir = path.join(__dirname, "..", "data");
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f + ".json"), "utf8"));
const data: GameData = {
  island: load("island"), factors: load("factors"), policies: load("policies"), scenarios: load("scenarios"),
  events: load("events"), headlines: load("headlines"), rules: load("rules"),
};

type Strategy = { name: string; pledges: Record<string, number>; policies: Partial<Record<PolicyId, number>> };
const strategies: Strategy[] = [
  { name: "do nothing, default pledges", pledges: {}, policies: {} },
  { name: "invest (tax up a bit)", pledges: {}, policies: { tax: 17, marketing: 7, infraSpend: 16, servicesSpend: 30, protection: 60 } },
  { name: "over-promise, do nothing", pledges: { visitors: 13, unemployment: 3, debtPct: 30, infrastructure: 75, services: 75 }, policies: {} },
  { name: "tax cut spree", pledges: {}, policies: { tax: 8, importDuty: 5, servicesSpend: 35, infraSpend: 20 } },
];

let failed = false;
for (const st of strategies) {
  const outcomes: Record<string, number> = {};
  let approvalSum = 0;
  const runs = 40;
  for (let seed = 1; seed <= runs; seed++) {
    const g = new Game(data, "steady-ship", { msPerMonth: 1000, termMonths: 60, relaxed: false, seed }, "Test Party", "Test PM");
    g.startTerm(st.pledges as any);
    for (const [k, v] of Object.entries(st.policies)) g.setPolicy(k as PolicyId, v!);
    let guard = 0;
    while (g.phase === "running" && guard++ < 200) {
      if (g.pending) g.choose(g.pending.defaultChoice);
      g.advance(1);
    }
    const key = g.lost ? g.lost.reason : "won";
    outcomes[key] = (outcomes[key] ?? 0) + 1;
    approvalSum += g.v.approval;
    if (seed === 1) {
      const v = g.v;
      console.log(`  seed1: month ${g.month} vis ${v.visitors.toFixed(1)} u ${v.unemployment.toFixed(1)} debt ${v.debtPct.toFixed(0)} inf ${v.inflation.toFixed(1)} infra ${v.infrastructure.toFixed(0)} serv ${v.services.toFixed(0)} env ${v.environment.toFixed(0)} appr ${v.approval.toFixed(0)} unrest ${v.unrest.toFixed(0)} vote ${g.lastElection?.voteShare.toFixed(1)} seats ${g.lastElection?.seatsWon} kept ${g.lastElection?.keptPledges} broken ${g.lastElection?.brokenPledges}`);
    }
    if (!isFinite(g.v.approval) || !isFinite(g.v.debtPct)) failed = true;
  }
  console.log(`${st.name}: ${JSON.stringify(outcomes)} avg end approval ${(approvalSum / runs).toFixed(1)}`);
}
if (failed) { console.error("NaN detected"); process.exit(1); }
