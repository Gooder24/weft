import { fail, until, type Weft } from './weft.ts';

const rowWith = (text: string) => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].some((e) => e.innerText.includes(text));

export default async function ({ page }: Weft) {
  const put = (type: string, content: unknown) => page.evaluate(async (t, c) => {
    const r = await fetch(`/_matrix/client/v3/user/me/account_data/${t}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('ep_token')}` }, body: JSON.stringify(c) });
    return r.status;
  }, type, content);
  // The chat's room, as its inbox row carries it.
  const room = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes('Kurz kreslenia'))?.dataset.key || '');
  if (!room) fail('v inboxe nie je Kurz kreslenia');
  // A chat with unread messages: with a draft it stays in the inbox, unmarked. One room (not a merged chat), marked
  // unread through its menu when earlier checks read them all.
  const { unread, unreadName, isUnread } = await page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('.sidelist .item')].filter((e) => e.dataset.key?.startsWith('!') && !e.innerText.includes('Kurz kreslenia'));
    const row = rows.find((e) => e.querySelector('.count')) || rows[0];
    return { unread: row?.dataset.key || '', unreadName: row?.querySelector<HTMLElement>('.who span')?.innerText || '', isUnread: !!row?.querySelector('.count') || !!row?.classList.contains('unread') };
  });
  if (unread && !isUnread) {
    await page.evaluate((k) => document.querySelector<HTMLElement>(`.sidelist .item[data-key="${k}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 140 })), unread);
    await until(page, () => [...document.querySelectorAll<HTMLElement>('.mi')].some((e) => e.innerText.includes('neprečítané')), 'menu chatu nemá Označiť ako neprečítané');
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.mi')].find((e) => e.innerText.includes('neprečítané'))!.click());
  }
  if (!unread || !unreadName) fail('v inboxe nie je chat jednej siete');
  // What `weft draft` writes: a reply for the chat and a new mail.
  const at = Date.now();
  await put('sk.karchi.drafts', { items: [
    { id: 'f-chat', room, body: 'Ja si uhle požičiam od Dana.', at, by: 'agent' },
    { id: 'f-unread', room: unread, body: 'Prídem v nedeľu.', at, by: 'agent' },
    { id: 'f-mail', room: 'mail:new', body: 'Dobrý deň, posielam ponuku.', at, by: 'agent', mail: { to: 'niekto@example.com', subject: 'Ponuka' } },
  ] });
  await until(page, () => /Odložené\s*2/.test([...document.querySelectorAll<HTMLElement>('.sidesec')].map((e) => e.innerText).join(' ')), 'koncepty od agenta nie sú v Odložených (čakám „Odložené 2“)', 10000);
  if (await page.evaluate(() => !!document.querySelector('.banner.draft') || [...document.querySelectorAll<HTMLElement>('.sidelist > *')].some((e) => e.innerText.includes('niekto@example.com'))))
    fail('koncept mailu je nad inboxom');
  if (await page.evaluate(rowWith, 'Kurz kreslenia')) fail('chat s konceptom od agenta ostal v inboxe');
  const kept = await page.evaluate((n) => [...document.querySelectorAll<HTMLElement>('.sidelist .item')].find((e) => e.innerText.includes(n))?.innerText || '', unreadName);
  if (!kept) fail(`neprečítaný chat ${unreadName} s konceptom zmizol z inboxu`);
  if (/odložen|stashed/i.test(kept)) fail(`pri chate v inboxe je značka konceptu: „${kept.replace(/\s+/g, ' ')}“`);
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidesec')].find((e) => e.innerText.includes('Odložené') && !e.classList.contains('open'))?.click());
  await until(page, () => [...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].some((e) => e.innerText.includes('niekto@example.com') && e.innerText.includes('od agenta'))
    && [...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].some((e) => e.innerText.includes('Kurz kreslenia') && e.innerText.includes('koncept')), 'Odložené neukazujú koncept mailu „od agenta“ a chat s „koncept“');
  await page.screenshot({ path: 'features/out/koncept-od-agenta-odlozene.png' });
  // A click opens the mail form with it.
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].find((e) => e.innerText.includes('niekto@example.com'))!.click());
  await until(page, () => [...document.querySelectorAll<HTMLInputElement>('input, textarea')].some((e) => e.value.includes('niekto@example.com')), 'klik na koncept mailu neotvorí formulár s adresou');

  // The way out (and back for the run's later checks): the agent's list emptied, the mail draft deleted by a right
  // click, the chat's by its × in the chat.
  await put('sk.karchi.drafts', { items: [] });
  page.once('dialog', (d) => void d.accept());
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].find((e) => e.innerText.includes('niekto@example.com'))!
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  await until(page, () => ![...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].some((e) => e.innerText.includes('niekto@example.com')), 'pravý klik koncept mailu nezmaže');
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].find((e) => e.innerText.includes('Kurz kreslenia'))!.click());
  await until(page, () => !!document.querySelector('.stashrow .stashdrop'), 'v chate nie je odložený koncept s ×');
  await page.evaluate(() => document.querySelector<HTMLElement>('.stashrow .stashdrop')!.click()); // found and clicked at once: a render may replace it
  await until(page, () => ![...document.querySelectorAll<HTMLElement>('.sidefoot .sidechat')].some((e) => e.innerText.includes('Kurz kreslenia')), 'po × chat ostal v Odložených');
  await page.evaluate((n) => [...document.querySelectorAll<HTMLElement>('.sidelist .item, .sidefoot .sidechat')].find((e) => e.innerText.includes(n))!.click(), unreadName);
  await until(page, () => !!document.querySelector('.stashrow .stashdrop'), `v chate ${unreadName} nie je odložený koncept s ×`);
  await page.evaluate(() => document.querySelector<HTMLElement>('.stashrow .stashdrop')!.click()); // found and clicked at once: a render may replace it
  await until(page, () => !document.querySelector('.stashrow'), `koncept v chate ${unreadName} sa nezmazal`);
}
