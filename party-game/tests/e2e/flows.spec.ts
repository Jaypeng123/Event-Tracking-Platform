import { expect, test } from '@playwright/test';
import { answerFor, createRoom, db, joinByLink, newPhone, ready } from './helpers';

test.afterAll(() => db.end());

test('首頁：錯誤房號顯示提示', async ({ browser }) => {
  const p = await newPhone(browser);
  await p.goto('/');
  await p.getByLabel('暱稱（1～16 字）').fill('測試');
  await p.getByLabel('房號').fill('000001');
  await p.locator('button.btn-primary', { hasText: '加入房間' }).click();
  await expect(p.locator('.error-box')).toContainText(/找不到這個房號|嘗試次數過多/);
});

test('360° 訊號解碼：雙裝置個人賽完整一局、揭曉、結果、回到房間', async ({ browser }) => {
  const host = await newPhone(browser);
  const guest = await newPhone(browser);
  const code = await createRoom(host, 'Jay');
  await joinByLink(guest, code, '小明');
  await expect(host.getByTestId('member-小明')).toBeVisible();
  await host.getByTestId('game-decode').click();
  await expect(guest.getByTestId('game-decode')).toHaveAttribute('aria-pressed', 'true');
  await ready(host);
  await ready(guest);
  await expect(host.getByTestId('start')).toBeEnabled();
  await host.getByTestId('start').click();
  await expect(guest.locator('.countdown')).toBeVisible();

  for (let q = 0; q < 3; q++) {
    await expect(host.getByTestId('clues')).toBeVisible({ timeout: 20_000 });
    await expect(host.getByTestId('clues').locator('.clue')).toHaveCount(3);
    const answer = await answerFor(code, q);
    for (const k of answer) await host.getByTestId(`sym-${k}`).click();
    await host.getByTestId('submit-answer').click();
    await expect(host.getByText('✓ 已提交')).toBeVisible();
    // 小明答錯
    for (const k of ['cross', 'cross', 'cross']) await guest.getByTestId(`sym-${k}`).click();
    await guest.getByTestId('submit-answer').click();
    await expect(guest.getByTestId('reveal')).toBeVisible();
    await expect(guest.getByTestId('reveal')).toContainText('答對 +1');
  }
  await expect(host.getByTestId('ranking')).toBeVisible({ timeout: 20_000 });
  await expect(guest.getByTestId('ranking').locator('.rank').first()).toContainText('Jay');
  await expect(guest.getByTestId('ranking').locator('.rank').first()).toContainText('3');
  await host.getByTestId('back-lobby').click();
  await expect(guest.getByTestId('room-code')).toBeVisible();
});

test('光標對戰：測試掃描、標記成功、對方同步顯示被標記、保護中不可再標記', async ({ browser }) => {
  const [a, b, c] = [await newPhone(browser), await newPhone(browser), await newPhone(browser)];
  const code = await createRoom(a, '阿傑');
  await joinByLink(b, code, '小美');
  await joinByLink(c, code, '大雄');
  await a.getByTestId('game-badge').click();
  for (const [p, n] of [[a, 1], [b, 2], [c, 3]] as const) {
    await p.getByTestId('check-badge').click();
    await p.getByTestId(`sim-${n}`).click();
    await expect(p.getByText(`可讀取徽章 #${n} ✓`)).toBeVisible();
    await ready(p);
  }
  await a.getByTestId('start').click();
  await expect(a.locator('.countdown')).toBeHidden({ timeout: 10_000 });
  await expect(b.locator('.countdown')).toBeHidden({ timeout: 10_000 });

  // 阿傑的鏡頭看到小美（#2）與自己（#1）
  await a.getByTestId('sim-2').click();
  await a.getByTestId('sim-1').click();
  await expect(a.getByTestId('ring-1')).toContainText('你自己');
  await expect(a.getByTestId('ring-1')).toBeDisabled();
  const t0 = Date.now();
  // 光圈有脈動動畫，略過 Playwright 的「靜止」檢查
  await a.getByTestId('ring-2').click({ force: true });
  await expect(b.getByTestId('tagged')).toContainText('被 阿傑 標記');
  const latency = Date.now() - t0;
  console.log(`[latency] 點擊到對方畫面顯示「被標記」：${latency} ms（本機 Supabase、同一台機器）`);
  await expect(a.getByText('標記成功 +1')).toBeVisible();
  // 大雄也看到小美，但小美在保護中
  await c.getByTestId('sim-2').click();
  await expect(c.getByTestId('ring-2')).toContainText('保護中');
  await expect(a.locator('.score-chip', { hasText: '阿傑 1' })).toBeVisible();

  // 房主結束本局 → 作廢回大廳
  a.once('dialog', (d) => d.accept());
  await a.getByRole('button', { name: '選單' }).click();
  await a.getByRole('button', { name: '結束本局' }).click();
  await expect(b.getByTestId('room-code')).toBeVisible();
});

