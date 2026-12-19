import { expect, type Browser, type Page } from '@playwright/test';
import pg from 'pg';

export const db = new pg.Pool({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres', max: 2 });

export async function newPhone(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  return page;
}

export async function createRoom(page: Page, nick: string): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: '建立房間' }).first().click();
  await page.getByLabel('暱稱（1～16 字）').fill(nick);
  await page.locator('button.btn-primary', { hasText: '建立房間' }).click();
  await page.waitForURL(/\/r\/\d{6}$/);
  const code = page.url().split('/').pop()!;
  await expect(page.getByTestId('room-code')).toHaveText(code);
  return code;
}

export async function joinByLink(page: Page, code: string, nick: string) {
  await page.goto(`/r/${code}`);
  await page.getByLabel('你的暱稱（1～16 字）').fill(nick);
  await page.getByRole('button', { name: '加入房間' }).click();
  await expect(page.getByTestId('room-code')).toHaveText(code);
}

export async function ready(page: Page) {
  await page.getByTestId('ready').click();
  await expect(page.getByTestId('ready')).toHaveText('取消準備');
}

export async function answerFor(code: string, idx: number): Promise<string[]> {
  const { rows } = await db.query(
    `select c.answer from party.rooms r join party.round_questions q on q.round_id = r.current_round_id
       join party.decode_cards c on c.id = q.card_id where r.code = $1 and r.status <> 'closed' and q.idx = $2`,
    [code, idx],
  );
  return rows[0]?.answer;
}
