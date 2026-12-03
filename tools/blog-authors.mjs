// 大使心得的作者資料 — 從作者的大使名片（Supabase profiles）帶出學校、頭貼和 IG。
//
// 為什麼從名片讀，不直接寫在文章裡：IG 要不要公開是名片上「開放聯繫」那個勾選決定的，
// 學生改了名片或關掉開放聯繫，下次自動產頁（每 6 小時）文章底下就跟著變，不用另外通知我們改文章。
//
// 讀資料用 config.js 那把公開的 publishable key，RLS 只讓匿名讀 status＝live 的名片，沒有寫入權限。

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "./blog-lib.mjs";

// IG 帳號規則：英數、底線、句點，最長 30 個字
const IG_HANDLE = /^[A-Za-z0-9._]{1,30}$/;
// 這些是 IG 的功能頁，不是帳號
const IG_NOT_PROFILE = new Set(["p", "reel", "reels", "explore", "stories", "accounts", "tv", "direct"]);

/**
 * 名片上的 IG 欄位是自由填的（可能是完整網址、@帳號、或只有帳號），統一整理成帳號和網址。
 * 看不出是 IG 帳號的（別的網站、貼文連結、亂填）回傳 null，文章底下就不顯示 IG 按鈕。
 */
export function normalizeIg(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  let handle = text.replace(/^@/, "");
  if (/[/:]/.test(text)) {
    let url;
    try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
    if (!/^(www\.)?instagram\.com$/i.test(url.hostname)) return null;
    handle = url.pathname.split("/").filter(Boolean)[0] ?? "";
    if (IG_NOT_PROFILE.has(handle.toLowerCase())) return null;
  }
  if (!IG_HANDLE.test(handle)) return null;
  return { handle, url: `https://www.instagram.com/${handle}/` };
}

/** 名片資料列 → 文章用得到的作者資料。IG 只在本人勾了「開放聯繫」時才帶出來。 */
export function authorFromProfile(row) {
  const avatarUrl = /^https:\/\/[^\s"'<>]+$/.test(row.avatar_url ?? "") ? row.avatar_url : "";
  return {
    id: row.id,
    nickname: row.nickname || "",
    school: [row.school, row.grade].filter(Boolean).join(" "),
    headline: row.headline || "",
    avatarUrl,
    avatarEmoji: row.avatar || "👤",
    ig: row.contact_open ? normalizeIg(row.ig_url) : null,
  };
}

/** 跟前台共用 config.js，不另外維護一份金鑰。 */
export async function readSupabaseConfig(root = ROOT) {
  const src = await readFile(join(root, "config.js"), "utf8");
  const pick = (key) => (src.match(new RegExp(`${key}\\s*:\\s*["']([^"']+)["']`)) || [])[1];
  const url = pick("SUPABASE_URL");
  const key = pick("SUPABASE_KEY");
  if (!url || !key) throw new Error("config.js 讀不到 SUPABASE_URL / SUPABASE_KEY");
  return { url, key };
}

/**
 * 讀指定 id 的上架中名片，回傳 Map(id → 作者資料)。查不到的 id（沒上架、被刪）不會出現在 Map 裡。
 * 連不上或回應不對就直接報錯：寧可這次不更新文章頁，也不要把大家的 IG 按鈕都弄不見。
 */
export async function fetchAuthorProfiles(ids, { url, key }, fetchImpl = fetch) {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const endpoint = `${url}/rest/v1/profiles?status=eq.live&id=in.(${wanted.join(",")})` +
    "&select=id,nickname,school,grade,headline,avatar,avatar_url,ig_url,contact_open";
  const res = await fetchImpl(endpoint, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`讀大使名片失敗，Supabase 回 ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("讀大使名片失敗，Supabase 回傳格式不是陣列");
  return new Map(rows.map((row) => [row.id, authorFromProfile(row)]));
}

/** 手繪風的 IG 圖示：粗黑線相機輪廓＋蠟筆粉，跟全站插圖同一套畫法（不用 IG 官方漸層）。 */
export const IG_ICON = '<svg class="ig-ico" viewBox="0 0 44 44" fill="none" stroke="#1a1a1a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M15 7.5 h15 q7 .5 7 7.5 v14.5 q-.5 7 -7.5 7 h-15 q-7 -.5 -7 -7.5 v-14 q.5 -7 7.5 -7.5 Z" fill="#fac0d2"/>' +
  '<circle cx="22" cy="22" r="7" fill="#fff"/><circle cx="31" cy="13" r="1.6" fill="#1a1a1a" stroke="none"/></svg>';
