// Shapes of the JSON data files in /data and of the running game state.

export interface IslandDef {
  name: string;
  capital: string;
  demonym: string;
  currency: string;
  startYear: number;
  startMonth: number;
  houseSeats: number;
  opposition: { name: string; leader: string };
  union: { name: string; boss: string; title: string };
  touristSeason: number[];
  stormSeason: number[];
  stormPeak: number[];
  wetSeason: number[];
  monthlyTempC: number[];
}

export interface FactorDef {
  id: FactorId;
  name: string;
  unit: string;
  decimals: number;
  higherIsBetter: boolean;
  pledgeable: boolean;
  tolerance: number;
  defaultImprovement: number;
  minTarget: number;
  maxTarget: number;
  step: number;
  weight: number;
  pledgeText: string;
  description: string;
}

export interface PolicyDef {
  id: PolicyId;
  name: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  lagMonths: number;
  description: string;
}

export interface CvDef {
  background: string;
  skill: number; // 1..5
  scandalRisk: number; // 0..1, hidden from the player
}

export interface ConstituencyDef {
  id: string;
  name: string;
  lean: number;
  held: boolean;
  mp: string;
  issue: string;
  pm?: boolean;
  rival?: boolean;
  cv: CvDef;
}

export interface ScenarioDef {
  id: string;
  name: string;
  difficulty: number;
  available: boolean;
  blurb: string;
  start?: Record<string, number>;
  policies?: Record<PolicyId, number>;
  hurricaneRiskPerMonth?: number;
  worldShockRisk?: number;
  rival?: string;
  constituencies?: ConstituencyDef[];
}

export type Effects = Record<string, any>;
export type Tone = "good" | "bad" | "neutral";

export interface ChoiceDef {
  label: string;
  effects: Effects;
  headline?: string;
  tone?: Tone;
}

export interface EventDef {
  id: string;
  kind?: "hurricane";
  trigger?: "union" | "strike" | "scandal";
  title?: string;
  text?: string;
  probability?: number;
  minMonth?: number;
  once?: boolean;
  cooldown?: number;
  condition?: string;
  months?: number[];
  headline?: string;
  tone?: Tone;
  followUp?: string;
  effects?: Effects;
  choices?: ChoiceDef[];
  default?: number;
}

export type SystemHeadline = string | { text: string; tone?: Tone; alert?: boolean };

export interface HeadlinesDef {
  tickerStyles: Record<Tone, { symbol: string; color: string }> & { flashSeconds: number };
  conditional: { when: string; text: string; tone?: Tone }[];
  flavour: string[];
  system: Record<string, SystemHeadline>;
}

export interface PortfolioDef {
  id: PortfolioId;
  name: string;
  short: string;
  area: string;
}

export type PortfolioId = "finance" | "tourism" | "health" | "infrastructure" | "environment";

export interface RulesDef {
  purdahMonths: number;
  earlyElectionCampaignMonths: number;
  freezeAllowanceMonths: number;
  freezeCooldownMonths: number;
  decisionTimeLimitMonths: number;
  bankruptcyDebtPct: number;
  unrestResignation: number;
  unrestResignationMonths: number;
  rebelLoyalty: number;
  coupApproval: number;
  coupBackers: number;
  coupMonths: number;
  warnings: Record<string, number[]>;
  vat: {
    uTurnApproval: Record<Loudness, number>;
    uTurnVotePenalty: Record<Loudness, number>;
    uTurnLoyalty: Record<Loudness, number>;
    brokenPledgeVotePenalty: Record<Loudness, number>;
    opinionWeight: Record<Loudness, number>;
  };
  union: { demandThreshold: number; demandCooldownMonths: number; strikeMonthsMin: number; strikeMonthsMax: number };
  cabinet: {
    appointLoyalty: number;
    sackLoyalty: number;
    droppedLoyalty: number;
    passedOverLoyalty: number;
    ministerLoyaltyBonus: number;
    scandalChancePerMonth: number;
  };
}

export interface GameData {
  island: IslandDef;
  factors: FactorDef[];
  policies: PolicyDef[];
  scenarios: ScenarioDef[];
  events: EventDef[];
  headlines: HeadlinesDef;
  rules: RulesDef;
  cabinet: { portfolios: PortfolioDef[] };
}

export type FactorId =
  | "visitors"
  | "unemployment"
  | "debtPct"
  | "inflation"
  | "infrastructure"
  | "services"
  | "environment";

export type PolicyId = "tax" | "importDuty" | "marketing" | "infraSpend" | "servicesSpend" | "protection" | "vat";

export type Rag = "green" | "amber" | "red";

export type VatStance = "for" | "against" | "none";
export type Loudness = "quiet" | "loud";

export interface Pledge {
  factorId: FactorId;
  target: number;
  startValue: number;
  defaultTarget: number;
  custom: boolean; // the player typed this number themselves
  ambition: number; // >0 means more ambitious than the default, in "tolerance" units
}

export interface Seat {
  id: string;
  name: string;
  lean: number;
  held: boolean;
  mp: string;
  issue: string;
  pm: boolean;
  rival: boolean;
  loyalty: number; // 0..100, only meaningful while held
  cv: CvDef;
  portfolio: PortfolioId | null;
  lastShare?: number;
}

export interface Headline {
  text: string;
  month: number;
  urgent: boolean;
  tone: Tone;
  alert: boolean; // serious red item: flashes briefly and sounds the alarm
}

export interface PendingDecision {
  eventId: string;
  title: string;
  text: string;
  choices: ChoiceDef[];
  defaultChoice: number;
  deadlineMonth: number; // fractional month
  mp?: string;
  seatId?: string;
  vars?: Record<string, string>;
}

export type LossReason = "election" | "bankruptcy" | "noConfidence" | "coup" | "resignation";

export interface ElectionResult {
  voteShare: number;
  oppShare: number;
  seatsWon: number;
  seats: { name: string; share: number; won: boolean }[];
  won: boolean;
  early: boolean;
  brokenPledges: number;
  keptPledges: number;
}

export interface Forecast {
  month: number;
  label: string;
  icon: "sun" | "partly" | "showers" | "rain" | "storm" | "hurricane";
  tempC: number;
  stormRisk: "low" | "moderate" | "high" | "watch";
}

export interface Settings {
  msPerMonth: number;
  termMonths: number;
  relaxed: boolean; // pausable (untimed) mode
  seed: number;
}

export type Phase = "manifesto" | "cabinet" | "running" | "election" | "over";
