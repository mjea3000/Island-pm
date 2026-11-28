// All sounds are synthesised with the Web Audio API, so there are no audio files to ship.
// Before the manifesto: island ambience (waves and birds). After: only chimes for news and alarms for red alerts.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let ambience: { stop: () => void } | null = null;
let wantAmbience = false;
let muted = false;

try { muted = localStorage.getItem("islandpm.muted") === "1"; } catch { /* storage blocked */ }

function audio(): AudioContext | null {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Browsers only allow sound after the player has clicked something. Call this from any click. */
export function unlockAudio() {
  const a = audio();
  if (a && a.state === "suspended") a.resume().catch(() => {});
  if (wantAmbience && !ambience) startAmbience();
}

export function isMuted() {
  return muted;
}

export function setMuted(m: boolean) {
  muted = m;
  try { localStorage.setItem("islandpm.muted", m ? "1" : "0"); } catch { /* ignore */ }
  if (master && ctx) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
}

export function startAmbience() {
  wantAmbience = true;
  const a = audio();
  if (!a || !master || ambience || a.state !== "running") return;

  // Waves: looping brown-ish noise through a low-pass filter whose volume swells slowly.
  const len = a.sampleRate * 4;
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    d[i] = last * 3.5;
  }
  const src = a.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const lp = a.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 600;
  const swell = a.createGain();
  swell.gain.value = 0.25;
  const lfo = a.createOscillator();
  lfo.frequency.value = 0.12;
  const lfoGain = a.createGain();
  lfoGain.gain.value = 0.18;
  lfo.connect(lfoGain).connect(swell.gain);
  src.connect(lp).connect(swell).connect(master);
  src.start();
  lfo.start();

  // Birds: an occasional quick chirp.
  const birdTimer = window.setInterval(() => {
    if (Math.random() < 0.5) chirp();
  }, 2600);

  ambience = {
    stop: () => {
      window.clearInterval(birdTimer);
      const t = a.currentTime;
      swell.gain.cancelScheduledValues(t);
      swell.gain.setTargetAtTime(0, t, 0.4);
      setTimeout(() => { try { src.stop(); lfo.stop(); } catch { /* already stopped */ } }, 2000);
    },
  };
}

export function stopAmbience() {
  wantAmbience = false;
  ambience?.stop();
  ambience = null;
}

function chirp() {
  const a = audio();
  if (!a || !master || a.state !== "running") return;
  const t = a.currentTime;
  const n = 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    const o = a.createOscillator();
    const gn = a.createGain();
    const start = t + i * 0.11;
    const f = 2600 + Math.random() * 1400;
    o.frequency.setValueAtTime(f, start);
    o.frequency.exponentialRampToValueAtTime(f * 1.4, start + 0.07);
    gn.gain.setValueAtTime(0, start);
    gn.gain.linearRampToValueAtTime(0.035, start + 0.01);
    gn.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
    o.connect(gn).connect(master);
    o.start(start);
    o.stop(start + 0.1);
  }
}

function tone(freq: number, start: number, dur: number, vol: number, type: OscillatorType = "sine") {
  const a = audio();
  if (!a || !master) return;
  const o = a.createOscillator();
  const gn = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  gn.gain.setValueAtTime(0, start);
  gn.gain.linearRampToValueAtTime(vol, start + 0.01);
  gn.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(gn).connect(master);
  o.start(start);
  o.stop(start + dur + 0.05);
}

/** Soft news chime: rising for good news, falling for bad, a single note for plain news. */
export function chime(kind: "good" | "bad" | "neutral") {
  const a = audio();
  if (!a || a.state !== "running") return;
  const t = a.currentTime;
  if (kind === "good") { tone(784, t, 0.35, 0.08); tone(1175, t + 0.12, 0.45, 0.07); }
  else if (kind === "bad") { tone(659, t, 0.35, 0.08); tone(494, t + 0.14, 0.5, 0.07); }
  else tone(880, t, 0.4, 0.05);
}

/** Red alert: three urgent two-tone beeps. */
export function alarm() {
  const a = audio();
  if (!a || a.state !== "running") return;
  const t = a.currentTime;
  for (let i = 0; i < 3; i++) {
    tone(880, t + i * 0.32, 0.14, 0.06, "square");
    tone(660, t + i * 0.32 + 0.15, 0.14, 0.06, "square");
  }
}

/** Election-night drum tick, used while the votes are counted. */
export function tick() {
  const a = audio();
  if (!a || a.state !== "running") return;
  tone(180, a.currentTime, 0.12, 0.08, "triangle");
}

export function fanfare(won: boolean) {
  const a = audio();
  if (!a || a.state !== "running") return;
  const t = a.currentTime;
  const notes = won ? [523, 659, 784, 1047] : [392, 349, 311, 262];
  notes.forEach((f, i) => tone(f, t + i * 0.18, 0.5, 0.08, "triangle"));
}
