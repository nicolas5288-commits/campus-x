// 首頁「計畫清單更新於」日期 — 由 build-program-pages.mjs 每次跑完呼叫。
//
// 為什麼不每次都蓋今天的日期：Action 每 6 小時跑一次，每次都改日期，首頁就會一直被說成「剛更新」，
// 也會每天多出好幾個沒意義的 commit。所以只在上架中計畫「訪客看得到的內容」有變動時才改日期：
// 把這些內容算成一個短指紋存在 <time data-list-hash>，指紋不同才換成今天（台灣時間）。
//
// 首頁有兩個地方要一起改：
//   <time id="programsUpdated" datetime="…" data-list-hash="…">…</time>（看得到的日期）
//   結構化資料裡的 "dateModified": "…"

import { createHash } from "node:crypto";

// 計畫頁上看得到的欄位。瀏覽數、收藏數這類常變動的欄位不算，免得日期天天跳。
const VISIBLE_FIELDS = [
  "id", "slug", "title", "brand", "emoji", "summary", "category", "location", "paid",
  "recruiting", "recruit_note", "deadline", "eligibility", "term", "tasks", "benefits",
  "apply_url", "source_url",
];

/** 上架中計畫的內容指紋：順序不影響結果，只看訪客看得到的欄位。 */
export function programsFingerprint(programs) {
  const rows = programs
    .map((p) => Object.fromEntries(VISIBLE_FIELDS.map((key) => [key, p[key] ?? null])))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 12);
}

/** 今天的日期（台灣時間），YYYY-MM-DD。 */
export function taipeiToday(now = new Date()) {
  return now.toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
}

const TIME_TAG = /<time id="programsUpdated" datetime="(\d{4}-\d{2}-\d{2})" data-list-hash="([0-9a-f]*)">\d{4}-\d{2}-\d{2}<\/time>/;
const DATE_MODIFIED = /"dateModified": "\d{4}-\d{2}-\d{2}"/;

/**
 * 指紋變了就把首頁的兩個日期換成 date，並存下新指紋；沒變就原樣回傳。
 * 首頁找不到標記時直接報錯：代表有人改掉了標記，寧可讓 Action 紅燈也不要默默不更新。
 */
export function stampHomeUpdated(html, { hash, date }) {
  if (!/^[0-9a-f]+$/.test(hash)) throw new Error(`指紋格式不對：${hash}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`日期格式不對：${date}`);
  const tag = TIME_TAG.exec(html);
  if (!tag) throw new Error('首頁找不到 <time id="programsUpdated" …>，日期沒辦法自動更新');
  if (html.match(new RegExp(DATE_MODIFIED.source, "g"))?.length !== 1) {
    throw new Error('首頁的 "dateModified" 要剛好一個，日期沒辦法自動更新');
  }
  if (tag[2] === hash) return { html, changed: false };
  const next = html
    .replace(TIME_TAG, `<time id="programsUpdated" datetime="${date}" data-list-hash="${hash}">${date}</time>`)
    .replace(DATE_MODIFIED, `"dateModified": "${date}"`);
  return { html: next, changed: true };
}
