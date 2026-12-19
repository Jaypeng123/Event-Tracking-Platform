const MESSAGES: Record<string, string> = {
  invalid_code: '找不到這個房號，請確認 6 位數字是否正確。',
  room_full: '房間已滿（最多 15 個會話），無法加入。',
  round_in_progress: '本局進行中，新加入的玩家要等回到大廳才能進房。',
  nickname_taken: '這個暱稱已經有人使用，請換一個。',
  nickname_invalid: '暱稱需為 1～16 個字元。',
  too_many_attempts: '嘗試次數過多，請稍候幾分鐘再試。',
  not_member: '你已不在這個房間（可能已被移出，或席位已移轉到其他瀏覽器）。',
  room_not_found: '房間不存在或已過期（閒置 2 小時會自動清除）。',
  room_closed: '房間已關閉。',
  not_host: '只有房主可以進行這個操作。',
  not_in_lobby: '只能在大廳中調整。',
  not_in_roster: '你不在本局出賽名單中。',
  not_ready_to_start: '還有條件未完成，暫時不能開始。',
  invalid_settings: '設定值不正確。',
  invalid_team: '隊伍設定不正確。',
  invalid_badge: '徽章號碼不正確。',
  member_not_found: '找不到這位成員。',
  cannot_kick_self: '不能移除自己。',
  no_active_round: '目前沒有進行中的回合。',
  not_in_results: '目前不在結算畫面。',
  resume_invalid: '續玩碼不正確。',
  resume_used: '這組續玩碼已使用過，請回原瀏覽器重新產生。',
  resume_expired: '續玩碼已過期（5 分鐘有效），請回原瀏覽器重新產生。',
  already_member: '這個瀏覽器已經是該房間的成員。',
  not_authenticated: '尚未建立裝置會話，請重新整理頁面。',
  auth_failed: '無法建立匿名會話，請確認網路或稍後再試。',
  config_missing: '網站尚未設定 Supabase 連線（缺少環境變數）。',
  network: '網路連線不穩，正在重試…',
  not_enough_cards: '題庫不足 3 張，無法開始。',
  // 遊戲操作判定
  countdown: '倒數中，還不能操作。',
  round_over: '回合已結束。',
  not_in_round: '你是本局候補，只能觀看。',
  rate_limited: '操作太頻繁，請稍慢一點。',
  unknown_badge: '這個徽章沒有綁定本局玩家。',
  self: '這是你自己的徽章。',
  teammate: '同隊隊友不計分。',
  cooldown: '冷卻中（1 秒）。',
  protected: '對方保護中，暫時不能標記。',
  wave_over: '這一波已結束，捕捉不計分。',
  wrong_point: '這不是目前的目標據點。',
  already_captured: '這一波已經取得過了。',
  question_over: '這題已結束。',
  invalid_answer: '請選滿 3 個符號再提交。',
  not_submitter: '本題由隊上指定的提交者作答。',
  already_submitted: '這題已經提交過了。',
  invalid_action: '無效的操作。',
};

export function errorMessage(code: string | undefined | null): string {
  if (!code) return '發生未知錯誤。';
  return MESSAGES[code] ?? `發生錯誤（${code}）`;
}

export class ApiError extends Error {
  constructor(public code: string) {
    super(code);
  }
  get text() {
    return errorMessage(this.code);
  }
}

/** 會讓使用者離開房間畫面、需要返回入口的錯誤 */
export const FATAL_CODES = new Set(['not_member', 'room_not_found', 'room_closed']);
