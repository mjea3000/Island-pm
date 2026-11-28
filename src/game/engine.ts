// The simulation. Pure logic, no screen code, so it can be tested on its own.
// One call to stepMonth() moves the island forward one month.

import {
  ChoiceDef, Effects, ElectionResult, EventDef, FactorDef, FactorId, GameData, Headline,
  LossReason, PendingDecision, Phase, Pledge, PolicyDef, PolicyId, Rag, ScenarioDef, Seat, Settings,
} from "./types";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const HURRICANE_NAMES = [
  "Alma", "Bertrand", "Celeste", "Dorian", "Esme", "Florian", "Greta", "Hector", "Ines", "Jasper",
  "Kalinda", "Leon", "Marisol", "Nestor", "Odile", "Pascal", "Rosa", "Silas", "Tamsin", "Victor", "Wren",
];

export interface IslandValues {
  visitors: number;
  unemployment: number;
  debtPct: number;
  inflation: number;
  infrastructure: number;
  services: number;
  environment: number;
  approval: number;
  unrest: number;
  gdp: number;
  debt: number;
  population: number;
}

export interface Budget {
  revenue: number;
  spending: number;
  deficit: number; // positive = borrowing
  interest: number;
}

export class Game {
  readonly data: GameData;
  readonly scenario: ScenarioDef;
  readonly settings: Settings;
  partyName: string;
  pmName: string;
  private rng: () => number;

  phase: Phase = "manifesto";
  monthFloat = 0; // months since the game began (fractional, real-time clock)
  month = 0; // whole months simulated or passed
  termNumber = 1;
  termStart = 0;
  electionMonth: number;
  earlyElection = false;
  earlyVotePenalty = 0;

  v: IslandValues;
  budget: Budget = { revenue: 0, spending: 0, deficit: 0, interest: 0 };
  policyTarget: Record<PolicyId, number>;
  policyEffective: Record<PolicyId, number>;
  private policyLagLeft: Partial<Record<PolicyId, number>> = {};

  // temporary modifiers that fade away
  approvalMood = 0;
  tourismShock = 0;
  inflationShock = 0;
  gdpShock = 0;
  // permanent changes from events
  tourismBase = 1;
  extraSpending = 0;

  honeymoon = 0;
  pledges: Pledge[] = [];
  seats: Seat[];
  history: Record<string, number[]> = {};
  headlines: Headline[] = [];
  log: Headline[] = [];

  frozen = false;
  frozenSince = 0;
  freezePenalty: null | "escalate" | "dithers" | "cooldown" = null;
  private freezeEscalations = 0;
  freezeCooldownUntil = -1;

  pending: PendingDecision | null = null;
  lastElection: ElectionResult | null = null;
  lost: { reason: LossReason; text: string } | null = null;
  monthsInPower = 0;

  private eventLastMonth: Record<string, number> = {};
  private eventsDone = new Set<string>();
  private headlineLast: Record<string, number> = {};
  private warnLevel: Record<string, number> = {};
  private prevRag: Record<string, Rag> = {};
  private unrestCounter = 0;
  private coupCounter = 0;
  private noConfidenceStage = 0;
  private hurricaneIndex = 0;
  private readonly baseVisitors: number;
  private readonly baseGdp: number;

  constructor(data: GameData, scenarioId: string, settings: Settings, partyName: string, pmName: string) {
    this.data = data;
    const sc = data.scenarios.find((s) => s.id === scenarioId);
    if (!sc || !sc.start || !sc.policies || !sc.constituencies) throw new Error("Scenario not playable: " + scenarioId);
    this.scenario = sc;
    this.settings = settings;
    this.partyName = partyName;
    this.pmName = pmName;
    this.rng = mulberry32(settings.seed);
    this.hurricaneIndex = Math.floor(this.rng() * HURRICANE_NAMES.length);

    const s = sc.start;
    this.baseVisitors = s.visitors;
    this.baseGdp = s.gdp;
    this.v = {
      visitors: s.visitors, unemployment: s.unemployment, debtPct: s.debtPct, inflation: s.inflation,
      infrastructure: s.infrastructure, services: s.services, environment: s.environment,
      approval: s.approval, unrest: s.unrest, gdp: s.gdp, debt: (s.debtPct / 100) * s.gdp,
      population: s.population,
    };
    this.policyTarget = { ...sc.policies };
    this.policyEffective = { ...sc.policies };
    this.seats = sc.constituencies.map((c) => ({
      id: c.id, name: c.name, lean: c.lean, held: c.held, mp: c.pm ? pmName : c.mp, issue: c.issue,
      pm: !!c.pm, rival: !!c.rival, loyalty: c.rival ? 55 : 70,
    }));
    this.electionMonth = settings.termMonths;
    this.computeBudget();
    this.record();
  }

