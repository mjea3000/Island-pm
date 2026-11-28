// Screen code: draws the game and turns clicks into engine calls.
import { dial, face, islandMap, moodFromLoyalty, moodLabel, pollChart, setDial, sparkline, weatherIcon } from "./art";
import { loadData } from "./data";
import { Game, fmt, monthName } from "./engine";
import * as sound from "./sound";
import { FactorDef, FactorId, GameData, Headline, Loudness, PolicyId, PortfolioId, ScenarioDef, Settings, VatStance } from "./types";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const SAVE_KEY = "islandpm.save";

let data: GameData;
let game: Game | null = null;
let selectedScenario = "steady-ship";
let paused = false;
let lastTick = 0;
let lastRenderedMonth = -1;
let timer: number | undefined;
let pendingTargets: Partial<Record<FactorId, number>> = {};
let pendingVat: { stance: VatStance; loud: Loudness } = { stance: "none", loud: "quiet" };
let electionShownFor: object | null = null;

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
  renderResume();
  $("btn-to-manifesto").onclick = () => newGame();
  $("btn-back-title").onclick = () => show("screen-title");
  $("btn-start").onclick = () => manifestoDone();
  $("btn-freeze").onclick = () => toggleFreeze();
  $("btn-early").onclick = () => confirmEarlyElection();
  $("btn-pause").onclick = () => { paused = !paused; renderClock(); };
  $("btn-cabinet").onclick = () => openCabinet(false);
  $("btn-save").onclick = () => { saveGame(); toast("Game saved"); };
  for (const id of ["btn-sound", "btn-sound-title"]) $(id).onclick = () => { sound.setMuted(!sound.isMuted()); renderSoundButtons(); };
  renderSoundButtons();
  document.querySelectorAll<HTMLInputElement>('input[name="vat-stance"], input[name="vat-loud"]').forEach((r) => (r.onchange = updateAmbition));
  // sound may only start after a click; the island ambience plays on the setup screens
  sound.startAmbience();
  document.addEventListener("pointerdown", () => sound.unlockAudio());
  document.addEventListener("keydown", () => sound.unlockAudio());
  window.addEventListener("beforeunload", () => { if (game && game.phase !== "over") saveGame(); });
}

function show(id: string) {
  for (const s of document.querySelectorAll<HTMLElement>(".screen")) s.classList.toggle("hidden", s.id !== id);
}

function renderSoundButtons() {
  for (const id of ["btn-sound", "btn-sound-title"]) {
    $(id).textContent = sound.isMuted() ? "🔇" : "🔊";
  }
}

function toast(text: string) {
  const t = $("toast");
  t.textContent = text;
  t.classList.remove("hidden");
  window.setTimeout(() => t.classList.add("hidden"), 1800);
}

// ---------------- save & resume ----------------

function saveGame() {
  if (!game || game.phase === "over") return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(game.toSave())); } catch { /* storage unavailable */ }
}
function clearSave() {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}
function readSave(): any {
  try { const s = localStorage.getItem(SAVE_KEY); return s ? JSON.parse(s) : null; } catch { return null; }
}

function renderResume() {
  const s = readSave();
  const box = $("resume-box");
  if (!s) { box.classList.add("hidden"); return; }
  let when = "";
  try {
    const g = Game.fromSave(data, s);
    when = `${esc(g.pmName)} (${esc(g.partyName)}), ${g.dateLabel()}, term ${g.termNumber}, approval ${Math.round(g.v.approval)}%`;
  } catch (e) {
    box.innerHTML = `<span>There is a saved game, but it can't be loaded: ${esc(String((e as Error).message))}</span> <button class="btn" id="btn-del-save">Delete it</button>`;
    box.classList.remove("hidden");
    $("btn-del-save").onclick = () => { clearSave(); renderResume(); };
    return;
  }
  box.innerHTML = `<div><b>Saved game</b><br><small>${when}</small></div>
    <div class="row-btns"><button class="btn primary" id="btn-resume">Resume</button><button class="btn" id="btn-del-save">Delete</button></div>`;
  box.classList.remove("hidden");
  $("btn-resume").onclick = () => resumeGame();
  $("btn-del-save").onclick = () => { clearSave(); renderResume(); };
}

