// The simulation. Pure logic, no screen code, so it can be tested on its own.
// One call to stepMonth() moves the island forward one month.

import {
  ChoiceDef, CvDef, Effects, ElectionResult, EventDef, FactorDef, FactorId, Forecast, GameData, Headline,
  Loudness, LossReason, PendingDecision, Phase, Pledge, PolicyDef, PolicyId, PortfolioId, Rag, ScenarioDef,
  Seat, Settings, Tone, VatStance,
} from "./types";

/** Small seeded random number generator whose state can be saved. */
export class Rng {
  state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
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
  vatSupport: number; // % of the public in favour of a sales tax
  unionPressure: number; // 0..100
  pollGov: number; // projected vote share
  pollOpp: number;
}

export interface Budget {
  revenue: number;
  spending: number;
  deficit: number; // positive = borrowing
  interest: number;
  vatRevenue: number;
}

export const SAVE_VERSION = 2;

export class Game {
  readonly data: GameData;
  readonly scenario: ScenarioDef;
  readonly settings: Settings;
  partyName: string;
  pmName: string;
  private rng: Rng;

  phase: Phase = "manifesto";
  monthFloat = 0; // months since the game began (fractional, real-time clock)
  month = 0; // whole months simulated or passed
  termNumber = 1;
  termStart = 0;
  electionMonth: number;
  earlyElection = false;
  earlyVotePenalty = 0;

  v: IslandValues;
  budget: Budget = { revenue: 0, spending: 0, deficit: 0, interest: 0, vatRevenue: 0 };
  policyTarget: Record<PolicyId, number>;
  policyEffective: Record<PolicyId, number>;
  policyLagLeft: Partial<Record<PolicyId, number>> = {};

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

  // sales tax debate
  vatStance: VatStance = "none";
  vatLoud: Loudness = "quiet";
  vatUturns = 0;
  vatTrustPenalty = 0; // votes lost at the next election through U-turns
  private vatGapSign = 0;
  private vatAnnounced = false;

  // unions
  strikeMonths = 0;
  lastPayDeal = 0;
  private unionCooldownUntil = 0;
  private strikeOfferedMonth = -99;

  // weather
  forecast: Forecast[] = [];
  stormComing = false; // a real storm is due next month
  stormWatchFalse = false;
  lastHurricane: { month: number; cat: number; name: string } | null = null;

  // things the island map shows: permanent flags and month-stamped marks
  flags: Record<string, number> = {};
  marks: Record<string, number> = {};

  frozen = false;
  frozenSince = 0;
  freezePenalty: null | "escalate" | "dithers" | "cooldown" = null;
  freezeEscalations = 0;
  freezeCooldownUntil = -1;

  pending: PendingDecision | null = null;
  lastElection: ElectionResult | null = null;
  lost: { reason: LossReason; text: string } | null = null;
  monthsInPower = 0;

  private eventLastMonth: Record<string, number> = {};
  private eventsDone: string[] = [];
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
    this.rng = new Rng(settings.seed);
    this.hurricaneIndex = Math.floor(this.rand() * HURRICANE_NAMES.length);