  // ---------- helpers ----------

  factor(id: string): FactorDef | undefined {
    return this.data.factors.find((f) => f.id === id);
  }
  policy(id: string): PolicyDef | undefined {
    return this.data.policies.find((p) => p.id === id);
  }
  get rival(): Seat | undefined {
    return this.seats.find((s) => s.rival);
  }
  get rivalName(): string {
    return this.scenario.rival ?? "the rival";
  }
  get termEnd(): number {
    return this.termStart + this.settings.termMonths;
  }
  get monthsLeft(): number {
    return Math.max(0, this.electionMonth - this.monthFloat);
  }
  get inPurdah(): boolean {
    if (this.phase !== "running") return false;
    if (this.earlyElection) return true;
    return this.monthsLeft <= this.data.rules.purdahMonths;
  }
  get canFreeze(): boolean {
    return this.phase === "running" && !this.frozen && !this.inPurdah && this.month >= this.freezeCooldownUntil;
  }
  /** Time-outs and decisions get at least ~15 real seconds, even at fast test speeds. */
  get freezeAllowance(): number {
    return Math.max(this.data.rules.freezeAllowanceMonths, 15000 / this.settings.msPerMonth);
  }
  get decisionLimit(): number {
    return Math.max(this.data.rules.decisionTimeLimitMonths, 15000 / this.settings.msPerMonth);
  }
  get govSeats(): number {
    return this.seats.filter((s) => s.held).length;
  }
  get rebels(): Seat[] {
    return this.seats.filter((s) => s.held && !s.pm && s.loyalty < this.data.rules.rebelLoyalty);
  }

  dateLabel(month = this.month): string {
    const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const m0 = this.data.island.startMonth - 1 + month;
    return `${names[((m0 % 12) + 12) % 12]} ${this.data.island.startYear + Math.floor(m0 / 12)}`;
  }
  private calendarMonth(): number {
    return ((this.data.island.startMonth - 1 + this.month) % 12) + 1;
  }

  value(id: string): number {
    if (id === "deficit") return this.budget.deficit;
    if (id === "rebels") return this.rebels.length;
    if (id in this.v) return (this.v as any)[id];
    if (id in this.policyEffective) return (this.policyEffective as any)[id];
    return NaN;
  }

  fill(text: string, extra: Record<string, string | number> = {}): string {
    const vars: Record<string, string | number> = {
      island: this.data.island.name, capital: this.data.island.capital, pm: this.pmName, party: this.partyName,
      rival: this.rivalName, opposition_leader: this.data.island.opposition.leader,
      opposition: this.data.island.opposition.name, approval: Math.round(this.v.approval), term: this.termNumber,
      ...extra,
    };
    return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  }

  news(key: string, extra: Record<string, string | number> = {}, urgent = false) {
    const t = this.data.headlines.system[key] ?? key;
    this.pushHeadline(this.fill(t, extra), urgent);
  }
  pushHeadline(text: string, urgent = false) {
    const h = { text, month: this.month, urgent };
    this.headlines.push(h);
    this.log.unshift(h);
    if (this.log.length > 60) this.log.pop();
  }
  drainHeadlines(): Headline[] {
    const h = this.headlines;
    this.headlines = [];
    return h;
  }

  evalCondition(cond: string): boolean {
    return cond.split("&&").every((part) => {
      const m = part.trim().match(/^(\w+)\s*(<=|>=|<|>|==)\s*(-?[\d.]+)$/);
      if (!m) return false;
      const a = this.value(m[1]);
      const b = parseFloat(m[3]);
      switch (m[2]) {
        case "<": return a < b;
        case ">": return a > b;
        case "<=": return a <= b;
        case ">=": return a >= b;
        default: return a === b;
      }
    });
  }

  // ---------- manifesto & RAG ----------

