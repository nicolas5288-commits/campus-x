// 學生投稿的大使心得（Supabase 的 stories 表）→ 跟 Markdown 文章同一種形狀的文章物件。
//
// 流程：學生在 story.html 回答四個引導題、每題可放一張照片 → 後台審核通過（status＝live、填好網址代稱）
//       → build-blog.mjs 每次產頁時來這裡讀上架中的投稿，跟 content/blog/*.md 合在一起產靜態頁。
//
// 跟 Markdown 文章最大的不同：內文不走 Markdown。
//   學生打的字一律當純文字跳脫後輸出，只有我們自己加的小標題（四個題目）和圖片標籤是 HTML。
//   所以投稿裡就算寫了連結語法、HTML 標籤，也只會原樣顯示成文字，不會變成真的連結或標籤。
// 圖片也一樣保守：資料庫存的是路徑不是網址，這裡只收「作者自己資料夾底下的 .jpg」，
//   再接上我們自己的圖片空間網址，文章頁不可能出現別的網站的圖。
//
// 一篇投稿資料有問題（代稱不合法、跟別篇撞名、有題目沒寫）只會跳過那一篇並印警告，
// 不會讓其他文章產不出來：投稿是外部來的資料，不能讓它卡住整個部落格。

import { CATEGORIES, escapeHtml } from "./blog-lib.mjs";
import { authorFromProfile } from "./blog-authors.mjs";

/**
 * 四個引導題。key 是資料庫 answers／images 裡的欄位名，heading 是文章頁上的小標題。
 * 前台 data.js 的 window.STORY_QUESTIONS 有一份一樣的（表單和後台用），
 * 兩邊要一起改，blog-stories.test.mjs 會擋。
 */
export const STORY_QUESTIONS = [
  { key: "why", heading: "為什麼想報名這個計畫？" },
  { key: "tasks", heading: "實際做了哪些事？" },
  { key: "gains", heading: "最大的收穫是什麼？" },
  { key: "advice", heading: "想提醒學弟妹什麼？" },
];

export const STORY_BUCKET = "story-images";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const IMAGE_FILE = /^[A-Za-z0-9._-]+\.jpg$/;
const RESERVED_SLUGS = new Set(Object.values(CATEGORIES).map((c) => c.path));

const authHeaders = (key) => ({ apikey: key, Authorization: `Bearer ${key}` });

/** 圖片空間的公開網址開頭（後面接資料庫裡存的路徑）。 */
export const storageBaseOf = (supabaseUrl) => `${supabaseUrl}/storage/v1/object/public/${STORY_BUCKET}`;

/**
 * 讀上架中的投稿，新的在前。
 * 資料表還不存在（schema_v19_stories.sql 還沒跑，Supabase 回 404 而且錯誤代碼是 PGRST205）時回 tableMissing，當成沒有投稿；
 * 其他錯誤（連不上、權限壞了、別種 404）直接丟出去：寧可這次不更新文章頁，也不要把已上架的心得當成不見而刪頁。
 */
export async function fetchLiveStories({ url, key }, fetchImpl = fetch) {
  const endpoint = `${url}/rest/v1/stories?status=eq.live` +
    "&select=id,user_id,slug,title,author_name,program_id,program_name,answers,images,published_at,created_at" +
    "&order=published_at.desc";
  const res = await fetchImpl(endpoint, { headers: authHeaders(key) });
  if (res.status === 404) {
    // 404 不一定是「表還沒建」：網址設錯、服務異常也可能回 404。
    // 只有 Supabase 明講「找不到這張表」（PGRST205／42P01）才當成沒有投稿，其他一律當錯誤。
    const body = await res.json().catch(() => null);
    if (body && (body.code === "PGRST205" || body.code === "42P01")) return { rows: [], tableMissing: true };
    throw new Error("讀投稿心得失敗，Supabase 回 404（不是「資料表還沒建」，請檢查連線設定）");
  }
  if (!res.ok) throw new Error(`讀投稿心得失敗，Supabase 回 ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("讀投稿心得失敗，Supabase 回傳格式不是陣列");
  return { rows, tableMissing: false };
}

/** 計畫頁的代稱：跟 build-program-pages.mjs 的 safeSlug 同一套規則（有自訂代稱用代稱，沒有就用編號）。 */
function programSlugOf(program) {
  const raw = String(program.slug || program.id || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]*$/.test(raw) ? raw : null;
}

/** 上架中計畫的「編號 → 計畫頁代稱」。只有上架中的計畫有計畫頁，所以只讀 live。 */
export async function fetchProgramSlugs({ url, key }, fetchImpl = fetch) {
  const res = await fetchImpl(`${url}/rest/v1/programs?status=eq.live&select=id,slug`, { headers: authHeaders(key) });
  if (!res.ok) throw new Error(`讀計畫清單失敗，Supabase 回 ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("讀計畫清單失敗，Supabase 回傳格式不是陣列");
  const map = new Map();
  for (const row of rows) {
    const slug = programSlugOf(row);
    if (slug) map.set(row.id, slug);
  }
  return map;
}

/**
 * 投稿作者的大使名片，用作者的 user id 找。回 Map(user_id → 作者資料)。
 * 沒有名片或名片沒上架的作者不會出現在 Map 裡，文章底下就只顯示名字。
 */
export async function fetchAuthorsByUser(userIds, { url, key }, fetchImpl = fetch) {
  const wanted = [...new Set(userIds)].filter((id) => UUID.test(String(id)));
  if (wanted.length === 0) return new Map();
  const endpoint = `${url}/rest/v1/profiles?status=eq.live&user_id=in.(${wanted.join(",")})` +
    "&select=id,user_id,nickname,school,grade,headline,avatar,avatar_url,ig_url,contact_open";
  const res = await fetchImpl(endpoint, { headers: authHeaders(key) });
  if (!res.ok) throw new Error(`讀大使名片失敗，Supabase 回 ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("讀大使名片失敗，Supabase 回傳格式不是陣列");
  return new Map(rows.map((row) => [row.user_id, authorFromProfile(row)]));
}

/** 台灣時間的日期（YYYY-MM-DD）。上架時間存的是 UTC，半夜上架的不能差一天。 */
function taipeiDate(value) {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return null;
  return time.toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
}

const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

function excerpt(text, max) {
  const flat = oneLine(text);
  const chars = Array.from(flat);
  return chars.length <= max ? flat : chars.slice(0, max - 1).join("") + "…";
}

/** 這題的照片：路徑要在作者自己的資料夾底下、檔名單純、副檔名 .jpg，不然當成沒有照片。 */
function sectionImage(row, key, storageBase) {
  const image = row.images?.[key];
  const path = typeof image?.path === "string" ? image.path : "";
  const [folder, file, ...rest] = path.split("/");
  if (rest.length || folder !== row.user_id || !UUID.test(folder) || !IMAGE_FILE.test(file ?? "")) return null;
  return { url: `${storageBase}/${folder}/${file}`, caption: excerpt(image.caption, 60) };
}

/** 內文 HTML：四個小標題，底下是純文字段落（空一行分段、單一換行變 <br>），有照片的放在那一題後面。 */
function renderStoryBody(sections, title) {
  return sections.map((section) => {
    const paragraphs = section.text.split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean)
      .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br />")}</p>`);
    const figure = section.image
      ? `<figure class="blog-figure"><img src="${escapeHtml(section.image.url)}" alt="${escapeHtml(section.image.caption || `${title}的照片`)}" loading="lazy" decoding="async" />` +
        `${section.image.caption ? `<figcaption>${escapeHtml(section.image.caption)}</figcaption>` : ""}</figure>`
      : null;
    return [`<h2>${escapeHtml(section.heading)}</h2>`, ...paragraphs, ...(figure ? [figure] : [])].join("\n");
  }).join("\n");
}

