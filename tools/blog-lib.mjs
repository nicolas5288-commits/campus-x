// 部落格共用函式 — 讀文章、Markdown 轉 HTML、文章格式檢查。
// build-blog.mjs（產頁面）、build-program-pages.mjs（sitemap）、blog.test.mjs（測試）共用這一份。
//
// 文章放 content/blog/<slug>.md，檔名就是網址（/blog/<slug>/）。開頭的欄位：
//   title（必填，頁面大標）、meta_title（選填，搜尋結果標題）、description（必填）、
//   date（必填 YYYY-MM-DD）、updated（選填）、status（draft / published，沒寫算 published）、
//   keywords（逗號分隔，第一個是主關鍵字）
//   category（guide＝攻略，站方寫，預設；story＝大使心得，學生寫）
// 大使心得另外有：
//   author（必填，作者顯示名稱）
//   author_profile（選填，作者的大使名片 id；有填的話文章底下會帶出名片上的學校、頭貼和 IG）
//   program（選填，這篇寫的計畫代稱，也就是 /p/<代稱>/ 那一段；計畫頁會列出這篇心得）
// 圖片放 blog-img/<文章代稱>/，內文獨立一行寫 ![說明](/blog-img/<文章代稱>/檔名.jpg)。
//   放進來之前先壓縮（長邊 1600px、JPEG 品質 80），超過 500KB 會被格式檢查擋下：
//   sips -Z 1600 -s format jpeg -s formatOptions 80 原圖 --out blog-img/<文章代稱>/1.jpg
// 零相依：只支援文章會用到的 Markdown（H2/H3、段落、粗體、連結、清單、引言、表格、圖片）。

import { readdir, readFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BLOG_CONTENT_DIR = join(ROOT, "content", "blog");
export const FAQ_HEADING = "常見問題";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 文章分類。path 是分類頁的網址（/blog/<path>/），所以這兩個字不能拿來當文章檔名。 */
export const CATEGORIES = {
  guide: { label: "攻略", path: "guides" },
  story: { label: "大使心得", path: "stories" },
};
const RESERVED_SLUGS = new Set(Object.values(CATEGORIES).map((c) => c.path));

const IMAGE_PATTERN = /^\/blog-img\/[a-z0-9-]+\/[A-Za-z0-9._-]+\.(?:jpe?g|png|webp)$/;
const IMAGE_MAX_BYTES = 500 * 1024;

export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const unescapeHtml = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (whole, name) =>
  ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" }[name]));

// ---------- 讀文章 ----------
function requireField(fields, key, slug) {
  const value = fields.get(key)?.trim();
  if (!value) throw new Error(`文章 ${slug} 缺少欄位「${key}」`);
  return value;
}

function requireDate(value, key, slug) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error(`文章 ${slug} 的 ${key} 日期格式不對：${value}（要 YYYY-MM-DD）`);
  }
  return value;
}