  defaultPledges(): Pledge[] {
    return this.data.factors.filter((f) => f.pledgeable).map((f) => {
      const start = this.value(f.id);
      const dir = f.higherIsBetter ? 1 : -1;
      const t = clamp(roundTo(start + dir * f.defaultImprovement, f.step), f.minTarget, f.maxTarget);
      return { factorId: f.id, target: t, startValue: start, defaultTarget: t, custom: false, ambition: 0 };
    });
  }

  /** Begin a term with the player's manifesto. `targets` holds only the pledges the player typed. */
  startTerm(targets: Partial<Record<FactorId, number>>) {
    const defaults = this.defaultPledges();
    let ambitionSum = 0;
    this.pledges = defaults.map((p) => {
      const f = this.factor(p.factorId)!;
      const typed = targets[p.factorId];
      if (typed === undefined || isNaN(typed)) return p;
      const target = clamp(typed, f.minTarget, f.maxTarget);
      const dir = f.higherIsBetter ? 1 : -1;
      const ambition = ((target - p.defaultTarget) * dir) / f.tolerance;
      ambitionSum += ambition;
      return { ...p, target, custom: true, ambition };
    });
    // Over-promising buys a bigger honeymoon; a timid manifesto gets less.
    const base = this.termNumber === 1 ? 6 : 3;
    this.honeymoon = clamp(base + ambitionSum * 1.5, 0, 16);
    this.termStart = this.month;
    this.monthFloat = this.month;
    this.electionMonth = this.month + this.settings.termMonths;
    this.earlyElection = false;
    this.earlyVotePenalty = 0;
    this.prevRag = {};
    this.phase = "running";
    if (this.termNumber === 1) this.news("start");
  }

  pathValue(p: Pledge): number {
    const elapsed = clamp((this.monthFloat - this.termStart) / this.settings.termMonths, 0, 1);
    return p.startValue + (p.target - p.startValue) * elapsed;
  }

  /** How far ahead (+) or behind (-) the pledge's straight-line path we are, in tolerance units. */
  pledgeScore(p: Pledge): number {
    const f = this.factor(p.factorId)!;
    const dir = f.higherIsBetter ? 1 : -1;
    const val = this.value(p.factorId);
    if ((val - p.target) * dir >= 0) return 1; // target already met
    return ((val - this.pathValue(p)) * dir) / f.tolerance;
  }

  rag(id: string): Rag {
    const p = this.pledges.find((x) => x.factorId === id);
    if (p) {
      const s = this.pledgeScore(p);
      return s >= -0.3 ? "green" : s >= -1 ? "amber" : "red";
    }
    if (id === "approval") return this.v.approval >= 48 ? "green" : this.v.approval >= 40 ? "amber" : "red";
    if (id === "unrest") return this.v.unrest < 35 ? "green" : this.v.unrest < 55 ? "amber" : "red";
    return "amber";
  }

  /** Final verdict on a pledge at the end of a full term: met, near miss, or broken. */
  finalRag(p: Pledge): Rag {
    const f = this.factor(p.factorId)!;
    const dir = f.higherIsBetter ? 1 : -1;
    const miss = ((p.target - this.value(p.factorId)) * dir) / f.tolerance;
    return miss <= 0 ? "green" : miss <= 1 ? "amber" : "red";
  }

  trend(id: string, back = 3): number {
    const h = this.history[id];
    if (!h || h.length < 2) return 0;
    const a = h[Math.max(0, h.length - 1 - back)];
    return h[h.length - 1] - a;
  }

  // ---------- player actions ----------

  setPolicy(id: PolicyId, value: number): boolean {
    if (this.phase !== "running" || this.inPurdah) return false;
    const def = this.policy(id)!;
    const v = clamp(value, def.min, def.max);
    if (v === this.policyTarget[id]) return true;
    this.policyTarget[id] = v;
    this.policyLagLeft[id] = def.lagMonths;
    return true;
  }

  /** Announce queued slider changes on the ticker (the UI calls this once the player lets go). */
  announcePolicy(id: PolicyId) {
    const def = this.policy(id)!;
    this.news("policyChange", {
      policy: def.name.toLowerCase(), from: fmt(this.policyEffective[id]), to: fmt(this.policyTarget[id]),
      unit: def.unit, lag: def.lagMonths,
    });
  }

