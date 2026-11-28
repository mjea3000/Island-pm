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

export interface ConstituencyDef {
  id: string;
  name: string;
  lean: number;
  held: boolean;
  mp: string;
  issue: string;
  pm?: boolean;
  rival?: boolean;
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

export interface ChoiceDef {
  label: string;
  effects: Effects;
  headline?: string;
}

export interface EventDef {
  id: string;
  kind?: "hurricane";
  title?: string;
  text?: string;
  probability?: number;
  minMonth?: number;
  once?: boolean;
  cooldown?: number;
  condition?: string;
  months?: number[];
  needsMp?: boolean;
  headline?: string;
  followUp?: string;
  effects?: Effects;
  choices?: ChoiceDef[];
  default?: number;
}

export interface HeadlinesDef {
  conditional: { when: string; text: string }[];
  flavour: string[];
  system: Record<string, string>;
}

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
}

export interface GameData {
  island: IslandDef;
  factors: FactorDef[];
  policies: PolicyDef[];
  scenarios: ScenarioDef[];
  events: EventDef[];
  headlines: HeadlinesDef;
  rules: RulesDef;
}

export type FactorId =
  | "visitors"
  | "unemployment"
  | "debtPct"
  | "inflation"
  | "infrastructure"
  | "services"
  | "environment";

export type PolicyId = "tax" | "importDuty" | "marketing" | "infraSpend" | "servicesSpend" | "protection";

export type Rag = "green" | "amber" | "red";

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
  lastShare?: number;
}

export interface Headline {
  text: string;
  month: number;
  urgent: boolean;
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
}

export type LossReason = "election" | "bankruptcy" | "noConfidence" | "coup" | "resignation";

export interface ElectionResult {
  voteShare: number;
  seatsWon: number;
  seats: { name: string; share: number; won: boolean }[];
  won: boolean;
  early: boolean;
  brokenPledges: number;
  keptPledges: number;
}

export interface Settings {
  msPerMonth: number;
  termMonths: number;
  relaxed: boolean; // pausable (untimed) mode
  seed: number;
}

export type Phase = "manifesto" | "running" | "election" | "over";
