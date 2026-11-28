// Screen code: draws the game and turns clicks into engine calls.
import { loadData } from "./data";
import { Game, fmt } from "./engine";
import { FactorDef, FactorId, GameData, PolicyId, ScenarioDef, Settings } from "./types";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

let data: GameData;
let game: Game | null = null;
let selectedScenario = "steady-ship";
let paused = false;
let lastTick = 0;
let lastRenderedMonth = -1;
let timer: number | undefined;

// ---------------- boot ----------------

async function boot() {
  try {
    data = await loadData();
  } catch (e) {
    document.body.innerHTML = `<div style="padding:40px;font-size:16px">Could not load game data.<br><br>${esc(String(e))}</div>`;
    return;
  }
  $("island-name-title").textContent = data.island.name;
  renderScenarios();
  renderLeaderboard();
  $("btn-to-manifesto").onclick = () => newGame();
  $("btn-back-title").onclick = () => show("screen-title");
  $("btn-start").onclick = () => startTerm();
  $("btn-freeze").onclick = () => toggleFreeze();
  $("btn-early").onclick = () => confirmEarlyElection();
  $("btn-pause").onclick = () => { paused = !paused; renderClock(); };
}

function show(id: string) {
  for (const s of document.querySelectorAll<HTMLElement>(".screen")) s.classList.toggle("hidden", s.id !== id);
}

// ---------------- title screen ----------------

function renderScenarios() {
  const el = $("scenario-list");
  el.innerHTML = data.scenarios.map((s: ScenarioDef) => `
    <div class="scenario ${s.available ? "" : "locked"} ${s.id === selectedScenario ? "selected" : ""}" data-id="${s.id}">
      <div class="stars">${"★".repeat(s.difficulty)}${"☆".repeat(5 - s.difficulty)}</div>
      <div class="name">${esc(s.name)}</div>
      <div class="blurb">${esc(s.blurb)}</div>
    </div>`).join("");
  el.querySelectorAll<HTMLElement>(".scenario").forEach((c) => {
    c.onclick = () => {
      const s = data.scenarios.find((x) => x.id === c.dataset.id)!;
      if (!s.available) return;
      selectedScenario = s.id;
      renderScenarios();
    };
  });
  const sc = data.scenarios.find((x) => x.id === selectedScenario)!;
  const relaxed = $<HTMLInputElement>("relaxed");
  relaxed.disabled = sc.difficulty > 1;
  if (relaxed.disabled) relaxed.checked = false;
}

function readSettings(): Settings {
  const speed = document.querySelector<HTMLInputElement>('input[name="speed"]:checked')!.value;
  const term = document.querySelector<HTMLInputElement>('input[name="term"]:checked')!.value;
  return {
    msPerMonth: Number(speed),
    termMonths: Number(term),
    relaxed: $<HTMLInputElement>("relaxed").checked,
    seed: Math.floor(Math.random() * 1e9),
  };
}

