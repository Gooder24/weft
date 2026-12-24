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
//   bun main.ts dedupe                files stored twice (here and in the homeserver's media) share their blocks (dedupe.ts)
//   bun main.ts unlink CHAT           undo Weft's "Napísať" on an old chat: it is read-only on its own again
//   bun main.ts join CHAT INTO        two old chats of one person on one network become INTO's conversation
//
// Imports (each backs up archive.db first; a rerun adds nothing twice):
//   bun main.ts instagram ZIP...                  Instagram's exports, then their attachments (instagram.ts)
//   bun main.ts instagram-media ZIP...            only the attachments of messages already imported
//   bun main.ts messenger ZIP... [--dry-run]      Messenger's end-to-end messages.zip (messenger.ts)
//   bun main.ts beeper DIR [--media] [--dry-run]  a copy of Beeper Desktop's data folder (beeper-import.ts)
//   bun main.ts whatsapp-ios DIR [--media] [--dry-run] [--list]  an iPhone backup's WhatsApp (whatsapp-ios.ts)
//   bun main.ts collect discord|whatsapp          old history into ~/exports/weft-history/history.db (history.ts)
//   bun main.ts import-history [SOURCE]           that history into archive.db
//   bun main.ts estimate SOURCE [PATHS...]        how much room an import would take (estimate.ts)
//
// Data in ARCHIVE_HOME (default ~/matrix-spike/archive): archive.db, token, bridge-token, media/, thumbs/, local/.
import { join } from 'node:path';
import { ArgExit, Parser, type Parsed } from '../lib/args.ts';
import { pyDumps } from '../lib/py.ts';
import { importBeeper } from './beeper-import.ts';
import { importWhatsappIos, wantedFiles } from './whatsapp-ios.ts';
import { BridgeDown, HISTORY_AHEAD, historyAhead } from './bridges.ts';
import { joinChat, unlinkChat } from './core.ts';
import { open } from './db.ts';
import { dedupe } from './dedupe.ts';
import { estimate, Exit } from './estimate.ts';
import { discord, importHistory, localSetting, openStore, STORE, whatsapp } from './history.ts';
import { Archive, config } from './index.ts';
import { importInstagram, importInstagramMedia } from './instagram.ts';
import { exportText, local } from './local.ts';
import { fixSizes, warmThumbs } from './media.ts';
import { importMessenger } from './messenger.ts';
import { mirror, whoami } from './mirror.ts';

const cfg = config();
const guild = process.env.WEFT_DISCORD_GUILD || localSetting('WEFT_DISCORD_GUILD');

function parser() {
  const p = new Parser('main.ts', { description: "Weft's message archive" });
  p.command('serve');
  p.command('mirror');
  p.command('history').positional('network');
  p.command('export').positional('dir');
  p.command('local');
  p.command('thumbs');
  p.command('sizes');
  p.command('dedupe');
  p.command('unlink').positional('chat');
  p.command('join').positional('chat').positional('into');
  p.command('instagram').positional('zip', { nargs: '+' });
  p.command('instagram-media').positional('zip', { nargs: '+' });
  p.command('messenger').positional('zip', { nargs: '+' }).option('--db', { default: cfg.db }).option('--media-dir', { default: cfg.media })
    .option('--bridge-db', { default: join(cfg.spike, 'messenger', 'bridge.db') })
    .option('--owner', { help: 'Your exact participant name; inferred when unambiguous' })
    .flag('--dry-run', { help: 'Only validate/count; do not write anything' });
  p.command('beeper').positional('source', { help: "copy of Beeper Desktop's data folder (holds index.db)" }).option('--db', { default: cfg.db })
    .option('--spike', { default: cfg.spike, help: "folder with Weft's bridges" }).flag('--media', { help: 'also copy the photos and files Beeper kept' })
    .option('--media-dir', { default: cfg.media }).flag('--dry-run', { help: 'only count; write nothing' });
  p.command('whatsapp-ios').positional('source', { help: "an iPhone backup's folder (…/<UDID>), or a copy of its WhatsApp files" })
    .option('--db', { default: cfg.db }).option('--spike', { default: cfg.spike, help: "folder with Weft's bridges" })
    .flag('--media', { help: 'also copy the photos and files' }).option('--media-dir', { default: cfg.media })
    .flag('--dry-run', { help: 'only count; write nothing' }).flag('--list', { help: "only print the backup's files the import reads" });
  p.command('collect').positional('network', { help: 'discord or whatsapp' }).option('--root', { default: cfg.spike }).option('--store', { default: STORE })
    .option('--guild', { default: guild, help: 'authorized Discord guild ID (default: WEFT_DISCORD_GUILD in ~/.config/weft/weft.env)' })
    .flag('--no-dms', { help: "only the guild's channels, not direct messages" })
    .option('--channel', { help: "only these channels of the guild and their threads, comma-separated IDs" });
  p.command('import-history').positional('source', { nargs: '?' }).option('--db', { default: cfg.db }).flag('--dry-run');
  p.command('estimate').positional('source', { help: 'archive, gmail, messenger, instagram, beeper or whatsapp' })
    .positional('paths', { nargs: '*', help: "ZIP files, Beeper's folder or a Gmail address" }).option('--db', { default: cfg.db })
    .flag('--calibrate', { help: 'per-message sizes from --db instead of the built-in ones' }).flag('--text');
  return p;
}

