// 首頁靜態內容的測試（更新日期、寫進 HTML 的計畫卡片）：node --test tools/home.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fillHomePrograms, fillHomeStories, programsFingerprint, staticProgramCards, stampHomeUpdated, taipeiToday } from "./home-page.mjs";

const page = (date, hash) => [
  `<script type="application/ld+json">{ "dateModified": "${date}" }</script>`,
  `<div>計畫清單更新於 <time id="programsUpdated" datetime="${date}" data-list-hash="${hash}">${date}</time></div>`,
].join("\n");

test("指紋只看訪客看得到的欄位，順序不影響", () => {
  const a = { id: "a", title: "甲", views: 1 };
  const b = { id: "b", title: "乙", views: 5 };
  assert.equal(programsFingerprint([a, b]), programsFingerprint([b, a]));
  assert.equal(programsFingerprint([a, b]), programsFingerprint([{ ...a, views: 999 }, b]));
  assert.notEqual(programsFingerprint([a, b]), programsFingerprint([{ ...a, title: "甲改" }, b]));
  assert.notEqual(programsFingerprint([a, b]), programsFingerprint([a]));
  assert.match(programsFingerprint([a]), /^[0-9a-f]{12}$/);
});

test("計畫有變動才改日期，兩個地方一起改", () => {
  const before = page("2026-12-01", "aaaaaaaaaaaa");
  const same = stampHomeUpdated(before, { hash: "aaaaaaaaaaaa", date: "2026-12-05" });
  assert.equal(same.changed, false);
  assert.equal(same.html, before);

  const next = stampHomeUpdated(before, { hash: "bbbbbbbbbbbb", date: "2026-12-05" });
  assert.equal(next.changed, true);
  assert.equal(next.html, page("2026-12-05", "bbbbbbbbbbbb"));
});

test("標記被改掉就報錯，不會默默不更新", () => {
  assert.throws(() => stampHomeUpdated("<p>沒有標記</p>", { hash: "abc", date: "2026-12-05" }), /programsUpdated/);
  const noLd = `<time id="programsUpdated" datetime="2026-12-01" data-list-hash="">2026-12-01</time>`;
  assert.throws(() => stampHomeUpdated(noLd, { hash: "abc", date: "2026-12-05" }), /dateModified/);
  assert.throws(() => stampHomeUpdated(page("2026-12-01", ""), { hash: "<x>", date: "2026-12-05" }), /指紋/);
});

test("台灣日期：UTC 晚上已經是台灣隔天", () => {
  assert.equal(taipeiToday(new Date("2026-12-02T17:00:00Z")), "2026-12-03");
  assert.equal(taipeiToday(new Date("2026-12-02T15:59:00Z")), "2026-12-02");
});

test("首頁的標記、常見問題和結構化資料對得上", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  // 標記在：自動更新找得到
  assert.doesNotThrow(() => stampHomeUpdated(html, { hash: "0", date: "2026-12-05" }));
  // 結構化資料是合法 JSON，畫面上的日期和 dateModified 一致
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
  const nodes = ld["@graph"];
  const shown = /<time id="programsUpdated" datetime="([\d-]+)"/.exec(html)[1];
  assert.equal(nodes.find((n) => n["@type"] === "WebPage").dateModified, shown);
  // 畫面上的每一題都在 FAQPage 裡，答案文字一樣（拿掉連結文字後）
  const faq = nodes.find((n) => n["@type"] === "FAQPage").mainEntity;
  const cards = [...html.matchAll(/<h3 class="q">(.*?)<\/h3>\s*<div class="a">(.*?)<\/div>/g)];
  assert.equal(cards.length, faq.length);
  cards.forEach(([, question, answerHtml], i) => {
    const answer = answerHtml.replace(/<a [^>]*>[^<]*<\/a>$/, "").replace(/<[^>]+>/g, "").trim();
    assert.equal(faq[i].name, question);
    assert.equal(faq[i].acceptedAnswer.text, answer);
  });
});

const shell = [
  '<b id="statCount">–</b><b id="statPaid">–</b>',
  '<div class="sub" id="resultCount">載入中…</div>',
  '<div class="grid" id="grid"><!-- programs:start --><!-- programs:end --></div>',
].join("\n");
const programs = [
  { id: "a", title: "已截止的", brand: "甲", summary: "s", paid: true, category: "科技", location: "台北", deadline: "2026-11-30" },
  { id: "b", title: "開放中 <b>&", brand: "乙\"牌", summary: "$& 不會被當成替換符號", paid: false, deadline: "2026-12-31" },
  { id: "c", title: "長期", brand: "丙", summary: "s", paid: true, deadline: null },
  { id: "d", title: "手動關掉", brand: "丁", summary: "s", paid: false, recruiting: false, deadline: null },
];
const opts = { today: "2026-12-03", slugOf: (p) => (p.id === "c" ? null : `slug-${p.id}`) };