/** 把答案裡的 Markdown 符號拿掉，結構化資料只放純文字。 */
function toPlainText(markdown) {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 「## 常見問題」底下每個 H3 是一題，下面的文字是答案。 */
export function extractFaqs(body) {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${FAQ_HEADING}`);
  if (start < 0) return [];

  const faqs = [];
  let question = null;
  let answer = [];
  const flush = () => {
    const text = toPlainText(answer.join("\n"));
    if (question && text) faqs.push({ question, answer: text });
    question = null;
    answer = [];
  };
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (line.startsWith("### ")) {
      flush();
      question = toPlainText(line.slice(4));
    } else if (question) {
      answer.push(line);
    }
  }
  flush();
  return faqs;
}

export function parsePost(slug, source) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, "\n"));
  if (!match) throw new Error(`文章 ${slug} 開頭沒有欄位區塊（--- 包起來的那段）`);

  const fields = new Map();
  for (const line of match[1].split("\n")) {
    const separator = line.indexOf(":");
    if (separator > 0) fields.set(line.slice(0, separator).trim(), line.slice(separator + 1));
  }

  const status = fields.get("status")?.trim() || "published";
  if (status !== "draft" && status !== "published") {
    throw new Error(`文章 ${slug} 的 status 只能是 draft 或 published，現在是：${status}`);
  }
  // 文章寫給誰看：students（預設）或 brands。決定文末的行動呼籲和列表上的標籤。
  const audience = fields.get("audience")?.trim() || "students";
  if (audience !== "students" && audience !== "brands") {
    throw new Error(`文章 ${slug} 的 audience 只能是 students 或 brands，現在是：${audience}`);
  }
  const category = fields.get("category")?.trim() || "guide";
  if (!Object.hasOwn(CATEGORIES, category)) {
    throw new Error(`文章 ${slug} 的 category 只能是 ${Object.keys(CATEGORIES).join(" 或 ")}，現在是：${category}`);
  }
  const author = fields.get("author")?.trim() || "";
  if (category === "story" && !author) throw new Error(`文章 ${slug} 是大使心得，要寫 author（作者顯示名稱）`);
  const authorProfile = fields.get("author_profile")?.trim().toLowerCase() || "";
  if (authorProfile && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(authorProfile)) {
    throw new Error(`文章 ${slug} 的 author_profile 要填大使名片的 id（一串 36 個字的代碼），現在是：${authorProfile}`);
  }
  const program = fields.get("program")?.trim() || "";
  if (program && !/^[a-z0-9][a-z0-9-]*$/.test(program)) {
    throw new Error(`文章 ${slug} 的 program 要填計畫頁網址的代稱（/p/<代稱>/ 那一段），現在是：${program}`);
  }
  const title = requireField(fields, "title", slug);
  const publishedAt = requireDate(requireField(fields, "date", slug), "date", slug);
  const updated = fields.get("updated")?.trim();
  const body = match[2].trim();
  return {
    slug,
    title,
    metaTitle: fields.get("meta_title")?.trim() || title,
    description: requireField(fields, "description", slug),
    draft: status === "draft",
    audience,
    category,
    author,
    authorProfile,
    program,
    publishedAt,
    updatedAt: updated ? requireDate(updated, "updated", slug) : publishedAt,
    keywords: (fields.get("keywords") ?? "").split(",").map((k) => k.trim()).filter(Boolean),
    body,
    faqs: extractFaqs(body),
  };
}

/** 全部文章（含草稿），新的在前。 */
export async function readAllPosts(dir = BLOG_CONTENT_DIR) {
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((file) => file.endsWith(".md"));
  const posts = await Promise.all(files.map(async (file) => {
    const slug = file.slice(0, -".md".length);
    if (!SLUG_PATTERN.test(slug)) throw new Error(`檔名 ${file} 不能當網址：只能用小寫英數和連字號`);
    if (RESERVED_SLUGS.has(slug)) throw new Error(`檔名 ${file} 跟分類頁的網址撞名（/blog/${slug}/），換一個檔名`);
    return parsePost(slug, await readFile(join(dir, file), "utf8"));
  }));
  return posts.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.slug.localeCompare(b.slug));
}

/** 正式站看得到的文章：草稿不算。 */
export async function readPublishedPosts(dir = BLOG_CONTENT_DIR) {
  return (await readAllPosts(dir)).filter((post) => !post.draft);
}

/**
 * 已產出文章的清單（build-blog 成功後寫成 blog/posts.json）。
 * sitemap 只認這份清單，不直接讀 Markdown：這樣 sitemap 列的一定是真的有頁面的文章。
 * 計畫頁也讀這份清單，找出寫這個計畫的大使心得（category＝story 而且有 program）。
 */
export function blogManifest(posts) {
  return posts.filter((post) => !post.draft).map((post) => ({
    slug: post.slug,
    updatedAt: post.updatedAt,
    category: post.category,
    title: post.title,
    ...(post.author ? { author: post.author } : {}),
    ...(post.program ? { program: post.program } : {}),
    // 學生投稿產出來的頁面。後台審核時靠這個分辨「代稱被站方文章用掉」和「這是它自己之前的頁面」
    ...(post.fromSubmission ? { submitted: true } : {}),
  }));
}

// ---------- Markdown → HTML ----------
function safeHref(raw) {
  const href = raw.trim();
  // 單一斜線開頭才是站內連結；「//網域」是外部連結的簡寫，不收。
  return /^(\/(?!\/)|#|https?:\/\/)/.test(href) ? href : null;
}

/** 行內語法：連結、粗體、行內程式碼。先跳脫 HTML，再套語法。 */
function renderInline(text, mapHref) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label, rawHref) => {
      // 這裡拿到的網址已經被上面跳脫過一次：先完整還原，檢查後再跳脫一次，才不會變成 &amp;quot;
      const href = safeHref(unescapeHtml(rawHref));
      if (!href) return label;
      const external = /^https?:\/\//.test(href);
      const finalHref = escapeHtml(external ? href : mapHref(href));
      return `<a href="${finalHref}"${external ? ' target="_blank" rel="noopener"' : ""}>${label}</a>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

/** 同一段分多行寫時接回一行：中文直接相連，兩邊都是英數或標點才補一個空白。 */
const joinLines = (parts) => parts.reduce((joined, part) =>
  joined + (/[A-Za-z0-9,.;:!?)]$/.test(joined) && /^[A-Za-z0-9(]/.test(part) ? " " : "") + part);

const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
const isTableRow = (line) => /^\|.*\|\s*$/.test(line);
const splitRow = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());

/**
 * @param {string} markdown
 * @param {{ mapHref?: (href: string) => string }} [options] mapHref 可改寫站內連結（草稿預覽用）
 */
export function renderMarkdown(markdown, { mapHref = (href) => href } = {}) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const inline = (text) => renderInline(text, mapHref);
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const heading = /^(#{2,3}) (.+)$/.exec(line);
    if (heading) {
      out.push(`<h${heading[1].length}>${inline(heading[2].trim())}</h${heading[1].length}>`);
      i += 1;
      continue;
    }

    // 圖片：獨立一行的 ![說明](/blog-img/<文章代稱>/檔名.jpg)。只收站內 blog-img 底下的圖，說明同時當圖說。
    const image = IMAGE_LINE.exec(line.trim());
    if (image && IMAGE_PATTERN.test(image[2])) {
      const alt = escapeHtml(image[1].trim());
      out.push(`<figure class="blog-figure"><img src="${escapeHtml(image[2])}" alt="${alt}" loading="lazy" decoding="async" />${alt ? `<figcaption>${alt}</figcaption>` : ""}</figure>`);
      i += 1;
      continue;
    }

    if (line.startsWith(">")) {
      const quoted = [];
      while (i < lines.length && lines[i].startsWith(">")) { quoted.push(lines[i].replace(/^> ?/, "")); i += 1; }
      out.push(`<blockquote>${renderMarkdown(quoted.join("\n"), { mapHref })}</blockquote>`);
      continue;
    }

    if (/^- /.test(line)) {
      const items = [];
      while (i < lines.length && /^- /.test(lines[i])) { items.push(lines[i].slice(2)); i += 1; }
      out.push(`<ul>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
      continue;
    }

    if (/^\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\. /.test(lines[i])) { items.push(lines[i].replace(/^\d+\. /, "")); i += 1; }
      out.push(`<ol>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ol>`);
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && isTableRow(lines[i])) { rows.push(splitRow(lines[i])); i += 1; }
      out.push(
        `<div class="blog-table"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join("")}</tr></thead>` +
        `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`,
      );
      continue;
    }

    // 前面都不符合的行一律當段落，而且一定先吃掉這一行：
    // 少了分隔線的表格列、沒有文字的「## 」不會被上面任何分支處理，不先前進就會卡在同一行跑不完。
    const paragraph = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i].trim() && !/^(#{2,3} |>|- |\d+\. |!\[)/.test(lines[i]) && !isTableRow(lines[i])) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    out.push(`<p>${inline(joinLines(paragraph))}</p>`);
  }
  return out.join("\n");
}

// ---------- 文章格式檢查 ----------
// 規則沿用 GodPack 部落格那套（開頭直接回答、5-9 節、問句標題、結論、常見問題、字數、站內連結）。
// 這些是寫作紀律，不是 Google 的排名公式；目的是讓每篇結構一致、搜尋和 AI 摘要都好抓重點。
const countCjk = (text) => (text.match(/[一-鿿]/g) ?? []).length;
const between = (value, min, max) => value >= min && value <= max;

/** 站內連結指到的檔案要真的存在；文章連結另外檢查。 */
function internalLinkProblem(link, post, allSlugs, publishedSlugs) {
  const path = link.split("#")[0];
  if (path === "/" || path === "/blog/") return null;
  const article = /^\/blog\/([^/]+)\/$/.exec(path);
  if (article) {
    // 分類頁（/blog/guides/、/blog/stories/）一定會產生，可以直接連
    if (RESERVED_SLUGS.has(article[1])) return null;
    if (!allSlugs.has(article[1])) return `連到不存在的文章 ${link}`;
    // 已發布的文章不能把讀者帶去正式站看不到的草稿
    if (!post.draft && !publishedSlugs.has(article[1])) return `已發布文章連到草稿 ${link}`;
    return null;
  }
  if (/^\/blog\//.test(path)) return `文章連結要寫成 /blog/<代稱>/（結尾要有斜線）：${link}`;
  if (!/^\/[a-z0-9-]+\.html$/.test(path) || !existsSync(join(ROOT, path))) return `站內連結指到不存在的頁面 ${link}`;
  return null;
}

/** 內文用到的圖片：路徑要對、檔案要在、不能太大（太大代表沒壓縮）。 */
function imageProblems(post) {
  const problems = [];
  for (const [, src] of post.body.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
    if (!IMAGE_PATTERN.test(src)) {
      problems.push(`圖片路徑要寫成 /blog-img/<文章代稱>/檔名.jpg（jpg、png、webp）：${src}`);
      continue;
    }
    const file = join(ROOT, src);
    if (!existsSync(file)) { problems.push(`找不到圖片 ${src}`); continue; }
    const size = statSync(file).size;
    if (size > IMAGE_MAX_BYTES) problems.push(`圖片 ${src} 有 ${Math.round(size / 1024)}KB，先壓縮到 500KB 以內`);
  }
  for (const line of post.body.split("\n")) {
    if (line.includes("![") && !IMAGE_LINE.test(line.trim())) problems.push(`圖片要自己獨立一行：${line.trim().slice(0, 30)}…`);
  }
  return problems;
}

/** 站內連結都要連得到（文章、頁面）。 */
function linkProblems(post, allPosts) {
  const allSlugs = new Set(allPosts.map((p) => p.slug));
  const publishedSlugs = new Set(allPosts.filter((p) => !p.draft).map((p) => p.slug));
  const links = new Set([...post.body.matchAll(/(?<!!)\[[^\]]*\]\((\/[^)\s]*)\)/g)].map((m) => m[1]));
  return [...links].map((link) => internalLinkProblem(link, post, allSlugs, publishedSlugs)).filter(Boolean);
}

/**
 * 大使心得的格式：學生自己寫的經驗，不套攻略那套 SEO 結構，只擋「太短、沒摘要、連結或圖片壞掉」。
 */
function checkStoryFormat(post, allPosts) {
  const problems = [];
  const fail = (ok, message) => { if (!ok) problems.push(message); };
  fail(between(post.title.length, 8, 40), `標題長度 ${post.title.length}（要 8-40 字）`);
  fail(between(post.description.length, 30, 110), `description 長度 ${post.description.length}（要 30-110 字）`);
  fail(!/^# /m.test(post.body), "內文不能有 H1（大標由頁面輸出）");
  fail(countCjk(post.body) >= 300, `內文 ${countCjk(post.body)} 個中文字（至少 300）`);
  return [...problems, ...linkProblems(post, allPosts), ...imageProblems(post)];
}

/** 回傳這篇文章不符合格式的地方（空陣列＝通過）。 */
export function checkPostFormat(post, allPosts) {
  if (post.category === "story") return checkStoryFormat(post, allPosts);
  const problems = [];
  const fail = (ok, message) => { if (!ok) problems.push(message); };

  fail(between(post.title.length, 15, 40), `標題長度 ${post.title.length}（要 15-40 字）`);
  fail(between(post.metaTitle.length, 15, 30), `meta_title 長度 ${post.metaTitle.length}（要 15-30 字）`);
  fail(between(post.description.length, 70, 110), `description 長度 ${post.description.length}（要 70-110 字）`);
  fail(between(post.keywords.length, 3, 6), `keywords 有 ${post.keywords.length} 個（要 3-6 個）`);
  const focus = post.keywords[0] ?? "";
  if (focus) {
    for (const [name, text] of [["標題", post.title], ["description", post.description], ["開頭 220 字", post.body.slice(0, 220)]]) {
      fail(text.includes(focus), `${name}沒有出現主關鍵字「${focus}」`);
    }
  }

  fail(!/^# /m.test(post.body), "內文不能有 H1（大標由頁面輸出）");
  fail(!/^#{2,} /.test(post.body), "內文要先有一段沒標題的開頭，直接回答問題");
  fail(!/[—–]/.test(post.body + post.title + post.description), "不要用破折號");
  fail(!/[\u{1F000}-\u{1FAFF}☀-➿]/u.test(post.body), "內文不要放 emoji");

  const faqStart = post.body.indexOf(`## ${FAQ_HEADING}`);
  const faqIsLast = faqStart > 0 && post.body.trimEnd().lastIndexOf("\n## ") === faqStart - 1;
  fail(faqIsLast, `「${FAQ_HEADING}」要放在最後一節`);
  const main = faqStart > 0 ? post.body.slice(0, faqStart) : post.body;
  const sections = [...main.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  fail(between(sections.length, 5, 9), `主文有 ${sections.length} 節（要 5-9 節）`);
  fail(sections.filter((h) => h.includes("？")).length >= 2, "至少要 2 個問句標題");
  fail(!focus || sections.some((h) => h.includes(focus)), `沒有任何一節的標題提到主關鍵字「${focus}」`);
  fail(/^(結論|重點整理|下一步)/.test(sections.at(-1) ?? ""), "主文最後一節要是結論（結論／重點整理／下一步開頭）");
  fail((main.match(/^### /gm) ?? []).length >= 3, "主文至少要 3 個小標（H3）");
  fail((main.match(/\*\*[^*]+\*\*/g) ?? []).length >= 2, "主文至少要 2 處粗體");
  fail(/^(- |\d+\. )/m.test(main), "主文至少要有一個清單");
  fail(between(countCjk(main), 2000, 3500), `主文 ${countCjk(main)} 個中文字（要 2000-3500）`);
  for (const paragraph of main.split(/\n\s*\n/)) {
    if (/^(#|\||-|>|\d+\.)/.test(paragraph.trim())) continue;
    fail(countCjk(paragraph) <= 180, `段落太長（${countCjk(paragraph)} 字，上限 180）：${paragraph.trim().slice(0, 20)}…`);
  }
  fail(between(post.faqs.length, 3, 6), `常見問題有 ${post.faqs.length} 題（要 3-6 題）`);
  for (const faq of post.faqs) {
    fail(between(faq.answer.length, 30, 160), `常見問題「${faq.question}」的答案 ${faq.answer.length} 字（要 30-160）`);
  }

  const links = [...post.body.matchAll(/(?<!!)\[[^\]]*\]\((\/[^)\s]*)\)/g)].map((m) => m[1]);
  fail(new Set(links).size >= 3, `站內連結只有 ${new Set(links).size} 個不同的（至少 3 個）`);
  return [...problems, ...linkProblems(post, allPosts), ...imageProblems(post)];
}