  freeze(): boolean {
    if (!this.canFreeze) return false;
    this.frozen = true;
    this.frozenSince = this.monthFloat;
    this.freezePenalty = null;
    this.freezeEscalations = 0;
    this.news("freezeStart");
    return true;
  }

  unfreeze() {
    if (!this.frozen) return;
    this.frozen = false;
    if (this.freezePenalty === "cooldown") {
      this.freezeCooldownUntil = this.month + this.data.rules.freezeCooldownMonths;
    }
  }

  callEarlyElection(): boolean {
    if (this.phase !== "running" || this.inPurdah) return false;
    const r = this.data.rules;
    const left = this.electionMonth - this.monthFloat;
    const e = clamp(left / this.settings.termMonths, 0, 1); // 1 = right at the start of the term
    this.unfreeze();
    this.earlyElection = true;
    this.earlyVotePenalty = 1 + e * 8;
    this.tourismShock -= e * 0.1;
    this.v.debt += 1 + e * 3; // campaign cost
    for (const s of this.seats) if (s.held && !s.pm) s.loyalty -= e * 20;
    this.electionMonth = Math.ceil(this.monthFloat) + r.earlyElectionCampaignMonths;
    this.news("earlyElection", { months: Math.round(left) }, true);
    return true;
  }

  choose(index: number, timedOut = false) {
    const d = this.pending;
    if (!d) return;
    this.pending = null;
    const c = d.choices[index] ?? d.choices[d.defaultChoice];
    if (timedOut) {
      this.news("decisionTimeout", {}, true);
      this.approvalMood -= 2;
    }
    this.applyEffects(c.effects, d.seatId);
    if (c.headline) this.pushHeadline(this.fill(c.headline, { mp: d.mp ?? "" }));
  }

  // ---------- the clock ----------

  /** Advance the real-time clock by a (possibly fractional) number of months. */
  advance(dtMonths: number) {
    if (this.phase !== "running") return;
    this.monthFloat += dtMonths;

    if (this.pending && this.monthFloat >= this.pending.deadlineMonth) {
      this.choose(this.pending.defaultChoice, true);
    }
    if (this.frozen) this.checkFreezePenalty();

    while (this.phase === "running" && this.monthFloat >= this.month + 1) {
      this.month += 1;
      this.monthsInPower += 1;
      if (this.frozen) this.frozenMonth();
      else this.stepMonth();
      if (this.phase !== "running") break;
      if (this.month >= this.electionMonth) {
        this.unfreeze();
        this.runElection();
      } else if (!this.earlyElection && Math.round(this.electionMonth - this.month) === this.data.rules.purdahMonths) {
        this.news("purdah", {}, true);
      }
    }
  }

  private checkFreezePenalty() {
    const over = this.monthFloat - this.frozenSince - this.freezeAllowance;
    if (over <= 0) return;
    if (!this.freezePenalty) {
      const r = this.rng();
      this.freezePenalty = r < 0.34 ? "escalate" : r < 0.67 ? "dithers" : "cooldown";
      if (this.freezePenalty === "dithers") {
        this.approvalMood -= 4;
        this.v.approval -= 2;
        this.news("freezeDithers", {}, true);
      } else if (this.freezePenalty === "cooldown") {
        this.news("freezeCooldown", { months: this.data.rules.freezeCooldownMonths }, true);
      } else {
        this.news("freezeEscalate", {}, true);
      }
    }
    if (this.freezePenalty === "escalate") {
      const steps = Math.floor(over / 0.5) + 1;
      while (this.freezeEscalations < steps) {
        this.freezeEscalations += 1;
        this.v.approval -= this.freezeEscalations;
        this.approvalMood -= this.freezeEscalations * 0.5;
      }
    }
  }

  /** A month passes while the island is frozen: nothing changes but the calendar. */
  private frozenMonth() {
    this.record();
  }

  // ---------- the model ----------