interface ScoreRow { name: string; party: string; scenario: string; months: number; score: number; how: string; date: string }
function loadScores(): ScoreRow[] {
  try { return JSON.parse(localStorage.getItem("islandpm.scores") ?? "[]"); } catch { return []; }
}
function saveScore(row: ScoreRow) {
  try {
    const rows = [...loadScores(), row].sort((a, b) => b.score - a.score).slice(0, 10);
    localStorage.setItem("islandpm.scores", JSON.stringify(rows));
  } catch { /* storage unavailable: skip */ }
}
function renderLeaderboard() {
  const rows = loadScores();
  $("leaderboard").innerHTML = rows.length === 0 ? "" : `
    <h2>Longest-serving Prime Ministers (this computer)</h2>
    <table><tr><th>#</th><th>PM</th><th>Scenario</th><th>Time in office</th><th>How it ended</th><th>Score</th></tr>
    ${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)} <small>${esc(r.party)}</small></td><td>${esc(r.scenario)}</td>
      <td>${yearsMonths(r.months)}</td><td>${esc(r.how)}</td><td>${r.score}</td></tr>`).join("")}</table>`;
}

function yearsMonths(m: number): string {
  const y = Math.floor(m / 12);
  const mm = m % 12;
  return [y ? `${y} yr` : "", mm ? `${mm} mo` : ""].filter(Boolean).join(" ") || "0 mo";
}

// ---------------- manifesto ----------------

function newGame() {
  stopClock();
  game = new Game(data, selectedScenario, readSettings(), "Island Progress Party", "Alex Morgan");
  openManifesto();
}

function openManifesto() {
  const g = game!;
  const first = g.termNumber === 1;
  $("manifesto-heading").textContent = first ? "Your manifesto" : `Manifesto for term ${g.termNumber}`;
  $("manifesto-lead").innerHTML = first
    ? `You lead the party into government on <b>${esc(data.island.name)}</b> (${esc(g.scenario.name)}). Set the targets you promise to hit by the next election, ${g.settings.termMonths / 12} years from now. Leave any blank and your advisers will fill in a sensible, slightly challenging default.`
    : `You won! Set your promises for the next ${g.settings.termMonths / 12} years. Voters will remember what you promised last time.`;
  $<HTMLInputElement>("party-name").disabled = !first;
  $<HTMLInputElement>("pm-name").disabled = !first;
  $("btn-back-title").classList.toggle("hidden", !first);

  const defaults = g.defaultPledges();
  $("manifesto-rows").innerHTML = defaults.map((p) => {
    const f = g.factor(p.factorId)!;
    return `<tr>
      <td><b>${esc(f.pledgeText)}</b><div class="desc">${esc(f.description)}</div></td>
      <td>${fmtVal(f, p.startValue)} <small>${esc(f.unit)}</small></td>
      <td>${fmtVal(f, p.defaultTarget)}</td>
      <td><input type="number" data-f="${f.id}" step="${f.step}" min="${f.minTarget}" max="${f.maxTarget}" placeholder="${fmtVal(f, p.defaultTarget)}" /></td>
      <td><span class="bold-tag" id="bold-${f.id}">Default</span></td>
    </tr>`;
  }).join("");
  $("manifesto-rows").querySelectorAll<HTMLInputElement>("input").forEach((inp) => (inp.oninput = updateAmbition));
  updateAmbition();
  show("screen-manifesto");
}

function readTargets(): Partial<Record<FactorId, number>> {
  const out: Partial<Record<FactorId, number>> = {};
  $("manifesto-rows").querySelectorAll<HTMLInputElement>("input").forEach((inp) => {
    if (inp.value.trim() !== "") out[inp.dataset.f as FactorId] = parseFloat(inp.value);
  });
  return out;
}

function updateAmbition() {
  const g = game!;
  const targets = readTargets();
  let total = 0;
  for (const p of g.defaultPledges()) {
    const f = g.factor(p.factorId)!;
    const tag = $("bold-" + f.id);
    const t = targets[p.factorId];
    if (t === undefined || isNaN(t)) { tag.textContent = "Default"; tag.className = "bold-tag"; continue; }
    const a = ((t - p.defaultTarget) * (f.higherIsBetter ? 1 : -1)) / f.tolerance;
    total += a;
    const [label, cls] = a <= -0.5 ? ["Cautious", "timid"] : a < 0.5 ? ["Realistic", ""] : a < 2 ? ["Bold", "bold"] : ["Reckless!", "reckless"];
    tag.textContent = label;
    tag.className = "bold-tag " + cls;
  }
  const label = total <= -1 ? "Cautious (smaller honeymoon)" : total < 1 ? "Realistic" : total < 4 ? "Bold" : total < 8 ? "Very bold" : "Reckless";
  $("ambition-label").textContent = label;
  $("ambition-meter").style.width = `${Math.max(3, Math.min(100, 20 + total * 9))}%`;
}

function startTerm() {
  const g = game!;
  if (g.termNumber === 1) {
    g.partyName = $<HTMLInputElement>("party-name").value.trim() || "Island Progress Party";
    g.pmName = $<HTMLInputElement>("pm-name").value.trim() || "Alex Morgan";
    const pmSeat = g.seats.find((s) => s.pm);
    if (pmSeat) pmSeat.mp = g.pmName;
  }
  g.startTerm(readTargets());
  buildGameScreen();
  show("screen-game");
  startClock();
}

// ---------------- game screen ----------------

function buildGameScreen() {
  const g = game!;
  $("hdr-island").textContent = data.island.name;
  $("hdr-party").textContent = `${g.pmName}, Prime Minister · ${g.partyName}`;
  $("btn-pause").classList.toggle("hidden", !g.settings.relaxed);
  buildSliders();
  lastRenderedMonth = -1;
  tickerQueue.length = 0;
  renderAll();
}

function buildSliders() {
  const g = game!;
  $("sliders").innerHTML = data.policies.map((p) => `
    <div class="slider" id="sl-${p.id}">
      <div class="top"><b>${esc(p.name)}</b><span class="nums" id="sln-${p.id}"></span></div>
      <input type="range" min="${p.min}" max="${p.max}" step="${p.step}" value="${g.policyTarget[p.id]}" data-p="${p.id}" />
      <div class="desc">${esc(p.description)} <i>Takes ${p.lagMonths} months to phase in.</i></div>
    </div>`).join("");
  $("sliders").querySelectorAll<HTMLInputElement>("input").forEach((inp) => {
    const id = inp.dataset.p as PolicyId;
    inp.oninput = () => {
      if (!g.setPolicy(id, parseFloat(inp.value))) inp.value = String(g.policyTarget[id]);
      renderSliders();
      renderBudget();
    };
    inp.onchange = () => {
      g.announcePolicy(id);
      flushNews();
    };
  });
}

function renderAll() {
  renderClock();
  renderDashboard();
  renderSliders();
  renderBudget();
  renderParliament();
  renderNewsLog();
}

function renderClock() {
  const g = game!;
  $("hdr-date").textContent = g.dateLabel();
  const left = g.monthsLeft;
  const realMs = left * g.settings.msPerMonth;
  const mm = Math.floor(realMs / 60000);
  const ss = Math.floor((realMs % 60000) / 1000);
  $("hdr-term").textContent = `Term ${g.termNumber} · election in ${Math.ceil(left)} months (${mm}:${String(ss).padStart(2, "0")} real time)`;
  const total = g.electionMonth - g.termStart;
  $("hdr-termbar").style.width = `${Math.min(100, ((g.monthFloat - g.termStart) / total) * 100)}%`;
  const ap = $("hdr-approval");
  ap.textContent = `${Math.round(g.v.approval)}%`;
  ap.style.color = `var(--${g.rag("approval")})`;

  const fb = $("btn-freeze");
  fb.classList.toggle("on", g.frozen);
  fb.textContent = g.frozen ? "▶ Back to work" : "⏯ Decision time";
  (fb as HTMLButtonElement).disabled = !g.frozen && !g.canFreeze;
  fb.title = g.month < g.freezeCooldownUntil ? `Cabinet won't allow another time-out until ${g.dateLabel(g.freezeCooldownUntil)}` :
    "Freeze the island while you think. The clock keeps running, and staying frozen too long has consequences.";
  $<HTMLButtonElement>("btn-early").disabled = g.inPurdah || g.phase !== "running";
  $("btn-pause").textContent = paused ? "▶ Resume" : "⏸ Pause";

  const banner = $("freeze-banner");
  if (g.frozen) {
    const used = g.monthFloat - g.frozenSince;
    const allowance = g.freezeAllowance;
    const leftMs = Math.max(0, (allowance - used) * g.settings.msPerMonth);
    banner.textContent = leftMs > 0
      ? `Island frozen while you decide. The clock is still running: ${Math.ceil(leftMs / 1000)} seconds before people start to notice.`
      : "You've been away too long. People have noticed. Get back to work!";
    banner.classList.remove("hidden");
  } else if (paused) {
    banner.textContent = "Paused (relaxed mode).";
    banner.classList.remove("hidden");
  } else banner.classList.add("hidden");
  $("purdah-banner").classList.toggle("hidden", !g.inPurdah);
  $("screen-game").classList.toggle("frozen", g.frozen);
}

