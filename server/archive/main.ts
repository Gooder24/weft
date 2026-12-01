// Weft's message archive: every conversation kept on asus, also what the bridges never brought over (archive.py
// before; unit matrix-spike-archive). Matrix rooms only hold what a bridge backfilled, so the history lives in
// archive.db and Weft asks for it when Karchi scrolls past a chat's first message on Matrix.
//
//   bun main.ts serve                 HTTP for Weft on 127.0.0.1:29324 (index.ts), the hourly copy and the receipts
//   bun main.ts mirror                the homeserver's copy once
//   bun main.ts history teams         every Teams chat paged back to its start now (the bridge's GET /history)
//   bun main.ts export DIR            one text file per conversation
//   bun main.ts local                 that export plus a copy of archive.db and the attachments into ./local (x270)
//   bun main.ts thumbs | sizes        every stored photo's thumbnail made ahead | turned photos' sizes set upright
//   bun main.ts unlink CHAT           undo Weft's "Napísať" on an old chat: it is read-only on its own again
//   bun main.ts join CHAT INTO        two old chats of one person on one network become INTO's conversation
//   bun main.ts instagram[-media] ZIP...   still archive.py's (ARCHIVE_PY_DIR), until the importers move here
//
// Data in ARCHIVE_HOME (default ~/matrix-spike/archive): archive.db, token, bridge-token, media/, thumbs/, local/.
import { join } from 'node:path';
import { BridgeDown, HISTORY_AHEAD, historyAhead } from './bridges.ts';
import { joinChat, unlinkChat } from './core.ts';
import { Archive, config } from './index.ts';
import { exportText, local } from './local.ts';
import { fixSizes, warmThumbs } from './media.ts';
import { mirror, whoami } from './mirror.ts';

const [cmd = 'serve', ...args] = process.argv.slice(2);
const usage = () => {
  console.error('usage: main.ts serve|mirror|history NET|export DIR|local|thumbs|sizes|unlink CHAT|join CHAT INTO|instagram ZIP...|instagram-media ZIP...');
  process.exit(1);
};
const cfg = config();

if (cmd === 'instagram' || cmd === 'instagram-media') {
  const p = Bun.spawn(['python3', join(cfg.pyDir, 'archive.py'), cmd, ...args], { stdio: ['inherit', 'inherit', 'inherit'] });
  process.exit(await p.exited);
}
const known = ['serve', 'mirror', 'history', 'export', 'local', 'thumbs', 'sizes', 'unlink', 'join'];
if (!known.includes(cmd) || (['history', 'export', 'unlink'].includes(cmd) && !args[0]) || (cmd === 'join' && args.length !== 2)) usage();

const a = new Archive(cfg);
switch (cmd) {
  case 'serve':
    await a.serve();
    break;
  case 'mirror':
    await mirror(a.c, a.call, (await a.login()).token);
    break;
  case 'history': {
    const net = args[0]!;
    if (!HISTORY_AHEAD.has(net)) {
      console.error(`history: only ${[...HISTORY_AHEAD].sort().join(', ')}`);
      process.exit(1);
    }
    const me = await a.login();
    await mirror(a.c, a.call, me.token); // rooms the bridge made since the last hourly copy
    try {
      await historyAhead(a.c, a.bridges, net, await whoami(a.call, me.token));
    } catch (e) {
      if (!(e instanceof BridgeDown)) throw e;
      console.error(e.message);
      process.exit(1);
    }
    break;
  }
  case 'thumbs':
    await warmThumbs(a.c, a.paths);
    break;
  case 'sizes':
    await fixSizes(a.c, a.paths);
    break;
  case 'export':
    exportText(a.c, args[0]!);
    break;
  case 'local':
    local(a.c, cfg.home, cfg.db, cfg.media);
    break;
  case 'unlink':
    console.log(unlinkChat(a.c, args[0]!) ? 'unlinked' : 'no such linked chat');
    break;
  case 'join':
    console.log(joinChat(a.c, args[0]!, args[1]!) ? 'joined' : 'not two unlinked old chats of one network');
    break;
}
if (cmd !== 'serve') process.exit(0);
