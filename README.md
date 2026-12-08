# Emberhollow · The Last Hearth

**Status:** complete beta, ready for playtesting. Raids, the invasion countdown, three invasion waves and all 16 encounters (with their clips) work. Player accounts, online saves and leaderboards run on Vercel.

**[Play Emberhollow on GitHub Pages](https://pkumar1301.github.io/emberhollow/)**

![The Emberhollow village backdrop used in the game](village-panorama.png)

*The village art the game is played over. An in-game screenshot is still to come.*

A fantasy village strategy game in the browser. Today you can rebuild the settlement, survive the opening raid, grow the village to Level 4 and fight off a three-wave invasion, with profiles and autosaves, or sign in to save online and post to the leaderboard.

## How I built this

- JavaScript front end with plain HTML and CSS, no build step.
- Every battle is resolved by a frozen Python engine (`dv_engine.py` with `run10.json`), run in a browser worker through Pyodide.
- Tests: `python3 -m unittest discover -s tests -p "test_*.py"`, plus Node campaign tests, scripted full-campaign runs and Playwright browser checks. GitHub Actions runs them on every push.

---

Rebuild the settlement, survive the opening raid, and develop the village through Level 4. The local campaign includes recurring raids, the invasion countdown, three invasion waves, and victory and defeat outcomes. The campaign opens with an illustrated prologue. All encounters can be played through their text and choices.

## Play locally

Run `python3 -m http.server 8000` from this directory and open `http://localhost:8000/`. Every battle, from the first raid to the final wave, is resolved by the run 10 Python engine (`dv_engine.py` with `run10.json`) in a browser worker, so the game needs access to the Pyodide CDN. The first-raid practice shortcut is independent of campaign saves.

The **Campaign** panel appears after you reach Level 2. Use it to manage the economy, military, Altar, guardian, encounters, journal, and checkpoints. Open **Valley watch** to scout a reported threat. On the day it arrives, choose **Resolve battle**.

## Profiles and saves

Start a story to create a browser profile using your chief name, or create a named profile under **Profiles & saves**. The game autosaves as you play. **Menu → Save village** saves immediately. Choose **Continue** beside a profile to return to it. Each completed campaign level saves a milestone. Continuing a pre-campaign save at the old Level 2 ending starts the expanded campaign.

**Export backup** saves a portable JSON file. Import creates a separate profile. Browser storage can be cleared, so keep the backup file if you want a second copy. A legacy single-slot save appears under **Previous village**.

## How battles work

- `first_raid.py` resolves the opening raid. At Village Level 1 the Town Center cannot fall: raiders who push the wall below 75% carry off stores above the protected reserve instead.
- `campaign_battle.py` resolves every campaign raid and invasion wave. It builds a run 10 engine run from the campaign state and applies the campaign-only rules: hero specialties, dragon stance, the Level 1 safety net and the stall rule (a battle that cannot finish is either held or lost, never left open).
- `dv_engine.py` is the frozen run 10 engine. Do not edit it; the tests pin its SHA-256.

The run 10 rules in the campaign: one invasion type for all three waves (Horde, Siege or Wyrm), each with its own counter (watchtowers, reinforced walls, or ballistae with bolts and the anti-dragon kit); Level 4 raids every 10 days through the countdown, with flying raiders; only your guardian, ballistae and kit carriers can hurt flying enemies; the guardian enters the duel once the army is down to its tolerance, and the evil dragon recovers to 70% when it does.

## Tests

```
python3 -m unittest discover -s tests -p "test_*.py"   # engine pin, battle adapter, stall rule, heroes, counters, first raid
node --test tests/campaign.test.mjs                     # campaign rules and every encounter option
node tests/scripted_runs.mjs --seeds 200 --check        # scripted full campaigns: win rates, pacing, errors
python3 tests/browser_smoke.py                          # browser checks; PYODIDE=1 adds the engine steps (needs internet)
node --test tests/api.test.mjs                          # accounts, saves, leaderboards, feedback (needs redis-server)
python3 tests/online_smoke.py                           # online browser checks (needs the local server running)
```

GitHub Actions runs all of these on every push, and the 200-seed battery nightly.

## Accounts, online saves and leaderboards

On Vercel the game has player accounts, online saves, three leaderboards and a feedback form. Everything else works without them, and guests keep browser profiles.

- **Accounts:** an avatar name (3–18 characters, unique, not case-sensitive, checked against offensive words in English, Hindi, Spanish, German and French) with a password, an email, or both. An email allows sign-in with a 6-digit emailed code and recovers a forgotten password.
- **Online saves:** a signed-in player's village saves online as well as in the browser, so a campaign can continue on another computer. If an older session tries to save over newer progress from another device, it is stopped and the player chooses which village to keep.
- **Leaderboards** (top 25 plus your own rank; this week, month, year and all time, UTC; all approaches or Dragon, Military or Hybrid):
  - *Victory score*: 10,000 for the win, + 20 per point of Town Center health, + 25 per resident and soldier alive (up to 200), + 500 if the guardian fought the final wave, + 5 per day under Day 700.
  - *Fastest victory*: the village day the third wave was beaten.
  - *Furthest reached*: lost villages, by stage (Level 2, 3, 4, then waves beaten) and days survived.
  - The approach comes from the village: Dragon (never 6+ soldiers), Military (6+ soldiers, guardian below Level 2 or absent at the end), Hybrid (6+ soldiers and a Level 2+ guardian that fought to the end).
- **Feedback:** stored online; read it at `/admin.html` with the `ADMIN_KEY`.

Results come from the player's browser, so a determined cheater could post a false result: the server only checks ranges and rate limits.

### Vercel setup

1. Connect **Upstash Redis** from the Vercel Marketplace (Storage tab) to the `emberhollow` project. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`. The free plan allows one database, so Emberhollow can share Jungle Soldier's: every Emberhollow key starts with `eh:` and its sign-ins are signed for Emberhollow only, so the two games' accounts, saves and leaderboards stay separate.
2. Add environment variables (Production and Preview):
   - `SESSION_SECRET`: a long random string (32+ characters). Changing it signs everyone out.
   - `ADMIN_KEY`: a password of 12+ characters for `/admin.html`.
   - Optional, for emailed codes: `RESEND_API_KEY` or `BREVO_API_KEY`, and `MAIL_FROM` (for example `Emberhollow <codes@yourdomain.com>`).
3. Redeploy.

### Local server

```
redis-server --port 6390 --daemonize yes --save ""
SESSION_SECRET=dev-secret-1234567890 ADMIN_KEY=dev-admin-key-1 MAIL_DEV_LOG=1 node dev/server.mjs
```

Open http://127.0.0.1:8790/. Emailed codes are printed and listed at `/__dev/outbox`.

## Encounter clips

All 16 random encounters have an opening clip and a still in `encounters/` (`01.mp4` to `16.mp4`, `01.jpg` to `16.jpg`). When an encounter opens, the game pauses and plays its clip once, with **Skip to the choice**. The offer itself (stocks, cost, deadline, choices) is always text, in the Encounters pane, with the still, its caption and **Replay clip**. Reloading never replays a clip. **Menu → Encounter clips** switches to text only. The clips are used exactly as delivered.

[Play Emberhollow on GitHub Pages](https://pkumar1301.github.io/emberhollow/)
