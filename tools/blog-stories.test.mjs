// 執行：node --test tools/blog-stories.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  STORY_QUESTIONS, fetchAuthorsByUser, fetchLiveStories, fetchProgramSlugs,
  storageBaseOf, storyToPost, submittedStoryPosts,
} from "./blog-stories.mjs";
import { blogManifest } from "./blog-lib.mjs";

const USER = "c2fbb7f2-9585-4c17-b8d6-d05c79fca599";
const OTHER_USER = "11111111-2222-3333-4444-555555555555";
const BASE = storageBaseOf("https://example.supabase.co");
const long = (text) => text.repeat(12);

function row(overrides = {}) {
  return {
    id: "aaaaaaaa-0000-0000-0000-000000000001",
    user_id: USER,
    slug: "story-aaaaaaaa",
    title: "當了一年校園大使，我學到的三件事",
    author_name: "小安",
    program_id: "itri-2026",
    program_name: "工研院 第四屆校園大使",
    answers: {
      why: long("想找一個能實際做專案的機會。"),
      tasks: `${long("每個月辦一場校園說明會。")}\n\n第二段\n同一段的下一行`,
      gains: long("學會怎麼跟廠商窗口溝通。"),
      advice: long("先想清楚自己每週能花多少時間。"),
    },
    images: { tasks: { path: `${USER}/1733200000000-ab12cd.jpg`, caption: "說明會當天" } },
    published_at: "2026-12-03T17:30:00Z",
    created_at: "2026-12-01T02:00:00Z",
    ...overrides,
  };
}

const jsonResponse = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test("題目跟前台 data.js 的 STORY_QUESTIONS 一致", async () => {
  const dataJs = await readFile(new URL("../data.js", import.meta.url), "utf8");
  const frontend = JSON.parse(`[${/window\.STORY_QUESTIONS = \[([\s\S]*?)\];/.exec(dataJs)[1]}]`);
  assert.deepEqual(frontend.map(({ key, heading }) => ({ key, heading })), STORY_QUESTIONS);
});

test("前台的字數規則跟資料庫 save_my_story 檢查的一致", async () => {
  const dataJs = await readFile(new URL("../data.js", import.meta.url), "utf8");
  const rules = JSON.parse(/window\.STORY_RULES = (\{[^}]*\});/.exec(dataJs)[1].replace(/(\w+):/g, '"$1":'));
  const sql = await readFile(new URL("../supabase/schema_v19_stories.sql", import.meta.url), "utf8");
  assert.ok(sql.includes(`char_length(t) < ${rules.titleMin} or char_length(t) > ${rules.titleMax}`));
  assert.ok(sql.includes(`char_length(an) < 1 or char_length(an) > ${rules.authorMax}`));
  assert.ok(sql.includes(`char_length(pn) < ${rules.programMin} or char_length(pn) > ${rules.programMax}`));
  assert.ok(sql.includes(`char_length(v) < ${rules.answerMin}`));
  assert.ok(sql.includes(`char_length(v) > ${rules.answerMax}`));
  // 四題不限字數：只要求每題都要寫，沒有「合計至少幾個字」這條了（2026-12-05 拿掉）
  assert.equal(rules.answerMin, 1);
  assert.equal(rules.totalMin, undefined);
  assert.ok(!/total\s*</.test(sql), "資料庫不該再檢查四題合計字數");
  assert.ok(sql.includes(`, '')), ${rules.captionMax})`));
  // 四個題目的 key 在資料庫函式裡也是同一組
  assert.ok(sql.includes(`array[${STORY_QUESTIONS.map((q) => `'${q.key}'`).join(", ")}]`));
});

test("v20（只更新投稿函式的那份 SQL）跟 v19 裡的 save_my_story 一模一樣", async () => {
  // 已經在跑的站只跑 v20，全新安裝跑 v19。兩邊的函式要是同一份，不然新舊站的規則會不一樣
  const fn = (text) => /^create or replace function save_my_story\(form jsonb\)\n[\s\S]*?^\$fn\$ language plpgsql security definer set search_path = public;\n/m.exec(text)?.[0];
  const v19 = fn(await readFile(new URL("../supabase/schema_v19_stories.sql", import.meta.url), "utf8"));
  const v20text = await readFile(new URL("../supabase/schema_v20_story_no_word_limit.sql", import.meta.url), "utf8");
  assert.ok(v19, "v19 裡找不到 save_my_story");
  assert.equal(fn(v20text), v19);
  // v20 只能有這一個函式：不建表、不動權限、不刪東西
  const rest = v20text.replace(v19, "").split("\n").filter((line) => line.trim() && !line.startsWith("--"));
  assert.deepEqual(rest, []);
});