  stepMonth() {
    const rules = this.data.rules;
    const v = this.v;

    // 1. policies phase in
    for (const def of this.data.policies) {
      const id = def.id;
      const left = this.policyLagLeft[id] ?? 0;
      if (left > 0) {
        this.policyEffective[id] += (this.policyTarget[id] - this.policyEffective[id]) / left;
        this.policyLagLeft[id] = left - 1;
      } else {
        this.policyEffective[id] = this.policyTarget[id];
      }
    }
    const p = this.policyEffective;

    // 2. temporary shocks fade
    this.approvalMood *= 0.88;
    this.tourismShock *= 0.85;
    this.inflationShock *= 0.8;
    this.gdpShock *= 0.9;
    this.honeymoon *= 0.95;

    const noise = (amt: number) => (this.rng() * 2 - 1) * amt;

    // 3. tourism
    const mktF = 0.86 + 0.14 * Math.sqrt(p.marketing / 4);
    const envF = 1 + (v.environment - 70) * 0.006;
    const infraF = 1 + (v.infrastructure - 55) * 0.004;
    const priceF = 1 - Math.max(-1, v.inflation - 2.5) * 0.02;
    const protF = 1 - (p.protection - 50) * 0.0006;
    const visTarget = this.baseVisitors * this.tourismBase * mktF * envF * infraF * priceF * protF * (1 + this.tourismShock);
    v.visitors = Math.max(0.5, v.visitors + (visTarget - v.visitors) * 0.25 + noise(0.08));
    const visRatio = v.visitors / this.baseVisitors;

    // 4. economy
    const gdpTarget = this.baseGdp * (0.5 + 0.5 * visRatio) * (1 - (p.tax - 15) * 0.006) *
      (1 + (v.infrastructure - 55) * 0.002) * (1 + this.gdpShock);
    v.gdp += (gdpTarget - v.gdp) * 0.2;

    const uTarget = 6.5 - (visRatio - 1) * 14 - (p.infraSpend - 10) * 0.07 - (p.servicesSpend - 25) * 0.03 +
      (p.tax - 15) * 0.06 - this.gdpShock * 20 + (p.protection - 50) * 0.005;
    v.unemployment = clamp(v.unemployment + (uTarget - v.unemployment) * 0.15 + noise(0.05), 0.5, 35);

    const iTarget = 2.5 + (p.importDuty - 12) * 0.12 + (p.tax - 15) * 0.03 + this.inflationShock + (visRatio - 1) * 2;
    v.inflation = clamp(v.inflation + (iTarget - v.inflation) * 0.2 + noise(0.04), -3, 30);

    // 5. slow-moving stocks
    const infraDelta = (p.infraSpend - 10) * 0.06 * (p.infraSpend > 10 ? (100 - v.infrastructure) / 45 : 1);
    v.infrastructure = clamp(v.infrastructure + infraDelta, 0, 100);
    const servDelta = (p.servicesSpend - 25) * 0.05 * (p.servicesSpend > 25 ? (100 - v.services) / 45 : 1);
    v.services = clamp(v.services + servDelta, 0, 100);
    const envDelta = (p.protection - 50) * 0.01 * (p.protection > 50 ? (100 - v.environment) / 30 : 1) -
      (visRatio - 1) * 0.4;
    v.environment = clamp(v.environment + envDelta, 0, 100);

    // 6. budget
    this.computeBudget();
    v.debt = Math.max(0, v.debt + this.budget.deficit / 12);
    v.debtPct = (v.debt / v.gdp) * 100;

    // 7. people
    v.population = Math.round(v.population + (15200 * 0.0004) - Math.max(0, v.unemployment - 6) * 4 + noise(3));

    // 8. approval
    let pledgePart = 0;
    for (const pl of this.pledges) {
      const f = this.factor(pl.factorId)!;
      const s = clamp(this.pledgeScore(pl), -2.5, 1);
      const sting = s < 0 ? 1 + 0.5 * Math.max(0, pl.ambition) : 1;
      pledgePart += f.weight * s * sting * 0.6;
    }
    const mood = -Math.max(0, v.unemployment - 5) * 1.0 - Math.max(0, v.inflation - 3) * 1.5 -
      (p.tax - 15) * 0.4 - Math.max(0, p.importDuty - 12) * 0.15 + (p.servicesSpend - 25) * 0.05 -
      Math.max(0, v.debtPct - 65) * 0.3;
    const aTarget = clamp(50 + this.honeymoon + pledgePart + mood + this.approvalMood, 3, 92);
    v.approval = clamp(v.approval + (aTarget - v.approval) * 0.15 + noise(0.6), 1, 99);

    // 9. unrest
    const uTargetUnrest = clamp(8 + (v.unemployment - 6) * 5 + (v.inflation - 3) * 5 + (45 - v.approval) * 1.0 +
      Math.max(0, p.tax - 18) * 1.5, 0, 100);
    v.unrest = clamp(v.unrest + (uTargetUnrest - v.unrest) * 0.15, 0, 100);

    // 10. MPs
    for (const s of this.seats) {
      if (!s.held || s.pm) continue;
      let t = 60 + (v.approval - 45) * 1.0;
      const issue = this.pledges.find((x) => x.factorId === s.issue);
      if (issue) {
        const r = this.rag(s.issue);
        t += r === "green" ? 10 : r === "red" ? -12 : 0;
      }
      if (s.rival) t -= 15;
      s.loyalty = clamp(s.loyalty + (t - s.loyalty) * 0.1 + noise(1), 0, 100);
    }

    // 11. events and news
    this.rollEvents();
    this.pledgeNews();
    this.warnings();
    this.ambientNews();
    this.record();

    // 12. ways to lose
    if (v.debtPct >= rules.bankruptcyDebtPct) return this.lose("bankruptcy", "bankruptcy");

    if (v.unrest >= rules.unrestResignation) {
      this.unrestCounter += 1;
      if (this.unrestCounter >= rules.unrestResignationMonths) return this.lose("resignation", "resignation");
    } else this.unrestCounter = 0;

    const lostMajority = this.govSeats - this.rebels.length <= Math.floor(this.data.island.houseSeats / 2);
    if (this.rebels.length > 0 && !lostMajority && this.rng() < 0.3) this.news("rebels", { count: this.rebels.length });
    if (lostMajority) {
      if (this.noConfidenceStage === 0) {
        this.noConfidenceStage = 1;
        this.news("noConfidenceWarn", {}, true);
      } else {
        return this.lose("noConfidence", "noConfidencePass");
      }
    } else if (this.noConfidenceStage === 1) {
      this.noConfidenceStage = 0;
      this.news("noConfidenceFail", {}, true);
    }

    const backers = this.seats.filter((s) => s.held && !s.pm && s.loyalty < 45).length;
    const rival = this.rival;
    if (rival && rival.held && v.approval < rules.coupApproval && backers >= rules.coupBackers) {
      this.coupCounter += 1;
      if (this.coupCounter >= rules.coupMonths) return this.lose("coup", "coupDone");
      this.news("coupWarn", {}, true);
    } else this.coupCounter = 0;
  }

