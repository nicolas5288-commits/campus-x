// 內容安全政策（CSP）：node --test tools/csp.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { CSP, CSP_META } from "./csp.mjs";
import { pageHTML } from "./build-program-pages.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFile(path.join(ROOT, f), "utf8");
// 不是給人看的頁面：Google 網站驗證檔、拿來截分享圖的模板
const SKIP = (f) => f.startsWith("google") || f === "og-card.html";
const pages = (await readdir(ROOT)).filter((f) => f.endsWith(".html") && !SKIP(f)).sort();

// 會被瀏覽器當成程式執行的 <script>（有 src 的外部檔、JSON-LD 資料區塊不算）
const inlineScripts = (html) => [...html.matchAll(/<script\b([^>]*)>/g)]
  .filter((m) => !/\bsrc=/.test(m[1]) && !/application\/ld\+json/.test(m[1]));
const inlineHandlers = (html) => [...html.matchAll(/<[a-zA-Z][^>]*\son[a-z]+\s*=\s*["'][^>]*>/g)];

test("政策本身：不准執行寫在網頁裡的程式，也不准 eval", () => {
  const script = CSP.split("; ").find((d) => d.startsWith("script-src "));
  assert.ok(script, "要有 script-src");
  assert.ok(!script.includes("'unsafe-inline'"), "script-src 不能有 'unsafe-inline'");
  assert.ok(!script.includes("'unsafe-eval'"), "script-src 不能有 'unsafe-eval'");
  assert.ok(!/\s(\*|https:|http:|data:)(\s|$)/.test(script), "script-src 不能放行整個網路");
  for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'self'"]) assert.ok(CSP.includes(d), `少了 ${d}`);
});

test("每一頁都有同一份 CSP，而且排在所有程式和樣式前面", async () => {
  assert.ok(pages.length >= 14, "頁面數量不對，是不是找錯資料夾");
  for (const f of pages) {
    const html = await read(f);
    const at = html.indexOf(CSP_META);
    assert.ok(at > 0, `${f} 沒有 CSP，或跟 tools/csp.mjs 不是同一份`);
    assert.equal(html.split("Content-Security-Policy").length - 1, 1, `${f} 的 CSP 只能有一份`);
    for (const tag of ["<script", "<link", "<style"]) {
      const first = html.indexOf(tag);
      if (first >= 0) assert.ok(at < first, `${f} 的 CSP 要排在第一個 ${tag} 前面`);
    }
  }
});

test("每一頁都沒有寫在網頁裡的程式（有的話會被 CSP 擋掉、功能直接壞掉）", async () => {
  for (const f of pages) {
    const html = await read(f);
    assert.equal(inlineScripts(html).length, 0, `${f} 有內嵌的 <script>，要搬成獨立的 .js 檔`);
    assert.equal(inlineHandlers(html).length, 0, `${f} 有 onclick 這類寫在標籤上的程式`);
    assert.ok(!/href\s*=\s*["']\s*javascript:/i.test(html), `${f} 有 javascript: 連結`);
  }
});

test("每一頁載的外部程式都在白名單裡", async () => {
  const allowed = CSP.split("; ").find((d) => d.startsWith("script-src ")).split(" ").filter((x) => x.startsWith("https://"));
  for (const f of [...pages, "admin.js", "carousel.js", "tools/build-program-pages.mjs", "tools/build-blog.mjs"]) {
    const src = await read(f);
    for (const m of src.matchAll(/(?:<script[^>]*\ssrc=|\.src\s*=\s*)["'`](https?:\/\/[^/"'`]+)/g)) {
      assert.ok(allowed.includes(m[1]), `${f} 載了不在白名單的程式來源：${m[1]}`);
    }
  }
});

test("自動產生的計畫獨立頁和文章頁也一樣：有 CSP、沒有內嵌程式", async () => {
  const html = pageHTML({
    id: "t1", slug: "t1", title: "測試計畫", brand: "測試", emoji: "📌", category: "其他", summary: "測試",
    tasks: ["a"], benefits: ["b"], applyUrl: "https://example.com/apply", sourceUrl: "https://example.com", status: "live",
  });
  assert.ok(html.includes(CSP_META), "計畫獨立頁沒有 CSP");
  assert.equal(inlineScripts(html).length, 0, "計畫獨立頁有內嵌的 <script>");
  assert.equal(inlineHandlers(html).length, 0, "計畫獨立頁有寫在標籤上的程式");
  const blog = await read("tools/build-blog.mjs");
  assert.ok(blog.includes("${CSP_META}"), "文章頁的產生器沒有放 CSP");
  assert.equal(inlineScripts(blog).length, 0, "文章頁的產生器有內嵌的 <script>");
});