function resumeGame() {
  const s = readSave();
  if (!s) return;
  game = Game.fromSave(data, s);
  if (game.phase === "manifesto") return openManifesto();
  sound.stopAmbience();
  buildGameScreen();
  show("screen-game");
  startClock();
  game.pushHeadline(`Welcome back, Prime Minister. It is ${game.dateLabel()}.`, { tone: "neutral" });
  flushNews();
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
  sound.startAmbience();
  $("manifesto-heading").textContent = first ? "Your manifesto" : `Manifesto for term ${g.termNumber}`;
  $("manifesto-lead").innerHTML = first
    ? `You lead the party into government on <b>${esc(data.island.name)}</b> (${esc(g.scenario.name)}). Set the targets you promise to hit by the next election, ${g.settings.termMonths / 12} years from now. Leave any blank and your advisers will fill in a sensible, slightly challenging default.`
    : `You won! Set your promises for the next ${g.settings.termMonths / 12} years. Voters will remember what you promised last time.`;
  $<HTMLInputElement>("party-name").disabled = !first;
  $<HTMLInputElement>("pm-name").disabled = !first;
  $("btn-back-title").classList.toggle("hidden", !first);
  document.querySelector(".vat-box h3")!.textContent = `The big debate: should ${data.island.name} bring in a sales tax (VAT)?`;
  $("vat-intro").innerHTML = `Business groups want a sales tax so income tax can fall and the books can balance. The unions say it hits the poor hardest. <b>${Math.round(g.v.vatSupport)}% of voters</b> back it today. Opinion will shift during the term with events, the economy, business and the unions.`;
  const stance = first ? "none" : g.vatStance;
  document.querySelectorAll<HTMLInputElement>('input[name="vat-stance"]').forEach((r) => (r.checked = r.value === stance));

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

function readVat(): { stance: VatStance; loud: Loudness } {
  const stance = (document.querySelector<HTMLInputElement>('input[name="vat-stance"]:checked')?.value ?? "none") as VatStance;
  const loud = (document.querySelector<HTMLInputElement>('input[name="vat-loud"]:checked')?.value ?? "quiet") as Loudness;
  return { stance, loud };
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
  const vat = readVat();
  $("vat-loud-box").classList.toggle("disabled", vat.stance === "none");
  const label = total <= -1 ? "Cautious (smaller honeymoon)" : total < 1 ? "Realistic" : total < 4 ? "Bold" : total < 8 ? "Very bold" : "Reckless";
  $("ambition-label").textContent = label;
  $("ambition-meter").style.width = `${Math.max(3, Math.min(100, 20 + total * 9))}%`;
}

function manifestoDone() {
  const g = game!;
  if (g.termNumber === 1) {
    g.partyName = $<HTMLInputElement>("party-name").value.trim() || "Island Progress Party";
    g.pmName = $<HTMLInputElement>("pm-name").value.trim() || "Alex Morgan";
    const pmSeat = g.seats.find((s) => s.pm);
    if (pmSeat) pmSeat.mp = g.pmName;
  }
  pendingTargets = readTargets();
  pendingVat = readVat();
  openCabinet(true);
}

function takeOffice(assign: Partial<Record<PortfolioId, string>>) {
  const g = game!;
  g.formCabinet(assign);
  g.startTerm(pendingTargets, pendingVat.stance, pendingVat.loud);
  closeModal();
  sound.stopAmbience();
  buildGameScreen();
  show("screen-game");
  startClock();
  saveGame();
}

// ---------------- cabinet ----------------

function stars(n: number) {
  return `<span class="stars" title="Skill ${n} of 5">${"★".repeat(n)}${"☆".repeat(5 - n)}</span>`;
}

function cvCard(seatId: string): string {
  const g = game!;
  const s = g.seats.find((x) => x.id === seatId);
  if (!s) return `<div class="cv empty">Vacant. The department runs at reduced effectiveness.</div>`;
  const mood = moodFromLoyalty(s.loyalty);
  const issue = g.factor(s.issue)?.name ?? s.issue;
  return `<div class="cv">${face(s.mp, mood, 46, { star: s.rival })}
    <div><b>${esc(s.mp)}</b> ${stars(s.cv.skill)}<br>
    <small>MP for ${esc(s.name)} · cares about ${esc(issue)} · ${moodLabel[mood]} (${Math.round(s.loyalty)})</small>
    <div class="cv-bg">${esc(s.cv.background)}</div></div></div>`;
}

function openCabinet(setup: boolean) {
  const g = game!;
  const draft: Partial<Record<PortfolioId, string>> = setup ? g.suggestCabinet() : {};
  if (!setup) for (const pf of data.cabinet.portfolios) { const m = g.minister(pf.id); if (m) draft[pf.id] = m.id; }
  const locked = !setup && (g.inPurdah || g.phase !== "running");
  const mps = g.seats.filter((s) => s.held && !s.pm);

  const render = () => {
    const rows = data.cabinet.portfolios.map((pf) => {
      const cur = draft[pf.id];
      const options = [`<option value="">(vacant)</option>`].concat(mps.map((s) => {
        const elsewhere = Object.entries(draft).find(([p, id]) => id === s.id && p !== pf.id);
        return `<option value="${s.id}" ${cur === s.id ? "selected" : ""}>${esc(s.mp)} ${"★".repeat(s.cv.skill)}${elsewhere ? " (moves from " + esc(data.cabinet.portfolios.find((x) => x.id === elsewhere[0])!.short) + ")" : ""}</option>`;
      })).join("");
      return `<div class="cab-row">
        <div class="cab-post"><b>${esc(pf.name)}</b><br><small>${esc(pf.area)}</small></div>
        <div class="cab-who">${cur ? cvCard(cur) : cvCard("")}</div>
        <div class="cab-act">
          <select data-p="${pf.id}" ${locked ? "disabled" : ""}>${options}</select>
          ${!setup && cur ? `<button class="btn danger small" data-sack="${cur}" ${locked ? "disabled" : ""}>Sack</button>` : ""}
        </div>
      </div>`;
    }).join("");
    const inCab = new Set(Object.values(draft));
    const back = mps.filter((s) => !inCab.has(s.id)).map((s) => `<div class="backbencher">${cvCard(s.id)}</div>`).join("") || "<small>Everyone has a job.</small>";
    openModal("cabinet", `
      <h2>${setup ? "Form your cabinet" : "Cabinet"}</h2>
      <p class="hint">Ministers make their departments work better or worse depending on their skill (★). Being in cabinet makes an MP more loyal; talented MPs left on the backbenches grumble.
      Every MP also has a <b>hidden scandal risk</b>: you only find out when it blows up.${setup ? "" : " Changes take effect at once, and the clock keeps running while this is open."}</p>
      ${locked ? `<p class="warn">Cabinet changes are locked during the election campaign.</p>` : ""}
      <div class="cab-list">${rows}</div>
      <h3>Backbenchers</h3><div class="backbench">${back}</div>
      <div class="choices">${setup ? `<button class="btn primary" id="cab-ok">Swear in the cabinet and take office</button>` : `<button class="btn" id="cab-close">Close</button>`}</div>`);
    $("modal-card").querySelectorAll<HTMLSelectElement>("select").forEach((sel) => {
      sel.onchange = () => {
        const p = sel.dataset.p as PortfolioId;
        const id = sel.value;
        if (setup) {
          for (const [k, v] of Object.entries(draft)) if (v === id) delete draft[k as PortfolioId];
          if (id) draft[p] = id; else delete draft[p];
        } else {
          if (id) g.appoint(p, id);
          else { const m = g.minister(p); if (m) g.sack(m.id); }
          for (const k of Object.keys(draft)) delete draft[k as PortfolioId];
          for (const pf of data.cabinet.portfolios) { const m = g.minister(pf.id); if (m) draft[pf.id] = m.id; }
          flushNews();
          renderAll();
        }
        render();
      };
    });
    $("modal-card").querySelectorAll<HTMLButtonElement>("[data-sack]").forEach((b) => {
      b.onclick = () => {
        g.sack(b.dataset.sack!);
        for (const k of Object.keys(draft)) delete draft[k as PortfolioId];
        for (const pf of data.cabinet.portfolios) { const m = g.minister(pf.id); if (m) draft[pf.id] = m.id; }
        flushNews();
        renderAll();
        render();
      };
    });
    if (setup) $("cab-ok").onclick = () => takeOffice(draft);
    else $("cab-close").onclick = () => closeModal();
  };
  render();
}

// ---------------- game screen ----------------

function buildGameScreen() {
  const g = game!;
  $("hdr-island").textContent = data.island.name;
  $("hdr-party").textContent = `${g.pmName}, Prime Minister · ${g.partyName}`;
  $("btn-pause").classList.toggle("hidden", !g.settings.relaxed);
  buildDashboard();
  buildSliders();
  lastRenderedMonth = -1;
  tickerQueue.length = 0;
  renderAll();
}

function buildDashboard() {
  const g = game!;
  const cards = g.pledges.map((p) => {
    const f = g.factor(p.factorId)!;
    return `<div class="card" id="card-${f.id}" title="${esc(f.description)}">
      <div class="name"><span>${esc(f.name)}</span><span class="rag" id="rag-${f.id}"></span></div>
      <div class="val"><span class="num" id="num-${f.id}"></span> <small>${esc(f.unit)}</small><span id="tr-${f.id}"></span></div>
      <div class="pledge" id="pl-${f.id}"></div>
      <div id="sp-${f.id}"></div>
    </div>`;
  });
  cards.push(`<div class="card dial-card" id="card-approval">
      <div class="name"><span>Approval</span><span class="rag" id="rag-approval"></span></div>
      ${dial("dial-approval", g.v.approval, [[30, "var(--red)"], [45, "var(--amber)"], [100, "var(--green)"]])}
      <div class="val center"><span class="num" id="num-approval"></span><small>%</small><span id="tr-approval"></span></div>
      <div class="pledge">Below ${data.rules.coupApproval}% your party may turn on you.</div>
    </div>`);
  cards.push(`<div class="card dial-card" id="card-unrest">
      <div class="name"><span>Unrest</span><span class="rag" id="rag-unrest"></span></div>
      ${dial("dial-unrest", g.v.unrest, [[35, "var(--green)"], [55, "var(--amber)"], [100, "var(--red)"]])}
      <div class="val center"><span class="num" id="num-unrest"></span><small>/100</small><span id="tr-unrest"></span></div>
      <div class="pledge">Above ${data.rules.unrestResignation} for ${data.rules.unrestResignationMonths} months and you are forced out.</div>
    </div>`);
  cards.push(`<div class="card" id="card-population">
      <div class="name"><span>Population</span></div>
      <div class="val"><span class="num" id="num-population"></span><span id="tr-population"></span></div>
      <div class="pledge" id="pl-population"></div>
      <div id="sp-population"></div>
    </div>`);
  $("dashboard").innerHTML = cards.join("");
  shownValues.clear();
}

function buildSliders() {
  const g = game!;
  $("sliders").innerHTML = data.policies.map((p) => `
    <div class="slider" id="sl-${p.id}" title="${esc(p.description)} Takes ${p.lagMonths} months to phase in.">
      <div class="top"><b>${esc(p.name)}</b><span class="nums" id="sln-${p.id}"></span></div>
      <input type="range" min="${p.min}" max="${p.max}" step="${p.step}" value="${g.policyTarget[p.id]}" data-p="${p.id}" aria-label="${esc(p.name)}" />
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
  renderCalendar();
  renderDashboard();
  renderSliders();
  renderBudget();
  renderParliament();
  renderVat();
  renderUnion();
  renderMap();
  renderWeather();
  renderPoll();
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
  const ap = $("hdr-approval");
  ap.textContent = `${Math.round(g.v.approval)}%`;
  ap.style.color = `var(--${g.rag("approval")})`;

  const fb = $<HTMLButtonElement>("btn-freeze");
  fb.classList.toggle("on", g.frozen);
  fb.textContent = g.frozen ? "▶ Back to work" : "⏯ Decision time";
  fb.disabled = !g.frozen && !g.canFreeze;
  fb.title = g.month < g.freezeCooldownUntil ? `Cabinet won't allow another time-out until ${g.dateLabel(g.freezeCooldownUntil)}` :
    "Freeze the island while you think. The clock keeps running, and staying frozen too long has consequences.";
  $<HTMLButtonElement>("btn-early").disabled = g.inPurdah || g.phase !== "running";
  $("btn-pause").textContent = paused ? "▶ Resume" : "⏸ Pause";

  const banner = $("freeze-banner");
  if (g.frozen) {
    const used = g.monthFloat - g.frozenSince;
    const leftMs = Math.max(0, (g.freezeAllowance - used) * g.settings.msPerMonth);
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

/** A strip of months: tourist season, storm season, purdah and the election. */
function renderCalendar() {
  const g = game!;
  const isl = data.island;
  const start = g.month - 2;
  const cells: string[] = [];
  for (let m = start; m < start + 26; m++) {
    const cm = g.calendarMonth(m);
    const cls = [
      m === g.month ? "now" : m < g.month ? "past" : "",
      isl.touristSeason.includes(cm) ? "tourist" : "",
      isl.stormPeak.includes(cm) ? "storm-peak" : isl.stormSeason.includes(cm) ? "storm" : "",
      m >= g.electionMonth - (g.earlyElection ? 1 : data.rules.purdahMonths) && m < g.electionMonth ? "purdah" : "",
      m === Math.ceil(g.electionMonth) ? "election" : "",
    ].filter(Boolean).join(" ");
    const yr = cm === 1 || m === start ? `<i>${g.yearOf(m)}</i>` : "";
    cells.push(`<div class="cal ${cls}">${yr}<span>${monthName(cm)}</span>${m === Math.ceil(g.electionMonth) ? "<b>VOTE</b>" : ""}</div>`);
  }
  const left = Math.ceil(g.electionMonth - g.month);
  $("calendar").innerHTML = `<div class="cal-cells">${cells.join("")}</div>
    <div class="cal-legend"><span class="lg tourist">Tourist season</span><span class="lg storm">Storm season</span><span class="lg purdah">Purdah</span>
    <span class="countdown-big">Election in <b>${left}</b> month${left === 1 ? "" : "s"}</span></div>`;
}

function fmtVal(f: FactorDef | undefined, v: number): string {
  return v.toFixed(f ? f.decimals : 0);
}

function trendArrow(id: string, higherIsBetter: boolean, epsilon: number): string {
  const t = game!.trend(id);
  if (Math.abs(t) < epsilon) return `<span class="trend flat" title="Steady over 3 months">▶</span>`;
  const good = t > 0 === higherIsBetter;
  return `<span class="trend ${good ? "good" : "bad"}" title="${t > 0 ? "Up" : "Down"} ${fmt(Math.abs(t), 1)} over 3 months">${t > 0 ? "▲" : "▼"}</span>`;
}

// numbers glide to their new values and the card pulses when something moves noticeably
const shownValues = new Map<string, number>();
function animateNumber(id: string, to: number, decimals: number, pulseAt: number) {
  const el = document.getElementById("num-" + id);
  if (!el) return;
  const from = shownValues.get(id);
  shownValues.set(id, to);
  const format = (v: number) => decimals === 0 && Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(decimals);
  if (from === undefined || from === to) { el.textContent = format(to); return; }
  if (Math.abs(to - from) >= pulseAt) {
    const card = document.getElementById("card-" + id);
    if (card) { card.classList.remove("pulse"); void card.offsetWidth; card.classList.add("pulse"); }
  }
  const t0 = performance.now();
  const dur = 700;
  const step = (now: number) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = format(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function setRag(id: string, r: string, label: string) {
  const el = document.getElementById("rag-" + id);
  if (el) { el.className = "rag " + r; el.textContent = label; }
  const card = document.getElementById("card-" + id);
  if (card) { card.classList.remove("green", "amber", "red"); if (r) card.classList.add(r); }
}

function renderDashboard() {
  const g = game!;
  const ragLabel = { green: "On track", amber: "Slipping", red: "Broken" };
  for (const p of g.pledges) {
    const f = g.factor(p.factorId)!;
    const r = g.rag(f.id);
    setRag(f.id, r, ragLabel[r]);
    animateNumber(f.id, g.value(f.id), f.decimals, f.tolerance * 0.25);
    $("tr-" + f.id).innerHTML = trendArrow(f.id, f.higherIsBetter, f.tolerance * 0.1);
    const cmp = f.higherIsBetter ? "≥" : "≤";
    $("pl-" + f.id).textContent = `Pledge ${cmp} ${fmtVal(f, p.target)}${p.custom ? " (yours)" : ""} · on-track level now ${fmtVal(f, g.pathValue(p))}`;
    $("sp-" + f.id).innerHTML = sparkline(g.history[f.id] ?? [], f.higherIsBetter, f.tolerance * 2);
  }
  const ar = g.rag("approval");
  setRag("approval", ar, ar === "green" ? "Healthy" : ar === "amber" ? "Shaky" : "Danger");
  animateNumber("approval", Math.round(g.v.approval), 0, 3);
  setDial("dial-approval", g.v.approval);
  $("tr-approval").innerHTML = trendArrow("approval", true, 0.5);
  const ur = g.rag("unrest");
  setRag("unrest", ur, ur === "green" ? "Calm" : ur === "amber" ? "Tense" : "Boiling");
  animateNumber("unrest", Math.round(g.v.unrest), 0, 5);
  setDial("dial-unrest", g.v.unrest);
  $("tr-unrest").innerHTML = trendArrow("unrest", false, 0.5);
  animateNumber("population", g.v.population, 0, 40);
  $("tr-population").innerHTML = trendArrow("population", true, 3);
  $("pl-population").textContent = `People leave when jobs are scarce. GDP $${Math.round(g.v.gdp)}M/yr.`;
  $("sp-population").innerHTML = sparkline(g.history.population ?? [], true, 100);
}

function renderSliders() {
  const g = game!;
  const locked = g.inPurdah || g.phase !== "running";
  for (const p of data.policies) {
    const box = $("sl-" + p.id);
    if (!box) continue;
    const vatLocked = p.id === "vat" && !g.canSetVat();
    box.classList.toggle("locked", locked || vatLocked);
    const inp = box.querySelector("input")!;
    inp.disabled = locked || vatLocked;
    if (document.activeElement !== inp) inp.value = String(g.policyTarget[p.id]);
    const set = g.policyTarget[p.id];
    const eff = g.policyEffective[p.id];
    const phasing = Math.abs(set - eff) > p.step * 0.05;
    $("sln-" + p.id).innerHTML = vatLocked ? `<span class="phasing">Ruled out in your manifesto</span>` :
      `<span class="set">${fmt(set)} ${esc(p.unit)}</span>` + (phasing ? ` · <span class="phasing">in effect now ${fmt(eff)}</span>` : "");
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
    ${b.vatRevenue > 0.05 ? `<div class="row sub"><span>· of which sales tax</span><span>${money(b.vatRevenue)}</span></div>` : ""}
    <div class="row"><span>Spending</span><span>${money(b.spending)}</span></div>
    <div class="row sub"><span>· of which interest</span><span>${money(b.interest)}</span></div>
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
    const mood = moodFromLoyalty(s.loyalty);
    const pf = s.portfolio ? data.cabinet.portfolios.find((x) => x.id === s.portfolio)!.short : "";
    return `<div class="mp-face mood-${mood}" title="${esc(s.mp)}, MP for ${esc(s.name)}${pf ? ", " + esc(pf) + " minister" : ""}. ${moodLabel[mood]}, loyalty ${Math.round(s.loyalty)}/100">
      ${face(s.mp, mood, 50, { star: s.rival, badge: pf })}
      <div class="mp-name">${esc(s.mp.split(" ")[0])}</div>
      <div class="bar"><div style="width:${s.loyalty}%"></div></div></div>`;
  }).join("");
  $("parliament").innerHTML = `<div class="seats">${seatDots}</div>
    <div><small>Government ${g.govSeats} · Opposition ${data.island.houseSeats - g.govSeats}${g.rebels.length ? ` · <b style="color:var(--amber)">${g.rebels.length} rebel(s)</b>` : ""}</small></div>
    <div class="faces">${mps}</div>
    <small>★ ${esc(g.rivalName)}, your ambitious rival. Lose your majority to rebels and you face a no-confidence vote.</small>`;
}

function renderVat() {
  const g = game!;
  const sup = g.v.vatSupport;
  const stanceText = { for: "You promised to bring it in", against: "You ruled it out", none: "You took no position" }[g.vatStance];
  const loud = g.vatStance === "none" ? "" : g.vatLoud === "loud" ? " (headline pledge)" : " (quiet pledge)";
  const gap = g.vatGap();
  const r = g.rag("vat");
  const verdict = g.vatStance === "none" ? "Opinion doesn't affect you directly, but a sales tax will be unpopular if most people oppose it."
    : gap > 0 ? `Opinion is against you by ${Math.round(gap)} points. The opposition is gaining.` : `Opinion is with you by ${Math.round(-gap)} points.`;
  const canU = g.vatStance !== "none" && g.phase === "running" && !g.inPurdah;
  $("vat-panel").innerHTML = `
    <div class="vat-meter"><div class="for" style="width:${sup}%">For ${Math.round(sup)}%</div><div class="against">Against ${Math.round(100 - sup)}%</div><div class="mid"></div></div>
    <div class="vat-line"><span class="rag ${g.vatStance === "none" ? "" : r}">${esc(stanceText)}${loud}</span></div>
    <small>${esc(verdict)}${g.vatUturns ? ` You have U-turned ${g.vatUturns} time(s).` : ""}</small>
    ${sparkline(g.history.vatSupport ?? [], true, 10)}
    ${g.vatStance !== "none" ? `<button class="btn small danger" id="btn-uturn" ${canU ? "" : "disabled"}>${g.vatStance === "against" ? "U-turn: allow a sales tax" : "U-turn: drop the sales tax"}</button>` : ""}`;
  const b = document.getElementById("btn-uturn");
  if (b) b.onclick = () => confirmUturn();
}

function confirmUturn() {
  const g = game!;
  const r = data.rules.vat;
  const mult = 1 + g.vatUturns;
  openModal("confirm", `
    <h2>U-turn on sales tax?</h2>
    <p>${g.vatStance === "against" ? "You ruled out a sales tax. Reversing that lets you set VAT and fix the money" : "You promised a sales tax. Dropping it removes the tax and its revenue"}, but voters remember broken promises.</p>
    <p>Because this was a <b>${g.vatLoud === "loud" ? "headline" : "quiet"}</b> pledge${g.vatUturns ? " and you have U-turned before" : ""}, it will cost about <b>${r.uTurnApproval[g.vatLoud] * mult} points</b> of approval now, some MP loyalty, and around ${r.uTurnVotePenalty[g.vatLoud] * mult}% of the vote at the next election.</p>
    <div class="choices"><button class="btn danger" id="m-yes">Do the U-turn</button><button class="btn" id="m-no">Stick to the pledge</button></div>`);
  $("m-yes").onclick = () => { g.vatUturn(); closeModal(); flushNews(); renderAll(); };
  $("m-no").onclick = () => closeModal();
}

function renderUnion() {
  const g = game!;
  const u = data.island.union;
  const p = g.v.unionPressure;
  const mood = g.striking ? "angry" : p >= 65 ? "angry" : p >= 45 ? "uneasy" : p >= 25 ? "content" : "happy";
  const status = g.striking ? `<b class="neg">ON STRIKE</b> (${g.strikeMonths} month${g.strikeMonths === 1 ? "" : "s"} left unless settled)`
    : p >= data.rules.union.demandThreshold ? "Preparing a pay demand" : p >= 45 ? "Restless" : "Calm";
  const color = g.striking || p >= 65 ? "var(--red)" : p >= 45 ? "var(--amber)" : "var(--green)";
  $("union-panel").innerHTML = `<div class="union">${face(u.boss, mood as any, 52)}
    <div class="union-info"><b>${esc(u.boss)}</b><br><small>${esc(u.title)}, ${esc(u.name)}</small>
    <div class="meter2"><div style="width:${p}%;background:${color}"></div></div>
    <small>Pressure ${Math.round(p)}/100 · ${status}</small></div></div>
    <small class="hint">Pressure rises with prices, tax rises, sales tax and cuts to public services. Above ${data.rules.union.demandThreshold} the union makes a pay demand.</small>`;
}

function renderMap() {
  $("island-map").innerHTML = islandMap(game!);
}

function renderWeather() {
  const g = game!;
  const riskTxt = { low: "Storm risk low", moderate: "Storm season", high: "Peak storm season", watch: "HURRICANE WATCH" };
  $("weather").innerHTML = g.forecast.map((f) => `<div class="wx ${f.stormRisk}">
      ${weatherIcon(f.icon)}
      <div><b>${monthName(g.calendarMonth(f.month))}</b> ${f.tempC}°C<br><small>${esc(f.label)}</small><br><span class="risk">${riskTxt[f.stormRisk]}</span></div>
    </div>`).join("");
}

function renderPoll() {
  const g = game!;
  const marks: number[] = [];
  $("poll").innerHTML = pollChart(g.history.pollGov ?? [], g.history.pollOpp ?? [], g.partyName, data.island.opposition.name, marks);
}

function renderNewsLog() {
  const g = game!;
  const st = data.headlines.tickerStyles;
  $("news-log").innerHTML = g.log.slice(0, 30).map((h) =>
    `<li class="${h.alert ? "alert" : ""}"><span class="sym" style="color:${st[h.tone].color}">${st[h.tone].symbol}</span><span class="when">${g.dateLabel(h.month)}</span>${esc(h.text)}</li>`).join("");
}

// ---------------- ticker ----------------

const tickerQueue: Headline[] = [];
let tickerAnim: Animation | null = null;
let currentIsUrgent = false;

function flushNews() {
  const g = game;
  if (!g) return;
  const fresh = g.drainHeadlines();
  if (fresh.length === 0) return;
  for (const h of fresh) {
    if (h.urgent) tickerQueue.unshift(h);
    else tickerQueue.push(h);
  }
  while (tickerQueue.length > 8) tickerQueue.pop();
  renderNewsLog();
  // breaking news interrupts an ordinary headline
  if (tickerAnim && fresh.some((h) => h.urgent) && !currentIsUrgent) {
    tickerAnim.cancel();
    tickerAnim = null;
  }
  if (!tickerAnim) nextHeadline();
}

function nextHeadline() {
  const g = game;
  const textEl = $("ticker-text");
  const label = $("ticker-label");
  const st = data.headlines.tickerStyles;
  tickerAnim = null;
  let item = tickerQueue.shift();
  let fresh = true;
  if (!item) {
    fresh = false;
    if (!g || g.phase !== "running") { textEl.textContent = ""; return; }
    const lines = [
      `${data.island.name} · ${g.dateLabel()} · Approval ${Math.round(g.v.approval)}% · Unemployment ${g.v.unemployment.toFixed(1)}% · Debt ${Math.round(g.v.debtPct)}% of GDP`,
      `Next general election: ${g.dateLabel(Math.ceil(g.electionMonth))}`,
      `Poll: ${g.partyName} ${Math.round(g.v.pollGov)}%, ${data.island.opposition.name} ${Math.round(g.v.pollOpp)}%`,
    ];
    item = { text: lines[Math.floor(Math.random() * lines.length)], urgent: false, tone: "neutral", alert: false, month: g.month };
  }
  currentIsUrgent = item.urgent;
  label.textContent = item.alert ? "ALERT" : item.urgent ? "BREAKING" : "NEWS";
  label.classList.toggle("urgent", item.urgent || item.alert);
  textEl.innerHTML = `<span class="sym" style="color:${st[item.tone].color}">${st[item.tone].symbol}</span> ${esc(item.text)}`;
  const ticker = $("ticker");
  ticker.classList.remove("flash");
  if (item.alert && fresh) {
    void ticker.offsetWidth;
    ticker.style.setProperty("--flash-time", `${st.flashSeconds}s`);
    ticker.classList.add("flash");
    sound.alarm();
  } else if (fresh) sound.chime(item.tone);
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

  // election night comes first, before any headline can give the result away
  if (g.lastElection && electionShownFor !== g.lastElection && (g.phase === "manifesto" || (g.phase === "over" && g.lost?.reason === "election"))) {
    return electionNight();
  }

  if (tickerAnim) {
    if ((g.frozen || paused) && tickerAnim.playState === "running") tickerAnim.pause();
    else if (!g.frozen && !paused && tickerAnim.playState === "paused") tickerAnim.play();
  }

  flushNews();
  if (g.month !== lastRenderedMonth) {
    const firstRender = lastRenderedMonth === -1;
    lastRenderedMonth = g.month;
    renderAll();
    if (!firstRender && g.month % 3 === 0) saveGame(); // autosave every three months
  }
  renderClock();

  if (g.phase === "over") return endGame();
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
  $("modal-card").className = "modal-card " + kind;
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
  const who = d.seatId ? g.seats.find((s) => s.id === d.seatId) : undefined;
  const portrait = who ? face(who.mp, moodFromLoyalty(who.loyalty), 64) : d.eventId.startsWith("union") || d.eventId === "strike-settle" ? face(data.island.union.boss, "angry", 64) : "";
  openModal("decision", `
    <div class="decision-head">${portrait}<h2>${esc(d.title)}</h2></div>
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

/** Election night: the bars wobble for about 15 seconds while seats are declared one by one. */
function electionNight() {
  const g = game!;
  const r = g.lastElection!;
  electionShownFor = r;
  stopClock();
  tickerAnim?.pause();
  const DURATION = 15000;
  const others = Math.max(0, 100 - r.voteShare - r.oppShare);
  openModal("election-night", `
    <h2>Election night</h2>
    <p class="hint">The votes are being counted across all ${data.island.houseSeats} constituencies…</p>
    <div class="en-bars">
      <div class="en-row"><span>${esc(g.partyName)}</span><div class="en-bar"><div id="en-gov" class="gov"></div></div><b id="en-gov-n">–</b></div>
      <div class="en-row"><span>${esc(data.island.opposition.name)}</span><div class="en-bar"><div id="en-opp" class="opp"></div></div><b id="en-opp-n">–</b></div>
      <div class="en-row"><span>Others</span><div class="en-bar"><div id="en-oth" class="oth"></div></div><b id="en-oth-n">–</b></div>
    </div>
    <div class="en-seats"><div>Seats declared: <b id="en-declared">0</b> / ${data.island.houseSeats}</div>
      <div><span class="gov-t">${esc(g.partyName)} <b id="en-gs">0</b></span> · <span class="opp-t">${esc(data.island.opposition.name)} <b id="en-os">0</b></span> · ${Math.floor(data.island.houseSeats / 2) + 1} needed</div></div>
    <ul id="en-list" class="en-list"></ul>
    <div class="choices"><button class="btn small" id="en-skip">Skip to the result</button></div>`);
  const order = r.seats.map((s, i) => ({ ...s, i })).sort(() => Math.random() - 0.5);
  const t0 = performance.now();
  let declared = 0;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    sound.fanfare(r.won);
    flushNews();
    renderAll();
    if (r.won) electionWon();
    else endGame();
  };
  $("en-skip").onclick = finish;
  const frame = (now: number) => {
    if (done) return;
    const k = Math.min(1, (now - t0) / DURATION);
    const wob = (1 - k) * 7;
    const gv = r.voteShare + Math.sin(now / 230) * wob + Math.sin(now / 97) * wob * 0.4;
    const ov = r.oppShare + Math.sin(now / 260 + 2) * wob + Math.sin(now / 83) * wob * 0.4;
    const ot = Math.max(0, others + Math.sin(now / 300 + 4) * wob * 0.3);
    const setBar = (id: string, v: number) => { $(id).style.width = `${Math.max(0, Math.min(100, v * 1.5))}%`; $(id + "-n").textContent = `${v.toFixed(1)}%`; };
    setBar("en-gov", gv); setBar("en-opp", ov); setBar("en-oth", ot);
    const shouldDeclare = Math.floor(k * (order.length + 0.5));
    while (declared < Math.min(order.length, shouldDeclare)) {
      const s = order[declared++];
      sound.tick();
      $("en-list").insertAdjacentHTML("afterbegin", `<li class="${s.won ? "won" : "lost"}">${esc(s.name)}: ${s.won ? esc(g.partyName) : esc(data.island.opposition.name)} (${s.share.toFixed(1)}%)</li>`);
      const gs = order.slice(0, declared).filter((x) => x.won).length;
      $("en-declared").textContent = String(declared);
      $("en-gs").textContent = String(gs);
      $("en-os").textContent = String(declared - gs);
    }
    if (k >= 1) { window.setTimeout(finish, 900); return; }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function electionWon() {
  const g = game!;
  const r = g.lastElection!;
  saveGame();
  openModal("election", `
    <h2>Election night: you win!</h2>
    <div class="bigstat">${r.seatsWon} / ${data.island.houseSeats} seats</div>
    <p>${esc(g.partyName)} took ${r.voteShare.toFixed(1)}% of the vote against ${r.oppShare.toFixed(1)}% for the ${esc(data.island.opposition.name)}. Pledges kept: ${r.keptPledges}, broken: ${r.brokenPledges}.</p>
    ${electionTable()}
    <div class="choices"><button class="btn primary" id="m-next">Write the manifesto for term ${g.termNumber} →</button></div>`);
  $("m-next").onclick = () => { closeModal(); openManifesto(); };
}

function endGame() {
  const g = game!;
  if (currentModal === "over") return;
  stopClock();
  flushNews();
  renderAll();
  clearSave();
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
  $("m-again").onclick = () => {
    closeModal(); game = null; tickerAnim?.cancel(); tickerAnim = null;
    renderLeaderboard(); renderResume(); show("screen-title"); sound.startAmbience();
  };
}

// expose for testing from the developer console
(window as any).islandDebug = {
  get game() { return game; },
  hurricane: (cat?: number) => { game?.hurricane(cat); flushNews(); renderAll(); },
  event: (id: string) => { const ev = data.events.find((e) => e.id === id); if (game && ev) { game.fireEvent(ev); flushNews(); } },
  strike: () => { game?.startStrike(); flushNews(); renderAll(); },
  skip: (months: number) => { game?.advance(months); },
};

boot();
