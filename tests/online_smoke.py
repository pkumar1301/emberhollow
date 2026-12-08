"""Browser checks for accounts, online saves, the leaderboard and feedback, against the local server.

Start Redis and the local server first:
  redis-server --port 6390 --daemonize yes --save ""
  SESSION_SECRET=dev-secret-1234567890 ADMIN_KEY=dev-admin-key-1 MAIL_DEV_LOG=1 node dev/server.mjs
Then: python3 tests/online_smoke.py [--chrome /path/to/chrome] [--base http://127.0.0.1:8790]
"""
import argparse
import json
import random
import sys

from playwright.sync_api import sync_playwright

checks = []


def check(name, ok, detail=""):
    checks.append((name, bool(ok)))
    print(f"{'PASS' if ok else 'FAIL'} · {name}{' · ' + str(detail) if detail and not ok else ''}")


START_CAMPAIGN = """() => {
  stop(); document.querySelectorAll('dialog[open]').forEach(d => d.close());
  Object.assign(village, { level: 2, residents: 10, farmers: 3, bakers: 2, woodcutters: 1, quarrymen: 1, spearmen: 3,
    defenders: 3, barracksLevel: 2, grain: 30, food: 30, timber: 30, stone: 30, day: 50 });
  village.opening.phase = 'chapter-complete';
  beginCampaign();
}"""


