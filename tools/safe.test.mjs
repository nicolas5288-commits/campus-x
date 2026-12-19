// 使用者資料放進網頁前的過濾：node --test tools/safe.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFile(path.join(ROOT, f), "utf8");
const Safe = createRequire(import.meta.url)(path.join(ROOT, "safe.js"));

// 會把資料庫內容組成 HTML 的檔案
const FILES = ["app.js", "about.js", "events.js", "member.js", "network.js", "wish.js", "admin.html"];
// 有用到 Safe 的頁面 → 要載的主程式
const PAGES = { "index.html": "app.js", "events.html": "events.js", "member.html": "member.js", "network.html": "network.js", "admin.html": null };

test("文字過濾：引號、角括號、& 都會被換掉，塞進屬性也關不掉引號", () => {
  const out = Safe.esc(`x" onmouseover="alert(1)' <img src=x> & \``);
  for (const ch of ['"', "'", "<", ">", "`"]) assert.ok(!out.includes(ch), `還留著 ${ch}`);
  assert.equal(Safe.esc(null), "");
  assert.equal(Safe.esc("🦊 小明"), "🦊 小明");
});

test("連結：只放行 http／https，會執行程式的寫法一律變空", () => {
  assert.equal(Safe.url("https://example.com/a?b=1"), "https://example.com/a?b=1");
  assert.equal(Safe.url("  http://example.com "), "http://example.com");
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\nscript:alert(1)",
    "\tjavascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "//evil.example", "/local", "", null, undefined]) {
    assert.equal(Safe.url(bad), "", `不該放行：${JSON.stringify(bad)}`);
  }
});

test("連結放進屬性：網址裡帶引號也跳不出去", () => {
  const out = Safe.href(`https://a.example/" onmouseover="alert(1)`);
  assert.ok(out.startsWith("https://a.example/"));
  assert.ok(!out.includes('"'));
  assert.equal(Safe.href("javascript:alert(1)"), "");
});

test("圖片：放行 https、blob 預覽、點陣圖 data 網址；不放 SVG 和其他寫法", () => {
  assert.ok(Safe.img("https://x.supabase.co/storage/v1/object/public/avatars/a.jpg"));
  assert.ok(Safe.img("blob:https://uniembassy.tw/1234"));
  assert.ok(Safe.img("data:image/jpeg;base64,AAAA"));
  for (const bad of ["data:image/svg+xml;base64,AAAA", "data:text/html;base64,AAAA", "javascript:alert(1)", "x\" onerror=\"alert(1)"]) {
    assert.equal(Safe.img(bad), "", `不該放行：${bad}`);
  }
  assert.ok(!Safe.src(`https://a.example/a.jpg" onerror="alert(1)`).includes('"'));
});

test("各頁自己的過濾函式都有擋引號（不能退回只擋 < > & 的舊寫法）", async () => {
  for (const f of FILES) {
    const src = await read(f);
    assert.ok(!/\.replace\(\/\[&<>\]\/g/.test(src), `${f} 還有只擋 < > & 的過濾`);
  }
});

test("連結和圖片網址不能直接塞進屬性，要走 Safe.href／Safe.src", async () => {
  // 例外：已經另外驗過的寫法
  const OK = /Safe\.(href|src)\(|attr\(|WORKFLOW_URL|\$\{u\}|escapeHtml\(sourceUrl\)|e\(r\.avatar_url\)/;
  for (const f of FILES) {
    const lines = (await read(f)).split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/(?:href|src)="\$\{[^}]*\}/g)) {
        assert.ok(OK.test(m[0]), `${f}:${i + 1} 沒走白名單：${m[0]}`);
      }
    });
  }
});

test("表情符號、頭貼、計畫編號這些欄位不能沒過濾就放進網頁", async () => {
  for (const f of FILES) {
    const src = await read(f);
    // 例外：比較列那一行是用 textContent 放的（不會被當成 HTML），過濾了反而會顯示出 &amp; 這種字
    const body = src.replace("`${p.emoji} ${p.brand}`", "");
    assert.ok(!/\$\{p\.emoji( \|\| "[^"]*")?\}/.test(body), `${f} 有沒過濾的 emoji`);
    assert.ok(!/: \((p && )?p\.avatar \|\| "[^"]*"\)/.test(src), `${f} 有沒過濾的表情頭貼`);
    assert.ok(!/="\$\{[a-z]\.id\}"/.test(src), `${f} 有沒過濾的編號放在屬性裡`);
  }
});

test("有用到 Safe 的頁面都有載 safe.js，而且排在主程式前面", async () => {
  for (const [page, main] of Object.entries(PAGES)) {
    const html = await read(page);
    const at = html.search(/<script src="safe\.js\?v=\d+"><\/script>/);
    assert.ok(at > 0, `${page} 沒載 safe.js`);
    if (main) assert.ok(at < html.indexOf(`<script src="${main}?v=`), `${page} 的 safe.js 要排在 ${main} 前面`);
    else assert.ok(at < html.indexOf("Safe.href("), `${page} 的 safe.js 要排在用到它的程式前面`);
  }
  for (const f of FILES) {
    if (!/\bSafe\./.test(await read(f))) continue;
    const page = f === "admin.html" ? f : Object.keys(PAGES).find((p) => PAGES[p] === f);
    assert.ok(page, `${f} 用了 Safe，但沒有對應的頁面載 safe.js`);
  }
});
