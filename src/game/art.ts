// Drawings made in code (SVG strings): faces, the island map, dials, charts, weather icons.
import type { Game } from "./engine";
import type { Forecast } from "./types";

// ---------------- helpers ----------------

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const pick = <T>(arr: T[], n: number) => arr[n % arr.length];

// ---------------- faces ----------------

export type Mood = "happy" | "content" | "uneasy" | "angry";

export function moodFromLoyalty(loyalty: number): Mood {
  return loyalty >= 65 ? "happy" : loyalty >= 45 ? "content" : loyalty >= 30 ? "uneasy" : "angry";
}
export const moodLabel: Record<Mood, string> = { happy: "Loyal", content: "Steady", uneasy: "Restless", angry: "Rebellious" };

const SKIN = ["#f1c9a5", "#e0ac83", "#c68a5e", "#a0673f", "#7a4a2a", "#5a3720"];
const HAIR = ["#1b1410", "#3a2416", "#6b4423", "#a8a8a8", "#2b2b2b", "#8a5a2b"];
const SHIRT = ["#2e6f95", "#7a4e9c", "#2f8f6b", "#b5543c", "#44515e", "#a07a2a"];

/** A simple cartoon portrait. The same name always gives the same face; mood changes the expression. */
export function face(name: string, mood: Mood, size = 48, opts: { star?: boolean; badge?: string } = {}): string {
  const h = hash(name);
  const skin = pick(SKIN, h);
  const hair = pick(HAIR, h >>> 3);
  const shirt = pick(SHIRT, h >>> 6);
  const style = (h >>> 9) % 5;
  const glasses = ((h >>> 12) % 4) === 0;
  const bg = { happy: "#1d4d3a", content: "#24384a", uneasy: "#4d3b17", angry: "#5a1f22" }[mood];
  const mouth = {
    happy: `<path d="M19 33 Q24 38 29 33" stroke="#3a1a10" stroke-width="1.8" fill="none" stroke-linecap="round"/>`,
    content: `<path d="M19.5 34 Q24 35.5 28.5 34" stroke="#3a1a10" stroke-width="1.7" fill="none" stroke-linecap="round"/>`,
    uneasy: `<path d="M19.5 35 Q24 33.5 28.5 35" stroke="#3a1a10" stroke-width="1.7" fill="none" stroke-linecap="round"/>`,
    angry: `<path d="M19 36 Q24 31.5 29 36" stroke="#3a1a10" stroke-width="1.9" fill="none" stroke-linecap="round"/>`,
  }[mood];
  const brows = {
    happy: `<path d="M16.5 21 Q19 19.5 21.5 21 M26.5 21 Q29 19.5 31.5 21" stroke="${hair}" stroke-width="1.5" fill="none"/>`,
    content: `<path d="M16.5 21.2 H21.5 M26.5 21.2 H31.5" stroke="${hair}" stroke-width="1.5"/>`,
    uneasy: `<path d="M16.5 21.5 Q19 20.5 21.5 20.8 M26.5 20.8 Q29 20.5 31.5 21.5" stroke="${hair}" stroke-width="1.5" fill="none"/>`,
    angry: `<path d="M16.5 19.8 L21.5 22 M26.5 22 L31.5 19.8" stroke="${hair}" stroke-width="1.8"/>`,
  }[mood];
  const hairShapes = [
    `<path d="M13 22 Q12 9 24 9 Q36 9 35 22 Q33 14 24 14 Q15 14 13 22Z" fill="${hair}"/>`,
    `<path d="M12 26 Q10 8 24 8 Q38 8 36 26 L34 26 Q34 14 24 14 Q14 14 14 26Z" fill="${hair}"/><circle cx="24" cy="7" r="4" fill="${hair}"/>`,
    `<path d="M15 17 Q24 11 33 17" stroke="${hair}" stroke-width="2" fill="none"/>`,
    `<circle cx="24" cy="15" r="12.5" fill="${hair}"/>`,
    `<path d="M12 30 Q9 8 24 8 Q39 8 36 30 L33 30 Q34 15 24 15 Q14 15 15 30Z" fill="${hair}"/>`,
  ];
  const glassesSvg = glasses
    ? `<g stroke="#222" stroke-width="1" fill="rgba(255,255,255,.15)"><circle cx="19" cy="25" r="3.2"/><circle cx="29" cy="25" r="3.2"/><path d="M22.2 25 H25.8"/></g>`
    : "";
  const flush = mood === "angry" ? `<circle cx="17" cy="30" r="2.2" fill="#d65050" opacity=".45"/><circle cx="31" cy="30" r="2.2" fill="#d65050" opacity=".45"/>` : "";
  const star = opts.star ? `<path d="M40 3 l2.2 4.6 5 .6-3.7 3.4 1 4.9L40 14l-4.5 2.5 1-4.9-3.7-3.4 5-.6Z" fill="#f4b942" stroke="#5a3d00" stroke-width=".6"/>` : "";
  const badge = opts.badge ? `<rect x="0" y="38" width="48" height="10" fill="rgba(0,0,0,.55)"/><text x="24" y="45.6" font-size="6.5" text-anchor="middle" fill="#fff" font-family="sans-serif">${opts.badge}</text>` : "";
  return `<svg class="face" width="${size}" height="${size}" viewBox="0 0 48 48" role="img" aria-label="${mood}">
    <rect width="48" height="48" rx="8" fill="${bg}"/>
    <path d="M6 48 Q8 38 24 38 Q40 38 42 48Z" fill="${shirt}"/>
    <rect x="20" y="33" width="8" height="6" fill="${skin}"/>
    ${style === 3 ? hairShapes[3] : ""}
    <ellipse cx="24" cy="25" rx="11" ry="12.5" fill="${skin}"/>
    ${style !== 3 ? hairShapes[style] : ""}
    ${brows}
    <circle cx="19" cy="25" r="1.4" fill="#1a1a1a"/><circle cx="29" cy="25" r="1.4" fill="#1a1a1a"/>
    ${glassesSvg}${flush}${mouth}${star}${badge}
  </svg>`;
}

