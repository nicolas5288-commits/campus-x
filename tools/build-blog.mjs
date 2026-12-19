#!/usr/bin/env node
// 部落格產生器 — 把 content/blog/*.md 和學生投稿的大使心得渲染成靜態頁：
//   blog/index.html（全部文章）、blog/guides/（攻略）、blog/stories/（大使心得）、blog/<slug>/index.html（文章）。
// 另外把最新 3 篇大使心得寫進首頁（index.html 的 stories:start／end 之間）。
//
// 文章有兩個來源：
//   1. content/blog/*.md：站方寫的攻略，或手動上架的心得
//   2. Supabase 的 stories 表：學生在 story.html 投稿、後台審核通過的心得（tools/blog-stories.mjs）
//
// 為什麼產靜態頁：這個站是純靜態的 GitHub Pages，內容直接寫在 HTML 裡，Google 和 AI 爬蟲不用跑 JS 就讀得到。
//
// 用法：
//   node tools/build-blog.mjs            產正式版到 blog/（草稿不產頁、不進列表、不進 sitemap）
//   node tools/build-blog.mjs --drafts   連草稿一起產到 blog-preview/（已 gitignore，只在本機看；頁面標 noindex）
//
// 已發布的文章不符合格式（tools/blog-lib.mjs 的 checkPostFormat）會直接失敗，不產任何檔案。

import { readFile, writeFile, mkdir, rm, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CSP_META } from "./csp.mjs";
import { CATEGORIES, ROOT, blogManifest, checkPostFormat, escapeHtml as esc, readAllPosts, renderMarkdown } from "./blog-lib.mjs";
import { IG_ICON, fetchAuthorProfiles, readSupabaseConfig } from "./blog-authors.mjs";
import { fetchAuthorsByUser, fetchLiveStories, fetchProgramSlugs, storageBaseOf, submittedStoryPosts } from "./blog-stories.mjs";
import { fillHomeStories } from "./home-page.mjs";

const SITE = "https://uniembassy.tw";
const SITE_NAME = "UniEmbassy 校園大使館";
const OG_IMAGE = `${SITE}/og-image.png?v=2`;
const LOGO = `${SITE}/icons/apple-touch-icon.png`;
// 導覽列和麵包屑上的名字
const BLOG_NAME = "攻略與心得";
// 三個列表頁：全部、攻略、大使心得。key 對應文章的 category（all 除外）。
const VIEWS = {
  all: {
    path: "", tab: "全部", h1: "校園大使攻略與心得",
    title: "校園大使攻略與心得：申請、薪水、履歷和大使經驗",
    lead: "攻略把申請前最常問的問題講清楚，大使心得是學長姐的實際經驗。",
    description: "校園大使有用嗎、有沒有薪水、算不算實習、履歷怎麼寫。UniEmbassy 校園大使館把申請前最常問的問題一篇一篇講清楚，也收集學長姐當大使的實際心得。",
  },
  guide: {
    path: `${CATEGORIES.guide.path}/`, tab: CATEGORIES.guide.label, h1: "校園大使攻略",
    title: "校園大使攻略：申請、薪水、履歷一次看",
    lead: "申請前最常問的問題，一篇講清楚一件事。",
    description: "校園大使有用嗎、有沒有薪水、算不算實習、履歷怎麼寫。UniEmbassy 校園大使館把大學生申請前最常問的問題，一篇一篇講清楚。",
  },
  story: {
    path: `${CATEGORIES.story.path}/`, tab: CATEGORIES.story.label, h1: "校園大使心得",
    title: "校園大使心得：學長姐的真實經驗分享",
    lead: "當過校園大使的學長姐，把實際做了什麼、學到什麼寫下來。",
    description: "校園大使實際在做什麼、值不值得參加？UniEmbassy 校園大使館收集當過校園大使的學長姐寫的心得，報名前先看真實經驗。",
  },
};

const PREVIEW = process.argv.includes("--drafts");
const BASE = PREVIEW ? "/blog-preview" : "/blog";
const OUT_DIR = join(ROOT, PREVIEW ? "blog-preview" : "blog");

// 塞進 <script type="application/ld+json">：把 < 跳脫掉，文章內容就不可能提前關掉 script 標籤。
const jsonLd = (obj) => JSON.stringify(obj, null, 2).replace(/</g, "\\u003c");

