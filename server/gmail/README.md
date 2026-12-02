# Gmail

Gmail is the Go bridge [github.com/Gooder24/matrix-gmail](https://github.com/Gooder24/matrix-gmail): its README says
what it does (sign-in, sending, one-time codes with Web Push, the All Mail import into the archive, the Promotions and
Social cleanup with `state/cleanup-policy.json`). This folder holds what asus runs of it: the three units (`serve`,
`import`, `cleanup` with its timer) and the commit `tools/deploy-gmail` builds and deploys
(`matrix-gmail.commit`). The way back to the Python bridge is at the top of that script; its code is in git until
b7ab56b.

## Cleanup

The cleanup (`matrix-gmail cleanup`, timer `matrix-spike-gmail-cleanup.timer`, every five minutes) reuses
`state/accounts.json` from the bridge. It never permanently deletes mail, expunges, sends mail or marks mail read. No new credentials are
needed. `state/cleanup-policy.json` explicitly enables selected accounts:

```json
{"enabled_accounts": ["your-account@gmail.com"]}
```

An absent policy fails closed; an empty list does nothing. Connecting another
account in Weft does not automatically opt it into cleanup. State files are private
(0600), and no account data belongs in this repository. `cleanup-status.json`
records the latest attempt and last successful run.
Configuration failures also update the attempt status while preserving the last
successful timestamp. A malformed previous status does not block a new run.
`cleanup-audit.jsonl` stores message UIDs, Gmail message IDs and pre-move flags
before each move and its result.
An intent without a completion may indicate a lost response; check the mailbox
before treating it as a failed move. UID values are local to the recorded source
mailbox, while Gmail message IDs survive moves.

Disable the timer with `systemctl --user disable --now matrix-spike-gmail-cleanup.timer`.
This does not restore moved messages or empty Trash. Restore selected mail in
Gmail's Trash if needed.

Checks (local, gitignored): `overenie/gmail-send/run.sh`, `overenie/gmail-codes/`, `overenie/gmail-cleanup/run.sh`.