// ---------------- dial ----------------

/** Semicircle gauge. `value` 0..100; `bands` are colours for the arc from left to right. */
export function dial(id: string, value: number, bands: [number, string][]): string {
  const arc = (a0: number, a1: number, color: string) => {
    const r = 34;
    const p = (a: number) => [50 + r * Math.cos(Math.PI * (1 - a)), 44 - r * Math.sin(Math.PI * (1 - a))];
    const [x0, y0] = p(a0);
    const [x1, y1] = p(a1);
    return `<path d="M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}" stroke="${color}" stroke-width="7" fill="none"/>`;
  };
  let prev = 0;
  const arcs = bands.map(([to, color]) => { const s = arc(prev / 100, to / 100, color); prev = to; return s; }).join("");
  const angle = -90 + (Math.max(0, Math.min(100, value)) / 100) * 180;
  return `<svg class="dial" viewBox="0 0 100 50">${arcs}
    <g class="needle" id="${id}" style="transform: rotate(${angle}deg)"><path d="M50 44 L48.5 42 L50 14 L51.5 42Z" fill="var(--text)"/></g>
    <circle cx="50" cy="44" r="3.5" fill="var(--text)"/></svg>`;
}
export function setDial(id: string, value: number) {
  const el = document.getElementById(id);
  if (el) el.style.transform = `rotate(${-90 + (Math.max(0, Math.min(100, value)) / 100) * 180}deg)`;
}

// ---------------- charts ----------------