def new_story(page, base, chief):
    page.goto(base + "/index.html")
    page.wait_for_selector("#story[open]")
    page.click("button[data-action='title-guest']")
    page.click("text=Skip to naming")
    page.fill("input[name=chief]", chief)
    page.click("text=Take charge")
    page.wait_for_timeout(200)
    page.evaluate(START_CAMPAIGN)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--chrome", default=None)
    parser.add_argument("--base", default="http://127.0.0.1:8790")
    args = parser.parse_args()
    base = args.base
    avatar = f"Smoke {random.randint(1000, 9999)}"
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=args.chrome, args=["--no-sandbox"])
        errors = []

        # Device A: play as a guest, then create an account mid-campaign.
        a = browser.new_context(viewport={"width": 1440, "height": 900}).new_page()
        a.on("pageerror", lambda e: errors.append(f"A: {e}"))
        new_story(a, base, "Asha")
        for _ in range(3):
            a.click("#nextDay")
        day_a = a.evaluate("village.campaign.day")
        check("header shows Sign in", a.inner_text("#accountButton") == "Sign in")
        a.click("#accountButton")
        a.click("text=New here? Create an account")
        a.fill("#acctName", avatar)
        a.fill("#acctPass", "secret12")
        a.click("#acctSubmit")
        a.wait_for_function("Online.signedIn()")
        a.wait_for_timeout(800)
        check("new account keeps the village being played", a.evaluate("activeProfile.id") == "account-" + avatar.lower() and a.evaluate("village.campaign.day") == day_a)
        check("header shows the avatar name", a.inner_text("#accountButton") == avatar)
        token = a.evaluate("localStorage.getItem('emberhollow.token.v1')")
        online = a.evaluate("t => fetch('/api/save', { headers: { Authorization: 'Bearer ' + t } }).then(r => r.json())", token)
        check("the village is saved online", online["save"] and online["save"]["progress"]["village"]["campaign"]["day"] == day_a, json.dumps(online)[:200])

        # Play on and save from the menu: the online copy follows.
        a.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
        for _ in range(2):
            a.click("#nextDay")
        a.click("#menu")
        a.click("#settings button[data-action='save']")
        a.wait_for_timeout(800)
        day_a = a.evaluate("village.campaign.day")
        online = a.evaluate("t => fetch('/api/save', { headers: { Authorization: 'Bearer ' + t } }).then(r => r.json())", token)
        check("Save village also saves online", online["save"]["progress"]["village"]["campaign"]["day"] == day_a)

        # Device B: a fresh browser signs in and continues the same village.
        b = browser.new_context(viewport={"width": 1440, "height": 900}).new_page()
        b.on("pageerror", lambda e: errors.append(f"B: {e}"))
        b.goto(base + "/index.html")
        b.wait_for_selector("#titleAuth")
        b.fill("#titleAuth input[name=name]", avatar.upper())
        b.fill("#titleAuth input[name=password]", "secret12")
        b.click("#titleAuth button[type=submit]")
        b.wait_for_function("Online.signedIn() && village.campaign")
        check("signing in from the title screen restores the village", b.evaluate("village.campaign.day") == day_a and not b.evaluate("$('story').open"))
        # A wrong password shows the error on the title card (third browser).
        c = browser.new_context().new_page()
        c.goto(base + "/index.html")
        c.wait_for_selector("#titleAuth")
        c.fill("#titleAuth input[name=name]", avatar)
        c.fill("#titleAuth input[name=password]", "wrong-pass")
        c.click("#titleAuth button[type=submit]")
        c.wait_for_function("document.getElementById('titleStatus').textContent.length > 12")
        check("a wrong password is reported on the title card", "Signing" not in c.inner_text("#titleStatus"), c.inner_text("#titleStatus"))
        b.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
        b.click("#nextDay")
        b.click("#menu")
        b.click("#settings button[data-action='save']")
        b.wait_for_timeout(800)

        # Device A is now behind: its next save is refused instead of overwriting device B.
        a.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
        a.click("#nextDay")
        a.click("#menu")
        a.click("#settings button[data-action='save']")
        a.wait_for_timeout(800)
        a.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
        a.click("#accountButton")
        check("an older device is warned instead of overwriting", a.is_visible("#acctConflict"), a.inner_text("#notice"))
        a.click("#acctUseOnline")
        a.wait_for_timeout(600)
        check("loading the newer online village", a.evaluate("village.campaign.day") == b.evaluate("village.campaign.day"))
        a.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")

        # Finish the campaign on device B: the result goes to the leaderboard.
        b.evaluate("""() => {
          const c = village.campaign;
          Object.assign(c, { status: 'victory', level: 4, wave: 3, peakTroops: 14 });
          c.dragon.level = 2;
          c.reports.push({ day: c.day, wave: 3, outcome: 'repelled', guardian: true, rounds: [], casualties: {}, repairs: [], plunder: {} });
          syncCampaign();
        }""")
        b.wait_for_function("village.campaign.resultPosted")
        b.wait_for_timeout(300)
        b.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
        b.click("#leaderboardButton")
        b.wait_for_function("document.querySelector('#lbRows tr')")
        rows = b.inner_text("#lbRows")
        check("the victory appears on the leaderboard", avatar in rows and b.evaluate("document.querySelector('#lbRows tr.you') !== null"), rows[:200])
        b.select_option("#lbApproach", "hybrid")
        b.wait_for_timeout(500)
        check("the hybrid board lists it", avatar in b.inner_text("#lbRows"))
        b.select_option("#lbApproach", "dragon")
        b.wait_for_timeout(500)
        check("the dragon board does not", avatar not in b.inner_text("#lbRows"))
        b.click("#lbTabs button[data-value='fast']")
        b.wait_for_timeout(300)
        b.select_option("#lbApproach", "all")
        b.wait_for_timeout(500)
        check("fastest victory shows the day", "Day" in b.inner_text("#lbRows"))
        b.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")

        # Feedback.
        b.click("#menu")
        b.click("#settings button[data-action='feedback']")
        b.fill("#fbMessage", "Smoke test feedback.")
        b.click("#fbSend")
        b.wait_for_function("document.getElementById('fbNote').textContent.startsWith('Thank')")
        check("feedback sends", True)

        # Sign out keeps the village in the browser.
        b.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
        b.click("#accountButton")
        b.click("#acctSignout")
        b.wait_for_timeout(500)
        check("sign out", b.inner_text("#accountButton") == "Sign in" and b.evaluate("Boolean(village.campaign)"))

        check("no page errors", not errors, "; ".join(errors[:3]))
        browser.close()
    failed = [c for c in checks if not c[1]]
    print(f"\n{len(checks) - len(failed)} of {len(checks)} online checks passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