test("計畫卡片：開放中排前面、內容有跳脫、連到計畫頁", () => {
  const html = staticProgramCards(programs, opts);
  const order = [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
  assert.deepEqual(order, ["開放中 &lt;b&gt;&amp;", "長期", "已截止的", "手動關掉"]);
  assert.ok(html.includes('<a class="card" href="/p/slug-b/">'));
  assert.ok(html.includes('<a class="card" href="/?p=c">'), "沒有計畫頁的改連 /?p=");
  assert.ok(html.includes("乙&quot;牌"));
  assert.ok(html.includes("2026-12-31 截止"));
  assert.ok(html.includes("長期招募"));
  assert.ok(html.includes('<span class="deadline">已截止</span>'));
  assert.ok(html.includes('<span class="deadline closed">招募時間見官方</span>'));
  assert.ok(!/剩 \d+ 天/.test(html), "不放每天會變的倒數");
});

test("寫進首頁：卡片、計畫數、有薪數都換掉，再跑一次不會變", () => {
  const first = fillHomePrograms(shell, programs, opts);
  assert.equal(first.changed, true);
  assert.ok(first.html.includes('<b id="statCount">4</b><b id="statPaid">2</b>'));
  assert.ok(first.html.includes('<div class="sub" id="resultCount">共 4 個計畫</div>'));
  assert.ok(first.html.includes("$&amp; 不會被當成替換符號"));
  assert.equal((first.html.match(/<a class="card"/g) || []).length, 4);
  const again = fillHomePrograms(first.html, programs, opts);
  assert.equal(again.changed, false);
  const fewer = fillHomePrograms(first.html, programs.slice(0, 1), opts);
  assert.equal((fewer.html.match(/<a class="card"/g) || []).length, 1);
  assert.throws(() => fillHomePrograms("<p>沒有標記</p>", programs, opts), /programs:start/);
});

test("首頁先寫好的產業選項跟 data.js 的 CATEGORIES 一致", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const dataJs = await readFile(new URL("../data.js", import.meta.url), "utf8");
  const categories = JSON.parse(`[${/window\.CATEGORIES = \[([\s\S]*?)\];/.exec(dataJs)[1].replace(/,\s*$/, "")}]`);
  const select = /<select id="catSelect">([\s\S]*?)<\/select>/.exec(html)[1];
  const options = [...select.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)];
  assert.deepEqual(options.map((m) => m[1]), categories);
  options.forEach(([, value, label]) => assert.equal(label, value === "全部" ? "全部產業" : value));
});

test("首頁有計畫卡片區的標記", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotThrow(() => fillHomePrograms(html, programs, opts));
});

test("最新大使心得：最多 3 篇，沒有心得時整塊不出現，再跑一次不會變", async () => {
  const shellHtml = "<main><!-- stories:start --><!-- stories:end --></main>";
  const story = (n) => ({ href: `/blog/s${n}/`, title: `心得 ${n} <b>`, description: "摘要 & 更多", author: `作者${n}`, school: n === 1 ? "某某大學" : "", avatarUrl: n === 1 ? "https://x.example/a.jpg" : "", avatarEmoji: "🦊" });
  const filled = fillHomeStories(shellHtml, [1, 2, 3, 4].map(story));
  assert.equal(filled.changed, true);
  assert.equal((filled.html.match(/class="home-story"/g) || []).length, 3);
  assert.ok(filled.html.includes('href="/blog/s1/"'));
  assert.ok(filled.html.includes("心得 1 &lt;b&gt;"));
  assert.ok(filled.html.includes('<img src="https://x.example/a.jpg" alt="" loading="lazy" />'));
  assert.ok(filled.html.includes("🦊"));
  assert.ok(filled.html.includes('href="/blog/stories/"'));
  assert.equal(fillHomeStories(filled.html, [1, 2, 3, 4].map(story)).changed, false);
  // 心得都下架了：區塊拿掉，回到只有標記
  assert.equal(fillHomeStories(filled.html, []).html, shellHtml);
  assert.throws(() => fillHomeStories("<p>沒有標記</p>", []), /stories:start/);
  // 真的首頁有標記
  const home = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotThrow(() => fillHomeStories(home, []));
});