export function sparkline(values: number[], higherIsBetter: boolean, minSpan = 0): string {
  const vals = values.slice(-36);
  if (vals.length < 2) return `<svg class="spark" viewBox="0 0 100 26"></svg>`;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(hi - lo, minSpan) || 1;
  const mid = (hi + lo) / 2;
  const y = (v: number) => 13 - ((v - mid) / span) * 22;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * 100).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = vals[vals.length - 1] >= vals[0];
  const color = up === higherIsBetter ? "var(--green)" : "var(--red)";
  return `<svg class="spark" viewBox="0 0 100 26" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

/** Opinion poll: government vs opposition over the months so far. */
export function pollChart(gov: number[], opp: number[], govName: string, oppName: string, electionMarks: number[]): string {
  const n = Math.min(gov.length, 72);
  const g = gov.slice(-n);
  const o = opp.slice(-n);
  const W = 300, H = 120, L = 26, R = 6, T = 8, B = 16;
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - (v - 20) / 50) * (H - T - B); // 20%..70%
  const line = (arr: number[]) => arr.map((v, i) => `${x(i).toFixed(1)},${y(Math.max(20, Math.min(70, v))).toFixed(1)}`).join(" ");
  const grid = [30, 40, 50, 60].map((v) =>
    `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="${v === 50 ? 1.2 : 0.6}" ${v === 50 ? "" : 'stroke-dasharray="2 3"'}/>
     <text x="${L - 4}" y="${y(v) + 3}" font-size="8" text-anchor="end" fill="var(--muted)">${v}%</text>`).join("");
  const offset = gov.length - n;
  const marks = electionMarks.filter((m) => m >= offset).map((m) =>
    `<line x1="${x(m - offset)}" x2="${x(m - offset)}" y1="${T}" y2="${H - B}" stroke="var(--accent-2)" stroke-width=".8" stroke-dasharray="3 2"/>`).join("");
  const last = (arr: number[], color: string) => arr.length ? `<circle cx="${x(arr.length - 1)}" cy="${y(Math.max(20, Math.min(70, arr[arr.length - 1])))}" r="3" fill="${color}"/>` : "";
  return `<svg class="poll" viewBox="0 0 ${W} ${H}">
    ${grid}${marks}
    <polyline points="${line(o)}" fill="none" stroke="var(--opp)" stroke-width="2" stroke-linejoin="round"/>
    <polyline points="${line(g)}" fill="none" stroke="var(--gov)" stroke-width="2.2" stroke-linejoin="round"/>
    ${last(o, "var(--opp)")}${last(g, "var(--gov)")}
    <text x="${L}" y="${H - 3}" font-size="8" fill="var(--gov)">■ ${esc(govName)} ${g.length ? g[g.length - 1].toFixed(0) : ""}%</text>
    <text x="${W - R}" y="${H - 3}" font-size="8" text-anchor="end" fill="var(--opp)">■ ${esc(oppName)} ${o.length ? o[o.length - 1].toFixed(0) : ""}%</text>
  </svg>`;
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
}

// ---------------- weather ----------------

export function weatherIcon(icon: Forecast["icon"], size = 34): string {
  const sun = `<circle cx="20" cy="18" r="7" fill="#f6c343"/><g stroke="#f6c343" stroke-width="2" stroke-linecap="round">${
    [0, 45, 90, 135, 180, 225, 270, 315].map((a) => { const r = (a * Math.PI) / 180; return `<line x1="${20 + Math.cos(r) * 10}" y1="${18 + Math.sin(r) * 10}" x2="${20 + Math.cos(r) * 13}" y2="${18 + Math.sin(r) * 13}"/>`; }).join("")}</g>`;
  const cloud = (fill: string, dx = 0) => `<path d="M${10 + dx} 30 a6 6 0 0 1 2-11.5 a8 8 0 0 1 15 2 a5 5 0 0 1 1 9.5Z" fill="${fill}"/>`;
  const drops = (n: number) => Array.from({ length: n }, (_, i) => `<line x1="${13 + i * 5}" y1="33" x2="${11 + i * 5}" y2="38" stroke="#6fb6ff" stroke-width="1.6" stroke-linecap="round"/>`).join("");
  const body = {
    sun,
    partly: `<g transform="translate(-4,-4)">${sun}</g>${cloud("#d9e3ea", 4)}`,
    showers: `${cloud("#b8c6d1")}${drops(3)}`,
    rain: `${cloud("#8696a3")}${drops(4)}`,
    storm: `${cloud("#6b7884")}<path d="M20 31 l-3 6 h4 l-2 5" stroke="#f6c343" stroke-width="1.8" fill="none"/>`,
    hurricane: `<g class="spin" style="transform-origin:20px 20px"><path d="M20 20 m-2 -12 a12 12 0 0 1 14 10 a8 8 0 0 0 -8 -4 a6 6 0 0 1 -6 -6Z M20 20 m2 12 a12 12 0 0 1 -14 -10 a8 8 0 0 0 8 4 a6 6 0 0 1 6 6Z" fill="#ef5b5b"/><circle cx="20" cy="20" r="3" fill="#ef5b5b"/></g>`,
  }[icon];
  return `<svg width="${size}" height="${size}" viewBox="0 0 40 40">${body}</svg>`;
}

// ---------------- island map ----------------

const ISLAND_PATH =
  "M48 128 C40 96 70 70 112 66 C150 62 170 44 214 48 C258 52 282 40 320 58 C356 74 368 104 352 130 C338 152 300 150 280 168 C256 190 214 196 176 188 C140 180 118 196 88 184 C58 172 54 150 48 128Z";

/** The island as it is right now: beaches, hotels, town, storms, cranes and crowds follow the game state. */
export function islandMap(g: Game): string {
  const v = g.v;
  const recentStorm = g.lastHurricane && g.month - g.lastHurricane.month <= 1;
  const damaged = g.lastHurricane && g.month - g.lastHurricane.month <= 4;
  const watch = g.forecast[0]?.stormRisk === "watch";
  const cranes = g.markRecent("cranes", 2);
  const protest = g.markRecent("protest", 2) || v.unrest > 45;
  const sargassum = g.markRecent("sargassum", 3);
  const env = v.environment;
  // reef colour: healthy coral pink/teal → bleached grey
  const reefHealthy = Math.max(0, Math.min(1, (env - 40) / 45));
  const reef = mix("#c9c9c0", "#ff8a7a", reefHealthy);
  const sea = recentStorm ? ["#1f3646", "#2a4a5c"] : ["#0f5d7a", "#1a86a3"];
  const umbrellas = Math.max(0, Math.min(14, Math.round((v.visitors - 6) * 3)));
  const hotelCount = 3 + (g.flags.resort ?? 0);
  const seasonCm = g.calendarMonth();
  const highSeason = g.data.island.touristSeason.includes(seasonCm);

  const umbrellaSvg = Array.from({ length: umbrellas }, (_, i) => {
    const x = 130 + i * 9.5;
    const y = 183 - Math.sin(i / 2.5) * 3;
    const col = ["#ef5b5b", "#f4b942", "#2ec4b6", "#ffffff"][i % 4];
    return `<g><line x1="${x}" y1="${y}" x2="${x}" y2="${y + 6}" stroke="#5a4630" stroke-width=".8"/><path d="M${x - 4} ${y} Q${x} ${y - 5} ${x + 4} ${y}Z" fill="${col}"/></g>`;
  }).join("");
  const emptyBeach = umbrellas <= 2 ? `<text x="170" y="206" font-size="7" fill="#fff" opacity=".8">empty beaches</text>` : "";

  const hotels = Array.from({ length: hotelCount }, (_, i) => {
    const x = 196 + i * 17;
    const y = 64 + (i % 2) * 4;
    return `<g><rect x="${x}" y="${y}" width="13" height="11" fill="#f2efe6" stroke="#9aa" stroke-width=".5"/><rect x="${x + 2}" y="${y + 2}" width="3" height="2" fill="#6fb6ff"/><rect x="${x + 8}" y="${y + 2}" width="3" height="2" fill="#6fb6ff"/><rect x="${x + 2}" y="${y + 6}" width="3" height="2" fill="#6fb6ff"/><rect x="${x + 8}" y="${y + 6}" width="3" height="2" fill="#6fb6ff"/></g>`;
  }).join("");

  const houses = [[70, 118], [82, 112], [94, 120], [78, 130], [90, 132], [104, 112], [66, 136], [102, 128], [114, 122]]
    .map(([x, y], i) => `<g><rect x="${x}" y="${y}" width="8" height="6" fill="${["#f6d5a8", "#e8a87c", "#9fd8cb", "#f2efe6"][i % 4]}"/><path d="M${x - 1} ${y} L${x + 4} ${y - 4} L${x + 9} ${y}Z" fill="#b5543c"/></g>`).join("");
  const parliament = `<g><rect x="118" y="134" width="18" height="10" fill="#f2efe6" stroke="#888" stroke-width=".5"/><path d="M116 134 L127 127 L138 134Z" fill="#c9b37a"/><line x1="127" y1="127" x2="127" y2="120" stroke="#555" stroke-width=".7"/><path d="M127 120 h6 v3 h-6Z" fill="#2ec4b6"/></g>`;

  const airport = `<g><rect x="262" y="128" width="62" height="7" rx="1" fill="#55606a" transform="rotate(-12 293 131)"/><line x1="266" y1="132" x2="320" y2="121" stroke="#fff" stroke-width=".6" stroke-dasharray="4 3"/>
    <g class="plane"><path d="M0 0 l8 -2 l2 -5 l2 0 l-1 5 l6 -1 l2 -2 l1 0 l-1 3 l1 3 l-1 0 l-2 -2 l-6 -1 l1 5 l-2 0 l-2 -5 l-8 -2Z" fill="#fff"/></g></g>`;

  const pier = g.flags.cruisePier
    ? `<g><line x1="330" y1="98" x2="372" y2="90" stroke="#bbb" stroke-width="2"/><g class="ship"><rect x="352" y="72" width="40" height="11" rx="3" fill="#fff"/><rect x="358" y="66" width="26" height="7" fill="#e8eef2"/><rect x="368" y="60" width="6" height="7" fill="#ef5b5b"/></g></g>`
    : "";

  const craneSvg = cranes
    ? `<g class="crane"><line x1="150" y1="140" x2="150" y2="104" stroke="#f4b942" stroke-width="2"/><line x1="140" y1="106" x2="172" y2="106" stroke="#f4b942" stroke-width="2"/><line x1="168" y1="106" x2="168" y2="118" stroke="#ccc" stroke-width=".6"/><rect x="165" y="118" width="6" height="4" fill="#888"/></g>
       <g class="crane2"><line x1="240" y1="152" x2="240" y2="124" stroke="#f4b942" stroke-width="1.6"/><line x1="232" y1="126" x2="256" y2="126" stroke="#f4b942" stroke-width="1.6"/></g>`
    : "";

  const strike = g.striking
    ? `<g><rect x="54" y="92" width="22" height="10" fill="#ef5b5b"/><text x="65" y="99.5" font-size="6" fill="#fff" text-anchor="middle" font-weight="bold">STRIKE</text><line x1="65" y1="102" x2="65" y2="110" stroke="#ddd"/><circle cx="58" cy="112" r="2" fill="#333"/><circle cx="64" cy="113" r="2" fill="#333"/><circle cx="70" cy="112" r="2" fill="#333"/></g>`
    : "";
  const crowd = protest
    ? `<g class="crowd">${Array.from({ length: 12 }, (_, i) => `<circle cx="${112 + (i % 6) * 5}" cy="${150 + Math.floor(i / 6) * 5}" r="1.8" fill="${i % 3 ? "#222" : "#5a3720"}"/>`).join("")}<rect x="114" y="140" width="10" height="5" fill="#fff"/><rect x="130" y="141" width="10" height="5" fill="#f4b942"/></g>`
    : "";

  const sarg = sargassum ? `<path d="M352 132 C346 150 330 152 312 160" stroke="#8a6a2a" stroke-width="5" fill="none" opacity=".85"/>` : "";
  const debris = damaged
    ? Array.from({ length: 14 }, (_, i) => `<rect x="${80 + ((i * 37) % 220)}" y="${90 + ((i * 53) % 80)}" width="3" height="1.6" fill="#6b4a2a" transform="rotate(${i * 25} ${80 + ((i * 37) % 220)} ${90 + ((i * 53) % 80)})"/>`).join("")
    : "";
  const storm = recentStorm
    ? `<g class="storm"><g class="cloud-drift">${[60, 150, 240, 320].map((x, i) => `<path d="M${x} ${40 + (i % 2) * 14} a14 14 0 0 1 10 -22 a18 18 0 0 1 32 4 a12 12 0 0 1 4 22Z" fill="#3a4651" opacity=".92"/>`).join("")}</g>
       <g class="rain">${Array.from({ length: 40 }, (_, i) => `<line x1="${(i * 23) % 400}" y1="${(i * 41) % 250}" x2="${((i * 23) % 400) - 6}" y2="${((i * 41) % 250) + 14}" stroke="#9fc4dd" stroke-width="1" opacity=".6"/>`).join("")}</g></g>`
    : "";
  const watchSvg = watch && !recentStorm
    ? `<g transform="translate(372 36)"><g class="spin"><path d="M0 0 m-2 -14 a14 14 0 0 1 16 12 a9 9 0 0 0 -9 -5 a7 7 0 0 1 -7 -7Z M0 0 m2 14 a14 14 0 0 1 -16 -12 a9 9 0 0 0 9 5 a7 7 0 0 1 7 7Z" fill="#ef5b5b" opacity=".9"/></g><text x="0" y="28" font-size="7" fill="#ffd0d0" text-anchor="middle">STORM</text></g>`
    : "";
  const sunSvg = !recentStorm ? `<g class="sun"><circle cx="30" cy="30" r="11" fill="#f6c343" opacity=".9"/></g>` : "";
  const boats = (highSeason ? [[40, 200], [330, 200], [20, 70]] : [[40, 200]])
    .map(([x, y], i) => `<g class="boat b${i}"><path d="M${x} ${y} h14 l-3 4 h-8Z" fill="#fff"/><path d="M${x + 7} ${y} v-10 l6 8Z" fill="#f2efe6"/></g>`).join("");
  const label = (x: number, y: number, t: string) => `<text x="${x}" y="${y}" font-size="7.5" fill="#fff" opacity=".85" text-anchor="middle" style="paint-order:stroke" stroke="#0b2a36" stroke-width="2">${t}</text>`;

  return `<svg class="island-map" viewBox="0 0 400 250" role="img" aria-label="Map of the island">
    <defs><linearGradient id="seaG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sea[0]}"/><stop offset="1" stop-color="${sea[1]}"/></linearGradient>
      <radialGradient id="landG" cx=".5" cy=".45" r=".6"><stop offset="0" stop-color="${damaged ? "#6f8a4a" : "#5fa35a"}"/><stop offset="1" stop-color="${damaged ? "#56703a" : "#3f7f45"}"/></radialGradient></defs>
    <rect width="400" height="250" fill="url(#seaG)"/>
    <g class="waves">${[30, 90, 150, 215, 235].map((y, i) => `<path d="M${-40 + i * 13} ${y} q10 -4 20 0 t20 0 t20 0" stroke="#fff" stroke-width=".8" fill="none" opacity=".25"/>`).join("")}</g>
    <path d="M30 150 C26 200 120 226 200 214 C280 204 370 182 376 140" stroke="${reef}" stroke-width="3" stroke-dasharray="2 5" fill="none" opacity=".9"/>
    <path d="${ISLAND_PATH}" fill="#e9d8a6" transform="translate(200 125) scale(1.05) translate(-200 -125)"/>
    <path d="${ISLAND_PATH}" fill="url(#landG)"/>
    <ellipse cx="226" cy="150" rx="18" ry="8" fill="#9fd3e0" opacity=".8"/>
    ${sarg}${hotels}${houses}${parliament}${airport}${craneSvg}${umbrellaSvg}${emptyBeach}${pier}${strike}${crowd}${debris}
    ${label(92, 150, g.data.island.capital)}${label(226, 166, "Saltpond")}${label(300, 92, "Cayman Bay")}${label(160, 206, "Long Reef")}${label(292, 148, "Airport")}
    ${boats}${sunSvg}${storm}${watchSvg}
  </svg>`;
}

function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return "#" + pa.map((x, i) => Math.round(x + (pb[i] - x) * t).toString(16).padStart(2, "0")).join("");
}