  private computeBudget() {
    const p = this.policyEffective;
    const v = this.v;
    const taxRev = v.gdp * (p.tax / 100) * 0.8;
    const imports = v.gdp * 0.6 * Math.max(0.3, 1 - (p.importDuty - 12) * 0.012);
    const dutyRev = imports * (p.importDuty / 100);
    const levy = v.visitors * 12 * 0.05;
    const rate = 0.04 + Math.max(0, v.debtPct - 70) * 0.0015;
    const interest = v.debt * rate;
    const spending = 30 + p.marketing + p.infraSpend + p.servicesSpend + p.protection * 0.03 + this.extraSpending + interest;
    const revenue = taxRev + dutyRev + levy;
    this.budget = { revenue, spending, deficit: spending - revenue, interest };
  }

  private record() {
    const keys = [...Object.keys(this.v), "deficit"];
    for (const k of keys) {
      (this.history[k] ??= []).push(this.value(k));
      if (this.history[k].length > 240) this.history[k].shift();
    }
  }

  private lose(reason: LossReason, key: string) {
    this.news(key, {}, true);
    this.lost = { reason, text: this.fill(this.data.headlines.system[key] ?? key) };
    this.phase = "over";
    this.frozen = false;
    this.pending = null;
  }

  // ---------- events ----------

