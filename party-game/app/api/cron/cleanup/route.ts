import { createClient } from '@supabase/supabase-js';

// Vercel Cron：清除閒置 2 小時的房間。伺服器密鑰只在後端使用。
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('unauthorized', { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return new Response('missing env', { status: 500 });
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc('cleanup_idle_rooms');
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json(data);
}
