// 首頁更新日期的測試：node --test tools/home.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { programsFingerprint, stampHomeUpdated, taipeiToday } from "./home-stamp.mjs";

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
    const answer = answerHtml.replace(/<a [^>]*>[^<]*<\/a>$/, "").replace(/<[^>]+>/g, "");
    assert.equal(faq[i].name, question);
    assert.equal(faq[i].acceptedAnswer.text, answer);
  });
});