    const s = sc.start;
    this.baseVisitors = s.visitors;
    this.baseGdp = s.gdp;
    this.v = {
      visitors: s.visitors, unemployment: s.unemployment, debtPct: s.debtPct, inflation: s.inflation,
      infrastructure: s.infrastructure, services: s.services, environment: s.environment,
      approval: s.approval, unrest: s.unrest, gdp: s.gdp, debt: (s.debtPct / 100) * s.gdp,
      population: s.population, vatSupport: s.vatSupport ?? 38, unionPressure: s.unionPressure ?? 30,
      pollGov: 50, pollOpp: 43,
    };
    this.policyTarget = { ...sc.policies };
    this.policyTarget.vat ??= 0;
    this.policyEffective = { ...this.policyTarget };
    this.seats = sc.constituencies.map((c) => ({
      id: c.id, name: c.name, lean: c.lean, held: c.held, mp: c.pm ? pmName : c.mp, issue: c.issue,
      pm: !!c.pm, rival: !!c.rival, loyalty: c.rival ? 55 : 70,
      cv: c.cv ?? { background: "", skill: 3, scandalRisk: 0.1 }, portfolio: null,
    }));
    this.electionMonth = settings.termMonths;
    this.computeBudget();
    this.updatePolls(false);
    this.planWeather();
    this.record();
  }

  private rand(): number {
    return this.rng.next();
  }

  // ---------- save & resume ----------

  toSave(): object {
    const state: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(this)) {
      if (k === "data" || k === "scenario" || k === "settings" || k === "rng") continue;
      state[k] = val;
    }
    return {
      version: SAVE_VERSION, savedAt: new Date().toISOString(), scenarioId: this.scenario.id,
      settings: this.settings, partyName: this.partyName, pmName: this.pmName, rngState: this.rng.state, state,
    };
  }

  static fromSave(data: GameData, save: any): Game {
    if (!save || save.version !== SAVE_VERSION) throw new Error("This save was made by a different version of the game.");
    const g = new Game(data, save.scenarioId, save.settings, save.partyName, save.pmName);
    Object.assign(g, JSON.parse(JSON.stringify(save.state)));
    g.rng.state = save.rngState;
    return g;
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
  get striking(): boolean {
    return this.strikeMonths > 0;
  }

  dateLabel(month = this.month): string {
    return `${monthName(this.calendarMonth(month))} ${this.yearOf(month)}`;
  }
  yearOf(month = this.month): number {
    return this.data.island.startYear + Math.floor((this.data.island.startMonth - 1 + month) / 12);
  }
  calendarMonth(month = this.month): number {
    return ((((this.data.island.startMonth - 1 + month) % 12) + 12) % 12) + 1;
  }

  value(id: string): number {
    if (id === "deficit") return this.budget.deficit;
    if (id === "rebels") return this.rebels.length;
    if (id in this.v) return (this.v as any)[id];
    if (id in this.policyEffective) return (this.policyEffective as any)[id];
    return NaN;
  }

  fill(text: string, extra: Record<string, string | number> = {}): string {
    const u = this.data.island.union;
    const vars: Record<string, string | number> = {
      island: this.data.island.name, capital: this.data.island.capital, pm: this.pmName, party: this.partyName,
      rival: this.rivalName, opposition_leader: this.data.island.opposition.leader,
      opposition: this.data.island.opposition.name, approval: Math.round(this.v.approval), term: this.termNumber,
      union: u.name, union_boss: u.boss, union_title: u.title,
      ...extra,
    };
    return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  }

  news(key: string, extra: Record<string, string | number> = {}, urgent = false) {
    const def = this.data.headlines.system[key] ?? key;
    const d = typeof def === "string" ? { text: def } : def;
    this.pushHeadline(this.fill(d.text, extra), { urgent: urgent || !!d.alert, tone: d.tone, alert: d.alert });
  }
  pushHeadline(text: string, opts: { urgent?: boolean; tone?: Tone; alert?: boolean } = {}) {
    const h: Headline = {
      text, month: this.month, urgent: !!opts.urgent, tone: opts.tone ?? "neutral", alert: !!opts.alert,
    };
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

  markRecent(key: string, withinMonths: number): boolean {
    const m = this.marks[key];
    return m !== undefined && this.month - m < withinMonths;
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
  startTerm(targets: Partial<Record<FactorId, number>>, vatStance: VatStance = "none", vatLoud: Loudness = "quiet") {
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
    // A loud, popular VAT stance adds a little to the honeymoon.
    if (vatStance !== "none") {
      const popular = vatStance === "for" ? this.v.vatSupport - 50 : 50 - this.v.vatSupport;
      ambitionSum += clamp(popular / 10, -1, 1) * (vatLoud === "loud" ? 1 : 0.4);
    }
    // Over-promising buys a bigger honeymoon; a timid manifesto gets less.
    const base = this.termNumber === 1 ? 6 : 3;
    this.honeymoon = clamp(base + ambitionSum * 1.5, 0, 16);
    this.vatStance = vatStance;
    this.vatLoud = vatLoud;
    this.vatTrustPenalty = 0;
    this.vatUturns = 0;
    this.vatGapSign = 0;
    if (vatStance === "against" && this.policyTarget.vat > 0) {
      this.policyTarget.vat = 0;
      this.policyLagLeft.vat = this.policy("vat")?.lagMonths ?? 4;
    }
    this.termStart = this.month;
    this.monthFloat = this.month;
    this.electionMonth = this.month + this.settings.termMonths;
    this.earlyElection = false;
    this.earlyVotePenalty = 0;
    this.prevRag = {};
    this.phase = "running";
    if (this.termNumber === 1) this.news("start");
    this.news("cabinetFormed");
    this.planWeather();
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
    if (id === "unionPressure") return this.striking ? "red" : this.v.unionPressure < 45 ? "green" : this.v.unionPressure < 65 ? "amber" : "red";
    if (id === "vat") {
      const gap = this.vatGap();
      return gap <= 0 ? "green" : gap < 10 ? "amber" : "red";
    }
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

  // ---------- sales tax debate ----------

  /** How far public opinion is against the government's VAT stance (positive = against you). */
  vatGap(): number {
    if (this.vatStance === "for") return 50 - this.v.vatSupport;
    if (this.vatStance === "against") return this.v.vatSupport - 50;
    return 0;
  }

  canSetVat(): boolean {
    return this.vatStance !== "against";
  }

  /** Reverse the government's VAT stance. Fixes the money (or drops the tax) but costs trust. */
  vatUturn(): boolean {
    if (this.phase !== "running" || this.inPurdah || this.vatStance === "none") return false;
    const r = this.data.rules.vat;
    const mult = 1 + this.vatUturns; // a second U-turn hurts twice as much
    const loud = this.vatLoud;
    this.vatUturns += 1;
    this.approvalMood -= r.uTurnApproval[loud] * mult;
    this.v.approval = clamp(this.v.approval - r.uTurnApproval[loud] * 0.5 * mult, 1, 99);
    this.vatTrustPenalty += r.uTurnVotePenalty[loud] * mult;
    for (const s of this.seats) if (s.held && !s.pm) s.loyalty = clamp(s.loyalty - r.uTurnLoyalty[loud] * mult, 0, 100);
    if (this.vatStance === "against") {
      this.vatStance = "for";
      this.news("vatUturnFor");
    } else {
      this.vatStance = "against";
      this.policyTarget.vat = 0;
      this.policyLagLeft.vat = 2;
      this.news("vatUturnAgainst");
    }
    this.marks.uturn = this.month;
    this.vatGapSign = 0;
    return true;
  }

  // ---------- cabinet ----------

  minister(p: PortfolioId): Seat | undefined {
    return this.seats.find((s) => s.held && s.portfolio === p);
  }

  /** Effectiveness of a department: 1.0 for an average minister, 0.6 if nobody runs it. */
  deptSkill(p: PortfolioId): number {
    const m = this.minister(p);
    return m ? 0.7 + 0.15 * m.cv.skill : 0.6;
  }

  /** Best-qualified MPs for each post, used as the advisers' suggestion. */
  suggestCabinet(): Partial<Record<PortfolioId, string>> {
    const out: Partial<Record<PortfolioId, string>> = {};
    const pool = this.seats.filter((s) => s.held && !s.pm).sort((a, b) => b.cv.skill - a.cv.skill);
    const prefer: Record<string, PortfolioId> = {
      debtPct: "finance", visitors: "tourism", services: "health", infrastructure: "infrastructure", environment: "environment",
    };
    const used = new Set<string>();
    for (const s of pool) {
      const p = prefer[s.issue];
      if (p && !out[p]) { out[p] = s.id; used.add(s.id); }
    }
    for (const pf of this.data.cabinet.portfolios) {
      if (out[pf.id]) continue;
      const s = pool.find((x) => !used.has(x.id));
      if (s) { out[pf.id] = s.id; used.add(s.id); }
    }
    return out;
  }

  /** Set the whole cabinet at the start of a term (no reshuffle penalties, but the overlooked grumble). */
  formCabinet(assign: Partial<Record<PortfolioId, string>>) {
    const c = this.data.rules.cabinet;
    for (const s of this.seats) s.portfolio = null;
    for (const [p, id] of Object.entries(assign)) {
      const s = this.seats.find((x) => x.id === id && x.held && !x.pm);
      if (s && !s.portfolio) {
        s.portfolio = p as PortfolioId;
        s.loyalty = clamp(s.loyalty + c.appointLoyalty * 0.5, 0, 100);
      }
    }
    for (const s of this.seats) {
      if (s.held && !s.pm && !s.portfolio && s.cv.skill >= 4) s.loyalty = clamp(s.loyalty + c.passedOverLoyalty, 0, 100);
    }
  }

  /** Mid-term appointment. Moves the MP if they hold another post; the previous holder is dropped. */
  appoint(p: PortfolioId, seatId: string): boolean {
    if (this.phase !== "running" || this.inPurdah) return false;
    const c = this.data.rules.cabinet;
    const s = this.seats.find((x) => x.id === seatId && x.held && !x.pm);
    if (!s || s.portfolio === p) return false;
    const pf = this.data.cabinet.portfolios.find((x) => x.id === p)!;
    const prev = this.minister(p);
    if (prev) {
      prev.portfolio = null;
      prev.loyalty = clamp(prev.loyalty + c.droppedLoyalty, 0, 100);
      this.news("dropped", { mp: prev.mp });
    }
    const moving = s.portfolio !== null;
    s.portfolio = p;
    if (!moving) s.loyalty = clamp(s.loyalty + c.appointLoyalty, 0, 100);
    this.news(moving ? "reshuffle" : "appointed", { mp: s.mp, portfolio: pf.name });
    this.approvalMood -= 0.3; // reshuffles look a little chaotic
    return true;
  }

  sack(seatId: string, fromScandal = false): boolean {
    const s = this.seats.find((x) => x.id === seatId);
    if (!s || !s.portfolio) return false;
    const pf = this.data.cabinet.portfolios.find((x) => x.id === s.portfolio)!;
    s.portfolio = null;
    if (!fromScandal) {
      s.loyalty = clamp(s.loyalty + this.data.rules.cabinet.sackLoyalty, 0, 100);
      this.news("sacked", { mp: s.mp, portfolio: pf.name });
      this.approvalMood -= 0.5;
    }
    return true;
  }

  // ---------- player actions ----------

  setPolicy(id: PolicyId, value: number): boolean {
    if (this.phase !== "running" || this.inPurdah) return false;
    if (id === "vat" && !this.canSetVat()) return false;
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
    if (c.headline) this.pushHeadline(this.fill(c.headline, d.vars ?? {}), { tone: c.tone });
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
      const r = this.rand();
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
    this.planWeather();
    this.record();
  }

  // ---------- the model ----------

  stepMonth() {
    const rules = this.data.rules;
    const v = this.v;
    const wasVat = this.policyEffective.vat;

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
    // a new sales tax gives prices a one-off jolt rather than permanent inflation
    if (p.vat > wasVat) this.inflationShock += (p.vat - wasVat) * 0.3;
    if (wasVat < 0.25 && p.vat >= 0.25 && !this.vatAnnounced) {
      this.vatAnnounced = true;
      this.computeBudget();
      this.news("vatIntroduced", { rate: fmt(this.policyTarget.vat), revenue: Math.round((this.v.gdp * 0.55 * this.policyTarget.vat) / 100 * 0.9) });
    }
    if (p.vat < 0.25) this.vatAnnounced = false;

    // 2. temporary shocks fade
    this.approvalMood *= 0.88;
    this.tourismShock *= 0.85;
    this.inflationShock *= 0.8;
    this.gdpShock *= 0.9;
    this.honeymoon *= 0.95;

    const noise = (amt: number) => (this.rand() * 2 - 1) * amt;

    // 3. strikes bite
    if (this.striking) {
      this.gdpShock -= 0.006;
      this.tourismShock -= 0.015;
      v.unrest = clamp(v.unrest + 3, 0, 100);
      this.approvalMood -= 0.8;
      this.marks.strike = this.month;
    }

    // 4. tourism
    const mktF = 0.86 + 0.14 * Math.sqrt(p.marketing / 4);
    const envF = 1 + (v.environment - 70) * 0.006;
    const infraF = 1 + (v.infrastructure - 55) * 0.004;
    const priceF = 1 - Math.max(-1, v.inflation - 2.5) * 0.02;
    const protF = 1 - (p.protection - 50) * 0.0006;
    const ministerF = 1 + (this.deptSkill("tourism") - 1) * 0.06;
    const visTarget = this.baseVisitors * this.tourismBase * mktF * envF * infraF * priceF * protF * ministerF * (1 + this.tourismShock);
    v.visitors = Math.max(0.5, v.visitors + (visTarget - v.visitors) * 0.25 + noise(0.08));
    const visRatio = v.visitors / this.baseVisitors;

    // 5. economy
    const gdpTarget = this.baseGdp * (0.5 + 0.5 * visRatio) * (1 - (p.tax - 15) * 0.006) * (1 - p.vat * 0.002) *
      (1 + (v.infrastructure - 55) * 0.002) * (1 + this.gdpShock);
    v.gdp += (gdpTarget - v.gdp) * 0.2;

    const uTarget = 6.5 - (visRatio - 1) * 14 - (p.infraSpend - 10) * 0.07 - (p.servicesSpend - 25) * 0.03 +
      (p.tax - 15) * 0.06 + p.vat * 0.02 - this.gdpShock * 20 + (p.protection - 50) * 0.005;
    v.unemployment = clamp(v.unemployment + (uTarget - v.unemployment) * 0.15 + noise(0.05), 0.5, 35);

    const iTarget = 2.5 + (p.importDuty - 12) * 0.12 + (p.tax - 15) * 0.03 + p.vat * 0.03 + this.inflationShock + (visRatio - 1) * 2;
    v.inflation = clamp(v.inflation + (iTarget - v.inflation) * 0.2 + noise(0.04), -3, 30);

    // 6. slow-moving stocks (ministers make their departments work better or worse)
    const infraDelta = (p.infraSpend - 10) * 0.06 * (p.infraSpend > 10 ? ((100 - v.infrastructure) / 45) * this.deptSkill("infrastructure") : 1);
    v.infrastructure = clamp(v.infrastructure + infraDelta, 0, 100);
    const servDelta = (p.servicesSpend - 25) * 0.05 * (p.servicesSpend > 25 ? ((100 - v.services) / 45) * this.deptSkill("health") : 1);
    v.services = clamp(v.services + servDelta, 0, 100);
    const envDelta = (p.protection - 50) * 0.01 * (p.protection > 50 ? ((100 - v.environment) / 30) * this.deptSkill("environment") : 1) -
      (visRatio - 1) * 0.4;
    v.environment = clamp(v.environment + envDelta, 0, 100);
    if (p.infraSpend > 13 || this.markRecent("construction", 12)) this.marks.cranes = this.month;

    // 7. budget
    this.computeBudget();
    v.debt = Math.max(0, v.debt + this.budget.deficit / 12);
    v.debtPct = (v.debt / v.gdp) * 100;

    // 8. people
    v.population = Math.round(v.population + (15200 * 0.0004) - Math.max(0, v.unemployment - 6) * 4 + noise(3));

    // 9. unions
    this.stepUnion(noise);

    // 10. the sales tax debate
    this.stepVatOpinion(noise);

    // 11. approval
    let pledgePart = 0;
    for (const pl of this.pledges) {
      const f = this.factor(pl.factorId)!;
      const s = clamp(this.pledgeScore(pl), -2.5, 1);
      const sting = s < 0 ? 1 + 0.5 * Math.max(0, pl.ambition) : 1;
      pledgePart += f.weight * s * sting * 0.6;
    }
    const gap = this.vatGap();
    const vatPart = -clamp(gap, -20, 40) * rules.vat.opinionWeight[this.vatLoud];
    const mood = -Math.max(0, v.unemployment - 5) * 1.0 - Math.max(0, v.inflation - 3) * 1.5 -
      (p.tax - 15) * 0.4 - Math.max(0, p.importDuty - 12) * 0.15 - p.vat * 0.15 + (p.servicesSpend - 25) * 0.05 -
      Math.max(0, v.debtPct - 65) * 0.3;
    const aTarget = clamp(50 + this.honeymoon + pledgePart + mood + vatPart + this.approvalMood, 3, 92);
    v.approval = clamp(v.approval + (aTarget - v.approval) * 0.15 + noise(0.6), 1, 99);

    // 12. unrest
    const uTargetUnrest = clamp(8 + (v.unemployment - 6) * 5 + (v.inflation - 3) * 5 + (45 - v.approval) * 1.0 +
      Math.max(0, p.tax - 18) * 1.5 + Math.max(0, v.unionPressure - 50) * 0.3, 0, 100);
    v.unrest = clamp(v.unrest + (uTargetUnrest - v.unrest) * 0.15, 0, 100);
    if (v.unrest > 45) this.marks.protest = this.month;

    // 13. MPs
    const cab = rules.cabinet;
    for (const s of this.seats) {
      if (!s.held || s.pm) continue;
      let t = 60 + (v.approval - 45) * 1.0;
      const issue = this.pledges.find((x) => x.factorId === s.issue);
      if (issue) {
        const r = this.rag(s.issue);
        t += r === "green" ? 10 : r === "red" ? -12 : 0;
      }
      if (s.portfolio) t += cab.ministerLoyaltyBonus;
      else if (s.cv.skill >= 4) t += cab.passedOverLoyalty; // talented backbenchers resent being overlooked
      if (s.rival) t -= 15;
      s.loyalty = clamp(s.loyalty + (t - s.loyalty) * 0.1 + noise(1), 0, 100);
    }

    // 14. events, weather and news
    this.rollEvents();
    this.seasonNews();
    this.planWeather();
    this.pledgeNews();
    this.warnings();
    this.ambientNews();
    this.updatePolls(true);
    this.record();

    // 15. ways to lose
    if (v.debtPct >= rules.bankruptcyDebtPct) return this.lose("bankruptcy", "bankruptcy");

    if (v.unrest >= rules.unrestResignation) {
      this.unrestCounter += 1;
      if (this.unrestCounter >= rules.unrestResignationMonths) return this.lose("resignation", "resignation");
    } else this.unrestCounter = 0;

    const lostMajority = this.govSeats - this.rebels.length <= Math.floor(this.data.island.houseSeats / 2);
    if (this.rebels.length > 0 && !lostMajority && this.rand() < 0.3) this.news("rebels", { count: this.rebels.length });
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

  private stepUnion(noise: (a: number) => number) {
    const v = this.v;
    const p = this.policyEffective;
    const u = this.data.rules.union;
    const target = clamp(30 + (v.inflation - 2.5) * 12 + Math.max(0, 25 - p.servicesSpend) * 2 +
      Math.max(0, p.tax - 15) * 1.5 + p.vat * 1.5 + (v.unemployment < 5 ? 8 : 0) - (v.unemployment > 9 ? 8 : 0) +
      Math.min(25, (this.month - this.lastPayDeal) * 0.5), 0, 100); // pay claims build up the longer since the last deal
    v.unionPressure = clamp(v.unionPressure + (target - v.unionPressure) * 0.1 + noise(1.5), 0, 100);

    if (this.striking) {
      this.strikeMonths -= 1;
      if (this.strikeMonths <= 0) {
        this.strikeMonths = 0;
        v.unionPressure = clamp(v.unionPressure - 20, 0, 100);
        this.news("strikeEnds");
      } else {
        this.news("strikeContinues");
        if (!this.pending && this.month - this.strikeOfferedMonth >= 2) {
          const ev = this.data.events.find((e) => e.trigger === "strike");
          if (ev) { this.strikeOfferedMonth = this.month; this.fireEvent(ev); }
        }
      }
      return;
    }
    if (!this.pending && !this.inPurdah && v.unionPressure >= u.demandThreshold && this.month >= this.unionCooldownUntil) {
      const ev = this.data.events.find((e) => e.trigger === "union");
      if (ev) {
        this.unionCooldownUntil = this.month + u.demandCooldownMonths;
        this.fireEvent(ev);
      }
    }
  }

  startStrike() {
    const u = this.data.rules.union;
    this.strikeMonths = u.strikeMonthsMin + Math.floor(this.rand() * (u.strikeMonthsMax - u.strikeMonthsMin + 1)) + 1;
    this.strikeOfferedMonth = this.month;
    this.marks.strike = this.month;
    this.news("strikeStart");
  }

  private stepVatOpinion(noise: (a: number) => number) {
    const v = this.v;
    const p = this.policyEffective;
    // Business lobby: high debt, deficits and income tax make VAT look like the lesser evil.
    // Unions: inflation and union anger turn people against it.
    const base = 38 + (v.debtPct - 45) * 0.4 + Math.max(0, this.budget.deficit) * 0.8 + (p.tax - 15) * 1.0 -
      (v.inflation - 2.5) * 4 - Math.max(0, v.unionPressure - 30) * 0.15 +
      (p.vat > 0 ? (v.services - 55) * 0.3 + (v.infrastructure - 55) * 0.2 : 0); // people warm to VAT if they see what it pays for
    v.vatSupport = clamp(v.vatSupport + (clamp(base, 5, 90) - v.vatSupport) * 0.08 + noise(1.5), 2, 98);

    if (this.vatStance !== "none") {
      const gap = this.vatGap();
      const sign = gap > 3 ? 1 : gap < -3 ? -1 : 0;
      if (sign !== 0 && sign !== this.vatGapSign) {
        this.news(sign > 0 ? "vatOpinionTurns" : "vatOpinionBacks");
        this.vatGapSign = sign;
      }
    }
  }

  /** Pledge tally as voters would judge it today: early in the term by trajectory, near the end by results. */
  private pledgeTally(final: boolean): { kept: number; broken: number; swing: number } {
    const vr = this.data.rules.vat;
    let kept = 0, broken = 0, swing = 0;
    for (const p of this.pledges) {
      const r = final ? this.finalRag(p) : this.rag(p.factorId);
      if (r === "green") { kept++; swing += 1; }
      if (r === "red") {
        broken++;
        swing -= 2.5 + (p.custom && p.ambition > 0 ? 1.5 * Math.min(p.ambition, 3) : 0);
      }
    }
    // the VAT pledge: promised it but never brought it in
    if (this.vatStance === "for" && this.vatUturns === 0 && this.policyEffective.vat < 0.5) {
      if (final) { broken++; swing -= vr.brokenPledgeVotePenalty[this.vatLoud]; }
    } else if (this.vatStance !== "none" && this.vatUturns === 0) kept++;
    return { kept, broken, swing };
  }

  /** Expected government vote share if the election were held now (no luck included). */
  projectedShare(): number {
    const elapsed = clamp((this.monthFloat - this.termStart) / Math.max(1, this.electionMonth - this.termStart), 0, 1);
    const early = this.pledgeTally(false).swing;
    const late = this.earlyElection ? early : this.pledgeTally(true).swing;
    const w = elapsed * elapsed; // voters judge results more as polling day nears
    const pledgeSwing = early * (1 - w) + late * w;
    const vatSwing = -clamp(this.vatGap(), -15, 30) * 0.1 * (this.vatLoud === "loud" ? 1.5 : 1);
    return clamp(0.55 * this.v.approval + 22.5 + pledgeSwing + vatSwing - this.vatTrustPenalty - this.earlyVotePenalty, 5, 95);
  }

  private updatePolls(withNoise: boolean) {
    const v = this.v;
    const n = withNoise ? (this.rand() * 2 - 1) * 1.2 : 0;
    const gov = this.pledges.length ? clamp(this.projectedShare() + n, 5, 92) : 50;
    const others = 6 + (withNoise ? this.rand() * 2 : 1);
    v.pollGov = gov;
    v.pollOpp = clamp(100 - gov - others, 3, 95);
  }

  private computeBudget() {
    const p = this.policyEffective;
    const v = this.v;
    const finance = 0.9 + 0.1 * this.deptSkill("finance");
    const taxRev = v.gdp * (p.tax / 100) * 0.8 * finance;
    const imports = v.gdp * 0.6 * Math.max(0.3, 1 - (p.importDuty - 12) * 0.012);
    const dutyRev = imports * (p.importDuty / 100);
    const vatRevenue = v.gdp * 0.55 * (p.vat / 100) * 0.9 * finance;
    const levy = v.visitors * 12 * 0.05;
    const rate = 0.04 + Math.max(0, v.debtPct - 70) * 0.0015;
    const interest = v.debt * rate;
    const spending = 30 + p.marketing + p.infraSpend + p.servicesSpend + p.protection * 0.03 + this.extraSpending + interest;
    const revenue = taxRev + dutyRev + levy + vatRevenue;
    this.budget = { revenue, spending, deficit: spending - revenue, interest, vatRevenue };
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
    const def = this.data.headlines.system[key] ?? key;
    this.lost = { reason, text: this.fill(typeof def === "string" ? def : def.text) };
    this.phase = "over";
    this.frozen = false;
    this.pending = null;
  }

  // ---------- weather ----------

  /** Forecast for the next three months. Next month's storm is decided now, so the forecast can warn. */
  private planWeather() {
    const isl = this.data.island;
    const nextCm = this.calendarMonth(this.month + 1);
    if (this.forecast.length === 0 || this.forecast[0].month !== this.month + 1) {
      const inSeason = isl.stormSeason.includes(nextCm);
      const peak = isl.stormPeak.includes(nextCm);
      const risk = inSeason ? (this.scenario.hurricaneRiskPerMonth ?? 0.04) * (peak ? 1.6 : 0.6) : 0;
      this.stormComing = this.rand() < risk;
      this.stormWatchFalse = !this.stormComing && peak && this.rand() < 0.15;
      if (this.stormComing || this.stormWatchFalse) this.news("stormWatch");
    }
    this.forecast = [1, 2, 3].map((i) => {
      const m = this.month + i;
      const cm = this.calendarMonth(m);
      const inSeason = isl.stormSeason.includes(cm);
      const peak = isl.stormPeak.includes(cm);
      const wet = isl.wetSeason.includes(cm);
      const tempC = isl.monthlyTempC[cm - 1];
      if (i === 1 && (this.stormComing || this.stormWatchFalse)) {
        return { month: m, label: "Hurricane watch", icon: "hurricane", tempC, stormRisk: "watch" };
      }
      // deterministic per month so the forecast doesn't flicker
      const r = pseudo(m * 7919 + this.settings.seed);
      const icon: Forecast["icon"] = wet ? (r < 0.35 ? "showers" : r < 0.55 ? "rain" : r < 0.8 ? "partly" : "sun")
        : (r < 0.6 ? "sun" : r < 0.9 ? "partly" : "showers");
      const label = { sun: "Sunny", partly: "Sunny spells", showers: "Showers", rain: "Heavy rain", storm: "Stormy", hurricane: "Hurricane watch" }[icon];
      const stormRisk: Forecast["stormRisk"] = peak ? "high" : inSeason ? "moderate" : "low";
      return { month: m, label, icon, tempC, stormRisk };
    });
  }

  private seasonNews() {
    const cm = this.calendarMonth();
    const isl = this.data.island;
    if (cm === isl.stormSeason[0]) this.news("stormSeasonStart");
    if (cm === isl.stormPeak[0]) this.news("stormSeasonPeak");
    if (cm === (isl.stormSeason[isl.stormSeason.length - 1] % 12) + 1) this.news("stormSeasonEnd");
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
        case "vatOpinion": v.vatSupport = clamp(v.vatSupport + val, 2, 98); break;
        case "unionPressure": v.unionPressure = clamp(v.unionPressure + val, 0, 100); if (val < 0) this.lastPayDeal = this.month; break;
        case "strikeRisk": if (!this.striking && this.rand() < val) this.startStrike(); else if (!this.striking) this.news("strikeAverted"); break;
        case "endStrike": if (this.striking) { this.strikeMonths = 0; this.news("strikeEnds"); } break;
        case "mapFlag": this.flags[val] = (this.flags[val] ?? 0) + 1; this.marks[val] = this.month; break;
        case "allLoyalty": for (const s of this.seats) if (s.held && !s.pm) s.loyalty = clamp(s.loyalty + val, 0, 100); break;
        case "mpLoyalty": {
          const s = this.seats.find((x) => x.id === seatId);
          if (s) s.loyalty = clamp(s.loyalty + val, 0, 100);
          break;
        }
        case "sackMp": if (seatId) this.sack(seatId, true); break;
        case "gamble": {
          const ok = this.rand() >= val;
          this.applyEffects(ok ? e.gambleWin ?? {} : e.gambleFail ?? {}, seatId);
          if (!ok) this.pushHeadline("Bank cuts ties with island lenders. Businesses scramble to pay suppliers", { urgent: true, tone: "bad", alert: true });
          break;
        }
      }
    }
  }

  private rollEvents() {
    // hurricanes were decided a month ahead by the forecast
    if (this.stormComing) {
      this.stormComing = false;
      this.hurricane();
    } else if (this.stormWatchFalse) {
      this.stormWatchFalse = false;
      this.news("stormFalseAlarm");
    }
    if (this.pending) return;

    // ministers with a hidden past may be caught out
    const ministers = this.seats.filter((s) => s.held && s.portfolio);
    for (const m of ministers) {
      if (this.rand() < m.cv.scandalRisk * this.data.rules.cabinet.scandalChancePerMonth) {
        const ev = this.data.events.find((e) => e.trigger === "scandal");
        if (ev && !this.inPurdah) { this.fireEvent(ev, m); return; }
      }
    }

    const cm = this.calendarMonth();
    const candidates = this.data.events.filter((ev) => {
      if (ev.kind === "hurricane" || ev.trigger || !ev.probability) return false;
      if ((ev.minMonth ?? 0) > this.month) return false;
      if (ev.once && this.eventsDone.includes(ev.id)) return false;
      const last = this.eventLastMonth[ev.id];
      if (last !== undefined && this.month - last < (ev.cooldown ?? 12)) return false;
      if (ev.months && !ev.months.includes(cm)) return false;
      if (ev.condition && !this.evalCondition(ev.condition)) return false;
      if (ev.choices && this.inPurdah) return false;
      return true;
    });
    for (const ev of candidates) {
      if (this.rand() < ev.probability!) {
        this.fireEvent(ev);
        break; // at most one random event a month
      }
    }
  }

  fireEvent(ev: EventDef, target?: Seat) {
    if (!this.eventsDone.includes(ev.id)) this.eventsDone.push(ev.id);
    this.eventLastMonth[ev.id] = this.month;
    const seat = target;
    const pf = seat?.portfolio ? this.data.cabinet.portfolios.find((x) => x.id === seat.portfolio) : undefined;
    const vars: Record<string, string> = { mp: seat?.mp ?? "", portfolio: pf?.name ?? "" };
    if (ev.headline) {
      const tone = ev.tone ?? (ev.choices ? "bad" : "neutral");
      this.pushHeadline(this.fill(ev.headline, vars), { urgent: !!ev.choices, tone });
    }
    if (ev.effects) this.applyEffects(ev.effects, seat?.id);
    if (ev.choices) {
      this.pending = {
        eventId: ev.id, title: this.fill(ev.title ?? "", vars), text: this.fill(ev.text ?? "", vars),
        choices: ev.choices, defaultChoice: ev.default ?? 0,
        deadlineMonth: this.monthFloat + this.decisionLimit, mp: seat?.mp, seatId: seat?.id, vars,
      };
    }
  }

  hurricane(forceCat?: number) {
    const r = this.rand();
    const cat = forceCat ?? (r < 0.4 ? 1 : r < 0.65 ? 2 : r < 0.83 ? 3 : r < 0.95 ? 4 : 5);
    const name = HURRICANE_NAMES[this.hurricaneIndex++ % HURRICANE_NAMES.length];
    const resilience = clamp(1 - (this.v.infrastructure - 55) / 150, 0.5, 1.4);
    const cost = Math.round(cat * cat * 0.8 * resilience);
    const ev = this.data.events.find((e) => e.kind === "hurricane");
    this.applyEffects({
      infrastructure: -cat * 1.8 * resilience, environment: -cat * 1.2, services: -cat * 0.6,
      tourismShock: -0.04 * cat, debt: cost, unrest: cat * 2, gdpShock: -0.01 * cat, approval: -cat * 0.3,
    });
    this.lastHurricane = { month: this.month, cat, name };
    this.marks.hurricane = this.month;
    if (ev?.headline) this.pushHeadline(this.fill(ev.headline, { name, cat }), { urgent: true, tone: "bad", alert: true });
    if (ev?.followUp) this.pushHeadline(this.fill(ev.followUp, { name, cat, cost }), { tone: "bad" });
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
    if (this.rand() < 0.4) {
      const options = this.data.headlines.conditional.filter(
        (h) => this.evalCondition(h.when) && this.month - (this.headlineLast[h.text] ?? -99) >= 8,
      );
      if (options.length) {
        const h = options[Math.floor(this.rand() * options.length)];
        this.headlineLast[h.text] = this.month;
        this.pushHeadline(this.fill(h.text), { tone: h.tone });
        return;
      }
    }
    if (this.rand() < 0.35) {
      const f = this.data.headlines.flavour;
      this.pushHeadline(this.fill(f[Math.floor(this.rand() * f.length)]));
    }
  }

  // ---------- elections ----------

  runElection(): ElectionResult {
    const { kept, broken } = this.pledgeTally(!this.earlyElection);
    this.monthFloat = Math.max(this.monthFloat, this.electionMonth);
    const share = clamp(this.projectedShare() + (this.rand() * 4 - 2), 5, 95);
    const others = 6 + this.rand() * 3;
    const seats = this.seats.map((s) => {
      const sShare = clamp(share + s.lean + (this.rand() * 6 - 3), 1, 99);
      return { s, share: sShare, won: sShare > 50 };
    });
    const seatsWon = seats.filter((x) => x.won).length;
    const won = seatsWon > this.data.island.houseSeats / 2;
    const result: ElectionResult = {
      voteShare: share, oppShare: clamp(100 - share - others, 1, 95), seatsWon, won, early: this.earlyElection,
      brokenPledges: broken, keptPledges: kept,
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
      x.s.held = x.won || x.s.pm; // the PM's own seat result is not modelled
      if (!x.s.held) x.s.portfolio = null;
      x.s.lastShare = x.share;
    }
    this.termNumber += 1;
    this.news("newTerm", { seats: seatsWon, term: this.termNumber }, true);
    this.phase = "manifesto";
    this.freezeCooldownUntil = -1;
    this.strikeMonths = 0;
    return result;
  }

  get score(): number {
    return Math.round(this.monthsInPower * (1 + (this.scenario.difficulty - 1) * 0.5));
  }
}

export function monthName(cm: number): string {
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][cm - 1];
}

function pseudo(n: number): number {
  const x = Math.sin(n) * 10000;
  return x - Math.floor(x);
}

export function roundTo(v: number, step: number): number {
  return Math.round(v / step) * step;
}

export function fmt(v: number, decimals = 1): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(decimals);
}

export type { ChoiceDef, CvDef };
