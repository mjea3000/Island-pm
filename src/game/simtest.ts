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
  events: load("events"), headlines: load("headlines"), rules: load("rules"), cabinet: load("cabinet"),
};

type Strategy = { name: string; pledges: Record<string, number>; policies: Partial<Record<PolicyId, number>>; vat?: "for" | "against"; loud?: boolean };
const strategies: Strategy[] = [
  { name: "do nothing, default pledges", pledges: {}, policies: {} },
  { name: "invest (tax up a bit)", pledges: {}, policies: { tax: 17, marketing: 7, infraSpend: 16, servicesSpend: 30, protection: 60 } },
  { name: "over-promise, do nothing", pledges: { visitors: 13, unemployment: 3, debtPct: 30, infrastructure: 75, services: 75 }, policies: {} },
  { name: "tax cut spree", pledges: {}, policies: { tax: 8, importDuty: 5, servicesSpend: 35, infraSpend: 20 } },
  { name: "VAT-funded investment (loud for)", pledges: {}, policies: { vat: 5, tax: 14, marketing: 7, infraSpend: 18, servicesSpend: 32, protection: 60 }, vat: "for", loud: true },
  { name: "invest, rule out VAT", pledges: {}, policies: { tax: 17, marketing: 7, infraSpend: 16, servicesSpend: 30, protection: 60 }, vat: "against" },
];

let failed = false;
let strikes = 0;
let demands = 0;
for (const st of strategies) {
  const outcomes: Record<string, number> = {};
  let approvalSum = 0;
  const runs = 40;
  for (let seed = 1; seed <= runs; seed++) {
    const g = new Game(data, "steady-ship", { msPerMonth: 1000, termMonths: 60, relaxed: false, seed }, "Test Party", "Test PM");
    g.formCabinet(g.suggestCabinet());
    g.startTerm(st.pledges as any, st.vat ?? "none", st.loud ? "loud" : "quiet");
    // round-trip through a save to prove save/resume keeps the game identical
    const g2 = Game.fromSave(data, JSON.parse(JSON.stringify(g.toSave())));
    if (JSON.stringify((g2.toSave() as any).state) !== JSON.stringify((g.toSave() as any).state)) { console.error("save mismatch"); failed = true; }
    for (const [k, v] of Object.entries(st.policies)) g.setPolicy(k as PolicyId, v!);
    let guard = 0;
    while (g.phase === "running" && guard++ < 200) {
      if (g.pending) g.choose(g.pending.defaultChoice);
      g.advance(1);
    }
    strikes += g.log.filter((h) => h.text.startsWith("GENERAL STRIKE")).length;
    demands += g.log.filter((h) => h.text.includes("demands an across-the-board")).length;
    const key = g.lost ? g.lost.reason : "won";
    outcomes[key] = (outcomes[key] ?? 0) + 1;
    approvalSum += g.v.approval;
    if (seed === 1) {
      const v = g.v;
      console.log(`  seed1: month ${g.month} vis ${v.visitors.toFixed(1)} u ${v.unemployment.toFixed(1)} debt ${v.debtPct.toFixed(0)} inf ${v.inflation.toFixed(1)} infra ${v.infrastructure.toFixed(0)} serv ${v.services.toFixed(0)} env ${v.environment.toFixed(0)} appr ${v.approval.toFixed(0)} unrest ${v.unrest.toFixed(0)} vote ${g.lastElection?.voteShare.toFixed(1)} seats ${g.lastElection?.seatsWon} kept ${g.lastElection?.keptPledges} broken ${g.lastElection?.brokenPledges}`);
    }
    if (!isFinite(g.v.approval) || !isFinite(g.v.debtPct)) failed = true;
  }
  console.log(`${st.name}: ${JSON.stringify(outcomes)} avg end approval ${(approvalSum / runs).toFixed(1)}, union demands ${demands}, strikes ${strikes}`);
  strikes = 0; demands = 0;
}
if (failed) { console.error("Test failed (NaN or save mismatch)"); process.exit(1); }