function fmtVal(f: FactorDef | undefined, v: number): string {
  return v.toFixed(f ? f.decimals : 0);
}

function sparkline(values: number[], higherIsBetter: boolean, minSpan = 0): string {
  const vals = values.slice(-36);
  if (vals.length < 2) return `<svg viewBox="0 0 100 26"></svg>`;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(hi - lo, minSpan) || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${24 - ((v - lo) / span) * 22}`).join(" ");
  const up = vals[vals.length - 1] >= vals[0];
  const color = up === higherIsBetter ? "var(--green)" : "var(--red)";
  return `<svg viewBox="0 0 100 26" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

function trendArrow(id: string, higherIsBetter: boolean, epsilon: number): string {
  const t = game!.trend(id);
  if (Math.abs(t) < epsilon) return `<span class="trend flat" title="Steady over 3 months">▶</span>`;
  const good = t > 0 === higherIsBetter;
  return `<span class="trend ${good ? "good" : "bad"}" title="${t > 0 ? "Up" : "Down"} ${fmt(Math.abs(t), 1)} over 3 months">${t > 0 ? "▲" : "▼"}</span>`;
}

function renderDashboard() {
  const g = game!;
  const ragLabel = { green: "On track", amber: "Slipping", red: "Broken" };
  const cards = g.pledges.map((p) => {
    const f = g.factor(p.factorId)!;
    const r = g.rag(f.id);
    const val = g.value(f.id);
    const cmp = f.higherIsBetter ? "≥" : "≤";
    return `<div class="card ${r}" title="${esc(f.description)}">
      <div class="name"><span>${esc(f.name)}</span><span class="rag ${r}">${ragLabel[r]}</span></div>
      <div class="val">${fmtVal(f, val)} <small>${esc(f.unit)}</small>${trendArrow(f.id, f.higherIsBetter, f.tolerance * 0.1)}</div>
      <div class="pledge">Pledge ${cmp} ${fmtVal(f, p.target)}${p.custom ? " (yours)" : ""} · on-track level now ${fmtVal(f, g.pathValue(p))}</div>
      ${sparkline(g.history[f.id] ?? [], f.higherIsBetter, f.tolerance * 2)}
    </div>`;
  });
  const ar = g.rag("approval");
  const ur = g.rag("unrest");
  cards.push(`<div class="card ${ar}">
      <div class="name"><span>Approval</span><span class="rag ${ar}">${ar === "green" ? "Healthy" : ar === "amber" ? "Shaky" : "Danger"}</span></div>
      <div class="val">${Math.round(g.v.approval)}<small>%</small>${trendArrow("approval", true, 0.5)}</div>
      <div class="pledge">Decides elections. Below ${data.rules.coupApproval}% your party may turn on you.</div>
      ${sparkline(g.history.approval ?? [], true, 10)}
    </div>`);
  cards.push(`<div class="card ${ur}">
      <div class="name"><span>Unrest</span><span class="rag ${ur}">${ur === "green" ? "Calm" : ur === "amber" ? "Tense" : "Boiling"}</span></div>
      <div class="val">${Math.round(g.v.unrest)}<small>/100</small>${trendArrow("unrest", false, 0.5)}</div>
      <div class="pledge">Above ${data.rules.unrestResignation} for ${data.rules.unrestResignationMonths} months and you are forced out.</div>
      ${sparkline(g.history.unrest ?? [], false, 10)}
    </div>`);
  const pop = g.v.population;
  cards.push(`<div class="card">
      <div class="name"><span>Population</span></div>
      <div class="val">${pop.toLocaleString()}${trendArrow("population", true, 3)}</div>
      <div class="pledge">People leave when jobs are scarce. GDP $${Math.round(g.v.gdp)}M/yr.</div>
      ${sparkline(g.history.population ?? [], true, 100)}
    </div>`);
  $("dashboard").innerHTML = cards.join("");
}

function renderSliders() {
  const g = game!;
  const locked = g.inPurdah || g.phase !== "running";
  for (const p of data.policies) {
    const box = $("sl-" + p.id);
    if (!box) continue;
    box.classList.toggle("locked", locked);
    const inp = box.querySelector("input")!;
    inp.disabled = locked;
    if (document.activeElement !== inp) inp.value = String(g.policyTarget[p.id]);
    const set = g.policyTarget[p.id];
    const eff = g.policyEffective[p.id];
    const phasing = Math.abs(set - eff) > p.step * 0.05;
    $("sln-" + p.id).innerHTML = `<span class="set">${fmt(set)} ${esc(p.unit)}</span>` +
      (phasing ? ` · <span class="phasing">in effect now ${fmt(eff)}</span>` : "");
  }
}

function money(v: number): string {
  return `${v < 0 ? "−" : ""}$${Math.abs(v).toFixed(1)}M`;
}

function renderBudget() {
  const g = game!;
  const b = g.budget;
  $("budget").innerHTML = `
    <div class="row"><span>Revenue</span><span>${money(b.revenue)}</span></div>
    <div class="row"><span>Spending</span><span>${money(b.spending)}</span></div>
    <div class="row"><span>· of which interest</span><span>${money(b.interest)}</span></div>
    <div class="row total"><span>${b.deficit > 0 ? "Deficit (borrowing)" : "Surplus"}</span>
      <span class="${b.deficit > 0 ? "neg" : "pos"}">${money(Math.abs(b.deficit))}</span></div>
    <div class="row"><span>Total debt</span><span>${money(g.v.debt)} (${Math.round(g.v.debtPct)}% of GDP)</span></div>
    <div class="row"><small>Lenders give up at ${data.rules.bankruptcyDebtPct}% of GDP.</small></div>`;
}

function renderParliament() {
  const g = game!;
  const seatDots = g.seats.map((s) => {
    const rebel = s.held && !s.pm && s.loyalty < data.rules.rebelLoyalty;
    return `<div class="seat ${s.held ? (rebel ? "rebel" : "gov") : ""}" title="${esc(s.name)}: ${s.held ? esc(s.mp) : esc(data.island.opposition.name)}"></div>`;
  }).join("");
  const mps = g.seats.filter((s) => s.held && !s.pm).map((s) => {
    const c = s.loyalty < data.rules.rebelLoyalty ? "var(--red)" : s.loyalty < 45 ? "var(--amber)" : "var(--green)";
    const issue = g.factor(s.issue)?.name ?? s.issue;
    return `<div class="mp" title="${esc(s.name)}. Cares most about ${esc(issue)}. Loyalty ${Math.round(s.loyalty)}/100">
      <span>${s.rival ? "★ " : ""}${esc(s.mp)} <small>${esc(issue)}</small></span>
      <div class="bar"><div style="width:${s.loyalty}%;background:${c}"></div></div></div>`;
  }).join("");
  $("parliament").innerHTML = `<div class="seats">${seatDots}</div>
    <div><small>Government ${g.govSeats} · Opposition ${data.island.houseSeats - g.govSeats}${g.rebels.length ? ` · <b style="color:var(--amber)">${g.rebels.length} rebel(s)</b>` : ""}</small></div>
    <div style="margin-top:6px">${mps}</div>
    <div class="unrest"><small>★ = ${esc(g.rivalName)}, your ambitious rival. Lose your majority to rebels and you face a no-confidence vote.</small></div>`;
}

function renderNewsLog() {
  const g = game!;
  $("news-log").innerHTML = g.log.slice(0, 30).map((h) =>
    `<li class="${h.urgent ? "urgent" : ""}"><span class="when">${g.dateLabel(h.month)}</span>${esc(h.text)}</li>`).join("");
}

// ---------------- ticker ----------------

const tickerQueue: { text: string; urgent: boolean }[] = [];
let tickerAnim: Animation | null = null;

function flushNews() {
  const g = game;
  if (!g) return;
  const fresh = g.drainHeadlines();
  if (fresh.length === 0) return;
  for (const h of fresh) {
    if (h.urgent) tickerQueue.unshift({ text: h.text, urgent: true });
    else tickerQueue.push({ text: h.text, urgent: false });
  }
  while (tickerQueue.length > 8) tickerQueue.pop();
  renderNewsLog();
  // breaking news interrupts an ordinary headline
  if (tickerAnim && fresh.some((h) => h.urgent) && !$("ticker-label").classList.contains("urgent")) {
    tickerAnim.cancel();
    tickerAnim = null;
  }
  if (!tickerAnim) nextHeadline();
}

function nextHeadline() {
  const g = game;
  const textEl = $("ticker-text");
  const label = $("ticker-label");
  tickerAnim = null;
  let item = tickerQueue.shift();
  if (!item) {
    if (!g || g.phase !== "running") { textEl.textContent = ""; return; }
    // nothing new: show a status line
    const lines = [
      `${data.island.name} · ${g.dateLabel()} · Approval ${Math.round(g.v.approval)}% · Unemployment ${g.v.unemployment.toFixed(1)}% · Debt ${Math.round(g.v.debtPct)}% of GDP`,
      `Next general election: ${g.dateLabel(Math.ceil(g.electionMonth))}`,
    ];
    item = { text: lines[Math.floor(Math.random() * lines.length)], urgent: false };
  }
  label.textContent = item.urgent ? "BREAKING" : "NEWS";
  label.classList.toggle("urgent", item.urgent);
  textEl.textContent = item.text;
  const W = $("ticker-window").clientWidth;
  const w = textEl.scrollWidth;
  const pxPerSec = 110;
  tickerAnim = textEl.animate(
    [{ transform: `translate(${W}px, -50%)` }, { transform: `translate(${-w}px, -50%)` }],
    { duration: ((W + w) / pxPerSec) * 1000, easing: "linear" },
  );
  if (game?.frozen || paused) tickerAnim.pause();
  tickerAnim.onfinish = () => nextHeadline();
}

// ---------------- clock ----------------

function startClock() {
  stopClock();
  paused = false;
  lastTick = performance.now();
  timer = window.setInterval(tick, 200);
  flushNews();
  if (!tickerAnim) nextHeadline();
}

function stopClock() {
  if (timer) window.clearInterval(timer);
  timer = undefined;
}

function tick() {
  const g = game;
  if (!g) return;
  const now = performance.now();
  const dt = Math.min(2000, now - lastTick); // cap catch-up if the window was asleep
  lastTick = now;
  if (g.phase === "running" && !paused) g.advance(dt / g.settings.msPerMonth);

  if (tickerAnim) {
    if ((g.frozen || paused) && tickerAnim.playState === "running") tickerAnim.pause();
    else if (!g.frozen && !paused && tickerAnim.playState === "paused") tickerAnim.play();
  }

  flushNews();
  if (g.month !== lastRenderedMonth) {
    lastRenderedMonth = g.month;
    renderDashboard();
    renderSliders();
    renderBudget();
    renderParliament();
  }
  renderClock();

  if (g.phase === "over") return endGame();
  if (g.phase === "manifesto" && g.lastElection) return electionWon();
  if (g.pending) showDecision();
  else if (currentModal === "decision") closeModal();
}

// ---------------- freeze / early election ----------------

function toggleFreeze() {
  const g = game!;
  if (g.frozen) g.unfreeze();
  else g.freeze();
  flushNews();
  renderAll();
}

function confirmEarlyElection() {
  const g = game!;
  const left = Math.round(g.monthsLeft);
  const e = left / g.settings.termMonths;
  const severity = e > 0.6 ? "very costly" : e > 0.3 ? "costly" : "a modest gamble";
  openModal("confirm", `
    <h2>Call an early election?</h2>
    <p>The election is due in <b>${left} months</b>. Calling it now is <b>${severity}</b>:
    voters punish opportunism, tourists hold off booking, the campaign costs money, and your MPs resent the risk to their seats.
    The earlier you go, the bigger the penalty.</p>
    <p>Polling day would be in ${data.rules.earlyElectionCampaignMonths} month(s), with policies locked until then.</p>
    <div class="choices">
      <button class="btn danger" id="m-yes">Yes, call it now</button>
      <button class="btn" id="m-no">No, carry on governing</button>
    </div>`);
  $("m-yes").onclick = () => { g.callEarlyElection(); closeModal(); flushNews(); renderAll(); };
  $("m-no").onclick = () => closeModal();
}

// ---------------- modals ----------------

let currentModal: string | null = null;
let decisionShownFor: string | null = null;

function openModal(kind: string, html: string) {
  currentModal = kind;
  $("modal-card").innerHTML = html;
  $("modal").classList.remove("hidden");
}
function closeModal() {
  currentModal = null;
  decisionShownFor = null;
  $("modal").classList.add("hidden");
}

function showDecision() {
  const g = game!;
  const d = g.pending!;
  const key = d.eventId + ":" + d.deadlineMonth;
  if (currentModal === "decision" && decisionShownFor === key) {
    const total = g.decisionLimit;
    const left = Math.max(0, d.deadlineMonth - g.monthFloat);
    const bar = document.getElementById("m-count");
    if (bar) bar.style.width = `${(left / total) * 100}%`;
    const secs = document.getElementById("m-secs");
    if (secs) secs.textContent = String(Math.ceil(left * g.settings.msPerMonth / 1000));
    return;
  }
  if (currentModal && currentModal !== "decision") return; // don't trample another dialog
  decisionShownFor = key;
  openModal("decision", `
    <h2>${esc(d.title)}</h2>
    <p>${esc(d.text)}</p>
    <div class="choices">${d.choices.map((c, i) => `<button class="btn" data-i="${i}">${esc(c.label)}</button>`).join("")}</div>
    <div class="countdown"><div id="m-count" style="width:100%"></div></div>
    <small>Decide within <span id="m-secs"></span> seconds or officials pick “${esc(d.choices[d.defaultChoice].label)}”, and you look indecisive. The clock is still running.</small>`);
  decisionShownFor = key;
  $("modal-card").querySelectorAll<HTMLButtonElement>(".choices .btn").forEach((b) => {
    b.onclick = () => {
      g.choose(Number(b.dataset.i));
      closeModal();
      flushNews();
      renderAll();
    };
  });
  showDecision();
}

function electionTable(): string {
  const r = game!.lastElection!;
  return `<table class="results">${r.seats.map((s) =>
    `<tr><td>${esc(s.name)}</td><td>${s.share.toFixed(1)}%</td><td class="${s.won ? "won" : "lost"}">${s.won ? esc(game!.partyName) : esc(data.island.opposition.name)}</td></tr>`).join("")}</table>`;
}

function electionWon() {
  const g = game!;
  if (currentModal === "election") return;
  stopClock();
  const r = g.lastElection!;
  openModal("election", `
    <h2>Election night: you win!</h2>
    <div class="bigstat">${r.seatsWon} / ${data.island.houseSeats} seats</div>
    <p>${esc(g.partyName)} took ${r.voteShare.toFixed(1)}% of the vote. Pledges kept: ${r.keptPledges}, broken: ${r.brokenPledges}.</p>
    ${electionTable()}
    <div class="choices"><button class="btn primary" id="m-next">Write the manifesto for term ${g.termNumber} →</button></div>`);
  $("m-next").onclick = () => { closeModal(); g.lastElection = null; openManifesto(); };
}

function endGame() {
  const g = game!;
  if (currentModal === "over") return;
  stopClock();
  flushNews();
  renderAll();
  const how: Record<string, string> = {
    election: "Lost an election", bankruptcy: "National bankruptcy", noConfidence: "Lost a no-confidence vote",
    coup: `Ousted by ${g.rivalName}`, resignation: "Forced to resign by unrest",
  };
  const reason = g.lost?.reason ?? "election";
  saveScore({
    name: g.pmName, party: g.partyName, scenario: g.scenario.name, months: g.monthsInPower, score: g.score,
    how: how[reason], date: new Date().toISOString().slice(0, 10),
  });
  const r = g.lastElection;
  openModal("over", `
    <h2>${esc(how[reason])}</h2>
    <p>${esc(g.lost?.text ?? "")}</p>
    <div class="bigstat">${yearsMonths(g.monthsInPower)}</div>
    <p>in office, across ${g.termNumber} term(s). Score: <b>${g.score}</b>.</p>
    ${r && reason === "election" ? `<p>You won ${r.seatsWon} of ${data.island.houseSeats} seats with ${r.voteShare.toFixed(1)}% of the vote. Pledges kept: ${r.keptPledges}, broken: ${r.brokenPledges}.</p>${electionTable()}` : ""}
    <div class="choices"><button class="btn primary" id="m-again">Back to the title screen</button></div>`);
  $("m-again").onclick = () => { closeModal(); game = null; tickerAnim?.cancel(); tickerAnim = null; renderLeaderboard(); show("screen-title"); };
}

// expose for debugging from the console
(window as any).islandDebug = {
  get game() { return game; },
  hurricane: (cat?: number) => { game?.hurricane(cat); flushNews(); renderAll(); },
  event: (id: string) => { const ev = data.events.find((e) => e.id === id); if (game && ev) { game.fireEvent(ev); flushNews(); } },
  skip: (months: number) => { game?.advance(months); },
};

boot();
