// 首頁的靜態內容 — 由 build-program-pages.mjs 每次跑完呼叫，做兩件事：
//
// 一、把上架中的計畫直接寫進首頁 HTML（fillHomePrograms）
//   首頁的計畫清單本來要跑 JS 從資料庫載入，多數 AI 爬蟲不跑 JS，等於看不到任何計畫。
//   所以產生時先把卡片、計畫數、有薪數寫進 HTML；訪客的瀏覽器跑完 app.js 會用即時資料整個換掉，
//   畫面一樣，只是多了收藏、比較、篩選這些互動。卡片連到 /p/<代稱>/，爬蟲也順著找得到每個計畫頁。
//   卡片上不放「剩 N 天」這種每天會變的字，免得首頁天天被改；倒數交給 app.js。
//
// 二、「計畫清單更新於」日期（stampHomeUpdated）
//   為什麼不每次都蓋今天的日期：Action 每 6 小時跑一次，每次都改日期，首頁就會一直被說成「剛更新」，
// 也會每天多出好幾個沒意義的 commit。所以只在上架中計畫「訪客看得到的內容」有變動時才改日期：
// 把這些內容算成一個短指紋存在 <time data-list-hash>，指紋不同才換成今天（台灣時間）。
//
// 首頁有兩個地方要一起改：
//   <time id="programsUpdated" datetime="…" data-list-hash="…">…</time>（看得到的日期）
//   結構化資料裡的 "dateModified": "…"

import { createHash } from "node:crypto";

// 計畫頁上看得到的欄位。瀏覽數、收藏數這類常變動的欄位不算，免得日期天天跳。
const VISIBLE_FIELDS = [
  "id", "slug", "title", "brand", "emoji", "summary", "category", "location", "paid",
  "recruiting", "recruit_note", "deadline", "eligibility", "term", "tasks", "benefits",
  "apply_url", "source_url",
];

/** 上架中計畫的內容指紋：順序不影響結果，只看訪客看得到的欄位。 */
export function programsFingerprint(programs) {
  const rows = programs
    .map((p) => Object.fromEntries(VISIBLE_FIELDS.map((key) => [key, p[key] ?? null])))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 12);
}

/** 今天的日期（台灣時間），YYYY-MM-DD。 */
export function taipeiToday(now = new Date()) {
  return now.toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
}

const TIME_TAG = /<time id="programsUpdated" datetime="(\d{4}-\d{2}-\d{2})" data-list-hash="([0-9a-f]*)">\d{4}-\d{2}-\d{2}<\/time>/;
const DATE_MODIFIED = /"dateModified": "\d{4}-\d{2}-\d{2}"/;

/**
 * 指紋變了就把首頁的兩個日期換成 date，並存下新指紋；沒變就原樣回傳。
 * 首頁找不到標記時直接報錯：代表有人改掉了標記，寧可讓 Action 紅燈也不要默默不更新。
 */