test('能量據點：2 對 2，按住 1 秒捕捉，隊友收到「已替本隊取得」，另一隊同波也能得分', async ({ browser }) => {
  const phones = [await newPhone(browser), await newPhone(browser), await newPhone(browser), await newPhone(browser)];
  const names = ['房主', '小紅', '小藍', '小綠'];
  const code = await createRoom(phones[0], names[0]);
  for (let i = 1; i < 4; i++) await joinByLink(phones[i], code, names[i]);
  const host = phones[0];
  await host.getByTestId('game-energy').click();
  await host.getByTestId('mode-team').click();
  // 手動分隊：房主+小紅 紅隊、小藍+小綠 藍隊
  await host.getByLabel('小紅 隊伍').selectOption('0');
  await host.getByLabel('房主 隊伍').selectOption('0');
  await host.getByLabel('小藍 隊伍').selectOption('1');
  await host.getByLabel('小綠 隊伍').selectOption('1');
  await host.getByTestId('check-cards').click();
  for (const id of [101, 102, 103]) await host.getByTestId(`sim-${id}`).click();
  await expect(host.locator('.pill-good')).toHaveCount(3);
  await host.getByTestId('check-cards').click();
  for (const p of phones) {
    await p.getByTestId('check-camera').click();
    await expect(p.getByText('相機可用 ✓')).toBeVisible();
    await ready(p);
  }
  await host.getByTestId('start').click();
  await expect(host.locator('.countdown')).toBeHidden({ timeout: 10_000 });
  await expect(host.getByTestId('target')).toHaveText(/^[ABC]$/, { timeout: 10_000 });
  const target = (await host.getByTestId('target').textContent())!.trim();
  const id = { A: 101, B: 102, C: 103 }[target as 'A' | 'B' | 'C'];

  const hold = async (p: (typeof phones)[number]) => {
    await p.getByTestId(`sim-${id}`).click();
    const orb = p.getByTestId(`orb-${target}`);
    await expect(orb).toBeVisible();
    const box = (await orb.boundingBox())!;
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(1200);
    await p.mouse.up();
  };
  // 放開太早會取消
  await phones[1].getByTestId(`sim-${id}`).click();
  const orb = phones[1].getByTestId(`orb-${target}`);
  const box = (await orb.boundingBox())!;
  await phones[1].mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await phones[1].mouse.down();
  await phones[1].waitForTimeout(300);
  await phones[1].mouse.up();
  await expect(phones[1].getByText('已放開，請重新按住 1 秒')).toBeVisible();
  await phones[1].getByTestId(`sim-${id}`).click();

  await hold(phones[0]);
  await expect(phones[0].getByText(`捕捉成功 +1`)).toBeVisible();
  await expect(phones[1].getByText('房主 已替本隊取得這個據點')).toBeVisible();
  await hold(phones[2]);
  await expect(phones[2].getByText(`捕捉成功 +1`)).toBeVisible();
  await expect(host.locator('.score-chip', { hasText: '紅隊 1' })).toBeVisible();
  await expect(host.locator('.score-chip', { hasText: '藍隊 1' })).toBeVisible();
});

test('網路中斷顯示「正在重連」，恢復後回到原狀態', async ({ browser }) => {
  const p = await newPhone(browser);
  await createRoom(p, '斷線王');
  await p.context().setOffline(true);
  await expect(p.getByText('正在重連…暫停送出新操作')).toBeVisible({ timeout: 10_000 });
  await p.context().setOffline(false);
  await expect(p.getByText('正在重連…暫停送出新操作')).toBeHidden({ timeout: 15_000 });
  await expect(p.getByTestId('member-斷線王')).toBeVisible();
});

test('續玩碼：換瀏覽器接手席位，舊瀏覽器失去操作權', async ({ browser }) => {
  const host = await newPhone(browser);
  const line = await newPhone(browser);
  const code = await createRoom(host, '房主');
  await joinByLink(line, code, '阿明');
  await line.getByRole('button', { name: '改用 Safari／Chrome 開啟' }).click();
  await line.getByRole('button', { name: '產生續玩碼' }).click();
  const resume = (await line.getByTestId('resume-code').textContent())!.trim();
  const safari = await newPhone(browser);
  await safari.goto(`/resume?code=${resume}`);
  await expect(safari.getByTestId('room-code')).toHaveText(code);
  await expect(safari.getByTestId('member-阿明')).toHaveClass(/me/);
  await expect(line.getByText('無法回到房間')).toBeVisible({ timeout: 15_000 });
});