/**
 * 一列投稿 → 文章物件（欄位跟 blog-lib.mjs 的 parsePost 一樣，多了 bodyHtml、image、programName、fromSubmission）。
 * 資料有問題就丟錯，由 submittedStoryPosts 接住並跳過這一篇。
 * ctx：storageBase（圖片網址開頭）、programSlugs（計畫編號 → 計畫頁代稱）、authorsByUser（user id → 名片資料）
 */
export function storyToPost(row, { storageBase, programSlugs = new Map(), authorsByUser = new Map() }) {
  const slug = String(row.slug ?? "");
  if (!SLUG.test(slug)) throw new Error(`網址代稱不合法：${slug || "（空的）"}`);
  if (RESERVED_SLUGS.has(slug)) throw new Error(`網址代稱 ${slug} 跟分類頁撞名`);
  const title = oneLine(row.title);
  if (!title) throw new Error("沒有標題");
  const author = oneLine(row.author_name);
  if (!author) throw new Error("沒有作者名字");
  const date = taipeiDate(row.published_at ?? row.created_at);
  if (!date) throw new Error("上架時間讀不出來");

  const sections = STORY_QUESTIONS.map((question) => ({
    heading: question.heading,
    text: String(row.answers?.[question.key] ?? "").replace(/\r\n?/g, "\n").trim(),
    image: sectionImage(row, question.key, storageBase),
  }));
  const blank = sections.find((section) => !section.text);
  if (blank) throw new Error(`「${blank.heading}」沒有內容`);

  const programName = oneLine(row.program_name);
  const profile = authorsByUser.get(row.user_id) ?? null;
  return {
    slug,
    title,
    metaTitle: title,
    description: `${programName ? `${programName}的大使心得。` : ""}${excerpt(sections[0].text, 80)}`,
    draft: false,
    audience: "students",
    category: "story",
    author,
    authorProfile: profile?.id ?? "",
    program: programSlugs.get(row.program_id) ?? "",
    programName,
    publishedAt: date,
    updatedAt: date,
    keywords: [],
    // 純文字版內文：沒有地方會把它當 Markdown 渲染，留著是給字數統計這類用途
    body: sections.map((section) => `${section.heading}\n${section.text}`).join("\n\n"),
    bodyHtml: renderStoryBody(sections, title),
    image: sections.find((section) => section.image)?.image.url ?? "",
    faqs: [],
    fromSubmission: true,
  };
}

/**
 * 把一批投稿轉成文章物件。takenSlugs 是已經被 Markdown 文章用掉的代稱。
 * 回 { posts, skipped }；skipped 是 [{ id, reason }]，給 build-blog 印警告用。
 */
export function submittedStoryPosts(rows, ctx, takenSlugs = new Set()) {
  const taken = new Set(takenSlugs);
  const posts = [];
  const skipped = [];
  for (const row of rows) {
    try {
      const post = storyToPost(row, ctx);
      if (taken.has(post.slug)) throw new Error(`網址代稱 ${post.slug} 已經有別篇文章在用`);
      taken.add(post.slug);
      posts.push(post);
    } catch (err) {
      skipped.push({ id: row?.id ?? "（沒有編號）", reason: err.message });
    }
  }
  return { posts, skipped };
}