const fail = (msg: string, code = 1): never => {
  process.stderr.write(msg.endsWith('\n') ? msg : `${msg}\n`);
  process.exit(code);
};

/** archive.py's own commands read their words as it did (sys.argv, no options): what follows is ignored, a missing
 *  one prints the usage and exits 1, also for --help or an unknown command. The importers (argparse scripts before)
 *  go through the parser and exit 2 on a wrong call. */
function asArchivePy(argv: string[]): Parsed | null {
  const [cmd = 'serve', ...args] = argv;
  if (['serve', 'mirror', 'thumbs', 'sizes', 'local', 'dedupe'].includes(cmd)) return { cmd };
  if (cmd === 'instagram' || cmd === 'instagram-media') return { cmd, zip: args };
  if (cmd === 'history' && args.length) return { cmd, network: args[0]! };
  if (cmd === 'export') return { cmd, dir: args[0] ?? null };
  if (cmd === 'unlink' && args.length) return { cmd, chat: args[0]! };
  if (cmd === 'join' && args.length === 2) return { cmd, chat: args[0]!, into: args[1]! };
  if (['messenger', 'beeper', 'whatsapp-ios', 'collect', 'import-history', 'estimate'].includes(cmd)) return null;
  try {
    parser().parse(['--help']);
  } catch (e) {
    if (e instanceof ArgExit) process.stderr.write(e.out);
  }
  return process.exit(1);
}

let a: Parsed;
try {
  a = asArchivePy(process.argv.slice(2)) ?? parser().parse(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof ArgExit)) throw e;
  process.stdout.write(e.out);
  process.stderr.write(e.err);
  process.exit(e.code);
}
const str = (k: string) => a[k] as string;
const list = (k: string) => (a[k] ?? []) as string[];
process.umask(0o077);

