export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
/** 開發預覽測試模式：以「模擬標記」取代實體道具；正式環境不要開啟 */
export const TEST_MODE = process.env.NEXT_PUBLIC_TEST_MODE === '1';

export const HEARTBEAT_MS = 2500;
export const MAX_MEMBERS = 15;
export const COUNTDOWN_SEC = 3;
