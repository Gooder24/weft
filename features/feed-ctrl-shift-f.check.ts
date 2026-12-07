import { fail, type Weft } from './weft.ts';

export default async function ({ page, key }: Weft) {
  await key('Control+Shift+F');
  await page.waitForSelector('.feed-tile', { timeout: 8000 }).catch(() => fail('Ctrl+Shift+F neotvorí Feed s príspevkami'));
}
