// 部落格的測試：node --test tools/blog.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import {
  blogManifest,
  checkPostFormat,
  extractFaqs,
  parsePost,
  readAllPosts,
  readPublishedPosts,
  renderMarkdown,
} from "./blog-lib.mjs";

const source = [
  "---",
  "title: 標題：含冒號",
  "description: 摘要",
  "date: 2026-11-24",
  "keywords: 校園大使, 實習",
  "---",
  "",
  "內文",
  "",
  "## 常見問題",
  "",
  "### 第一題？",
  "",
  "答案含[連結](/about.html)與**粗體**。",
  "",
  "### 第二題？",
  "",
  "第二個答案。",
  "",
  "## 後記",
  "",
  "### 不是問題",
  "",
  "不算。",
].join("\n");

test("讀得到欄位與常見問題", () => {
  const post = parsePost("sample", source);
  assert.equal(post.title, "標題：含冒號");
  assert.equal(post.updatedAt, "2026-11-24");
  assert.equal(post.metaTitle, post.title);
  assert.equal(post.draft, false);
  assert.equal(parsePost("sample", source.replace("date:", "status: draft\ndate:")).draft, true);
  assert.throws(() => parsePost("sample", source.replace("date:", "status: live\ndate:")), /status/);
  assert.equal(post.audience, "students");
  assert.equal(parsePost("sample", source.replace("date:", "audience: brands\ndate:")).audience, "brands");
  assert.throws(() => parsePost("sample", source.replace("date:", "audience: everyone\ndate:")), /audience/);
  assert.deepEqual(post.keywords, ["校園大使", "實習"]);
  assert.deepEqual(post.faqs, [
    { question: "第一題？", answer: "答案含連結與粗體。" },
    { question: "第二題？", answer: "第二個答案。" },
  ]);
  assert.deepEqual(extractFaqs("沒有問答"), []);
});

test("缺欄位或日期格式錯會被擋下", () => {
  assert.throws(() => parsePost("bad", "內文"), /欄位區塊/);
  assert.throws(() => parsePost("bad", "---\ntitle: a\ndate: 2026-11-24\n---\n內文"), /description/);
  assert.throws(() => parsePost("bad", "---\ntitle: a\ndescription: b\ndate: 11/24\n---\n內文"), /日期格式/);
});

test("Markdown 轉 HTML：會跳脫 HTML、擋掉危險連結、外部連結另開分頁", () => {
  const html = renderMarkdown([
    "開頭 <script>alert(1)</script> **粗體**",
    "",
    "## 小節 & 標題",
    "",
    "- 第一項",
    "- [站內](/about.html)",
    "",
    "1. 步驟一",
    "2. 步驟二",
    "",
    "> 重點整理",
    "> - 引言裡的清單",
    "",
    "| 項目 | 說明 |",
    "|---|---|",
    "| A | [外部](https://example.com/?a=1&b=2) |",
    "",
    "[壞連結](javascript:alert(1))",
  ].join("\n"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("<strong>粗體</strong>"));
  assert.ok(html.includes("<h2>小節 &amp; 標題</h2>"));
  assert.ok(html.includes('<ul><li>第一項</li><li><a href="/about.html">站內</a></li></ul>'));
  assert.ok(html.includes("<ol><li>步驟一</li><li>步驟二</li></ol>"));
  assert.ok(html.includes("<blockquote><p>重點整理</p>\n<ul><li>引言裡的清單</li></ul></blockquote>"));
  assert.ok(html.includes('<a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener">外部</a>'));
  assert.ok(html.includes("<th>項目</th>"));
  assert.ok(!html.includes("javascript:"));
  // 草稿預覽可以改寫站內連結
  assert.ok(renderMarkdown("[a](/blog/x/)", { mapHref: (h) => h.replace("/blog/", "/blog-preview/") }).includes('href="/blog-preview/x/"'));
});

test("正式站只看得到已發布的文章，給 sitemap 的清單也不含草稿", async () => {
  const all = await readAllPosts();
  const published = await readPublishedPosts();
  assert.deepEqual(published.map((p) => p.slug), all.filter((p) => !p.draft).map((p) => p.slug));
  assert.deepEqual(blogManifest(all), published.map((p) => ({ slug: p.slug, updatedAt: p.updatedAt })));
  const draft = parsePost("wip", source.replace("date:", "status: draft\ndate:"));
  const live = parsePost("live", source);
  assert.deepEqual(blogManifest([draft, live]), [{ slug: "live", updatedAt: "2026-11-24" }]);
});

test("Markdown 轉 HTML：格式怪的行不會卡住，連結網址只跳脫一次", () => {
  // 少了分隔線的表格列、沒有文字的標題：以前會停在同一行跑不完
  assert.equal(renderMarkdown("| 項目 | 說明 |"), "<p>| 項目 | 說明 |</p>");
  assert.equal(renderMarkdown("前言\n| 孤立的列 |\n後文"), "<p>前言</p>\n<p>| 孤立的列 |後文</p>");
  assert.equal(renderMarkdown("## "), "<p>##</p>");
  assert.equal(renderMarkdown("請看 Google\nSearch Console\n的報表"), "<p>請看 Google Search Console的報表</p>");
  assert.ok(renderMarkdown(`[a](https://example.com/?q="x"&r='y')`).includes('href="https://example.com/?q=&quot;x&quot;&amp;r=&#39;y&#39;"'));
  assert.equal(renderMarkdown("[a](//example.com/x)"), "<p>a</p>");
});

test("每篇文章都符合格式", async () => {
  const all = await readAllPosts();
  for (const post of all) {
    assert.ok(!post.body.startsWith("# "), `${post.slug} 不要在內文重複大標`);
    assert.deepEqual(checkPostFormat(post, all), [], `${post.slug} 不符合文章格式`);
  }
});

test("格式檢查抓得到常見問題", () => {
  const post = parsePost("sample", source);
  const problems = checkPostFormat(post, [post]);
  assert.ok(problems.some((p) => p.includes("標題長度")));
  assert.ok(problems.some((p) => p.includes("要放在最後一節")));
  assert.ok(problems.some((p) => p.includes("站內連結只有")));
  const linked = parsePost("linked", source.replace("內文", "內文[a](/blog/missing/)[b](/nope.html)[c](/blog/sample)"));
  const linkProblems = checkPostFormat(linked, [linked]);
  assert.ok(linkProblems.some((p) => p.includes("不存在的文章")));
  assert.ok(linkProblems.some((p) => p.includes("不存在的頁面")));
  assert.ok(linkProblems.some((p) => p.includes("結尾要有斜線")));
});