/** 草稿預覽時，把文章互連的 /blog/ 改指到預覽資料夾。 */
const mapHref = (href) => (PREVIEW ? href.replace(/^\/blog\//, `${BASE}/`) : href);

/** 跟全站用同一個 ?v= 版本號（從首頁讀），改版 bump 之後重產就會跟上。 */
async function readAssetVersion() {
  const html = await readFile(join(ROOT, "index.html"), "utf8");
  return (html.match(/styles\.css\?v=(\d+)/) || [])[1] || "1";
}

const organization = { "@type": "Organization", name: SITE_NAME, url: SITE, logo: LOGO };

function head({ title, description, url, canonical = url, noindex = false, type, ver, extra = "", ld, image = OG_IMAGE }) {
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
${CSP_META}
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
${PREVIEW ? '  <meta name="robots" content="noindex, nofollow" />\n' : noindex ? '  <meta name="robots" content="noindex, follow" />\n' : ""}  <link rel="canonical" href="${esc(canonical)}" />
  <meta property="og:type" content="${type}" />
  <meta property="og:site_name" content="${esc(SITE_NAME)}" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(url)}" />
  <meta property="og:image" content="${esc(image)}" />
  <meta property="og:locale" content="zh_TW" />
${extra}  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${esc(image)}" />
  <link rel="stylesheet" href="/styles.css?v=${ver}" />
  <link rel="stylesheet" href="/blog.css?v=${ver}" />
  <link rel="manifest" href="/manifest.json" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
  <meta name="theme-color" content="#1a1a1a" />
  <script type="application/ld+json">
${jsonLd(ld)}
  </script>
</head>
<body>
  <header class="nav">
    <div class="wrap nav-inner">
      <a href="/" class="logo"><span class="dot"></span>UniEmbassy</a>
      <nav class="nav-links">
        <a href="/">找計畫</a>
        <a href="/about.html">什麼是校園大使</a>
        <a href="${BASE}/">${BLOG_NAME}</a>
        <a href="/network.html">人脈網</a>
        <a href="/events.html">活動</a>
      </nav>
    </div>
  </header>
${PREVIEW ? '  <div class="blog-preview-bar">草稿預覽：這一頁只在你的電腦上，正式站看不到。</div>\n' : ""}`;
}

function foot(ver) {
  return `
  <footer>
    <div class="wrap foot-inner">
      <div class="foot-links">
        <a href="/">找計畫</a>
        <a href="/about.html">什麼是校園大使</a>
        <a href="${BASE}/">${BLOG_NAME}</a>
        <a href="/for-brands.html">我是廠商</a>
      </div>
      <div class="foot-bottom">
        <a href="/" class="logo"><span class="dot"></span>UniEmbassy</a>
        <div class="foot-copy">© 2026 Nicolas Liu · UniEmbassy 校園大使館 · 台灣校園大使機會平台．保留所有權利</div>
      </div>
    </div>
  </footer>
  <script src="/nav.js?v=${ver}"></script>
</body>
</html>
`;
}

const draftBadge = (post) => (post.draft ? ' <span class="blog-draft">草稿</span>' : "");
const audienceTag = (post) => (post.audience === "brands" ? '<span class="blog-tag">給品牌</span>' : "");
const storyTag = (post) => (post.category === "story" ? `<span class="blog-tag story">${CATEGORIES.story.label}</span>` : "");

const avatarHTML = (author) => (author?.avatarUrl
  ? `<img src="${esc(author.avatarUrl)}" alt="" loading="lazy" />`
  : esc(author?.avatarEmoji || "👤"));

/** 「文／作者 · 學校」。學校從名片帶，沒有名片就只有名字。 */
const bylineText = (post, author) => `文／${post.author}${author?.school ? ` · ${author.school}` : ""}`;

/** 文末的行動呼籲：寫給學生的導去找計畫，寫給品牌的導去刊登計畫。 */
function ctaHTML(post) {
  if (post.audience === "brands") {
    return `    <aside class="blog-cta">
      <b>想找校園大使幫你的品牌發聲？</b>
      <p>在 UniEmbassy 刊登校園大使計畫免費、免註冊，審核通過就會上架給全站學生看見。</p>
      <a href="/submit.html" class="btn">免費刊登計畫</a>
      <a href="/for-brands.html" class="blog-cta-more">先看看怎麼運作</a>
    </aside>`;
  }
  return `    <aside class="blog-cta">
      <b>想直接看有哪些校園大使在招募？</b>
      <p>UniEmbassy 把全台開放中的校園大使計畫整理在同一頁，任務、福利和報名方式都寫清楚。</p>
      <a href="/#programs" class="btn">看看開放中的計畫</a>${post.category === "story" ? `
      <a href="/story.html" class="blog-cta-more">我也當過大使，寫一篇心得</a>` : ""}
    </aside>`;
}

/**
 * 大使心得文章底下的作者區塊：頭貼、名字、學校，加上 IG 按鈕和名片連結。
 * 這一塊是學生願意寫心得的主要誘因（被更多人看到），所以放在內文正下方、行動呼籲之前。
 * author 是名片資料（blog-authors.mjs）；作者沒有名片或名片沒上架時是 null，只顯示名字。
 */
function authorHTML(post, author) {
  const links = author ? [
    author.ig ? `<a class="ig-btn" href="${esc(author.ig.url)}" target="_blank" rel="noopener nofollow ugc">${IG_ICON}<span>@${esc(author.ig.handle)}</span></a>` : "",
    `<a class="blog-author-card" href="/network.html?card=${esc(author.id)}">看大使名片</a>`,
  ].filter(Boolean).join("\n        ") : "";
  return `    <aside class="blog-author">
      <div class="blog-author-av">${avatarHTML(author)}</div>
      <div class="blog-author-info">
        <span class="blog-author-label">這篇心得的作者</span>
        <b>${esc(post.author)}</b>
        ${author?.school ? `<span class="blog-author-school">${esc(author.school)}</span>` : ""}
        ${author?.headline ? `<p>${esc(author.headline)}</p>` : ""}
      </div>
${links ? `      <div class="blog-author-links">
        ${links}
      </div>
` : ""}    </aside>`;
}

/** 計畫頁還在（＝計畫還上架中）才連過去；標題直接讀計畫頁的 <h1>（那裡已經跳脫過）。 */
async function readProgramTitle(slug) {
  try {
    const html = await readFile(join(ROOT, "p", slug, "index.html"), "utf8");
    return (/<h1>([^<]+)<\/h1>/.exec(html) || [])[1] || null;
  } catch {
    return null;
  }
}

function postHTML(post, posts, ver, { author = null, programTitle = null } = {}) {
  const url = `${SITE}/blog/${post.slug}/`;
  const blogUrl = `${SITE}/blog/`;
  const isStory = post.category === "story";
  const view = VIEWS[post.category];
  const rest = posts.filter((p) => p.slug !== post.slug);
  // 延伸閱讀：同一類的排前面
  const others = [...rest.filter((p) => p.category === post.category), ...rest.filter((p) => p.category !== post.category)].slice(0, 4);
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        headline: post.title,
        description: post.description,
        url,
        mainEntityOfPage: url,
        inLanguage: "zh-TW",
        datePublished: post.publishedAt,
        dateModified: post.updatedAt,
        ...(post.keywords.length ? { keywords: post.keywords.join(", ") } : {}),
        image: post.image || OG_IMAGE,
        author: isStory
          ? { "@type": "Person", name: post.author, ...(author?.ig ? { sameAs: [author.ig.url] } : {}) }
          : organization,
        publisher: organization,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: BLOG_NAME, item: blogUrl },
          { "@type": "ListItem", position: 3, name: view.tab, item: `${blogUrl}${view.path}` },
          { "@type": "ListItem", position: 4, name: post.title, item: url },
        ],
      },
      // Google 已在 2026/5 停用 FAQ 複合式搜尋結果，這段不會換到「問答框」；
      // 留著是因為它仍是合法的 schema.org 標記，其他搜尋引擎和 AI 摘要讀得到問答對。
      ...(post.faqs.length > 0 ? [{
        "@type": "FAQPage",
        mainEntity: post.faqs.map((faq) => ({
          "@type": "Question",
          name: faq.question,
          acceptedAnswer: { "@type": "Answer", text: faq.answer },
        })),
      }] : []),
    ],
  };
  const extra =
    `  <meta property="article:published_time" content="${post.publishedAt}" />\n` +
    `  <meta property="article:modified_time" content="${post.updatedAt}" />\n`;
  const meta = isStory
    ? `${CATEGORIES.story.label} · ${esc(bylineText(post, author))}`
    : esc(SITE_NAME);

  // 計畫還上架中就連到計畫頁；已下架或站上沒有的計畫（投稿心得常見）只顯示名稱
  const programBlock = !isStory ? "" : programTitle
    ? `
    <a class="blog-program" href="/p/${esc(post.program)}/"><span>這篇心得寫的計畫</span><b>${programTitle}</b></a>
`
    : post.programName ? `
    <div class="blog-program"><span>這篇心得寫的計畫</span><b>${esc(post.programName)}</b></div>
` : "";

  return head({ title: `${post.metaTitle}｜${SITE_NAME}`, description: post.description, url, type: "article", ver, extra, ld, image: post.image || OG_IMAGE }) + `
  <main class="page blog-page">
    <nav class="blog-crumbs" aria-label="目前位置">
      <a href="/">首頁</a><span aria-hidden="true">›</span><a href="${BASE}/">${BLOG_NAME}</a><span aria-hidden="true">›</span><a href="${BASE}/${view.path}">${view.tab}</a>
    </nav>
    <article class="blog-post">
      <h1>${esc(post.title)}${draftBadge(post)}</h1>
      <p class="blog-meta">${meta} · 更新於 <time datetime="${post.updatedAt}">${post.updatedAt}</time></p>
      <div class="blog-body">
${post.bodyHtml ?? renderMarkdown(post.body, { mapHref })}
      </div>
    </article>
${programBlock}${isStory ? `
${authorHTML(post, author)}
` : ""}
${ctaHTML(post)}
${others.length ? `
    <section class="blog-related">
      <h2>延伸閱讀</h2>
      <ul>
${others.map((p) => `        <li><a href="${BASE}/${p.slug}/">${esc(p.title)}</a></li>`).join("\n")}
      </ul>
    </section>
` : ""}  </main>
` + foot(ver);
}

/** 還沒有大使心得時，分類頁上放的說明：告訴當過大使的人，文章刊出時會帶出名片和 IG。 */
const STORY_EMPTY = `    <div class="blog-invite">
      <b>大使心得還在準備中</b>
      <p>當過校園大使嗎？回答四個問題就能投稿。文章刊出時，你的大使名片和 IG 會放在文章底下，讓更多同學和品牌認識你，還能拿 +50 貢獻積分。</p>
      <a href="/story.html" class="btn">寫一篇心得</a>
      <a href="/network.html" class="blog-invite-more">先建立大使名片</a>
    </div>`;

/** 已經有心得時，大使心得頁最下面的投稿邀請。 */
const STORY_INVITE = `    <div class="blog-invite">
      <b>你也當過校園大使？</b>
      <p>回答四個問題就能投稿。文章刊出時，你的大使名片和 IG 會放在文章底下，還能拿 +50 貢獻積分。</p>
      <a href="/story.html" class="btn">寫一篇心得</a>
    </div>`;

/**
 * 列表頁。viewKey：all（全部）、guide（攻略）、story（大使心得）。
 * 還沒有任何大使心得時：攻略頁跟全部頁內容一樣，canonical 指回 /blog/；大使心得頁是空的，標 noindex。
 */
function listHTML(viewKey, posts, ver, authors) {
  const view = VIEWS[viewKey];
  const items = viewKey === "all" ? posts : posts.filter((p) => p.category === viewKey);
  const hasStories = posts.some((p) => p.category === "story");
  const blogUrl = `${SITE}/blog/`;
  const url = `${blogUrl}${view.path}`;
  const canonical = viewKey === "guide" && !hasStories ? blogUrl : url;
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": viewKey === "all" ? "Blog" : "CollectionPage",
        name: `${view.h1}｜${SITE_NAME}`,
        description: view.description,
        url,
        inLanguage: "zh-TW",
        publisher: organization,
        ...(viewKey === "all" ? {
          blogPost: items.filter((p) => !p.draft).map((p) => ({
            "@type": "BlogPosting",
            headline: p.title,
            url: `${SITE}/blog/${p.slug}/`,
            datePublished: p.publishedAt,
            dateModified: p.updatedAt,
          })),
        } : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: BLOG_NAME, item: blogUrl },
          ...(viewKey === "all" ? [] : [{ "@type": "ListItem", position: 3, name: view.tab, item: url }]),
        ],
      },
    ],
  };
  const tabs = Object.entries(VIEWS).map(([key, v]) =>
    `<a href="${BASE}/${v.path}"${key === viewKey ? ' class="on" aria-current="page"' : ""}>${v.tab}</a>`).join("");
  const empty = viewKey === "story"
    ? STORY_EMPTY
    : `    <p class="blog-empty">文章準備中，先去<a href="/">看看開放中的校園大使計畫</a>。</p>`;

  return head({
    title: `${view.title}｜${SITE_NAME}`, description: view.description, url, canonical,
    noindex: viewKey === "story" && items.length === 0, type: "website", ver, ld,
  }) + `
  <main class="page blog-page">
    <nav class="blog-crumbs" aria-label="目前位置">
      <a href="/">首頁</a><span aria-hidden="true">›</span>${viewKey === "all"
        ? `<span>${BLOG_NAME}</span>`
        : `<a href="${BASE}/">${BLOG_NAME}</a><span aria-hidden="true">›</span><span>${view.tab}</span>`}
    </nav>
    <div class="page-head">
      <h1>${view.h1}</h1>
      <p>${view.lead}</p>
    </div>
    <nav class="blog-tabs" aria-label="文章分類">${tabs}</nav>
${items.length ? `    <ul class="blog-list">
${items.map((p) => `      <li>
        <a href="${BASE}/${p.slug}/" class="blog-item">
          ${viewKey === "all" ? storyTag(p) : ""}${audienceTag(p)}<h2>${esc(p.title)}${draftBadge(p)}</h2>
          <p>${esc(p.description)}</p>
          ${p.category === "story" ? `<span class="blog-item-by">${esc(bylineText(p, authors.get(p.authorProfile)))}</span>\n          ` : ""}<time datetime="${p.updatedAt}">${p.updatedAt}</time>
        </a>
      </li>`).join("\n")}
    </ul>${viewKey === "story" ? `\n${STORY_INVITE}` : ""}` : empty}
  </main>
` + foot(ver);
}

/**
 * 學生投稿、後台審核通過的心得（Supabase 的 stories 表）。回 { posts, authors }。
 * 資料表還沒建（schema_v19_stories.sql 還沒跑）就當成沒有投稿。
 * 連不上時：正式產頁直接中止（還沒寫任何檔案，blog/ 維持上一版，已上架的心得不會被當成不見而刪頁）；
 * 本機看草稿時只提醒、照樣產 Markdown 文章（沒網路也能預覽）。
 */
async function loadSubmittedStories(supabase, takenSlugs) {
  let found;
  try {
    found = await fetchLiveStories(supabase);
  } catch (err) {
    if (!PREVIEW) throw err;
    console.log(`⚠️ 讀不到投稿心得（${err.message}），這次預覽只有 Markdown 文章`);
    return { posts: [], authors: [] };
  }
  if (found.tableMissing) {
    console.log("ℹ️ 資料庫還沒有 stories 表（schema_v19_stories.sql 還沒跑），這次只產 Markdown 文章");
    return { posts: [], authors: [] };
  }
  if (found.rows.length === 0) return { posts: [], authors: [] };
  const [programSlugs, authorsByUser] = await Promise.all([
    fetchProgramSlugs(supabase),
    fetchAuthorsByUser(found.rows.map((row) => row.user_id), supabase),
  ]);
  const { posts, skipped } = submittedStoryPosts(
    found.rows,
    { storageBase: storageBaseOf(supabase.url), programSlugs, authorsByUser },
    takenSlugs,
  );
  for (const item of skipped) console.log(`⚠️ 投稿心得 ${item.id} 沒有產頁：${item.reason}`);
  return { posts, authors: [...authorsByUser.values()] };
}

async function main() {
  const all = await readAllPosts();
  const markdownPosts = PREVIEW ? all : all.filter((post) => !post.draft);

  // 格式檢查：要上線的文章不過就中止；草稿只提醒（還在寫）。
  let blocked = false;
  for (const post of all) {
    const problems = checkPostFormat(post, all);
    if (!problems.length) continue;
    const blocking = !post.draft;
    blocked ||= blocking;
    console.log(`${blocking ? "✗" : "⚠️"} ${post.slug}${post.draft ? "（草稿）" : ""}：\n${problems.map((p) => `    - ${p}`).join("\n")}`);
  }
  if (blocked) throw new Error("有已發布的文章不符合格式，先修好或把 status 改成 draft");

  // 作者的大使名片：有文章填 author_profile 才連線去讀。讀不到會在這裡中止，還沒寫任何檔案，blog/ 維持上一版。
  const supabase = await readSupabaseConfig();
  const profileIds = markdownPosts.map((post) => post.authorProfile).filter(Boolean);
  const authors = profileIds.length ? await fetchAuthorProfiles(profileIds, supabase) : new Map();
  const authorOf = (post) => authors.get(post.authorProfile) ?? null;
  for (const post of markdownPosts) {
    if (post.authorProfile && !authorOf(post)) console.log(`⚠️ ${post.slug}：找不到上架中的大使名片 ${post.authorProfile}，文章底下只會顯示作者名字`);
  }

  // 學生投稿的心得：跟 Markdown 文章合在一起，新的在前。
  // 代稱不能跟任何一篇 Markdown 文章撞名（草稿也算：草稿之後發布時才不會突然搶走網址）。
  const submitted = await loadSubmittedStories(supabase, new Set(all.map((post) => post.slug)));
  for (const author of submitted.authors) authors.set(author.id, author);
  const posts = [...markdownPosts, ...submitted.posts]
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.slug.localeCompare(b.slug));

  const ver = await readAssetVersion();
  await mkdir(OUT_DIR, { recursive: true });
  for (const post of posts) {
    const dir = join(OUT_DIR, post.slug);
    await mkdir(dir, { recursive: true });
    const programTitle = post.program ? await readProgramTitle(post.program) : null;
    // 投稿心得寫的計畫如果沒有計畫頁（還沒產出來），就不要登記成「這個計畫的心得」，免得計畫頁清單對不上
    if (post.fromSubmission && post.program && !programTitle) post.program = "";
    await writeFile(join(dir, "index.html"), postHTML(post, posts, ver, { author: authorOf(post), programTitle }), "utf8");
  }
  await writeFile(join(OUT_DIR, "index.html"), listHTML("all", posts, ver, authors), "utf8");
  for (const key of Object.keys(CATEGORIES)) {
    const dir = join(OUT_DIR, CATEGORIES[key].path);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "index.html"), listHTML(key, posts, ver, authors), "utf8");
  }
  // 給 sitemap 和計畫頁用的清單：頁面都寫完才更新，所以清單上的文章一定有對應的頁面
  if (!PREVIEW) await writeFile(join(OUT_DIR, "posts.json"), JSON.stringify(blogManifest(posts), null, 2) + "\n", "utf8");

  // 首頁的「最新大使心得」：只有正式版才寫（草稿不能跑到首頁）
  let homeChanged = false;
  if (!PREVIEW) {
    const homePath = join(ROOT, "index.html");
    const home = await readFile(homePath, "utf8");
    const stories = posts.filter((post) => post.category === "story").map((post) => ({
      href: `/blog/${post.slug}/`,
      title: post.title,
      description: post.description,
      author: post.author,
      school: authorOf(post)?.school || "",
      avatarUrl: authorOf(post)?.avatarUrl || "",
      avatarEmoji: authorOf(post)?.avatarEmoji || "",
    }));
    const filled = fillHomeStories(home, stories);
    if (filled.changed) await writeFile(homePath, filled.html, "utf8");
    homeChanged = filled.changed;
  }

  // 清掉已刪除或退回草稿的文章殘頁，免得死頁留在線上（分類頁的資料夾要留著）
  const keep = new Set([...posts.map((post) => post.slug), ...Object.values(CATEGORIES).map((c) => c.path)]);
  const removed = [];
  for (const entry of await readdir(OUT_DIR, { withFileTypes: true })) {
    if (entry.isDirectory() && !keep.has(entry.name)) {
      await rm(join(OUT_DIR, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }

  const drafts = all.filter((post) => post.draft).length;
  const storyCount = posts.filter((post) => post.category === "story").length;
  console.log(`✓ 產生 ${posts.length} 篇文章頁（攻略 ${posts.length - storyCount}、大使心得 ${storyCount}${submitted.posts.length ? `，其中 ${submitted.posts.length} 篇是學生投稿` : ""}）＋3 個列表頁 → ${PREVIEW ? "blog-preview/（本機預覽，含草稿）" : "blog/"}`);
  if (!PREVIEW && drafts) console.log(`  另有 ${drafts} 篇草稿沒有產頁（要看草稿：node tools/build-blog.mjs --drafts）`);
  if (homeChanged) console.log("✓ 首頁的最新大使心得已更新");
  if (removed.length) console.log(`✓ 清掉 ${removed.length} 個殘頁：${removed.join(", ")}`);
  if (!existsSync(join(ROOT, "blog.css"))) console.log("⚠️ 找不到 blog.css，文章頁會沒有樣式");
}

main().catch((err) => {
  console.error("✗ 產生失敗：" + (err && err.message ? err.message : err));
  process.exit(1);
});