export function stampHomeUpdated(html, { hash, date }) {
  if (!/^[0-9a-f]+$/.test(hash)) throw new Error(`指紋格式不對：${hash}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`日期格式不對：${date}`);
  const tag = TIME_TAG.exec(html);
  if (!tag) throw new Error('首頁找不到 <time id="programsUpdated" …>，日期沒辦法自動更新');
  if (html.match(new RegExp(DATE_MODIFIED.source, "g"))?.length !== 1) {
    throw new Error('首頁的 "dateModified" 要剛好一個，日期沒辦法自動更新');
  }
  if (tag[2] === hash) return { html, changed: false };
  const next = html
    .replace(TIME_TAG, `<time id="programsUpdated" datetime="${date}" data-list-hash="${hash}">${date}</time>`)
    .replace(DATE_MODIFIED, `"dateModified": "${date}"`);
  return { html: next, changed: true };
}

// ---------- 計畫卡片 ----------

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** 跟 app.js 的 isOpen 同一套規則：旗標關掉或截止日已過，就算不開放。 */
function isOpen(p, today) {
  if (p.recruiting === false) return false;
  return !(p.deadline && p.deadline < today);
}

/** 卡片底部的狀態。跟 app.js 的 fmtDeadline 一樣，只是不算倒數天數。 */
function statusText(p, today) {
  if (p.recruiting === false) return { text: p.deadline ? "本梯已截止" : "招募時間見官方", closed: true };
  if (!p.deadline) return { text: "長期招募", closed: false };
  if (p.deadline < today) return { text: "已截止", closed: false };
  return { text: `${p.deadline} 截止`, closed: false };
}

/**
 * 靜態卡片，結構跟 app.js 的 cardHTML 一樣（少了收藏、比較、⋯ 這些要 JS 的按鈕）。
 * programs 要照資料庫的順序傳進來（截止日由近到遠），這裡再把開放中的排前面，跟 app.js 一致。
 * slugOf(p) 回傳該計畫獨立頁的代稱；沒有獨立頁的改連 /?p=<id>，app.js 會打開詳情。
 */
export function staticProgramCards(programs, { today, slugOf }) {
  const list = [...programs].sort((a, b) => (isOpen(a, today) ? 0 : 1) - (isOpen(b, today) ? 0 : 1));
  return list.map((p) => {
    const slug = slugOf(p);
    const href = slug ? `/p/${slug}/` : `/?p=${encodeURIComponent(p.id)}`;
    const status = statusText(p, today);
    const tags = [
      `<span class="tag ${p.paid ? "paid" : "unpaid"}">${p.paid ? "有薪" : "無薪"}</span>`,
      p.category ? `<span class="tag">${esc(p.category)}</span>` : "",
      p.location ? `<span class="tag">${esc(p.location)}</span>` : "",
    ].filter(Boolean).join(" "); // 標籤之間留空白（.tags 是 flex，畫面上看不出來），不然只讀原始碼的工具會把「有薪3C 科技」黏成一個字
    return `      <a class="card" href="${esc(href)}">
        <div class="card-top"><div class="card-emoji">${esc(p.emoji || "📌")}</div></div>
        <div>
          <h3>${esc(p.title)}</h3>
          <div class="brand">${esc(p.brand)}</div>
        </div>
        <div class="desc">${esc(p.summary)}</div>
        <div class="tags">${tags}</div>
        <div class="card-foot">
          <span class="deadline${status.closed ? " closed" : ""}">${esc(status.text)}</span>
          <span class="btn ghost sm">看詳情</span>
        </div>
      </a>`;
  }).join("\n");
}

// ---------- 最新大使心得 ----------

const STORIES = /(<!-- stories:start -->)[\s\S]*?(<!-- stories:end -->)/;

/**
 * 把最新的大使心得（最多 3 篇）寫進首頁，由 build-blog.mjs 呼叫。
 * 首頁是流量最大的地方，心得放這裡作者才會被看到。一篇都沒有時整個區塊不出現。
 * stories：[{ href, title, description, author, school, avatarUrl, avatarEmoji }]，新的在前。
 */
export function fillHomeStories(html, stories) {
  if (!STORIES.test(html)) throw new Error("首頁找不到 stories:start／end 標記，最新大使心得沒辦法寫進首頁");
  const cards = stories.slice(0, 3).map((s) => `        <a class="home-story" href="${esc(s.href)}">
          <h3>${esc(s.title)}</h3>
          <p>${esc(s.description)}</p>
          <div class="home-story-by">
            <span class="home-story-av">${s.avatarUrl ? `<img src="${esc(s.avatarUrl)}" alt="" loading="lazy" />` : esc(s.avatarEmoji || "👤")}</span>
            <b>${esc(s.author)}</b>
            ${s.school ? `<span>${esc(s.school)}</span>` : ""}
          </div>
        </a>`).join("\n");
  const section = cards ? `
  <section class="about-sec tint home-stories" id="stories">
    <div class="wrap">
      <div class="about-sec-head">
        <h2>最新<span class="u">大使心得<svg viewBox="0 0 120 10" preserveAspectRatio="none"><path d="M2 6 Q30 2 60 6 T118 5" stroke="#fac0d2" stroke-width="5" fill="none" stroke-linecap="round"/></svg></span></h2>
        <p>當過校園大使的學長姐，把實際做了什麼、學到什麼寫下來。</p>
      </div>
      <div class="home-stories-grid">
${cards}
      </div>
      <div class="home-stories-more"><a href="/blog/stories/" class="btn ghost">看全部大使心得 →</a></div>
    </div>
  </section>
  ` : "";
  const next = html.replace(STORIES, (_, start, end) => `${start}${section}${end}`);
  return { html: next, changed: next !== html };
}

const GRID = /(<div class="grid" id="grid"><!-- programs:start -->)[\s\S]*?(<!-- programs:end --><\/div>)/;
const STAT_COUNT = /(<b id="statCount">)[^<]*(<\/b>)/;
const STAT_PAID = /(<b id="statPaid">)[^<]*(<\/b>)/;
const RESULT_COUNT = /(<div class="sub" id="resultCount">)[^<]*(<\/div>)/;

/**
 * 把計畫卡片、計畫數、有薪數寫進首頁。內容跟上次一樣就原樣回傳（不會多一個 commit）。
 * 任何一個標記找不到就報錯，理由跟 stampHomeUpdated 一樣。
 */
export function fillHomePrograms(html, programs, { today, slugOf }) {
  for (const [name, re] of [["計畫卡片區 programs:start／end", GRID], ["statCount", STAT_COUNT], ["statPaid", STAT_PAID], ["resultCount", RESULT_COUNT]]) {
    if (!re.test(html)) throw new Error(`首頁找不到 ${name} 標記，計畫清單沒辦法寫進 HTML`);
  }
  const cards = staticProgramCards(programs, { today, slugOf });
  const next = html
    .replace(GRID, (_, start, end) => `${start}\n${cards}\n    ${end}`)
    .replace(STAT_COUNT, (_, a, b) => `${a}${programs.length}${b}`)
    .replace(STAT_PAID, (_, a, b) => `${a}${programs.filter((p) => p.paid).length}${b}`)
    .replace(RESULT_COUNT, (_, a, b) => `${a}共 ${programs.length} 個計畫${b}`);
  return { html: next, changed: next !== html };
}
