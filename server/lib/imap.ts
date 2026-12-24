// A small IMAP client: one connection, one command at a time, the replies as the server wrote them.
import net from 'node:net';
import tls from 'node:tls';

export const quoted = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`;

export class Imap {
  #buf = '';
  #tag = 0;
  #chunks: AsyncIterator<string>;

  private constructor(private socket: net.Socket) {
    socket.setEncoding('latin1');
    socket.setTimeout(30_000, () => socket.destroy(new Error('The mail server stopped answering')));
    this.#chunks = socket[Symbol.asyncIterator]();
  }

  static async connect(host: string, port: number, secure: boolean) {
    const conn = new Imap(secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port }));
    const greeting = await conn.#line();
    if (!greeting.startsWith('* OK')) throw new Error(`The mail server refused: ${greeting}`);
    return conn;
  }

  async #more() {
    const { value, done } = await this.#chunks.next();
    if (done) throw new Error('The mail server closed the connection');
    this.#buf += value;
  }

  async #take(n: number, skip = 0) {
    while (this.#buf.length < n + skip) await this.#more();
    const taken = this.#buf.slice(0, n);
    this.#buf = this.#buf.slice(n + skip);
    return taken;
  }

  /** One reply; a line that ends with {n} goes on with n bytes, given here as a quoted string, and another line. */
  async #line() {
    let line = '';
    for (;;) {
      while (!this.#buf.includes('\r\n')) await this.#more();
      const part = await this.#take(this.#buf.indexOf('\r\n'), 2);
      const literal = /\{(\d+)\}$/.exec(part);
      if (!literal) return line + part;
      line += part.slice(0, literal.index) + quoted(await this.#take(Number(literal[1])));
    }
  }

  /** The untagged replies to one command. `answer` goes to the server's first "+", an empty line to any other. */
  async command(text: string, answer = '') {
    const tag = `w${++this.#tag}`, rows: string[] = [];
    this.socket.write(`${tag} ${text}\r\n`);
    for (;;) {
      const line = await this.#line();
      if (line.startsWith('+')) {
        this.socket.write(`${answer}\r\n`);
        answer = '';
      } else if (line.startsWith('* BYE')) throw new Error(`The mail server refused: ${line}`);
      else if (!line.startsWith(`${tag} `)) rows.push(line);
      else if (line.startsWith(`${tag} OK`)) return rows;
      else throw new Error(`The mail server refused: ${line.slice(tag.length + 1)}`);
    }
  }

  close() {
    this.socket.end('bye LOGOUT\r\n');
  }
}