test("投稿轉成文章：小標題、分段、照片、日期、作者和計畫", () => {
  const authorsByUser = new Map([[USER, { id: "profile-1", school: "國立臺南大學 大三" }]]);
  const post = storyToPost(row(), { storageBase: BASE, programSlugs: new Map([["itri-2026", "itri-2026"]]), authorsByUser });
  assert.equal(post.slug, "story-aaaaaaaa");
  assert.equal(post.category, "story");
  assert.equal(post.author, "小安");
  assert.equal(post.authorProfile, "profile-1");
  assert.equal(post.program, "itri-2026");
  assert.equal(post.programName, "工研院 第四屆校園大使");
  assert.equal(post.draft, false);
  // 台灣時間：UTC 12/03 17:30 是台灣 12/04
  assert.equal(post.publishedAt, "2026-12-04");
  assert.equal(post.updatedAt, "2026-12-04");
  assert.ok(post.description.startsWith("工研院 第四屆校園大使的大使心得。想找一個能實際做專案的機會。"));
  assert.ok(Array.from(post.description).length <= 110);
  for (const question of STORY_QUESTIONS) assert.ok(post.bodyHtml.includes(`<h2>${question.heading}</h2>`));
  assert.ok(post.bodyHtml.includes("<p>第二段<br />同一段的下一行</p>"));
  const imageUrl = `${BASE}/${USER}/1733200000000-ab12cd.jpg`;
  assert.ok(post.bodyHtml.includes(`<figure class="blog-figure"><img src="${imageUrl}" alt="說明會當天" loading="lazy" decoding="async" /><figcaption>說明會當天</figcaption></figure>`));
  assert.equal(post.image, imageUrl);
});

test("學生打的字一律當純文字：HTML 和 Markdown 語法都不會生效", () => {
  const answers = { ...row().answers, why: `<script>alert(1)</script> [點我](https://evil.example) ![x](https://evil.example/a.png) ${long("湊字數用的內容。")}` };
  const post = storyToPost(row({ title: `標題<b>粗體</b>"引號"`, answers }), { storageBase: BASE });
  assert.ok(!post.bodyHtml.includes("<script>"));
  assert.ok(post.bodyHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!/<a\s/.test(post.bodyHtml));
  assert.ok(post.bodyHtml.includes("[點我](https://evil.example)"));
  assert.ok(!post.bodyHtml.includes('src="https://evil.example'));
  assert.equal(post.title, `標題<b>粗體</b>"引號"`); // 標題留原文，由 build-blog 輸出時跳脫
});

test("照片只收作者自己資料夾底下的 .jpg，其他一律當成沒有照片", () => {
  const cases = [
    `${OTHER_USER}/a.jpg`,                 // 別人的資料夾
    `${USER}/../${OTHER_USER}/a.jpg`,      // 想往上跳
    `${USER}/sub/a.jpg`,                   // 多一層
    `${USER}/a.png`,                       // 不是 jpg
    `${USER}/a.jpg?x=1`,                   // 夾參數
    "https://evil.example/a.jpg",          // 完整網址
    `${USER}/a".jpg`,                      // 想跳出屬性
  ];
  for (const path of cases) {
    const post = storyToPost(row({ images: { why: { path, caption: "x" } } }), { storageBase: BASE });
    assert.ok(!post.bodyHtml.includes("<img"), `不該收這個路徑：${path}`);
    assert.equal(post.image, "");
  }
  const noImages = storyToPost(row({ images: null }), { storageBase: BASE });
  assert.ok(!noImages.bodyHtml.includes("<img"));
});

test("沒有名片、計畫不在站上：只顯示名字和計畫名稱", () => {
  const post = storyToPost(row({ program_id: null }), { storageBase: BASE });
  assert.equal(post.authorProfile, "");
  assert.equal(post.program, "");
  assert.equal(post.programName, "工研院 第四屆校園大使");
});

test("資料有問題的投稿會丟錯", () => {
  const ctx = { storageBase: BASE };
  assert.throws(() => storyToPost(row({ slug: null }), ctx), /網址代稱不合法/);
  assert.throws(() => storyToPost(row({ slug: "Bad_Slug" }), ctx), /網址代稱不合法/);
  assert.throws(() => storyToPost(row({ slug: "stories" }), ctx), /分類頁撞名/);
  assert.throws(() => storyToPost(row({ title: "  " }), ctx), /沒有標題/);
  assert.throws(() => storyToPost(row({ author_name: "" }), ctx), /沒有作者名字/);
  assert.throws(() => storyToPost(row({ answers: { ...row().answers, gains: " " } }), ctx), /最大的收穫是什麼？」沒有內容/);
  assert.throws(() => storyToPost(row({ published_at: "亂寫", created_at: null }), ctx), /上架時間讀不出來/);
});

