// 大使明信片的檢查：node --test tools/postcard.test.mjs
// 畫圖本身要在瀏覽器裡看，這裡只測不用畫布的部分：
// 名片上的大使經歷怎麼整理成「品牌＋屆數」、哪些瀏覽器要改成長按儲存、頁面有沒有把東西接好。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const ROOT = new URL("../", import.meta.url);
const src = await readFile(new URL("postcard.js", ROOT), "utf8");
const win = {};
new Function("window", "document", src)(win, {}); // postcard.js 是給瀏覽器用的，這裡給它假的 window
const P = win.Postcard;

test("名片上的大使經歷會整理成乾淨的品牌名和屆數", () => {
  const cases = [
    [{ programName: "泡泡瑪特" }, { brand: "泡泡瑪特", cohort: "" }],
    // 卡片上本來就會寫「校園大使」，名稱結尾的就拿掉，不然會變成「nuva校園大使 校園大使」
    [{ programName: "nuva校園大使", cohort: "第一屆" }, { brand: "nuva", cohort: "第一屆" }],
    [{ programName: "Dcard X ASUS 校園大使" }, { brand: "Dcard X ASUS", cohort: "" }],
    [{ programName: "INTEGRATE x GirlStyle 校園星大使", cohort: "15屆" }, { brand: "INTEGRATE x GirlStyle", cohort: "15屆" }],
    // 屆數寫在名稱裡的，拆出來
    [{ programName: "MOOD第一屆校園大使" }, { brand: "MOOD", cohort: "第一屆" }],
    // 有人把「計畫／屆數／年份」整串打在名稱裡
    [{ programName: "競技啦啦隊校園推廣與活動參與／大學四年／2023–2026" }, { brand: "競技啦啦隊校園推廣與活動參與", cohort: "" }],
    [{ programName: "工研院 2026" }, { brand: "工研院", cohort: "" }],
    // 「品牌大使」不是「校園大使」，不要動它
    [{ programName: "Dcard 品牌大使", cohort: "114學年度" }, { brand: "Dcard 品牌大使", cohort: "114學年度" }],
  ];
  for (const [input, expected] of cases) assert.deepEqual(P.cleanExperience(input), expected, input.programName);
});

test("沒有品牌名的經歷不會變成選項", () => {
  assert.equal(P.cleanExperience({ programName: "/第30屆/2026~2027 / 第30屆 / 2026~2027" }), null);
  assert.equal(P.cleanExperience({ programName: "" }), null);
  assert.equal(P.cleanExperience({}), null);
  assert.equal(P.cleanExperience(null), null);
});

test("LINE／IG／FB 的內建瀏覽器要改成長按儲存，一般瀏覽器不用", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
  assert.equal(P.isInAppBrowser(iphone + " Safari/604.1 Line/14.9.0"), true);
  assert.equal(P.isInAppBrowser(iphone + " Instagram 330.0.0.29.100"), true);
  assert.equal(P.isInAppBrowser(iphone + " [FBAN/FBIOS;FBAV/460.0.0]"), true);
  assert.equal(P.isInAppBrowser(iphone + " Version/17.5 Safari/604.1"), false);
  assert.equal(P.isInAppBrowser("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"), false);
  assert.equal(P.isInAppBrowser(""), false);
});

test("五種卡片都有文案，配色不重複，同一個品牌固定同一組顏色", () => {
  for (const type of ["join", "grad", "review", "event", "scout"]) {
    const T = P.TYPES[type];
    assert.ok(T && T.hi && T.pre && T.to && T.placeholder, `${type} 少了文案`);
    assert.equal(typeof T.post("第 4 屆"), "string");
  }
  assert.match(P.TYPES.join.post("第 4 屆"), /^第 4 屆 校園大使$/);
  assert.equal(P.TYPES.join.post(""), "校園大使");
  assert.equal(new Set(P.PALETTES.map((p) => p.key)).size, P.PALETTES.length);
  for (const p of P.PALETTES) for (const k of ["bg", "shape", "shape2", "back", "marker", "stamp"]) assert.match(p[k], /^#[0-9A-F]{6}$/i, `${p.key}.${k}`);
  assert.equal(P.paletteFor("工研院"), P.paletteFor(" 工研院 "));
  assert.equal(P.paletteFor("Foodpanda"), P.paletteFor("foodpanda"));
});

test("會先把這張卡要畫的字都載進來（中文字體是切成很多小檔的）", () => {
  const jobs = P.fontJobs({ type: "join", brand: "工研院", cohort: "第 4 屆", name: "小安", school: "政治大學" });
  const textOf = (family) => jobs.filter(([face]) => face.includes(family)).map(([, text]) => text).join("");
  assert.ok(textOf("Noto Serif TC").includes("工研院"), "品牌名要用襯線體");
  for (const s of ["小安", "政治大學", "第 4 屆", "也想當校園大使的你"]) assert.ok(textOf("LXGW WenKai TC").includes(s), `手寫體少了「${s}」`);
});

test("明信片頁有把產圖程式、字體和需要的欄位接好", async () => {
  const html = await readFile(new URL("share.html", ROOT), "utf8");
  const at = (file) => html.indexOf(`<script src="${file}`);
  assert.ok(at("postcard.js") > 0 && at("postcard.js") < at("share.js"), "postcard.js 要在 share.js 之前載入");
  for (const family of ["Noto+Serif+TC", "LXGW+WenKai+TC", "Instrument+Serif", "DM+Mono", "Bricolage+Grotesque", "Noto+Sans+TC"]) assert.ok(html.includes(family), `少了字體 ${family}`);
  const js = await readFile(new URL("share.js", ROOT), "utf8");
  const ids = [...js.matchAll(/\$\("([A-Za-z]+)"\)/g)].map((m) => m[1]);
  for (const id of new Set(ids)) assert.ok(html.includes(`id="${id}"`), `share.js 用到 #${id}，但頁面上沒有`);
  // 舊版 iPhone 的瀏覽器看不懂「往回看」的寫法，整支程式會壞掉
  assert.ok(!/\(\?<[=!]/.test(js) && !/\(\?<[=!]/.test(src), "不要用 lookbehind");
});
