// The board's LocalSend (desktop/localsend.js) against the official LocalSend CLI, both ways: the board finds the CLI
// and sends it a file and a text; the CLI finds the board by multicast and sends it a file and a text. Run by cli.sh
// inside its own network namespace (dummy interfaces only, nothing reaches a real network): d0 is the local network,
// d1 a local network that hands out addresses of Tailscale's range, d2 stands in for Tailscale itself.
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createPeer } = require('../../desktop/localsend.js');
const D = process.env.D;
const CLI = `${D}/x/localsend-cli`;
let failed = 0;
const check = (n, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${info ? ' · ' + info : ''}`); };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } };
const env = (extra) => ({ ...process.env, XDG_CONFIG_HOME: `${D}/cfg`, HOME: `${D}/home`, ...extra });

console.log('runtime', process.versions.electron ? `Electron ${process.versions.electron}` : `Node ${process.version}`);
(async () => {
  for (const d of ['cfg', 'home', 'recv', 'mine', 'src']) fs.mkdirSync(`${D}/${d}`, { recursive: true });
  // 1. The board runs first on its own port (as Weft starts before the LocalSend app on the same computer); the CLI
  // then still gets 53317 and receives (in a pty, so its keys work); the board finds it and sends.
  const events = [];
  const peer = createPeer({ dir: `${D}/mine`, statePath: `${D}/board.json`, alias: 'Weft test', hosts: ['10.77.0.1'], trusted: () => true, lan: false,
    tailnet: async () => ({ self: '127.0.0.1', peers: [{ ip: '10.77.0.1', online: true }] }), onEvent: (e) => events.push(e), log: (...a) => console.log('  board:', ...a) });
  await peer.start();
  let log = '';
  const rx = spawn('script', ['-qfec', `${CLI} --alias ls-cli --port 53317 --destination ${D}/recv`, '/dev/null'], { env: env({ TERM: 'xterm', COLUMNS: '120', LINES: '40' }), stdio: ['pipe', 'pipe', 'pipe'] });
  let accepted = 0;
  rx.stdout.on('data', (c) => { log += c.toString(); if (/Accept\?/.test(c.toString())) { accepted++; rx.stdin.write('y'); } });
  rx.stderr.on('data', (c) => { log += c.toString(); });
  for (let i = 0; i < 300 && !/Ready to accept/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
  check('the board leaves 53317 to LocalSend: it listens on 53318 and the CLI started after it receives on 53317', peer.port === 53318 && peer.info().port === 53318 && /Ready to accept/.test(log),
    `${peer.port} ${log.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').split('\n').filter((l) => l.trim()).slice(-3).join(' | ')}`);
  await peer.scan();
  const dev = peer.state().devices.find((d) => d.alias === 'ls-cli');
  check('board finds the LocalSend CLI on 53317', !!dev, JSON.stringify(peer.state().devices));
  if (dev) console.log('  device:', JSON.stringify(dev));
  const bytes = crypto.randomBytes(500_000);
  fs.writeFileSync(`${D}/src/fotka.jpg`, bytes);
  const sent = await peer.send({ files: [{ path: `${D}/src/fotka.jpg`, name: 'fotka.jpg', size: bytes.length, type: 'image/jpeg' }] });
  // The CLI asks; Y accepts.
  const asked = await until(() => accepted > 0, 10000);
  const item = await until(() => { const it = peer.state().items.find((x) => x.id === sent.id); return it && it.status !== 'sending' && it; }, 20000);
  const recvFile = () => { try { return execFileSync('find', [`${D}/recv`, '-type', 'f']).toString().trim().split('\n').filter(Boolean); } catch { return []; } };
  const files = await until(() => recvFile().length && recvFile(), 5000);
  check('the CLI asked and, after Y, has the file whole', asked && item?.status === 'done' && files.length === 1 && fs.readFileSync(files[0]).equals(bytes), `${item?.status} ${JSON.stringify(item?.targets)} ${files}`);
  const text = await peer.send({ text: 'ahoj z nástenky https://example.com' });
  await new Promise((r) => setTimeout(r, 1500));
  const titem = await until(() => { const it = peer.state().items.find((x) => x.id === text.id); return it && it.status !== 'sending' && it; }, 20000);
  check('a text reaches the CLI', titem?.status === 'done' && /ahoj z nástenky/.test(log), `${titem?.status} ${JSON.stringify(titem?.targets)}`);
  await peer.stop();
  rx.kill('SIGINT');
  await new Promise((r) => setTimeout(r, 800));
  try { rx.kill('SIGKILL'); } catch {}
  console.log('--- CLI receiver log (tail) ---\n' + log.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').split('\n').filter((l) => l.trim()).slice(-25).join('\n'));

  // 2. The CLI sends to the board on the board's own port (53318). A first start is in the local network, so the CLI
  // finds it, and its port, by multicast.
  const p2events = [];
  const p2 = createPeer({ dir: `${D}/mine2`, statePath: `${D}/board2.json`, alias: 'Weft test', hosts: ['10.77.0.1'], trusted: () => true,
    tailnet: async () => ({ self: '100.101.0.1', peers: [] }), onEvent: (e) => p2events.push(e), log: (...a) => console.log('  board:', ...a) });
  await p2.start();
  check('a first start listens in the local network', p2.state().me.lan === true && p2.state().me.listening, JSON.stringify(p2.state().me));
  // /proc/net/igmp: a line per interface, then its groups; 224.0.0.167 is A70000E0 there.
  const joined = () => { const by = {}; let dev = null; for (const l of fs.readFileSync('/proc/net/igmp', 'utf8').split('\n')) { const m = /^\d+\s+(\S+)\s*:/.exec(l); if (m) { dev = m[1]; by[dev] = []; } else if (dev && l.trim()) by[dev].push(l.trim().split(/\s+/)[0]); } return by; };
  const groups = await until(() => { const g = joined(); return g.d0?.includes('A70000E0') && g; }, 5000);
  check('multicast on every local network, one with addresses of Tailscale\'s range too, but not on Tailscale', !!groups && groups.d1?.includes('A70000E0') && !groups.d2?.includes('A70000E0'), JSON.stringify(groups));
  const b2 = crypto.randomBytes(200_000);
  fs.writeFileSync(`${D}/src/z-cli.bin`, b2);
  const run = (args) => new Promise((resolve) => {
    let out = '';
    const c = spawn('script', ['-qfec', `${CLI} --alias ls-cli --port 53399 send --to 10.77.0.1 ${args}`, '/dev/null'], { env: env({ TERM: 'xterm' }) });
    c.stdout.on('data', (x) => { out += x; });
    const t = setTimeout(() => c.kill('SIGKILL'), 30000);
    c.on('exit', (code) => { clearTimeout(t); resolve({ code, out: out.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '') }); });
  });
  const r1 = await run(`${D}/src/z-cli.bin`);
  const got = path.join(D, 'mine2', 'z-cli.bin');
  check('the CLI sends a file to the board, it lands whole', fs.existsSync(got) && fs.readFileSync(got).equals(b2) && p2events.some((e) => e.type === 'arrived'), `exit ${r1.code} ${r1.out.split('\n').slice(-6).join(' | ')}`);
  const r2 = await run(`--text 'správa z CLI'`);
  const tin = p2.state().items.find((x) => x.text != null);
  check('the CLI sends a text, the board has it', tin?.text === 'správa z CLI', `exit ${r2.code} ${r2.out.split('\n').slice(-6).join(' | ')}`);
  check('the board learnt the CLI as a device', p2.state().devices.some((d) => d.alias === 'ls-cli'), JSON.stringify(p2.state().devices.map((d) => [d.alias, d.port, d.protocol])));

  // 3. „Aj v miestnej sieti“ off, on and off again at once ends off: only its own address (here 10.77.0.1) answers.
  const knock = (host) => new Promise((resolve) => {
    const s = require('node:net').connect(p2.port, host);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
  const everywhere = await knock('127.0.0.1');
  // A transfer halfway through (over the local network) does not hold the switch back, and still lands whole.
  const https = require('node:https');
  const ask = (p, headers, cb) => https.request({ host: '127.0.0.1', port: p2.port, method: 'POST', path: `/api/localsend/v2/${p}`, rejectUnauthorized: false, agent: false, headers }, cb);
  const json = (p, o) => new Promise((resolve, reject) => { const b = Buffer.from(JSON.stringify(o));
    const r = ask(p, { 'Content-Length': b.length }, (res) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => resolve(JSON.parse(Buffer.concat(c)))); });
    r.on('error', reject); r.end(b); });
  const big = crypto.randomBytes(2000);
  const prep = await json('prepare-upload', { info: { alias: 'mobil', fingerprint: 'fp-up' }, files: { f: { id: 'f', fileName: 'napoly.bin', size: big.length, fileType: 'application/octet-stream' } } });
  let upStatus = null;
  let up = null;
  const done = new Promise((resolve) => { up = ask(`upload?sessionId=${prep.sessionId}&fileId=f&token=${prep.files.f}`, { 'Content-Length': big.length },
    (res) => { upStatus = res.statusCode; res.resume(); res.on('end', resolve); }); up.on('error', resolve); up.write(big.subarray(0, 1000)); });
  const half = await until(() => p2.state().items.find((x) => x.files?.[0]?.name === 'napoly.bin' && x.got >= 1000), 5000);
  await Promise.all([p2.setLan(false), p2.setLan(true), p2.setLan(false)]);
  const after = [await knock('127.0.0.1'), await knock('10.77.0.1'), await knock('100.101.0.1'), p2.state().me.lan];
  check('a quick off/on/off of the local network ends listening only on its own addresses, with a transfer halfway', everywhere && !!half && after.join() === 'false,true,true,false', JSON.stringify({ everywhere, half: !!half, after }));
  up.end(big.subarray(1000));
  await done;
  const landed = path.join(D, 'mine2', 'napoly.bin');
  check('the transfer halfway then still lands whole', upStatus === 200 && fs.existsSync(landed) && fs.readFileSync(landed).equals(big), String(upStatus));

  // Off, and on again while off still binds its Tailscale address: until every interface listens, no state says it
  // listens in the local network or multicasts (an announcement would name a port that refuses), then both do.
  await p2.setLan(true);
  const netm = require('node:net');
  const listenOrig = netm.Server.prototype.listen;
  let entered = false;
  let open;
  const held = new Promise((r) => { open = r; });
  netm.Server.prototype.listen = function (...a) {
    if (a[1] === '0.0.0.0' && typeof a[2] === 'function') { const cb = a[2]; a[2] = (...x) => { p2events.push({ type: 'bound-everywhere' }); cb(...x); }; }
    if (a[1] === '100.101.0.1') { entered = true; held.then(() => listenOrig.apply(this, a)); return this; }
    return listenOrig.apply(this, a);
  };
  const from = p2events.length;
  const toggled = p2.setLan(false);
  await until(() => entered, 5000);
  const back = p2.setLan(true);
  open();
  await Promise.all([toggled, back]);
  netm.Server.prototype.listen = listenOrig;
  const seen = p2events.slice(from);
  const bound = seen.findIndex((e) => e.type === 'bound-everywhere');
  const early = seen.slice(0, bound < 0 ? seen.length : bound).filter((e) => e.state?.me.lan && (e.state.me.multicast || e.state.me.listening)).map((e) => e.state.me);
  await until(() => p2.state().me.multicast, 5000); // its UDP bind ends a moment later
  const end = p2.state().me;
  check('off and at once on again: nothing says local network or multicasts before every interface listens, then both', entered && bound >= 0 && !early.length && end.lan && end.listening && end.multicast && await knock('127.0.0.1'),
    JSON.stringify({ entered, bound, early, end: { lan: end.lan, listening: end.listening, multicast: end.multicast } }));
  await p2.stop();

  // 4. Turned on where its port is taken on the local network, it announces the port it got instead.
  const dgram = require('node:dgram');
  const heard = [];
  const cap = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  cap.on('message', (b) => { try { heard.push(JSON.parse(b)); } catch { /* not LocalSend */ } });
  await new Promise((r) => cap.bind(53317, r));
  cap.addMembership('224.0.0.167', '10.77.0.1');
  const blocker = require('node:net').createServer().listen(53500, '10.77.0.1');
  await new Promise((r) => blocker.once('listening', r));
  const p3 = createPeer({ dir: `${D}/mine3`, statePath: `${D}/board3.json`, alias: 'Weft p3', port: 53500, lan: false, trusted: () => true,
    tailnet: async () => ({ self: '100.101.0.1', peers: [] }), log: () => {} });
  await p3.start();
  const before = p3.port;
  await p3.setLan(true);
  const said = await until(() => heard.find((m) => m.alias === 'Weft p3'), 5000);
  check('turned on where its port is taken, it announces the port it got', before === 53500 && p3.port === 53501 && said?.port === 53501, JSON.stringify({ before, now: p3.port, said: said?.port }));
  await p3.stop();
  blocker.close();
  cap.close();

  // 5. Turned on where every port it tries is taken on the local network, it announces nothing: no port answers.
  const blockers = await Promise.all([53520, 53521, 53522, 53523].map((port) => new Promise((r) => { const b = require('node:net').createServer().listen(port, '10.77.0.1', () => r(b)); })));
  const p5events = [];
  const p5 = createPeer({ dir: `${D}/mine5`, statePath: `${D}/board5.json`, alias: 'Weft p5', port: 53520, lan: false, trusted: () => true,
    tailnet: async () => ({ self: '100.101.0.1', peers: [] }), onEvent: (e) => p5events.push(e), log: () => {} });
  await p5.start();
  await p5.setLan(true);
  check('turned on where every port is taken, it announces nothing', p5.state().me.listening === false && p5.state().me.multicast === false, JSON.stringify(p5.state().me));
  // Its next scans try the ports again; the page keeps hearing „ports taken“, never „starting“ in between.
  const p5from = p5events.length;
  await p5.scan();
  await p5.scan();
  const p5said = p5events.slice(p5from).map((e) => e.state.me.error);
  check('while every port stays taken, a scan never says it is starting', p5said.every((x) => x === 'port') && p5.state().me.error === 'port', JSON.stringify(p5said));
  await p5.stop();
  for (const b of blockers) b.close();

  // 6. Stopped while it starts (the app quit at once), it opens no multicast afterwards.
  let release;
  const gate = new Promise((r) => { release = r; });
  const p4 = createPeer({ dir: `${D}/mine4`, statePath: `${D}/board4.json`, alias: 'Weft p4', port: 53510, trusted: () => true,
    tailnet: async () => { await gate; return { self: '100.101.0.1', peers: [] }; }, log: () => {} });
  const starting = p4.start();
  await p4.stop();
  release();
  await starting;
  check('stopped while it starts, it opens no multicast afterwards', p4.state().me.multicast === false && p4.state().me.lan === true, JSON.stringify(p4.state().me));

  // 7. In the local network each scan follows the interfaces: a new local network joins the group, and when Tailscale
  //    moves to another address, that one leaves and the one it left joins.
  let ts6 = '100.101.0.1';
  const p6 = createPeer({ dir: `${D}/mine6`, statePath: `${D}/board6.json`, alias: 'Weft p6', port: 53540, trusted: () => true,
    tailnet: async () => ({ self: ts6, peers: [] }), log: () => {} });
  await p6.start();
  await until(() => p6.state().me.multicast, 5000);
  const g6before = joined();
  execFileSync('sh', ['-c', 'ip link add d3 type dummy && ip addr add 10.78.0.1/24 dev d3 && ip link set d3 multicast on && ip link set d3 up']);
  ts6 = '100.110.0.1';
  await p6.scan();
  const g6 = joined();
  const has = (g, d) => !!g[d]?.includes('A70000E0');
  check('a scan follows the interfaces: a new local network joins, the new Tailscale address leaves, the old one joins',
    has(g6before, 'd1') && !has(g6before, 'd2') && has(g6, 'd3') && !has(g6, 'd1') && has(g6, 'd2') && has(g6, 'd0'), JSON.stringify({ g6before, g6 }));
  // An address taken away and given back on the same interface (the kernel kept its membership) still counts as
  // joined: when it then becomes Tailscale's, that interface leaves.
  execFileSync('sh', ['-c', 'ip addr del 10.78.0.1/24 dev d3']);
  await p6.scan();
  execFileSync('sh', ['-c', 'ip addr add 10.78.0.1/24 dev d3']);
  await p6.scan();
  ts6 = '10.78.0.1';
  await p6.scan();
  const g6moved = joined();
  check('an address given back on the same interface, then Tailscale\'s, leaves the group there', !has(g6moved, 'd3') && has(g6moved, 'd1') && has(g6moved, 'd0'), JSON.stringify(g6moved));
  // An interface given a new address that is Tailscale's leaves the group, at once or after a while without one.
  ts6 = '100.110.0.1';
  await p6.scan(); // d3 joins again
  execFileSync('sh', ['-c', 'ip addr del 10.78.0.1/24 dev d3 && ip addr add 10.78.0.2/24 dev d3']);
  ts6 = '10.78.0.2';
  await p6.scan();
  const g6renum = joined();
  ts6 = '100.110.0.1';
  await p6.scan(); // d3 joins again by 10.78.0.2
  execFileSync('sh', ['-c', 'ip addr del 10.78.0.2/24 dev d3']);
  await p6.scan(); // no address: it waits
  execFileSync('sh', ['-c', 'ip addr add 10.78.0.3/24 dev d3']);
  ts6 = '10.78.0.3';
  await p6.scan();
  const g6later = joined();
  check('an interface renumbered to Tailscale\'s address leaves the group, also after a while without one', !has(g6renum, 'd3') && !has(g6later, 'd3') && has(g6later, 'd1'), JSON.stringify({ g6renum, g6later }));
  await p6.stop();
  execFileSync('sh', ['-c', 'ip link del d3']);

  // 7b. Where the system's multicast route leads to Tailscale, announcements still go out on each local network, and
  //     none from Tailscale's address.
  execFileSync('sh', ['-c', 'ip route replace 224.0.0.0/4 dev d2']);
  const from8 = [];
  const cap8 = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  cap8.on('message', (b, r) => { try { if (JSON.parse(b).alias === 'Weft p8') from8.push(r.address); } catch { /* not LocalSend */ } });
  await new Promise((r) => cap8.bind(53317, r));
  for (const a of ['10.77.0.1', '100.110.0.1', '100.101.0.1']) cap8.addMembership('224.0.0.167', a);
  const p8 = createPeer({ dir: `${D}/mine8`, statePath: `${D}/board8.json`, alias: 'Weft p8', port: 53560, trusted: () => true,
    tailnet: async () => ({ self: '100.101.0.1', peers: [] }), log: () => {} });
  await p8.start();
  await until(() => from8.includes('10.77.0.1') && from8.includes('100.110.0.1'), 5000);
  await p8.scan(); // announces again
  await until(() => from8.filter((a) => a === '10.77.0.1').length >= 2, 5000);
  check('announcements go out on each local network even where the multicast route leads to Tailscale', from8.includes('10.77.0.1') && from8.includes('100.110.0.1') && !from8.includes('100.101.0.1'), JSON.stringify(from8));
  await p8.stop();
  cap8.close();
  execFileSync('sh', ['-c', 'ip route replace 224.0.0.0/4 dev d0']);

  // 7c. With no local network up it does not say it multicasts; once one comes up, the next scan does.
  execFileSync('sh', ['-c', 'for d in d0 d1 d2; do ip link set $d down; done']);
  const p9 = createPeer({ dir: `${D}/mine9`, statePath: `${D}/board9.json`, alias: 'Weft p9', port: 53570, trusted: () => true,
    tailnet: async () => ({ self: null, peers: [] }), log: () => {} });
  await p9.start();
  // 53317 bound: Node runs the bind's callback in the same task, so the board has had its say by now.
  const udpBound = await until(() => fs.readFileSync('/proc/net/udp', 'utf8').includes(':D045 '), 5000);
  const alone = p9.state().me;
  execFileSync('sh', ['-c', 'ip link set d0 up && ip route replace 224.0.0.0/4 dev d0']);
  await p9.scan();
  const up9 = await until(() => p9.state().me.multicast, 5000);
  check('with no local network up it does not say it multicasts, and once one is up a scan does', udpBound && alone.listening && !alone.multicast && up9, JSON.stringify({ udpBound, alone, up9 }));
  await p9.stop();
  execFileSync('sh', ['-c', 'ip link set d1 up && ip link set d2 up']);

  // 8. Where another program holds UDP 53317 alone, it never says it multicasts; once the port is free, a scan does.
  const udpBlock = dgram.createSocket({ type: 'udp4' });
  await new Promise((r) => udpBlock.bind(53317, '0.0.0.0', r));
  const p7events = [];
  const p7log = [];
  const p7 = createPeer({ dir: `${D}/mine7`, statePath: `${D}/board7.json`, alias: 'Weft p7', port: 53550, trusted: () => true,
    tailnet: async () => ({ self: '100.101.0.1', peers: [] }), onEvent: (e) => p7events.push(e), log: (...a) => p7log.push(a.join(' ')) });
  await p7.start();
  const refused = await until(() => p7log.some((l) => l.startsWith('board multicast')), 5000);
  const claimed = p7events.some((e) => e.state.me.multicast);
  const blocked = p7.state().me;
  udpBlock.close();
  await p7.scan();
  const freed = await until(() => p7.state().me.multicast, 5000);
  check('where UDP 53317 is taken it never says it multicasts, and once it is free a scan does',
    refused && !claimed && blocked.listening && !blocked.multicast && freed, JSON.stringify({ refused, claimed, blocked: { listening: blocked.listening, multicast: blocked.multicast }, freed, log: p7log }));
  await p7.stop();

  // 9. Two Wefts on the tailnet only, by their own defaults: where something else holds 53318, a board takes 53319,
  // and the other still finds it there.
  const hold = require('node:net').createServer().listen(53318, '10.77.0.1');
  await new Promise((r) => hold.once('listening', r));
  const x = createPeer({ dir: `${D}/minex`, statePath: `${D}/boardx.json`, alias: 'Weft x', hosts: ['10.77.0.1'], lan: false, trusted: () => true,
    tailnet: async () => ({ self: '100.110.0.1', peers: [] }), log: () => {} });
  await x.start();
  const y = createPeer({ dir: `${D}/miney`, statePath: `${D}/boardy.json`, alias: 'Weft y', lan: false, trusted: () => true,
    tailnet: async () => ({ self: '100.101.0.1', peers: [{ ip: '10.77.0.1', online: true }] }), log: () => {} });
  await y.start();
  const xs = y.state().devices.find((d) => d.alias === 'Weft x');
  check('two boards on the tailnet only: one pushed to 53319 is still found there', x.port === 53319 && xs?.port === 53319, JSON.stringify({ x: x.port, found: xs && [xs.ip, xs.port] }));
  await y.stop();
  await x.stop();
  hold.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