  applyEffects(e: Effects, seatId?: string) {
    const v = this.v;
    for (const [k, val] of Object.entries(e)) {
      switch (k) {
        case "approval": this.approvalMood += val; v.approval = clamp(v.approval + val * 0.5, 1, 99); break;
        case "unrest": v.unrest = clamp(v.unrest + val, 0, 100); break;
        case "infrastructure": case "services": case "environment":
          v[k] = clamp(v[k] + val, 0, 100); break;
        case "debt": v.debt = Math.max(0, v.debt + val); v.debtPct = (v.debt / v.gdp) * 100; break;
        case "tourismShock": this.tourismShock += val; break;
        case "tourismBase": this.tourismBase *= 1 + val; break;
        case "inflationShock": this.inflationShock += val; break;
        case "gdpShock": this.gdpShock += val; break;
        case "extraSpending": this.extraSpending += val; break;
        case "allLoyalty": for (const s of this.seats) if (s.held && !s.pm) s.loyalty = clamp(s.loyalty + val, 0, 100); break;
        case "mpLoyalty": {
          const s = this.seats.find((x) => x.id === seatId);
          if (s) s.loyalty = clamp(s.loyalty + val, 0, 100);
          break;
        }
        case "gamble": {
          const ok = this.rng() >= val;
          this.applyEffects(ok ? e.gambleWin ?? {} : e.gambleFail ?? {}, seatId);
          if (!ok) this.pushHeadline("Bank cuts ties with island lenders. Businesses scramble to pay suppliers", true);
          break;
        }
      }
    }
  }

  private rollEvents() {
    const v = this.v;
    const cm = this.calendarMonth();
    // hurricanes: June to November, peaking Aug-Oct
    if (cm >= 6 && cm <= 11) {
      const peak = cm >= 8 && cm <= 10 ? 1.6 : 0.6;
      if (this.rng() < (this.scenario.hurricaneRiskPerMonth ?? 0.04) * peak) this.hurricane();
    }
    if (this.pending) return;
    const candidates = this.data.events.filter((ev) => {
      if (ev.kind === "hurricane" || !ev.probability) return false;
      if ((ev.minMonth ?? 0) > this.month) return false;
      if (ev.once && this.eventsDone.has(ev.id)) return false;
      const last = this.eventLastMonth[ev.id];
      if (last !== undefined && this.month - last < (ev.cooldown ?? 12)) return false;
      if (ev.months && !ev.months.includes(cm)) return false;
      if (ev.condition && !this.evalCondition(ev.condition)) return false;
      if (ev.choices && this.inPurdah) return false;
      return true;
    });
    for (const ev of candidates) {
      if (this.rng() < ev.probability!) {
        this.fireEvent(ev);
        break; // at most one random event a month
      }
    }
    void v;
  }

  fireEvent(ev: EventDef) {
    this.eventsDone.add(ev.id);
    this.eventLastMonth[ev.id] = this.month;
    let mp: string | undefined;
    let seatId: string | undefined;
    if (ev.needsMp) {
      const pool = this.seats.filter((s) => s.held && !s.pm);
      if (pool.length === 0) return;
      const s = pool[Math.floor(this.rng() * pool.length)];
      mp = s.mp;
      seatId = s.id;
    }
    const extra = { mp: mp ?? "" };
    if (ev.headline) this.pushHeadline(this.fill(ev.headline, extra), !!ev.choices);
    if (ev.effects) this.applyEffects(ev.effects, seatId);
    if (ev.choices) {
      this.pending = {
        eventId: ev.id, title: this.fill(ev.title ?? "", extra), text: this.fill(ev.text ?? "", extra),
        choices: ev.choices, defaultChoice: ev.default ?? 0,
        deadlineMonth: this.monthFloat + this.decisionLimit, mp, seatId,
      };
    }
  }

  hurricane(forceCat?: number) {
    const r = this.rng();
    const cat = forceCat ?? (r < 0.4 ? 1 : r < 0.65 ? 2 : r < 0.83 ? 3 : r < 0.95 ? 4 : 5);
    const name = HURRICANE_NAMES[this.hurricaneIndex++ % HURRICANE_NAMES.length];
    const resilience = clamp(1 - (this.v.infrastructure - 55) / 150, 0.5, 1.4);
    const cost = Math.round(cat * cat * 0.8 * resilience);
    const ev = this.data.events.find((e) => e.kind === "hurricane");
    this.applyEffects({
      infrastructure: -cat * 1.8 * resilience, environment: -cat * 1.2, services: -cat * 0.6,
      tourismShock: -0.04 * cat, debt: cost, unrest: cat * 2, gdpShock: -0.01 * cat, approval: -cat * 0.3,
    });
    if (ev?.headline) this.pushHeadline(this.fill(ev.headline, { name, cat }), true);
    if (ev?.followUp) this.pushHeadline(this.fill(ev.followUp, { name, cat, cost }));
  }

