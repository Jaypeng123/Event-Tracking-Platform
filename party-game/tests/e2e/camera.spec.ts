import { expect, test } from '@playwright/test';
import { createRoom, db, joinByLink, newPhone } from './helpers';

test.afterAll(() => db.end());

// 正式模式（無模擬標記）：Chromium 假鏡頭播放印有徽章 #3 的影片，走真實的 getUserMedia → Worker 辨識流程
test('真實辨識：先說明用途再請求相機，掃到徽章 #3 完成測試掃描', async ({ browser }) => {
  const host = await newPhone(browser);
  const guest = await newPhone(browser);
  const code = await createRoom(host, '房主');
  await joinByLink(guest, code, '玩家');
  await host.getByTestId('game-badge').click();
  await guest.getByTestId('check-badge').click();
  await expect(guest.getByText('需要使用相機')).toBeVisible();
  await guest.getByRole('button', { name: '開啟後鏡頭' }).click();
  await expect(guest.getByText('可讀取徽章 #3 ✓')).toBeVisible({ timeout: 20_000 });
  await expect(host.getByTestId('member-玩家')).toContainText('✓ 徽章測試');
});
