import { join } from 'node:path';
import { fail } from './weft.ts';

// The numbers and their limits are in tests/speed/speed.ts (LIMITS); the pretend account there is as large as a real one.
export default async function () {
  const run = Bun.spawn(['bun', join(import.meta.dir, '../tests/speed/speed.ts'), '--check'], { stdout: 'pipe', stderr: 'ignore', timeout: 170_000 });
  const said = await new Response(run.stdout).text();
  if (await run.exited) fail((/(?:SEKÁ SA|Chyby:)\n([^]*)/.exec(said)?.[1] ?? said).trim().split('\n').join('; ').slice(0, 600) || 'meranie spadlo alebo nedobehlo do 170 s');
}
