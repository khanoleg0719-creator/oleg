// Уведомления отдела закупа в Telegram.
// Вызовы: вебхук Telegram (/start КОД, /stop), программа (info, setup, notify), ежедневный запуск (daily).
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SECRET = (() => {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); if (k.default) return k.default; } catch (_) { /* старые ключи */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
const APP = "https://khanoleg0719-creator.github.io/oleg/";
const db = createClient(URL_, SECRET, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

async function hookSecret() {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("zakup:" + TOKEN));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 48);
}
async function tg(method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return await r.json();
}
async function sendAll(text: string) {
  const { data } = await db.from("zakup_tg").select("chat_id");
  let ok = 0;
  for (const r of data || []) {
    const x = await tg("sendMessage", { chat_id: r.chat_id, text, disable_web_page_preview: true });
    if (x.ok) ok++;
    else if (x.error_code === 403) await db.from("zakup_tg").delete().eq("chat_id", r.chat_id); // пользователь заблокировал бота
  }
  return ok;
}
async function member(req: Request) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user?.email) return null;
  const { data: t } = await db.from("zakup_team").select("email,role").eq("email", data.user.email.toLowerCase()).maybeSingle();
  return t;
}
function tashkentNow() { return new Date(Date.now() + 5 * 3600e3); } // UTC+5, без перехода на летнее время

async function onUpdate(u: any) {
  const m = u.message;
  if (!m || !m.chat || typeof m.text !== "string") return;
  const chat = m.chat.id, text = m.text.trim();
  if (/^\/start\s+\S+/.test(text)) {
    const code = text.split(/\s+/)[1].slice(0, 64);
    const { data: c } = await db.from("zakup_tg_codes").select("email,created_at").eq("code", code).maybeSingle();
    if (!c || Date.now() - Date.parse(c.created_at) > 30 * 60e3) {
      await tg("sendMessage", { chat_id: chat, text: "Ссылка устарела. Откройте программу закупа и нажмите «Подключить Telegram» ещё раз." });
      return;
    }
    await db.from("zakup_tg_codes").delete().eq("code", code);
    const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || m.from?.username || "";
    await db.from("zakup_tg").upsert({ chat_id: chat, email: c.email, name });
    await tg("sendMessage", { chat_id: chat, text: `Готово, ${c.email} подключён к уведомлениям закупа theMart.\nБудут приходить: утреннее напоминание, кому сегодня заказ, и список товаров, которые закончились в магазинах.\nОтключить: /stop` });
    return;
  }
  if (/^\/stop/.test(text)) {
    await db.from("zakup_tg").delete().eq("chat_id", chat);
    await tg("sendMessage", { chat_id: chat, text: "Уведомления отключены. Подключить снова можно в программе закупа." });
    return;
  }
  await tg("sendMessage", { chat_id: chat, text: "Это бот уведомлений закупа theMart. Подключение — кнопкой «Подключить Telegram» в программе." });
}

async function daily(force: boolean) {
  const now = tashkentNow(), today = now.toISOString().slice(0, 10), h = now.getUTCHours();
  if (!force && (h < 7 || h > 11)) return { skipped: "не время" };
  const { data: s } = await db.from("zakup_settings").select("suppliers,tg_daily").eq("id", 1).maybeSingle();
  if (!force && s?.tg_daily === today) return { skipped: "уже отправлено сегодня" };
  const wd = now.getUTCDay() === 0 ? 7 : now.getUTCDay();
  const sup = (s?.suppliers || {}) as Record<string, { days?: number[]; extra?: string[]; skip?: string[]; moved?: { from?: string; to?: string }; tdays?: number[]; textra?: string[]; tskip?: string[]; tmoved?: { from?: string; to?: string } }>;
  // перемещения между магазинами — свой график (tdays, textra, tskip, tmoved)
  const tlist = Object.keys(sup).filter((g) => { const x = sup[g]; if ((x.textra || []).includes(today)) return true; if ((x.tskip || []).includes(today)) return false; const mv = x.tmoved; if (mv?.to === today) return true; if (mv?.from === today) return false; return (x.tdays || []).includes(wd); }).sort();
  // график по дням недели + разовые изменения из календаря: добавлен (extra), убран (skip), перенесён (moved)
  const list = Object.keys(sup).filter((g) => { const x = sup[g]; if ((x.extra || []).includes(today)) return true; if ((x.skip || []).includes(today)) return false; const mv = x.moved; if (mv?.to === today) return true; if (mv?.from === today) return false; return (x.days || []).includes(wd); }).sort();
  await db.from("zakup_settings").update({ tg_daily: today }).eq("id", 1);
  if (!list.length && !tlist.length) return { sent: 0, groups: [], transfers: [] };
  const day = `${WD[now.getUTCDay()]} ${today.slice(8, 10)}.${today.slice(5, 7)}`;
  const parts = [`Доброе утро! Сегодня, ${day}:`];
  if (list.length) parts.push(`Заказ поставщикам:\n• ${list.join("\n• ")}`);
  if (tlist.length) parts.push(`Перемещения между магазинами:\n• ${tlist.join("\n• ")}`);
  parts.push(`Программа: ${APP}`);
  return { sent: await sendAll(parts.join("\n\n")), groups: list, transfers: tlist };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  // вебхук Telegram
  if (req.headers.has("X-Telegram-Bot-Api-Secret-Token")) {
    if (!TOKEN || req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== await hookSecret()) return json({ error: "forbidden" }, 403);
    try { await onUpdate(await req.json()); } catch (e) { console.error(e); }
    return json({ ok: true });
  }
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* пусто */ }
  const action = String(body.action || "");
  // ежедневный запуск: можно вызвать без входа, но он отправит только сегодняшнее напоминание и только один раз утром
  if (action === "daily") {
    if (!TOKEN) return json({ error: "бот не настроен" }, 400);
    return json(await daily(false));
  }
  const me = await member(req);
  if (!me) return json({ error: "нет доступа" }, 401);
  if (action === "info") {
    if (!TOKEN) return json({ configured: false });
    const r = await tg("getMe", {});
    const w = await tg("getWebhookInfo", {});
    const hook = `${URL_}/functions/v1/zakup-tg`;
    return json({ configured: !!r.ok, bot: r.result?.username || null, hook: w.result?.url === hook });
  }
  if (action === "setup") {
    if (me.role !== "admin") return json({ error: "только администратор" }, 403);
    if (!TOKEN) return json({ error: "Сначала добавьте TELEGRAM_BOT_TOKEN в секреты Supabase" }, 400);
    const r = await tg("setWebhook", { url: `${URL_}/functions/v1/zakup-tg`, secret_token: await hookSecret(), allowed_updates: ["message"], drop_pending_updates: true });
    const b = await tg("getMe", {});
    return json({ ok: !!r.ok, bot: b.result?.username || null, error: r.ok ? null : r.description });
  }
  if (action === "notify") {
    if (me.role === "viewer") return json({ error: "только редактор" }, 403);
    if (!TOKEN) return json({ sent: 0, configured: false });
    const text = String(body.text || "").slice(0, 3500).trim();
    if (!text) return json({ error: "пустой текст" }, 400);
    return json({ sent: await sendAll(text) });
  }
  if (action === "test") {
    if (!TOKEN) return json({ error: "бот не настроен" }, 400);
    if (body.daily && me.role === "admin") return json(await daily(true));
    return json({ sent: await sendAll(`Проверка уведомлений закупа (${me.email}). Всё работает.`) });
  }
  return json({ error: "неизвестное действие" }, 400);
});