  private pledgeNews() {
    for (const p of this.pledges) {
      const r = this.rag(p.factorId);
      const prev = this.prevRag[p.factorId];
      const name = this.factor(p.factorId)!.name.toLowerCase();
      if (prev && r !== prev) {
        if (r === "red") this.news("pledgeRed", { factor: name }, true);
        else if (r === "green" && prev === "red") this.news("pledgeGreen", { factor: name });
      }
      this.prevRag[p.factorId] = r;
    }
  }

  private warnings() {
    for (const [key, levels] of Object.entries(this.data.rules.warnings)) {
      const val = this.value(key);
      const falling = key === "approval"; // approval warnings trigger as it drops
      let level = 0;
      levels.forEach((lv, i) => { if (falling ? val <= lv : val >= lv) level = i + 1; });
      const prev = this.warnLevel[key] ?? 0;
      if (level > prev) this.news(`warning_${key}_${level - 1}`, { value: Math.round(val) }, true);
      // allow re-warning once it has clearly recovered
      if (level < prev) {
        const lv = levels[prev - 1];
        const recovered = falling ? val > lv + 3 : val < lv - 3;
        if (!recovered) level = prev;
      }
      this.warnLevel[key] = level;
    }
  }

  private ambientNews() {
    if (this.rng() < 0.4) {
      const options = this.data.headlines.conditional.filter(
        (h) => this.evalCondition(h.when) && this.month - (this.headlineLast[h.text] ?? -99) >= 8,
      );
      if (options.length) {
        const h = options[Math.floor(this.rng() * options.length)];
        this.headlineLast[h.text] = this.month;
        this.pushHeadline(this.fill(h.text));
        return;
      }
    }
    if (this.rng() < 0.35) {
      const f = this.data.headlines.flavour;
      this.pushHeadline(this.fill(f[Math.floor(this.rng() * f.length)]));
    }
  }

  // ---------- elections ----------

  runElection(): ElectionResult {
    const v = this.v;
    let kept = 0;
    let broken = 0;
    let pledgeSwing = 0;
    for (const p of this.pledges) {
      const r = this.earlyElection ? this.rag(p.factorId) : this.finalRag(p);
      if (r === "green") { kept++; pledgeSwing += 1; }
      if (r === "red") {
        broken++;
        pledgeSwing -= 2.5 + (p.custom && p.ambition > 0 ? 1.5 * Math.min(p.ambition, 3) : 0);
      }
    }
    const share = clamp(0.55 * v.approval + 22.5 + pledgeSwing - this.earlyVotePenalty + (this.rng() * 4 - 2), 5, 95);
    const seats = this.seats.map((s) => {
      const sShare = clamp(share + s.lean + (this.rng() * 6 - 3), 1, 99);
      return { s, share: sShare, won: sShare > 50 };
    });
    const seatsWon = seats.filter((x) => x.won).length;
    const won = seatsWon > this.data.island.houseSeats / 2;
    const result: ElectionResult = {
      voteShare: share, seatsWon, won, early: this.earlyElection, brokenPledges: broken, keptPledges: kept,
      seats: seats.map((x) => ({ name: x.s.name, share: x.share, won: x.won })),
    };
    this.lastElection = result;

    if (!won) {
      this.lose("election", "electionLost");
      return result;
    }
    for (const x of seats) {
      if (x.won && !x.s.held) x.s.loyalty = 65;
      if (x.won) x.s.loyalty = Math.max(x.s.loyalty, 55); // victory heals
      x.s.held = x.won || x.s.pm; // the PM's own seat result is not modelled in v1
      x.s.lastShare = x.share;
    }
    this.termNumber += 1;
    this.news("newTerm", { seats: seatsWon, term: this.termNumber }, true);
    this.phase = "manifesto";
    this.freezeCooldownUntil = -1;
    return result;
  }

  get score(): number {
    return Math.round(this.monthsInPower * (1 + (this.scenario.difficulty - 1) * 0.5));
  }
}

export function roundTo(v: number, step: number): number {
  return Math.round(v / step) * step;
}

export function fmt(v: number, decimals = 1): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(decimals);
}

export type { ChoiceDef };
