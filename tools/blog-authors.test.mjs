// 大使心得作者資料的測試：node --test tools/blog-authors.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { IG_ICON, authorFromProfile, fetchAuthorProfiles, normalizeIg } from "./blog-authors.mjs";

test("IG 欄位：網址、@帳號、只有帳號都整理成同一種網址", () => {
  const want = { handle: "uni.embassy_tw", url: "https://www.instagram.com/uni.embassy_tw/" };
  for (const raw of [
    "uni.embassy_tw", "@uni.embassy_tw", " https://www.instagram.com/uni.embassy_tw/ ",
    "https://instagram.com/uni.embassy_tw?igsh=abc123", "instagram.com/uni.embassy_tw", "http://www.instagram.com/uni.embassy_tw/reels/",
  ]) assert.deepEqual(normalizeIg(raw), want, raw);
});

test("IG 欄位：不是 IG 帳號的一律不顯示", () => {
  for (const raw of [
    "", null, undefined, "https://evil.example/uni", "https://instagram.com.evil.example/uni", "javascript:alert(1)",
    "https://www.instagram.com/p/DZZu6UsmnEh/", "https://www.instagram.com/", "有空白 的帳號", "a".repeat(31), "<script>",
  ]) assert.equal(normalizeIg(raw), null, String(raw));
});

const row = {
  id: "11111111-2222-3333-4444-555555555555", nickname: "小明", school: "某某大學", grade: "大三", headline: "喜歡做內容",
  avatar: "🦊", avatar_url: "https://example.supabase.co/storage/v1/object/public/avatars/u/1.jpg", ig_url: "@ming", contact_open: true,
};

test("名片 → 作者資料：沒勾開放聯繫就不帶 IG，頭貼只收 https 網址", () => {
  const author = authorFromProfile(row);
  assert.equal(author.school, "某某大學 大三");
  assert.equal(author.ig.url, "https://www.instagram.com/ming/");
  assert.equal(author.avatarUrl, row.avatar_url);
  assert.equal(authorFromProfile({ ...row, contact_open: false }).ig, null);
  assert.equal(authorFromProfile({ ...row, ig_url: "https://evil.example/x" }).ig, null);
  assert.equal(authorFromProfile({ ...row, avatar_url: 'javascript:alert(1)' }).avatarUrl, "");
  assert.equal(authorFromProfile({ ...row, avatar_url: 'https://x.example/a.jpg" onerror="x' }).avatarUrl, "");
  assert.equal(authorFromProfile({ id: "x", nickname: "無名" }).avatarEmoji, "👤");
});

test("讀名片：只查上架中的、id 不重複；連不上就報錯", async () => {
  const calls = [];
  const fakeFetch = async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => [row] }; };
  const cfg = { url: "https://example.supabase.co", key: "public-key" };
  const authors = await fetchAuthorProfiles([row.id, row.id], cfg, fakeFetch);
  assert.equal(authors.get(row.id).nickname, "小明");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes("status=eq.live"));
  assert.ok(calls[0].url.includes(`id=in.(${row.id})`));
  assert.equal(calls[0].options.headers.apikey, "public-key");
  // 沒有要查的 id 就不連線
  assert.equal((await fetchAuthorProfiles([], cfg, () => { throw new Error("不該連線"); })).size, 0);
  await assert.rejects(fetchAuthorProfiles([row.id], cfg, async () => ({ ok: false, status: 503 })), /503/);
  await assert.rejects(fetchAuthorProfiles([row.id], cfg, async () => ({ ok: true, json: async () => ({ message: "x" }) })), /陣列/);
});

test("IG 圖示是不含文字的 SVG", () => {
  assert.match(IG_ICON, /^<svg class="ig-ico"[^>]*aria-hidden="true">/);
  assert.ok(!/>[^<\s]/.test(IG_ICON));
});
