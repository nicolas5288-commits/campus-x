#!/usr/bin/env node
// 部落格產生器 — 把 content/blog/*.md 渲染成靜態頁：blog/index.html（列表）＋ blog/<slug>/index.html（文章）。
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
import { ROOT, blogManifest, checkPostFormat, escapeHtml as esc, readAllPosts, renderMarkdown } from "./blog-lib.mjs";

const SITE = "https://uniembassy.tw";
const SITE_NAME = "UniEmbassy 校園大使館";
const OG_IMAGE = `${SITE}/og-image.png?v=2`;
const LOGO = `${SITE}/icons/apple-touch-icon.png`;
const BLOG_TITLE = "校園大使攻略";
const BLOG_DESCRIPTION = "校園大使有用嗎、有沒有薪水、算不算實習、履歷怎麼寫。UniEmbassy 校園大使館把大學生申請前最常問的問題，一篇一篇講清楚。";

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

function head({ title, description, url, type, ver, extra = "", ld }) {
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
${PREVIEW ? '  <meta name="robots" content="noindex, nofollow" />\n' : ""}  <link rel="canonical" href="${esc(url)}" />
  <meta property="og:type" content="${type}" />
  <meta property="og:site_name" content="${esc(SITE_NAME)}" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(url)}" />
  <meta property="og:image" content="${OG_IMAGE}" />
  <meta property="og:locale" content="zh_TW" />
${extra}  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${OG_IMAGE}" />
  <link rel="stylesheet" href="/styles.css?v=${ver}" />
  <link rel="stylesheet" href="/blog.css?v=${ver}" />
  <link rel="manifest" href="/manifest.json" />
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
        <a href="${BASE}/">攻略文章</a>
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
        <a href="${BASE}/">攻略文章</a>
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
      <a href="/#programs" class="btn">看看開放中的計畫</a>
    </aside>`;
}

function postHTML(post, posts, ver) {
  const url = `${SITE}/blog/${post.slug}/`;
  const blogUrl = `${SITE}/blog/`;
  const others = posts.filter((p) => p.slug !== post.slug).slice(0, 4);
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
        keywords: post.keywords.join(", "),
        image: OG_IMAGE,
        author: organization,
        publisher: organization,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: BLOG_TITLE, item: blogUrl },
          { "@type": "ListItem", position: 3, name: post.title, item: url },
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

  return head({ title: `${post.metaTitle}｜${SITE_NAME}`, description: post.description, url, type: "article", ver, extra, ld }) + `
  <main class="page blog-page">
    <nav class="blog-crumbs" aria-label="目前位置">
      <a href="/">首頁</a><span aria-hidden="true">›</span><a href="${BASE}/">${BLOG_TITLE}</a>
    </nav>
    <article class="blog-post">
      <h1>${esc(post.title)}${draftBadge(post)}</h1>
      <p class="blog-meta">${esc(SITE_NAME)} · 更新於 <time datetime="${post.updatedAt}">${post.updatedAt}</time></p>
      <div class="blog-body">
${renderMarkdown(post.body, { mapHref })}
      </div>
    </article>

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

function indexHTML(posts, ver) {
  const url = `${SITE}/blog/`;
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Blog",
        name: `${BLOG_TITLE}｜${SITE_NAME}`,
        description: BLOG_DESCRIPTION,
        url,
        inLanguage: "zh-TW",
        publisher: organization,
        blogPost: posts.filter((p) => !p.draft).map((p) => ({
          "@type": "BlogPosting",
          headline: p.title,
          url: `${SITE}/blog/${p.slug}/`,
          datePublished: p.publishedAt,
          dateModified: p.updatedAt,
        })),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE}/` },
          { "@type": "ListItem", position: 2, name: BLOG_TITLE, item: url },
        ],
      },
    ],
  };

  return head({ title: `${BLOG_TITLE}：申請、薪水、履歷一次看｜${SITE_NAME}`, description: BLOG_DESCRIPTION, url, type: "website", ver, ld }) + `
  <main class="page blog-page">
    <nav class="blog-crumbs" aria-label="目前位置">
      <a href="/">首頁</a><span aria-hidden="true">›</span><span>${BLOG_TITLE}</span>
    </nav>
    <div class="page-head">
      <h1>${BLOG_TITLE}</h1>
      <p>申請前最常問的問題，一篇講清楚一件事。</p>
    </div>
${posts.length ? `    <ul class="blog-list">
${posts.map((p) => `      <li>
        <a href="${BASE}/${p.slug}/" class="blog-item">
          ${audienceTag(p)}<h2>${esc(p.title)}${draftBadge(p)}</h2>
          <p>${esc(p.description)}</p>
          <time datetime="${p.updatedAt}">${p.updatedAt}</time>
        </a>
      </li>`).join("\n")}
    </ul>` : `    <p class="blog-empty">文章準備中，先去<a href="/">看看開放中的校園大使計畫</a>。</p>`}
  </main>
` + foot(ver);
}

async function main() {
  const all = await readAllPosts();
  const posts = PREVIEW ? all : all.filter((post) => !post.draft);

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

  const ver = await readAssetVersion();
  await mkdir(OUT_DIR, { recursive: true });
  for (const post of posts) {
    const dir = join(OUT_DIR, post.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "index.html"), postHTML(post, posts, ver), "utf8");
  }
  await writeFile(join(OUT_DIR, "index.html"), indexHTML(posts, ver), "utf8");
  // 給 sitemap 用的清單：頁面都寫完才更新，所以清單上的文章一定有對應的頁面
  if (!PREVIEW) await writeFile(join(OUT_DIR, "posts.json"), JSON.stringify(blogManifest(posts), null, 2) + "\n", "utf8");

  // 清掉已刪除或退回草稿的文章殘頁，免得死頁留在線上
  const keep = new Set(posts.map((post) => post.slug));
  const removed = [];
  for (const entry of await readdir(OUT_DIR, { withFileTypes: true })) {
    if (entry.isDirectory() && !keep.has(entry.name)) {
      await rm(join(OUT_DIR, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }

  const drafts = all.filter((post) => post.draft).length;
  console.log(`✓ 產生 ${posts.length} 篇文章頁＋列表頁 → ${PREVIEW ? "blog-preview/（本機預覽，含草稿）" : "blog/"}`);
  if (!PREVIEW && drafts) console.log(`  另有 ${drafts} 篇草稿沒有產頁（要看草稿：node tools/build-blog.mjs --drafts）`);
  if (removed.length) console.log(`✓ 清掉 ${removed.length} 個殘頁：${removed.join(", ")}`);
  if (!existsSync(join(ROOT, "blog.css"))) console.log("⚠️ 找不到 blog.css，文章頁會沒有樣式");
}

main().catch((err) => {
  console.error("✗ 產生失敗：" + (err && err.message ? err.message : err));
  process.exit(1);
});