test("一篇有問題只跳過那一篇；跟 Markdown 文章或別篇投稿撞名的也跳過", () => {
  const rows = [
    row(),
    row({ id: "bad-slug", slug: "" }),
    row({ id: "dup-of-first", slug: "story-aaaaaaaa" }),
    row({ id: "dup-of-markdown", slug: "campus-ambassador-salary" }),
    row({ id: "ok-2", slug: "story-bbbbbbbb" }),
  ];
  const { posts, skipped } = submittedStoryPosts(rows, { storageBase: BASE }, new Set(["campus-ambassador-salary"]));
  assert.deepEqual(posts.map((post) => post.slug), ["story-aaaaaaaa", "story-bbbbbbbb"]);
  assert.deepEqual(skipped.map((item) => item.id), ["bad-slug", "dup-of-first", "dup-of-markdown"]);
  assert.ok(skipped[2].reason.includes("已經有別篇文章在用"));
});

test("讀投稿：資料表還沒建當成沒有投稿，其他錯誤要丟出去", async () => {
  const calls = [];
  const ok = await fetchLiveStories({ url: "https://x.supabase.co", key: "k" }, async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(200, [row()]);
  });
  assert.equal(ok.tableMissing, false);
  assert.equal(ok.rows.length, 1);
  assert.ok(calls[0].url.startsWith("https://x.supabase.co/rest/v1/stories?status=eq.live&select="));
  assert.ok(calls[0].url.endsWith("&order=published_at.desc"));
  assert.equal(calls[0].init.headers.apikey, "k");

  const missing = await fetchLiveStories({ url: "https://x.supabase.co", key: "k" },
    async () => jsonResponse(404, { code: "PGRST205", message: "Could not find the table 'public.stories' in the schema cache" }));
  assert.deepEqual(missing, { rows: [], tableMissing: true });

  // 別種 404（網址設錯、回的不是 Supabase 的錯誤格式）不能當成沒有投稿，不然已上架的心得頁會被當殘頁清掉
  const cfg = { url: "https://x.supabase.co", key: "k" };
  await assert.rejects(fetchLiveStories(cfg, async () => jsonResponse(404, { message: "Not Found" })), /Supabase 回 404/);
  await assert.rejects(fetchLiveStories(cfg, async () => jsonResponse(404, { code: "PGRST116" })), /Supabase 回 404/);
  await assert.rejects(fetchLiveStories(cfg, async () => ({ status: 404, ok: false, json: async () => { throw new Error("不是 JSON"); } })), /Supabase 回 404/);

  await assert.rejects(fetchLiveStories({ url: "https://x.supabase.co", key: "k" }, async () => jsonResponse(500, {})), /Supabase 回 500/);
  await assert.rejects(fetchLiveStories({ url: "https://x.supabase.co", key: "k" }, async () => jsonResponse(200, { oops: true })), /不是陣列/);
});

test("讀計畫代稱和作者名片", async () => {
  const slugs = await fetchProgramSlugs({ url: "https://x.supabase.co", key: "k" }, async () => jsonResponse(200, [
    { id: "itri-2026", slug: null },
    { id: "48d0439c-9a5f-412e-8ce8-02b362752203", slug: "Advantech-2026" },
    { id: "有中文的編號", slug: null },
  ]));
  assert.deepEqual([...slugs], [["itri-2026", "itri-2026"], ["48d0439c-9a5f-412e-8ce8-02b362752203", "advantech-2026"]]);
  await assert.rejects(fetchProgramSlugs({ url: "https://x.supabase.co", key: "k" }, async () => jsonResponse(503, {})), /讀計畫清單失敗/);

  const urls = [];
  const authors = await fetchAuthorsByUser([USER, USER, "不是 uuid", "x) or (1=1"], { url: "https://x.supabase.co", key: "k" }, async (url) => {
    urls.push(url);
    return jsonResponse(200, [{ id: "profile-1", user_id: USER, nickname: "小安", school: "國立臺南大學", grade: "大三", ig_url: "@an.an", contact_open: true }]);
  });
  // 只把像 uuid 的編號放進網址，而且不重複
  assert.ok(urls[0].includes(`user_id=in.(${USER})&`));
  assert.equal(authors.get(USER).id, "profile-1");
  assert.equal(authors.get(USER).school, "國立臺南大學 大三");
  assert.equal(authors.get(USER).ig.handle, "an.an");
  // 沒有任何合法編號就不連線
  assert.equal((await fetchAuthorsByUser(["x"], { url: "u", key: "k" }, async () => { throw new Error("不該連線"); })).size, 0);
});

test("文章清單會標出哪些是投稿產出來的（後台審核時用來判斷代稱有沒有被站方文章用掉）", () => {
  const submitted = storyToPost(row(), { storageBase: BASE });
  const markdown = { slug: "campus-guide", draft: false, updatedAt: "2026-12-01", category: "guide", title: "站方寫的攻略" };
  const manifest = blogManifest([submitted, markdown]);
  assert.equal(manifest[0].submitted, true);
  assert.equal("submitted" in manifest[1], false);
});
