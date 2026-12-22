// Who signed up on the public page, newest first (one line a person: the newest of an e-mail's sign-ups):
//   ssh asus 'cd ~/matrix-spike/api && ~/.local/share/vite-plus/bin/bun server/landing/list.ts'
import { dataFolder, openList } from './index.ts';

type Row = { email: string; devices: string; edition: string; lang: string; at: number };
const rows = openList(dataFolder()).query('SELECT email, devices, edition, lang, max(at) AS at FROM waitlist GROUP BY lower(email) ORDER BY at DESC').all() as Row[];
for (const r of rows) console.log(`${new Date(r.at).toLocaleString('sk-SK', { timeZone: 'Europe/Bratislava' })}  ${r.email}  ${r.edition}  ${r.devices}  ${r.lang}`);
console.log(`${rows.length} zapísaných`);
