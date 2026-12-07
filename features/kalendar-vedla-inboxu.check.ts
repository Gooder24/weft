import { fail, type Weft } from './weft.ts';

export default async function ({ page }: Weft) {
  const events = await page.$$eval('.calev', (els) => els.length);
  if (events < 3) fail(`vedľa inboxu je ${events} udalostí kalendára, čakal som aspoň 3`);
}
