# Island PM

*So you think you can run a country?*

You have just been elected Prime Minister of **Santa Corvina**, a small independent Caribbean island
(about 91 km², 15,000 people) with a Westminster-style parliament of 11 seats. Write a manifesto,
pull the policy levers, survive hurricanes, scandals and your own backbenchers, and stay in power as
long as you can.

This is an early prototype (version 0.2): one scenario (*Steady Ship*), seven measurable pledges,
seven policy sliders, a cabinet to appoint, a union to handle, a sales tax debate, a living island map,
a news ticker, and elections.

---

## Playing it

### Option A: download the Windows game (no setup)

1. On GitHub, open this repository and click the **Actions** tab.
2. Click the newest green **Build Windows game** run.
3. Scroll down to **Artifacts** and download **Island-PM-Windows**.
4. Unzip it and double-click **Island PM 0.2.0.exe**. (Windows may warn that the app is unrecognised,
   because it isn't signed: click **More info → Run anyway**.)

### Option B: run it from the source code

You only need to do steps 1–3 once.

1. Install **Node.js** (the "LTS" version) from <https://nodejs.org>. Accept all the defaults.
2. Download this repository: on GitHub click the green **Code** button → **Download ZIP**, and unzip it
   (or use `git clone`).
3. Open a terminal in the unzipped folder (in Windows Explorer: open the folder, click the address bar,
   type `cmd` and press Enter), then run:
   ```
   npm install
   ```
4. Start the game:
   ```
   npm start
   ```

---

## How to play

1. **Pick a scenario.** Only *Steady Ship* is playable so far; four harder ones are on the way.
2. **Choose settings.** *Standard* speed means 1 real minute = 1 month, so a 5-year term lasts an hour.
   *Quick* and *Test* speeds and a 2-year term are there for trying things out. *Relaxed mode* lets you
   pause (easiest scenario only).
3. **Write your manifesto.** Type a target for any pledge you want to make; leave the rest blank and
   your advisers pick a slightly challenging default. Bold promises give you a bigger early boost in the
   polls, but broken promises cost you, and the ones you over-promised cost most.
   You also take a stance on the **sales tax (VAT) debate**: rule it out, say nothing, or promise it,
   quietly or as a headline pledge.
4. **Form your cabinet.** Pick five ministers from your MPs. Each has a CV and a skill rating; better
   ministers make their departments work better. Every MP also has a hidden scandal risk.
5. **Govern.** Drag the policy sliders. Changes take months to phase in (shown in yellow).
   - Each dashboard card shows the number, a **trend arrow**, and **RAG** status:
     **green** = on track to meet your pledge by election day, **amber** = slipping, **red** = looks broken.
   - Watch the **news ticker** along the bottom: events, warnings and decisions arrive there first.
     A green dot is good news, red is bad, blue is plain news. Serious warnings flash briefly.
   - The **island map** shows what is happening: storms, cranes when you build, crowded or empty
     beaches, strikes and protests. The **calendar strip** shows tourist season, storm season and the
     countdown to polling day, and the **weather forecast** warns when a hurricane is coming.
   - The **opinion poll** tracks you against the opposition. MP **faces** show how loyal each one feels.
   - The **union** gets restless as prices rise and pay falls behind; push it too far and it demands a
     pay rise or strikes.
   - The **sales tax meter** shows the public for and against. If opinion turns against your stance, the
     opposition gains. You can **U-turn** at any time, but it costs trust, more so for a loud pledge.
   - Use **Cabinet** to reshuffle or sack ministers, and **Save** to save (the game also saves itself
     every three months). Resume from the title screen.
6. **Decision time** freezes the island while you think, but the clock keeps running, and if you stay
   frozen too long something bad happens (falling approval, a "PM dithers" story, or a ban on further
   time-outs).
7. **Some events demand a decision** within a time limit. Dither and officials choose for you.
8. **Purdah:** in the last 3 months before the election, policies are locked.
9. **Early elections** can be called any time, but the earlier you call one the more it costs you.

### How you can lose
- **Lose the election** (fewer than 6 of 11 seats).
- **Bankruptcy:** public debt reaches 120% of GDP.
- **No-confidence vote:** enough of your MPs rebel (loyalty below 30) that you lose your majority.
- **Party coup:** approval below 30% for 3 months while your rival, Desmond Okafor-Hale, has 3+ unhappy MPs behind him.
- **Forced resignation:** unrest above 85 for 2 months.

Every one of these is signalled in the news ticker before it happens.

---

## Changing the game (no programming needed)

Everything about the island lives in plain text files in the **`data/`** folder. Open them in Notepad
(or any text editor), change numbers or text, save, and restart the game with `npm start`.

| File | What's in it |
|------|--------------|
| `island.json` | Island name, capital, start date, opposition party |
| `scenarios.json` | Scenarios: starting numbers, starting policies, constituencies and MPs, hurricane risk |
| `factors.json` | The seven pledges: names, units, how much a default target improves, how strict RAG is |
| `policies.json` | The six sliders: ranges and how many months each takes to phase in |
| `events.json` | Random events and the decisions they force |
| `headlines.json` | Every news ticker headline, including when each one appears |
| `rules.json` | Loss thresholds, purdah length, freeze allowance, warning levels, U-turn costs, union and cabinet rules |
| `cabinet.json` | The five ministerial posts |

MPs' CVs (background, skill 1–5 and hidden scandal risk) are in `scenarios.json`. The ticker colours
are at the top of `headlines.json`.

Tips: keep the quote marks and commas exactly as they are. If the game won't start after an edit,
paste the file into <https://jsonlint.com> to find the typo.

In the packaged Windows game, the same files are in the `resources/data` folder next to the `.exe`.

---

## For developers

- TypeScript, bundled with esbuild, running in Electron.
- `src/game/engine.ts` is the whole simulation (no screen code), `src/game/ui.ts` draws it,
  `src/main/` is the Electron shell.
- `npm test` plays 160 automated terms with different strategies and prints the outcomes, which is
  handy for checking balance after changing numbers.
- `npm run web` also builds a single-file browser version in `web/index.html`.
- `npm run package` builds a Windows portable `.exe` into `release/`.
- In the game window, press Ctrl+Shift+I and use `islandDebug.hurricane(4)`, `islandDebug.strike()`,
  `islandDebug.event("union-demand")` or `islandDebug.skip(12)` to test things.
- Sounds are generated in code (Web Audio), so there are no audio files.