async function main() {
  switch (a.cmd) {
    case 'messenger':
      try {
        console.log(pyDumps(await importMessenger(list('zip'), str('db'), str('media_dir'), str('bridge_db'), a.owner as string | null, Boolean(a.dry_run)), 2));
      } catch (e) {
        fail(`Messenger import failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    case 'beeper':
      console.log(pyDumps(await importBeeper(str('source'), str('db'), str('spike'), a.media ? str('media_dir') : null, Boolean(a.dry_run)), 2));
      return;
    case 'whatsapp-ios':
      if (a.list) console.log(wantedFiles(str('source')).join('\n'));
      else console.log(pyDumps(await importWhatsappIos(str('source'), str('db'), str('spike'), a.media ? str('media_dir') : null, Boolean(a.dry_run)), 2));
      return;
    case 'collect': {
      const network = str('network');
      if (network !== 'discord' && network !== 'whatsapp') return fail(`collect: argument network: invalid choice: '${network}' (choose from discord, whatsapp)`, 2);
      if (network === 'discord' && !a.guild) return fail('collect: error: Discord requires --guild or WEFT_DISCORD_GUILD', 2);
      const c = openStore(str('store'));
      try {
        const result = network === 'discord' ? await discord(c, str('root'), str('guild'), !a.no_dms, console.log, a.channel ? new Set(String(a.channel).split(',').map((x) => x.trim()).filter(Boolean)) : null) : whatsapp(c, str('root'));
        console.log(pyDumps({ network, result }, null, { compact: true, sortKeys: true }));
      } finally {
        c.close();
      }
      return;
    }
    case 'dedupe': {
      const { files, bytes, can } = dedupe([join(cfg.spike, 'homeserver', 'db', 'media'), cfg.media], join(cfg.home, 'dedupe.stamp'));
      console.log(can ? `${files} files share their blocks with another, ${(bytes / 1e6).toFixed(0)} MB` : 'this disk cannot share blocks (not btrfs or XFS)');
      return;
    }
    case 'import-history':
      console.log(pyDumps(importHistory((a.source as string | null) ?? STORE, str('db'), Boolean(a.dry_run)), 2));
      return;
    case 'estimate': {
      const source = str('source'), paths = list('paths');
      const name = 'estimate';
      if (!['archive', 'gmail', 'messenger', 'instagram', 'beeper', 'whatsapp'].includes(source)) return fail(`${name}: error: unknown source ${source}`, 2);
      if ((source === 'messenger' || source === 'instagram') && !paths.length) return fail(`${name}: error: ${source} takes one or more ZIP files`, 2);
      if (source === 'gmail' && paths.length !== 1) return fail(`${name}: error: gmail takes one address`, 2);
      if (source === 'beeper' && paths.length !== 1) return fail(`${name}: error: beeper takes one folder`, 2);
      if (!(await Bun.file(str('db')).exists()) && (source === 'archive' || a.calibrate)) return fail(`${name}: error: no archive at ${str('db')}`, 2);
      try {
        console.log(await estimate({ source, paths, db: str('db'), calibrate: Boolean(a.calibrate), text: Boolean(a.text), spike: cfg.spike }));
      } catch (e) {
        fail(e instanceof Exit ? e.message : `estimate: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
      }
      return;
    }
  }

  // archive.py: export(args[0]) fails with IndexError before it opens the database (export '' opens it, then fails)
  if (a.cmd === 'export' && a.dir === null) fail('export: no folder given');
  const arc = new Archive(cfg);
  switch (a.cmd) {
    case 'serve':
      await arc.serve();
      return;
    case 'mirror':
      { const { token } = await arc.login(); await mirror(arc.c, arc.call, token); } // login first: a failed one leaves no db
      break;
    case 'history': {
      const net = str('network');
      if (!HISTORY_AHEAD.has(net)) fail(`history: only ${[...HISTORY_AHEAD].sort().join(', ')}`);
      const me = await arc.login();
      await mirror(arc.c, arc.call, me.token); // rooms the bridge made since the last hourly copy
      try {
        await historyAhead(arc.c, arc.bridges, net, await whoami(arc.call, me.token));
      } catch (e) {
        if (!(e instanceof BridgeDown)) throw e;
        fail(e.message);
      }
      break;
    }
    case 'thumbs':
      await warmThumbs(arc.c, arc.paths);
      break;
    case 'sizes':
      await fixSizes(arc.c, arc.paths);
      break;
    case 'export':
      exportText(arc.c, str('dir'));
      break;
    case 'local':
      local(arc.c, cfg.home, cfg.db, cfg.media);
      break;
    case 'unlink':
      console.log(unlinkChat(arc.c, str('chat')) ? 'unlinked' : 'no such linked chat');
      break;
    case 'join':
      console.log(joinChat(arc.c, str('chat'), str('into')) ? 'joined' : 'not two unlinked old chats of one network');
      break;
    case 'instagram':
    case 'instagram-media': {
      // opened when the import first needs it, as archive.py's db() after reading the ZIPs
      const opened = { db: null as ReturnType<typeof open> | null };
      const w = { get db() { return (opened.db ??= open(cfg.db)); }, dbPath: cfg.db, media: cfg.media, spike: cfg.spike };
      try {
        if (a.cmd === 'instagram') await importInstagram(w, list('zip'));
        else await importInstagramMedia(w, list('zip'));
      } finally {
        opened.db?.close();
      }
      break;
    }
  }
  process.exit(0);
}

try {
  await main();
} catch (e) {
  // Like Python's traceback: its last line names the error ("SQLiteError: no such table: …"), which the server's
  // Beeper upload reads (beeper.ts) to tell a wrong file from a failed import.
  const err = e instanceof Error ? e : new Error(String(e));
  process.stderr.write(`${err.stack ?? ''}\n${err.name}: ${err.message}\n`);
  process.exit(1);
}
