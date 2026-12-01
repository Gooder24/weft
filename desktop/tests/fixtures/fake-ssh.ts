// A stand-in for `ssh -N -D 127.0.0.1:<port> … <host>` in the shell's self-tests (SPRAVY_SSH, built with
// `bun build --compile`): a SOCKS5 server on that port that sends every connection to the test's own stand-in sites
// (FAKE_SSH_TLS for port 443, FAKE_SSH_HTTP for the rest) and writes "<host>:<port>" of each to FAKE_SSH_LOG.
// The host `nowhere` ends at once, like ssh that cannot reach it.
import { appendFileSync } from 'node:fs';
import net from 'node:net';

const args = process.argv.slice(2);
const host = args.at(-1);
const listen = args[args.indexOf('-D') + 1] ?? '';
const port = Number(listen.split(':').at(-1));
if (host === 'nowhere' || !port) process.exit(255);
const log = process.env.FAKE_SSH_LOG;
const tls = Number(process.env.FAKE_SSH_TLS);
const http = Number(process.env.FAKE_SSH_HTTP);
if (log) appendFileSync(log, `pid:${process.pid}\n`);

net.createServer((c) => {
  let buf = Buffer.alloc(0);
  let stage = 0;
  const onData = (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    if (stage === 0) {
      if (buf.length < 2 || buf.length < 2 + buf[1]) return;
      buf = buf.subarray(2 + buf[1]);
      c.write(Buffer.from([5, 0]));
      stage = 1;
    }
    if (stage === 1) {
      if (buf.length < 5) return;
      const kind = buf[3];
      const len = kind === 1 ? 4 : kind === 4 ? 16 : 1 + buf[4];
      if (buf.length < 4 + len + 2) return;
      const name = kind === 3 ? buf.subarray(5, 5 + buf[4]).toString() : kind === 1 ? [...buf.subarray(4, 8)].join('.') : 'ipv6';
      const to = buf.readUInt16BE(4 + len);
      const rest = buf.subarray(4 + len + 2);
      stage = 2;
      c.off('data', onData);
      if (log) appendFileSync(log, `${name}:${to}\n`);
      const up = net.connect(to === 443 ? tls : http, '127.0.0.1', () => {
        c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        if (rest.length) up.write(rest);
        c.pipe(up);
        up.pipe(c);
      });
      up.on('error', () => c.destroy());
      c.on('error', () => up.destroy());
    }
  };
  c.on('data', onData);
  c.on('error', () => {});
}).listen(port, '127.0.0.1');
