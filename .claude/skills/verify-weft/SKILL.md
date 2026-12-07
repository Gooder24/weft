---
name: verify-weft
description: How to prove a Weft change works the way Karchi will see it - the features/ list, launching Weft (pretend server or the live one on asus), checking it is healthy, driving it, evidence and cleanup. Use before the first edit of any Weft change (for overenie/plan.md), before saying a Weft change works, and whenever a feature is added, changed, approved from features/KANDIDATI.md or found missing.
---

# Verify Weft

Karchi's first move after any Weft change is to open it and look. Of 55 times he found a finished Weft turn broken,
almost all an agent could have seen by opening it. This skill is how you see it first. (Pattern: pstack's
create-verification-skill: Launch, Doctor, Drive, Evidence, Cleanup, and a features map.)

## Features: what must keep working

`features/` (read its README.md) holds one file per feature Karchi uses, with a check. Before you change Weft:

- Find the features your change touches (their `Oblasť:` globs, or grep `features/*.md`). Name them in
  `overenie/plan.md` under „Hotové keď“, plus one line per new behaviour he asked for.
- A new behaviour he asked for becomes a new `features/<id>.md` + `<id>.check.ts` in the same commit.
- `features/KANDIDATI.md` is the list he ticks. Each ticked „používam“ becomes a feature file with a check; a check
  that fails today is committed with `Stav: chýba`. Never decide „netreba“ for him.
- Never delete or weaken a feature without his yes (`Súhlas-Karchi:` trailer). The guard runs in CI and pre-push.
- Commit with `ship --funkcia <id>` (or a `features/<id>.*` file in the change), one commit per request.

## Launch

- Pretend server, no login, nothing leaves the machine: `tools/browser-slot bun features/run.ts [ids]` checks the
  features; `tools/demo` serves the same made-up Weft for a manual look (`pozri web http://127.0.0.1:<port>/demo`).
- Live Weft, what Karchi uses: `https://<asus's Tailscale address>:8443/` on asus (`tailscale ip -4 asus-vivobook-x1504v`). `pozri web` it for the first
  look; a signed-in drive follows CLAUDE.md → Testing (mint a login token on asus, fake every write, log out).
- The desktop app on x270: `pozri x270` shows his screen without touching it.

## Doctor

- `curl -sk -o /dev/null -w '%{http_code}' https://$(tailscale ip -4 asus-vivobook-x1504v):8443/` → 200.
- `ssh asus 'cd ~/weft && tools/deploy-app --check'` → OK: the live client is the deployed commit. A change to
  `app/` is not live until `tools/deploy-app` ran (CLAUDE.md → Deploying app/).

## Drive

Keyboard first, his 1366x768, then a phone (`pozri web --mobil`). `features/weft.ts` has the helpers the checks use
(key combos, open a chat, cut the server off like an offline x270).

## Evidence

`features/out/<id>.png` from the run, `overenie/pozri/*/shot.png` from pozri. Read each screenshot before you reply;
a run you did not look at proves nothing. The verifier (skill overenie, `tools/verify-on-asus`) judges only the
features in the brief and the touched `features/` files.

## Cleanup

`features/run.ts` and `pozri` close their browser and server themselves. Kill only PIDs you started; log out every
test login; screenshots of his real chats stay on his machines and are deleted after the check.
