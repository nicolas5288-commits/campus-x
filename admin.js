// 審核後台（原本寫在 admin.html 裡，為了 CSP 搬出來）
(function () {
  const DB = window.DB;
  let tab = "stats";
  let profileView = "pending";   // 大使名片 tab 內：pending / live / report
  let programView = "pending";   // 計畫投稿 tab 內：pending / live
  let liveProgramsCache = [];    // 已上架檢視的編輯 modal 查這裡
  let pendingProgramsCache = []; // 補完/編輯計畫 modal 用
  let apTasksList = null, apBenefitsList = null;  // RowList 實例（開 modal 時 mount）

  function toast(msg) {
    const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show");
    setTimeout(() => t.classList.remove("show"), 2200);
  }
  // 引號也要跳脫：這支的結果會放進 href="…"、data-x="…" 這類屬性裡
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c])); }
  function stars(n) { n = n || 0; return "★".repeat(n) + "☆".repeat(5 - n); }
  // 相對天數：「今天」「3 天前」——名片修改標記用
  function relDays(ts) {
    const d = Math.floor((Date.now() - new Date(ts).getTime()) / 86400000);
    if (!isFinite(d) || d < 0) return "";
    return d === 0 ? "今天" : d + " 天前";
  }

  // ---- 畫面切換 ----
  function showGate(msg) {
    document.getElementById("gate").style.display = "block";
    document.getElementById("panel").style.display = "none";
    if (msg) document.getElementById("gateMsg").textContent = msg;
  }
  function showPanel() {
    document.getElementById("gate").style.display = "none";
    document.getElementById("panel").style.display = "block";
    // 「團隊」分頁只有主理人看得到；夥伴就算手動把 tab 切過去也擋掉（DB 那層也擋，這只是體驗）
    const owner = DB.isOwner ? DB.isOwner() : true;
    document.getElementById("tabStaff").style.display = owner ? "" : "none";
    if (!owner && tab === "staff") tab = "stats";
    loadQueue();
  }

  // ---- 投稿佇列 ----
  function programCard(p) {
    return `<div class="queue-card" data-id="${esc(p.id)}">
      ${p.submittedBy ? `<span class="rev-type-badge" style="background:#fff6d9;color:#7a5a00;border:1px solid #ffe28a;">🙋 學生提報${p.submitterName ? "・" + esc(p.submitterName) : ""}</span>` : ""}
      <div style="display:flex;gap:12px;align-items:start;margin-top:${p.submittedBy ? "8px" : "0"};">
        <div class="card-emoji">${esc(p.emoji || "📌")}</div>
        <div style="flex:1;">
          <h3>${esc(p.title)}</h3>
          <div class="q-brand">${esc(p.brand)}</div>
        </div>
      </div>
      <div class="q-meta">
        <span class="tag ${p.paid ? "paid" : "unpaid"}">${p.paid ? "有薪" : "無薪"}</span>
        <span class="tag">${esc(p.category)}</span>
        ${p.location ? `<span class="tag">${esc(p.location)}</span>` : ""}
        ${p.deadline ? `<span class="tag">截止 ${esc(p.deadline)}</span>` : ""}
      </div>
      <div class="q-section"><b>簡介</b><div>${esc(p.summary)}</div></div>
      ${p.tasks && p.tasks.length ? `<div class="q-section"><b>任務</b><div>${p.tasks.map(esc).join("、")}</div></div>` : ""}
      ${p.benefits && p.benefits.length ? `<div class="q-section"><b>福利</b><div>${p.benefits.map(esc).join("、")}</div></div>` : ""}
      ${p.sourceUrl ? `<div class="q-section"><b>來源</b><div><a href="${Safe.href(p.sourceUrl)}" target="_blank" rel="noopener">${esc(p.sourceUrl)}</a></div></div>` : ""}
      <div class="q-section"><b>報名連結</b><div>${p.applyUrl ? `<a href="${Safe.href(p.applyUrl)}" target="_blank" rel="noopener">${esc(p.applyUrl)}</a>` : "—"}</div></div>
      <div class="ig-kit">
        <div class="ig-kit-head"><b>📸 IG 輪播素材</b><span>投稿進來自動排好；資料用「補完 / 編輯」改過會跟著更新</span></div>
        <div class="ig-thumbs" data-igthumbs="${esc(p.id)}"><span class="ig-loading">排版中…</span></div>
        <div class="ig-kit-actions">
          <button class="btn ghost sm" data-igopen="${esc(p.id)}">🔍 預覽圖片＋文案</button>
          <button class="btn ghost sm" data-igzip="${esc(p.id)}">⬇️ 下載全部圖片</button>
          <button class="btn ghost sm" data-igcap="${esc(p.id)}">📋 複製 IG 文案</button>
        </div>
      </div>
      <div class="q-actions">
        <button class="btn" data-editp="${esc(p.id)}" style="background:#fff;color:var(--ink);border-color:var(--line-strong);">✏️ 補完 / 編輯</button>
        <button class="btn approve" data-approve="${esc(p.id)}">✓ 通過上架</button>
        <button class="btn reject" data-reject="${esc(p.id)}">✕ 退回</button>
        <button class="btn danger" data-delp="${esc(p.id)}">🗑️ 永久刪除</button>
      </div>
    </div>`;
  }

  // ---- 心得佇列 ----
  function reviewCard(r) {
    const typeLabel = r.type === "interview" ? "面試經驗" : "短評";
    const prog = r.programs ? `${esc(r.programs.title)}` : r.program_id;
    const rows = r.type === "interview"
      ? [["面試流程", r.process], ["被問了什麼", r.questions], ["準備建議", r.tips], ["結果", r.result]]
      : [["實際任務量", r.workload], ["收穫", r.gains], ["給學弟妹的建議", r.advice]];
    const body = rows.filter(([, v]) => v).map(([k, v]) =>
      `<div class="q-section"><b>${k}</b><div>${esc(v)}</div></div>`).join("");
    return `<div class="queue-card" data-id="${esc(r.id)}">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span class="rev-type-badge">${typeLabel}</span>
        <span class="stars">${stars(r.rating)}</span>
        ${r.anonymous ? '<span class="tag">匿名</span>' : ""}
      </div>
      <div class="q-brand" style="margin-top:8px;">計畫：${prog}</div>
      ${body}
      ${r.extra ? `<div class="q-section"><b>補充</b><div>${esc(r.extra)}</div></div>` : ""}
      <div class="q-actions">
        <button class="btn approve" data-rapprove="${esc(r.id)}">✓ 通過上架</button>
        <button class="btn reject" data-rreject="${esc(r.id)}">✕ 退回</button>
        <button class="btn danger" data-delr="${esc(r.id)}">🗑️ 永久刪除</button>
      </div>
    </div>`;
  }

  async function loadQueue() {
    const queue = document.getElementById("queue");
    queue.innerHTML = '<div class="admin-empty">載入中…</div>';
    try {
      if (tab === "stats") {
        await renderStats();
      } else if (tab === "programs") {
        await renderProgramsTab();
      } else if (tab === "reviews") {
        const list = await DB.getPendingReviews();
        updateBadge("badgeR", list.length);
        queue.innerHTML = list.length
          ? list.map(reviewCard).join("")
          : '<div class="admin-empty">目前沒有待審的短評或面試經驗 🎉</div>';
        bindReviewActions();
      } else if (tab === "stories") {
        await renderStoriesTab();
      } else if (tab === "profiles") {
        await renderProfilesTab();
      } else if (tab === "wishes") {
        await renderWishes();
      } else if (tab === "staff") {
        await renderStaff();
      } else if (tab === "expired") {
        await renderExpired();
      } else if (tab === "events") {
        const list = await DB.getPendingEvents();
        updateBadge("badgeE", list.length);
        queue.innerHTML = list.length
          ? list.map(eventCard).join("")
          : '<div class="admin-empty">目前沒有待審的活動 🎉</div>';
        bindEventActions();
      } else if (tab === "notes") {
        const list = await DB.getPendingNotes();
        pendingNotesCache = list;
        updateBadge("badgeNote", list.length);
        queue.innerHTML = list.length
          ? list.map(noteCard).join("")
          : '<div class="admin-empty">目前沒有待處理的計畫回報 🎉</div>';
        bindNoteActions();
      }
    } catch (err) {
      queue.innerHTML = `<div class="admin-empty">載入失敗：${esc(err.message)}</div>`;
    }
    refreshBadges();
  }

  function updateBadge(id, n) {
    const b = document.getElementById(id);
    b.textContent = n; b.style.display = n > 0 ? "inline-block" : "none";
  }
  async function refreshBadges() {
    try { updateBadge("badgeP", (await DB.getPendingPrograms()).length); } catch {}
    try { updateBadge("badgeR", (await DB.getPendingReviews()).length); } catch {}
    try { updateBadge("badgeS", (await DB.getPendingStories()).length); } catch {}
    try {
      const [pp, rr] = await Promise.all([DB.getPendingProfiles(), DB.getPendingReports().catch(() => [])]);
      updateBadge("badgeN", pp.length + rr.length);
    } catch {}
    try { updateBadge("badgeE", (await DB.getPendingEvents()).length); } catch {}
    try { updateBadge("badgeNote", (await DB.getPendingNotes()).length); } catch {}
    try { updateBadge("badgeX", (await DB.getPrograms()).filter((p) => DB.expiryOf(p)).length); } catch {}
  }

  // ---- 計畫回報卡 ----
  // 值→顯示（list 用 bullet，空值講「目前沒有資料」）
  function noteValHTML(key, v) {
    const f = window.noteFieldOf(key);
    const disp = window.noteFieldDisplay(key, v);
    if (!disp) return '<span class="note-empty">目前沒有資料</span>';
    if (f && f.type === "list") return `<ul class="note-cur-list">${disp.split("\n").map(x => `<li>${esc(x)}</li>`).join("")}</ul>`;
    return esc(disp);
  }
  function noteCard(n) {
    const prog = n.programs ? `${esc(n.programs.brand)}｜${esc(n.programs.title)}` : n.program_id;
    // v14 逐格建議卡：目前 vs 建議 對照，可一鍵採用
    if (n.field && window.noteFieldOf(n.field)) {
      const f = window.noteFieldOf(n.field);
      // 「目前」取審核當下的計畫現值（不是提交當下）→ 建議過時一眼看得出
      const cur = window.noteFieldValue(n.programs, n.field);
      return `<div class="queue-card" data-id="${esc(n.id)}">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="rev-type-badge">🧩 格子補充：${esc(f.label)}</span>
        </div>
        <div class="q-brand" style="margin-top:8px;">計畫：${prog}</div>
        <div class="note-diff">
          <div class="note-diff-col"><b>目前</b><div>${noteValHTML(n.field, cur)}</div></div>
          <div class="note-diff-arrow">→</div>
          <div class="note-diff-col suggest"><b>建議</b><div>${noteValHTML(n.field, n.suggest)}</div></div>
        </div>
        <div class="q-actions">
          <button class="btn" data-applynote="${esc(n.id)}" data-pid="${esc(n.program_id)}" data-nf="${esc(n.field)}" style="background:#0f8a5f;color:#fff;">✓ 採用並更新計畫</button>
          <button class="btn reject" data-notereject="${esc(n.id)}">✕ 退回</button>
          <button class="btn ghost" data-editnote="${esc(n.program_id)}">✏️ 編輯此計畫</button>
        </div>
      </div>`;
    }
    // 舊制自由文字回報，維持原樣
    return `<div class="queue-card" data-id="${esc(n.id)}">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span class="rev-type-badge">${esc(n.type)}</span>
      </div>
      <div class="q-brand" style="margin-top:8px;">計畫：${prog}</div>
      <div class="q-section"><b>回報內容</b><div>${esc(n.content)}</div></div>
      <div class="q-actions">
        <button class="btn approve" data-editnote="${esc(n.program_id)}">✏️ 編輯此計畫</button>
        <button class="btn" data-noteok="${esc(n.id)}" style="background:#0f8a5f;color:#fff;">✓ 已處理</button>
        <button class="btn reject" data-notereject="${esc(n.id)}">✕ 退回</button>
      </div>
    </div>`;
  }
  // 待審清單原始資料（採用時要拿 suggest 值）
  let pendingNotesCache = [];
  function bindNoteActions() {
    document.querySelectorAll("[data-editnote]").forEach(b => b.onclick = () => {
      // 帶去前台該計畫的編輯（管理員登入態同一 session）
      location.href = "index.html?p=" + encodeURIComponent(b.dataset.editnote) + "&edit=1";
    });
    document.querySelectorAll("[data-noteok]").forEach(b => b.onclick = async () => {
      b.disabled = true; await DB.resolveNote(b.dataset.noteok, "accepted"); toast("已標記為處理完成 ✓"); loadQueue();
    });
    document.querySelectorAll("[data-notereject]").forEach(b => b.onclick = async () => {
      b.disabled = true; await DB.resolveNote(b.dataset.notereject, "rejected"); toast("已退回"); loadQueue();
    });
    // 逐格採用：先寫進計畫本體，再標記 accepted（+10 積分靠 accepted）
    document.querySelectorAll("[data-applynote]").forEach(b => b.onclick = async () => {
      const n = pendingNotesCache.find(x => x.id === b.dataset.applynote);
      if (!n) { toast("找不到這筆建議，請重新整理"); return; }
      b.disabled = true; b.textContent = "採用中…";
      try {
        await DB.applyNoteField(b.dataset.pid, b.dataset.nf, n.suggest);
        await DB.resolveNote(n.id, "accepted");
        toast("已採用，計畫已更新 ✓（提報人 +10 分）");
        loadQueue();
      } catch (err) {
        toast(err.message || "採用失敗");
        b.disabled = false; b.textContent = "✓ 採用並更新計畫";
      }
    });
  }

  // ---- 數據總覽 ----
  async function renderStats() {
    const queue = document.getElementById("queue");
    queue.innerHTML = '<div class="admin-empty">載入中…</div>';
    let s = {}, wishes = [];
    try { s = await DB.getAdminStats() || {}; } catch (e) { queue.innerHTML = `<div class="admin-empty">數據載入失敗：${esc(e.message)}</div>`; return; }
    try { wishes = await DB.getBrandWishes() || []; } catch {}
    const tile = (label, val, hint) => `<div class="stat-tile"><b>${val ?? "—"}</b><span>${label}</span>${hint ? `<small>${hint}</small>` : ""}</div>`;
    const wishRows = wishes.length
      ? wishes.slice(0, 15).map((w, i) => `<tr><td>${i + 1}</td><td>${esc(w.brand_name)}</td><td><b>${w.votes}</b> 票</td></tr>`).join("")
      : `<tr><td colspan="3" style="color:var(--ink-soft);text-align:center;padding:20px;">還沒有人許願</td></tr>`;
    queue.innerHTML = `
      <div class="stat-grid four">
        ${tile("註冊人數", s.users)}
        ${tile("計畫上架中", s.programs_live)}
        ${tile("收藏總數", s.favorites)}
        ${tile("大使名片", s.profiles_live)}
      </div>
      <h3 style="margin:28px 0 12px;">🪄 廠商許願排行（開發名單）</h3>
      <div class="queue-card" style="padding:0;overflow:hidden;">
        <table class="cmp-table" style="min-width:auto;">
          <tr><th style="width:48px;">#</th><th>品牌</th><th style="width:90px;">票數</th></tr>
          ${wishRows}
        </table>
      </div>`;
    refreshBadges();
  }

  // ---- 心得文章（學生投稿的大使心得，v57）----
  // 通過上架只是把資料庫狀態改成 live；文章頁是 GitHub Action 產的（每 6 小時，或手動 Run workflow）。
  let storyView = "pending";     // pending（待審核）/ live（已上架）
  const STORY_QS = window.STORY_QUESTIONS || [];
  const storyCache = new Map();
  const WORKFLOW_URL = "https://github.com/nicolas5288-commits/campus-x/actions/workflows/build-program-pages.yml";
  function storyChars(s) {
    return STORY_QS.reduce((n, q) => n + Array.from(String((s.answers || {})[q.key] || "").trim()).length, 0);
  }
  function storyBodyHTML(s) {
    return STORY_QS.map((q, i) => {
      const img = s.images && s.images[q.key];
      return `<div class="q-section"><b>${i + 1}. ${esc(q.heading)}</b>
        <div class="story-rev-text">${esc((s.answers && s.answers[q.key]) || "")}</div>
        ${img && img.path ? `<img class="story-rev-img" alt="" data-story-img="${attr(img.path)}" />${img.caption ? `<div class="story-rev-cap">照片說明：${esc(img.caption)}</div>` : ""}` : ""}
      </div>`;
    }).join("");
  }
  function storyCard(s) {
    // 預設代稱：story-＋編號前 8 碼。下架後重送的沿用原本的代稱，舊連結才不會失效。
    const defaultSlug = s.slug || ("story-" + String(s.id).replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase());
    return `<div class="queue-card" data-id="${attr(s.id)}">
      <h3>${esc(s.title)}</h3>
      <div class="q-brand">作者：${esc(s.author_name)}　·　計畫：${esc(s.program_name)}${s.program_id ? "" : "（站上沒有這個計畫，不會連到計畫頁）"}　·　共 ${storyChars(s)} 個字</div>
      ${storyBodyHTML(s)}
      <label class="story-slug">文章網址 uniembassy.tw/blog/<input type="text" data-sslug="${attr(s.id)}" value="${attr(defaultSlug)}" maxlength="60" spellcheck="false" autocapitalize="off" />/</label>
      <div style="font-size:12.5px;color:var(--ink-soft);margin-top:4px;">只能用小寫英文、數字和連字號。想好記可以改（例：itri-ambassador-story）；上架後就不要再改，舊連結會失效。</div>
      <div class="q-actions">
        <button class="btn approve" data-sapprove="${attr(s.id)}">✓ 通過上架</button>
        <button class="btn reject" data-sreject="${attr(s.id)}">✕ 退回</button>
        <button class="btn danger" data-sdel="${attr(s.id)}">🗑️ 永久刪除</button>
      </div>
    </div>`;
  }
  function liveStoryCard(s) {
    return `<div class="queue-card" data-id="${attr(s.id)}">
      <h3>${esc(s.title)}</h3>
      <div class="q-brand">作者：${esc(s.author_name)}　·　計畫：${esc(s.program_name)}　·　上架於 ${esc(String(s.published_at || "").slice(0, 10))}</div>
      <div class="q-section"><b>文章網址</b><div><a href="/blog/${attr(s.slug)}/" target="_blank" rel="noopener">uniembassy.tw/blog/${esc(s.slug)}/</a> <span data-spage="${attr(s.slug)}" style="margin-left:6px;color:var(--ink-soft);font-size:13px;"></span></div></div>
      <div class="q-actions">
        <button class="btn reject" data-sunpub="${attr(s.id)}">⬇️ 下架</button>
        <button class="btn danger" data-sdel="${attr(s.id)}">🗑️ 永久刪除</button>
      </div>
    </div>`;
  }
  function bindStoryActions(sub) {
    sub.querySelectorAll("[data-sapprove]").forEach(b => b.onclick = async () => {
      const id = b.dataset.sapprove;
      const story = storyCache.get(id);
      const slug = sub.querySelector(`[data-sslug="${CSS.escape(id)}"]`).value.trim().toLowerCase();
      b.disabled = true;
      try {
        // 跟站方寫的文章撞名的話，這篇會產不出頁面，先擋下來。
        // 清單裡標 submitted 的是投稿產出來的頁面：下架後重新上架、沿用自己原本的代稱不算撞名
        // （投稿之間的撞名由資料庫擋）。站方文章用掉的代稱，就算是它原本的也要換。
        const reusingOwn = !!(story && story.slug === slug);
        // 清單讀不到就先不上架：沒確認過就放行，撞名的那篇會拿到積分卻永遠沒有頁面
        const taken = await fetch("/blog/posts.json", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
        if (!Array.isArray(taken)) throw new Error("現在讀不到文章清單，沒辦法確認網址代稱有沒有重複，請稍後再試");
        if (taken.some(p => p.slug === slug && !(p.submitted && reusingOwn))) {
          throw new Error("這個網址代稱已經有文章在用，換一個");
        }
        await DB.approveStory(id, slug);
        toast("已通過 ✓ 文章頁最慢 6 小時內自動上線");
      } catch (e) { toast(e.message || "上架失敗"); b.disabled = false; return; }
      renderStoriesTab();
    });
    sub.querySelectorAll("[data-sreject]").forEach(b => b.onclick = async () => {
      const reason = prompt("退回原因（作者會在會員頁看到，寫清楚要改哪裡）：") ?? null;
      if (reason === null) return;
      b.disabled = true;
      try { await DB.rejectStory(b.dataset.sreject, reason); toast("已退回"); }
      catch (e) { toast("退回失敗：" + e.message); b.disabled = false; return; }
      renderStoriesTab();
    });
    sub.querySelectorAll("[data-sunpub]").forEach(b => b.onclick = async () => {
      const reason = prompt("下架原因（作者會在會員頁看到，可以修改後重新送審）：\n\n文章頁會在下次自動產頁時移除，最慢 6 小時。") ?? null;
      if (reason === null) return;
      b.disabled = true;
      try { await DB.rejectStory(b.dataset.sunpub, reason); toast("已下架，文章頁最慢 6 小時內移除"); }
      catch (e) { toast("下架失敗：" + e.message); b.disabled = false; return; }
      renderStoriesTab();
    });
    sub.querySelectorAll("[data-sdel]").forEach(b => b.onclick = async () => {
      if (!confirm("永久刪除這篇心得文章？\n\n此動作無法復原，文字和照片都會從資料庫徹底移除。\n若只是不想上架，請改用「退回」或「下架」。")) return;
      b.disabled = true;
      try { await DB.deleteStory(b.dataset.sdel); toast("已永久刪除 🗑️"); }
      catch (e) { toast("刪除失敗：" + e.message); b.disabled = false; return; }
      renderStoriesTab();
    });
  }
  async function renderStoriesTab() {
    const queue = document.getElementById("queue");
    let pendingN = 0;
    try { pendingN = (await DB.getPendingStories()).length; } catch {}
    updateBadge("badgeS", pendingN);
    const subBadge = (n) => n > 0 ? `<span class="badge">${n}</span>` : "";
    queue.innerHTML = `
      <div class="sub-tabs">
        <button class="sub-tab ${storyView === "pending" ? "active" : ""}" data-sv="pending">待審核 ${subBadge(pendingN)}</button>
        <button class="sub-tab ${storyView === "live" ? "active" : ""}" data-sv="live">已上架</button>
      </div>
      <div id="storySub"><div class="admin-empty">載入中…</div></div>`;
    queue.querySelectorAll("[data-sv]").forEach(b => b.onclick = () => { storyView = b.dataset.sv; renderStoriesTab(); });
    const sub = document.getElementById("storySub");
    try {
      const list = storyView === "pending" ? await DB.getPendingStories() : await DB.getLiveStoriesAdmin();
      storyCache.clear();
      list.forEach(s => storyCache.set(String(s.id), s));
      if (storyView === "pending") {
        sub.innerHTML = list.length ? list.map(storyCard).join("") : '<div class="admin-empty">目前沒有待審的心得文章 🎉</div>';
      } else {
        sub.innerHTML = `<p class="exp-intro">通過後文章頁由系統自動產生，最慢 6 小時出現。想馬上上線：到 <a href="${WORKFLOW_URL}" target="_blank" rel="noopener">GitHub Actions「產生計畫獨立頁」</a>按 Run workflow，約 1 分鐘。</p>` +
          (list.length ? list.map(liveStoryCard).join("") : '<div class="admin-empty">還沒有上架的心得文章</div>');
      }
      // 照片用 DOM 設 src（路徑不拼進 HTML 字串）
      sub.querySelectorAll("[data-story-img]").forEach(img => { img.src = DB.storyImageUrl(img.dataset.storyImg); });
      bindStoryActions(sub);
      // 已上架：順便看文章頁產出來了沒
      sub.querySelectorAll("[data-spage]").forEach(async (el) => {
        try {
          const res = await fetch(`/blog/${encodeURIComponent(el.dataset.spage)}/`, { method: "HEAD", cache: "no-store" });
          el.textContent = res.ok ? "✅ 頁面已上線" : "⏳ 頁面還沒產生";
        } catch { el.textContent = ""; }
      });
    } catch (err) { sub.innerHTML = `<div class="admin-empty">載入失敗：${esc(err.message)}</div>`; }
  }

  // ---- 名片卡 ----
  function profileCard(p) {
    const avatarHtml = p.avatar_url
      ? `<img src="${Safe.src(p.avatar_url)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`
      : esc(p.avatar || "👤");
    return `<div class="queue-card" data-id="${esc(p.id)}">
      <div style="display:flex;gap:12px;align-items:center;">
        <div class="pc-avatar" style="overflow:hidden;">${avatarHtml}</div>
        <div style="flex:1;"><h3>${esc(p.nickname)}</h3><div class="q-brand">${esc(p.school || "")} ${esc(p.grade || "")}</div></div>
      </div>
      <div class="q-section"><b>介紹</b><div>${esc(p.headline || "")}</div></div>
      ${(p.skills && p.skills.length) ? `<div class="q-section"><b>專長</b><div>${p.skills.map(esc).join("、")}</div></div>` : ""}
      ${(p.experiences && p.experiences.length) ? `<div class="q-section"><b>經歷</b><div>${p.experiences.map(e => esc(e.programName) + (e.cohort ? "（" + esc(e.cohort) + "）" : "")).join("、")}</div></div>` : ""}
      <div class="q-section"><b>IG</b><div>${p.igUrl ? esc(p.igUrl) + (p.contactOpen ? "（開放聯繫）" : "（未開放）") : "未填"}</div></div>
      <div class="q-actions">
        <button class="btn approve" data-napprove="${esc(p.id)}">✓ 通過上架</button>
        <button class="btn reject" data-nreject="${esc(p.id)}">✕ 退回</button>
        <button class="btn danger" data-delprof="${esc(p.id)}">🗑️ 永久刪除</button>
      </div>
    </div>`;
  }
  function bindProfileActions() {
    document.querySelectorAll("[data-napprove]").forEach(b => b.onclick = async () => {
      b.disabled = true; await DB.approveProfile(b.dataset.napprove); toast("名片已通過 ✓"); loadQueue();
    });
    document.querySelectorAll("[data-nreject]").forEach(b => b.onclick = async () => {
      const reason = prompt("退回原因（選填，大使會在會員頁看到）：") ?? null;
      if (reason === null) return;
      b.disabled = true;
      const r = await DB.rejectProfile(b.dataset.nreject, reason);
      toast(r && r.reasonSkipped ? "已退回，但原因沒存到 —— 請先跑 schema_v17_profile_edit.sql" : "已退回");
      loadQueue();
    });
    document.querySelectorAll("[data-delprof]").forEach(b => b.onclick = async () => {
      if (!confirm("永久刪除這張名片？\n\n此動作無法復原，資料會從資料庫徹底移除。\n若只是不想上架，請改用「退回」。")) return;
      b.disabled = true;
      try { await DB.deleteProfile(b.dataset.delprof); toast("已永久刪除 🗑️"); }
      catch (e) { toast("刪除失敗：" + e.message); b.disabled = false; return; }
      renderProfilesTab();
    });
  }

  // ---- 大使名片 tab：三檢視（待審核 / 已上架 / 檢舉）----
  async function renderProfilesTab() {
    const queue = document.getElementById("queue");
    let pendingN = 0, reportN = 0;
    try { pendingN = (await DB.getPendingProfiles()).length; } catch {}
    try { reportN = (await DB.getPendingReports()).length; } catch {}
    updateBadge("badgeN", pendingN + reportN);
    const subBadge = (n) => n > 0 ? `<span class="badge">${n}</span>` : "";
    queue.innerHTML = `
      <div class="sub-tabs">
        <button class="sub-tab ${profileView === "pending" ? "active" : ""}" data-pv="pending">待審核 ${subBadge(pendingN)}</button>
        <button class="sub-tab ${profileView === "live" ? "active" : ""}" data-pv="live">已上架</button>
        <button class="sub-tab ${profileView === "report" ? "active" : ""}" data-pv="report">檢舉 ${subBadge(reportN)}</button>
      </div>
      <div id="profSub"><div class="admin-empty">載入中…</div></div>`;
    queue.querySelectorAll("[data-pv]").forEach(b => b.onclick = () => { profileView = b.dataset.pv; renderProfilesTab(); });
    const sub = document.getElementById("profSub");
    try {
      if (profileView === "pending") {
        const list = await DB.getPendingProfiles();
        sub.innerHTML = list.length ? list.map(profileCard).join("") : '<div class="admin-empty">目前沒有待審的名片 🎉</div>';
        bindProfileActions();
      } else if (profileView === "live") {
        const list = await DB.getLiveProfilesAdmin();
        sub.innerHTML = list.length ? list.map(liveProfileCard).join("") : '<div class="admin-empty">目前沒有已上架的名片</div>';
        bindLiveProfileActions();
      } else {
        const list = await DB.getPendingReports();
        sub.innerHTML = list.length ? list.map(reportCard).join("") : '<div class="admin-empty">目前沒有待處理的檢舉 🎉</div>';
        bindReportActions();
      }
    } catch (err) { sub.innerHTML = `<div class="admin-empty">載入失敗：${esc(err.message)}</div>`; }
  }
  function liveProfileCard(p) {
    const avatarHtml = p.avatar_url
      ? `<img src="${Safe.src(p.avatar_url)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`
      : esc(p.avatar || "👤");
    // 上架後本人改過的名片標一下（改動直接生效不重審，所以這裡供抽查；不當內容可下架）
    const edited = p.edited_at
      ? `<span class="rev-type-badge" style="background:#fff6d9;color:#7a5a00;border:1px solid #ffe28a;">✏️ ${relDays(p.edited_at)}修改過</span>`
      : "";
    return `<div class="queue-card" data-id="${esc(p.id)}">
      ${edited}
      <div style="display:flex;gap:12px;align-items:center;margin-top:${edited ? "8px" : "0"};">
        <div class="pc-avatar" style="overflow:hidden;">${avatarHtml}</div>
        <div style="flex:1;"><h3>${esc(p.nickname)}</h3><div class="q-brand">${esc(p.school || "")} ${esc(p.grade || "")}</div></div>
      </div>
      <div class="q-section"><b>介紹</b><div>${esc(p.headline || "")}</div></div>
      ${(p.skills && p.skills.length) ? `<div class="q-section"><b>專長</b><div>${p.skills.map(esc).join("、")}</div></div>` : ""}
      <div class="q-actions">
        <button class="btn reject" data-remove="${esc(p.id)}">⬇️ 下架這張名片</button>
      </div>
    </div>`;
  }
  function bindLiveProfileActions() {
    document.querySelectorAll("[data-remove]").forEach(b => b.onclick = async () => {
      if (!confirm("確定下架這張名片？資料會保留、之後可救回，名片牆會立即看不到。")) return;
      b.disabled = true; await DB.removeProfile(b.dataset.remove); toast("已下架"); renderProfilesTab();
    });
  }
  function reportCard(r) {
    const p = r.profiles;
    const target = p
      ? `<div class="q-brand">被檢舉名片：<b>${esc(p.nickname)}</b>｜${esc(p.school || "")}　<span class="tag">${p.status === "live" ? "上架中" : esc(p.status)}</span></div>
         <div class="q-section"><b>名片介紹</b><div>${esc(p.headline || "")}</div></div>`
      : `<div class="q-brand">被檢舉名片：（已不存在）</div>`;
    return `<div class="queue-card" data-id="${esc(r.id)}">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <span class="rev-type-badge">🚩 ${esc(r.reason)}</span>
      </div>
      ${target}
      ${r.content ? `<div class="q-section"><b>檢舉補充</b><div>${esc(r.content)}</div></div>` : ""}
      <div class="q-actions">
        ${p && p.status === "live" ? `<button class="btn reject" data-rmreport="${esc(r.id)}" data-pid="${esc(p.id)}">⬇️ 下架該名片＋結案</button>` : ""}
        <button class="btn approve" data-rresolve="${esc(r.id)}">✓ 結案（不下架）</button>
        <button class="btn ghost sm" data-rdismiss="${esc(r.id)}">駁回檢舉</button>
      </div>
    </div>`;
  }
  function bindReportActions() {
    document.querySelectorAll("[data-rmreport]").forEach(b => b.onclick = async () => {
      if (!confirm("下架這張名片並將檢舉結案？")) return;
      b.disabled = true;
      await DB.removeProfile(b.dataset.pid);
      await DB.resolveReport(b.dataset.rmreport, "resolved");
      toast("已下架並結案 ✓"); renderProfilesTab();
    });
    document.querySelectorAll("[data-rresolve]").forEach(b => b.onclick = async () => {
      b.disabled = true; await DB.resolveReport(b.dataset.rresolve, "resolved"); toast("已結案 ✓"); renderProfilesTab();
    });
    document.querySelectorAll("[data-rdismiss]").forEach(b => b.onclick = async () => {
      b.disabled = true; await DB.resolveReport(b.dataset.rdismiss, "dismissed"); toast("已駁回檢舉"); renderProfilesTab();
    });
  }

  // ---- 許願池 tab ----
  async function renderWishes() {
    const queue = document.getElementById("queue");
    queue.innerHTML = '<div class="admin-empty">載入中…</div>';
    let brand = [], feature = [];
    try { brand = await DB.getBrandWishes() || []; } catch (e) {}
    try { feature = await DB.getFeatureWishesAdmin() || []; } catch (e) {}
    const brandRows = brand.length
      ? brand.map((w, i) => `<tr><td>${i + 1}</td><td>${esc(w.brand_name)}${w.reason ? `<div style="color:var(--ink-soft);font-size:12.5px;margin-top:2px;">${esc(w.reason)}</div>` : ""}</td><td><b>${w.votes}</b> 票</td><td>${esc(w.anonymous ? "匿名" : (w.byName || "會員"))}</td><td><button class="mini-del" data-delbrand="${esc(w.id)}" title="刪除">🗑️</button></td></tr>`).join("")
      : `<tr><td colspan="5" style="color:var(--ink-soft);text-align:center;padding:20px;">還沒有人許願品牌</td></tr>`;
    const featureRows = feature.length
      ? feature.map((w) => `<div class="queue-card" data-id="${esc(w.id)}" style="margin-bottom:10px;">
          <div class="q-section" style="border:none;padding:0;"><div>${esc(w.content)}</div></div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px;">
            <span style="color:var(--ink-soft);font-size:12.5px;">${esc((w.created_at || "").slice(0, 10))}</span>
            <button class="mini-del" data-delfeat="${esc(w.id)}" title="刪除">🗑️ 刪除</button>
          </div></div>`).join("")
      : `<div class="admin-empty">目前沒有功能許願</div>`;
    queue.innerHTML = `
      <h3 style="margin:8px 0 12px;">🏢 廠商許願排行（公開牆）</h3>
      <div class="queue-card" style="padding:0;overflow:hidden;">
        <table class="cmp-table" style="min-width:auto;">
          <tr><th style="width:40px;">#</th><th>品牌</th><th style="width:70px;">票數</th><th style="width:90px;">發起人</th><th style="width:44px;"></th></tr>
          ${brandRows}
        </table>
      </div>
      <h3 style="margin:28px 0 12px;">💡 功能許願（私密）</h3>
      ${featureRows}`;
    queue.querySelectorAll("[data-delbrand]").forEach(b => b.onclick = async () => {
      if (!confirm("刪除這則品牌許願？連同它的票數一起移除。")) return;
      b.disabled = true; await DB.deleteBrandWish(b.dataset.delbrand); toast("已刪除"); renderWishes();
    });
    queue.querySelectorAll("[data-delfeat]").forEach(b => b.onclick = async () => {
      if (!confirm("刪除這則功能許願？")) return;
      b.disabled = true; await DB.deleteFeatureWish(b.dataset.delfeat); toast("已刪除"); renderWishes();
    });
  }

  // ---- 活動卡 ----
  function eventCard(e) {
    const host = e.hostName || (e.hostId === "me" ? "你（本機）" : "會員");
    return `<div class="queue-card" data-id="${esc(e.id)}">
      <span class="rev-type-badge">${esc(e.type)}</span>
      <h3 style="margin-top:8px;">${esc(e.title)}</h3>
      <div class="q-brand">發起人：${esc(host)}</div>
      <div class="q-meta">
        <span class="tag">🗓️ ${esc(e.eventAt || "待定")}</span>
        <span class="tag">${e.locationType === "online" ? "線上" : "線下"}</span>
        <span class="tag">📍 ${esc(e.location || "待定")}</span>
        <span class="tag">上限 ${e.capacity || "—"}</span>
        <span class="tag">💰 ${esc(e.fee || "免費")}</span>
      </div>
      <div class="q-section"><b>說明</b><div>${esc(e.description || "")}</div></div>
      ${e.signupUrl ? `<div class="q-section"><b>報名連結</b><div><a href="${Safe.href(e.signupUrl)}" target="_blank" rel="noopener">${esc(e.signupUrl)}</a></div></div>` : ""}
      <div class="q-actions">
        <button class="btn approve" data-eapprove="${esc(e.id)}">✓ 通過上架</button>
        <button class="btn reject" data-ereject="${esc(e.id)}">✕ 退回</button>
        <button class="btn danger" data-dele="${esc(e.id)}">🗑️ 永久刪除</button>
      </div>
    </div>`;
  }
  function bindEventActions() {
    document.querySelectorAll("[data-eapprove]").forEach(b => b.onclick = async () => {
      b.disabled = true; await DB.approveEvent(b.dataset.eapprove); toast("活動已通過 ✓"); loadQueue();
    });
    document.querySelectorAll("[data-ereject]").forEach(b => b.onclick = async () => {
      if (!confirm("確定退回這場活動？")) return;
      b.disabled = true; await DB.rejectEvent(b.dataset.ereject); toast("已退回"); loadQueue();
    });
    document.querySelectorAll("[data-dele]").forEach(b => b.onclick = async () => {
      if (!confirm("永久刪除這場活動？\n\n此動作無法復原，資料會從資料庫徹底移除（連同它的報名紀錄）。\n若只是不想上架，請改用「退回」。")) return;
      b.disabled = true;
      try { await DB.deleteEvent(b.dataset.dele); toast("已永久刪除 🗑️"); }
      catch (e) { toast("刪除失敗：" + e.message); b.disabled = false; return; }
      loadQueue();
    });
  }

  // 上架成功 → 自動寄通知信給廠商（背景執行，結果用 toast 回報，不擋審核流程）
  async function notifyAndReport(id) {
    const r = await DB.notifyApproved(id);
    if (r.sent) toast(`📧 上架通知信已寄給 ${r.to}`);
    else if (r.skipped === "no_email") toast("這筆沒留 Email，未寄通知信（改用下面的複製訊息通知）");
    else if (r.skipped === "already_sent") toast("先前已寄過通知信，不重寄");
    else if (r.skipped === "local") { /* 本機模式安靜跳過 */ }
    else if (r.error) toast("⚠️ 通知信寄送失敗：" + r.error);
  }

  // 上架成功 → 一鍵複製「給廠商的上架通知＋專屬連結」（貼 LINE / Email 都可）
  function offerVendorNotice(id, brand, title, slug) {
    const cached = pendingProgramsCache.find((x) => x.id === id);
    if (!brand && cached) { brand = cached.brand; title = cached.title; }
    if (slug === undefined) slug = cached && cached.slug;
    const url = "https://uniembassy.tw/p/" + encodeURIComponent(slug || id) + "/";
    const label = brand ? brand + "｜" + (title || "") : "您的校園大使計畫";
    const msg = `您好，「${label}」已在 UniEmbassy 正式上架 🎉\n這是專屬頁面連結，打開就會直接看到您的招募資訊，歡迎分享到官網、社群或給有興趣的同學：\n${url}`;
    if (!confirm("要複製「給廠商的上架通知＋專屬連結」嗎？\n\n" + msg)) return;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(msg)
        .then(() => toast("通知訊息已複製 📋"))
        .catch(() => prompt("手動複製：", msg));
    } else {
      prompt("手動複製：", msg);
    }
  }

  // ---- 計畫投稿 tab：雙檢視（待審核 / 已上架），仿大使名片 tab ----
  async function renderProgramsTab() {
    const queue = document.getElementById("queue");
    let pendingN = 0;
    try { pendingN = (await DB.getPendingPrograms()).length; } catch {}
    updateBadge("badgeP", pendingN);
    const subBadge = (n) => n > 0 ? `<span class="badge">${n}</span>` : "";
    queue.innerHTML = `
      <div class="sub-tabs">
        <button class="sub-tab ${programView === "pending" ? "active" : ""}" data-pgv="pending">待審核 ${subBadge(pendingN)}</button>
        <button class="sub-tab ${programView === "live" ? "active" : ""}" data-pgv="live">已上架</button>
      </div>
      <div id="progSub"><div class="admin-empty">載入中…</div></div>`;
    queue.querySelectorAll("[data-pgv]").forEach(b => b.onclick = () => { programView = b.dataset.pgv; renderProgramsTab(); });
    const sub = document.getElementById("progSub");
    try {
      if (programView === "pending") {
        const list = await DB.getPendingPrograms();
        pendingProgramsCache = list;
        sub.innerHTML = list.length
          ? list.map(programCard).join("")
          : '<div class="admin-empty">目前沒有待審的投稿 🎉</div>';
        bindProgramActions();
        fillIgThumbs(); // 背景排 IG 輪播縮圖，不擋審核操作
      } else {
        const list = await DB.getPrograms();
        liveProgramsCache = list;
        sub.innerHTML = list.length
          ? list.map(liveProgramCard).join("")
          : '<div class="admin-empty">目前沒有已上架的計畫</div>';
        bindLiveProgramActions();
      }
    } catch (err) { sub.innerHTML = `<div class="admin-empty">載入失敗：${esc(err.message)}</div>`; }
  }
  function liveProgramCard(p) {
    return `<div class="queue-card" data-id="${esc(p.id)}">
      <div style="display:flex;gap:12px;align-items:start;">
        <div class="card-emoji">${esc(p.emoji || "📌")}</div>
        <div style="flex:1;">
          <h3>${esc(p.title)}</h3>
          <div class="q-brand">${esc(p.brand)}</div>
        </div>
      </div>
      <div class="q-meta">
        <span class="tag ${p.paid ? "paid" : "unpaid"}">${p.paid ? "有薪" : "無薪"}</span>
        <span class="tag">${esc(p.category)}</span>
        ${p.location ? `<span class="tag">${esc(p.location)}</span>` : ""}
        ${p.deadline ? `<span class="tag">截止 ${esc(p.deadline)}</span>` : ""}
      </div>
      <div class="q-actions">
        <button class="btn" data-editp="${esc(p.id)}" style="background:#fff;color:var(--ink);border-color:var(--line-strong);">✏️ 編輯</button>
        <button class="btn ghost" data-igopen="${esc(p.id)}">📸 IG 素材</button>
        <button class="btn reject" data-unpub="${esc(p.id)}">⬇️ 下架</button>
        <button class="btn danger" data-dellive="${esc(p.id)}">🗑️ 永久刪除</button>
      </div>
    </div>`;
  }
  function bindLiveProgramActions() {
    document.querySelectorAll("[data-editp]").forEach(b => b.onclick = () => openEditProgram(b.dataset.editp));
    document.querySelectorAll("[data-unpub]").forEach(b => b.onclick = async () => {
      const reason = prompt("下架原因（選填；廠商在查稿頁會看到「退回＋原因」）：") ?? null;
      if (reason === null) return;
      b.disabled = true;
      try { await DB.rejectProgram(b.dataset.unpub, reason); toast("已下架 ⬇️"); }
      catch (e) { toast("下架失敗：" + e.message); b.disabled = false; return; }
      renderProgramsTab();
    });
    document.querySelectorAll("[data-dellive]").forEach(b => b.onclick = async () => {
      if (!confirm("永久刪除這筆「已上架」的計畫？\n\n此動作無法復原：計畫連同它的收藏、心得、回報會一併從資料庫徹底刪除；獨立頁會在下次自動重生時移除。\n若只是暫時不想展示，請改用「下架」（資料保留、可再上架）。")) return;
      b.disabled = true;
      try { await DB.deleteProgram(b.dataset.dellive); toast("已永久刪除 🗑️"); }
      catch (e) { toast("刪除失敗：" + e.message); b.disabled = false; return; }
      renderProgramsTab();
    });
  }

  function bindProgramActions() {
    document.querySelectorAll("[data-editp]").forEach(b => b.onclick = () => openEditProgram(b.dataset.editp));
    document.querySelectorAll("[data-approve]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      await DB.approveProgram(b.dataset.approve);
      toast("已通過上架 ✓");
      notifyAndReport(b.dataset.approve);
      offerVendorNotice(b.dataset.approve);
      loadQueue();
    });
    document.querySelectorAll("[data-reject]").forEach(b => b.onclick = async () => {
      const reason = prompt("退回原因（選填，會記錄下來）：") ?? null;
      if (reason === null) return;
      b.disabled = true;
      await DB.rejectProgram(b.dataset.reject, reason);
      toast("已退回"); loadQueue();
    });
    document.querySelectorAll("[data-delp]").forEach(b => b.onclick = async () => {
      if (!confirm("永久刪除這筆計畫投稿？\n\n此動作無法復原，資料會從資料庫徹底移除（連同它的收藏、心得、回報一併清除）。\n若只是不想上架，請改用「退回」。")) return;
      b.disabled = true;
      try { await DB.deleteProgram(b.dataset.delp); toast("已永久刪除 🗑️"); }
      catch (e) { toast("刪除失敗：" + e.message); b.disabled = false; return; }
      loadQueue();
    });
  }

  // ---- IG 輪播素材：投稿卡自動排縮圖、modal 預覽＋下載＋文案（carousel.js）----
  const igCache = {}; // 計畫 id → { key: 資料快照, promise: {blobs, urls, caption} }；資料沒變就不重排
  function findProgram(id) {
    return pendingProgramsCache.find((x) => x.id === id) || liveProgramsCache.find((x) => x.id === id);
  }
  function igKit(p) {
    const key = JSON.stringify(p);
    const hit = igCache[p.id];
    if (hit && hit.key === key) return hit.promise;
    if (hit) hit.promise.then((k) => k.urls.forEach((u) => URL.revokeObjectURL(u))).catch(() => {});
    const promise = (async () => {
      const blobs = await window.Carousel.toBlobs(await window.Carousel.render(p));
      return { blobs, urls: blobs.map((b) => URL.createObjectURL(b)), caption: window.Carousel.caption(p) };
    })();
    igCache[p.id] = { key, promise };
    promise.catch(() => { if (igCache[p.id] && igCache[p.id].promise === promise) delete igCache[p.id]; });
    return promise;
  }
  async function fillIgThumbs() {
    if (!window.Carousel) return;
    for (const el of document.querySelectorAll("[data-igthumbs]")) {
      const p = findProgram(el.dataset.igthumbs);
      if (!p) continue;
      try {
        const kit = await igKit(p);
        el.innerHTML = kit.urls.map((u, i) => `<img src="${u}" alt="第 ${i + 1} 張" data-igopen="${esc(p.id)}" data-igidx="${i}" />`).join("");
      } catch (e) {
        el.innerHTML = `<span class="ig-loading">排版失敗：${esc(e.message)}</span>`;
      }
    }
  }
  function igFileBase(p) {
    return "UniEmbassy_" + window.Carousel.brandName(p).replace(/[\\/:*?"<>|\s]+/g, "") + "_IG輪播";
  }
  function saveBlob(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  let jszipLoading = null;
  function loadJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (!jszipLoading) {
      jszipLoading = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
        s.onload = () => (window.JSZip ? resolve(window.JSZip) : reject(new Error("zip 工具載入失敗")));
        s.onerror = () => { jszipLoading = null; reject(new Error("zip 工具載入失敗")); };
        document.head.appendChild(s);
      });
    }
    return jszipLoading;
  }
  async function igDownload(p, btn) {
    if (btn) btn.disabled = true;
    try {
      const kit = await igKit(p);
      const base = igFileBase(p);
      const capText = document.getElementById("igKitMask").classList.contains("open") && igModalId === p.id
        ? document.getElementById("igKitCap").value : kit.caption;
      try {
        const JSZip = await loadJSZip();
        const zip = new JSZip();
        kit.blobs.forEach((b, i) => zip.file(`${String(i + 1).padStart(2, "0")}.png`, b));
        zip.file("IG文案.txt", capText);
        saveBlob(await zip.generateAsync({ type: "blob" }), base + ".zip");
        toast(`已下載 ${kit.blobs.length} 張圖＋文案 ⬇️`);
      } catch (zipErr) {
        // zip 工具載不到 → 退回一張一張下載（瀏覽器可能會問一次「允許下載多個檔案」）
        for (let i = 0; i < kit.blobs.length; i++) {
          saveBlob(kit.blobs[i], `${base}_${String(i + 1).padStart(2, "0")}.png`);
          await new Promise((r) => setTimeout(r, 400));
        }
        toast(`已逐張下載 ${kit.blobs.length} 張圖 ⬇️`);
      }
    } catch (e) {
      toast("圖片產生失敗：" + e.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }
  async function igCopyCaption(p) {
    const text = Carousel.caption(p);
    if (await copyText(text)) toast("IG 文案已複製 📋");
    else openIgKit(p.id); // 複製被擋（例如非 https）→ 打開 modal 讓人手動選取
  }

  let igModalId = null;
  async function openIgKit(id, idx) {
    const p = findProgram(id);
    if (!p || !window.Carousel) return;
    igModalId = id;
    const strip = document.getElementById("igKitStrip");
    document.getElementById("igKitSub").textContent = `${p.brand || ""}｜${p.title || ""}`;
    document.getElementById("igKitCap").value = window.Carousel.caption(p);
    strip.innerHTML = '<span class="ig-loading">排版中…</span>';
    document.getElementById("igKitShare").style.display = "none";
    document.getElementById("igKitMask").classList.add("open");
    try {
      const kit = await igKit(p);
      if (igModalId !== id) return;
      strip.innerHTML = kit.urls.map((u, i) => `<img src="${u}" alt="第 ${i + 1} 張" />`).join("");
      if (idx) {
        const img = strip.children[+idx];
        if (img) img.onload = () => { strip.scrollLeft = img.offsetLeft - strip.offsetLeft; };
      }
      // 手機：系統分享面板可以一次存進相簿或直接丟 IG
      const files = kit.blobs.map((b, i) => new File([b], `${igFileBase(p)}_${i + 1}.png`, { type: "image/png" }));
      if (navigator.canShare && navigator.canShare({ files })) {
        const shareBtn = document.getElementById("igKitShare");
        shareBtn.style.display = "";
        shareBtn.onclick = async () => {
          const copied = await copyText(document.getElementById("igKitCap").value);
          try {
            await navigator.share({ files });
            if (copied) toast("文案已複製，發文時直接貼上 📋");
          } catch (e) { if (e.name !== "AbortError") toast("分享失敗：" + e.message); }
        };
      }
    } catch (e) {
      strip.innerHTML = `<span class="ig-loading">排版失敗：${esc(e.message)}</span>`;
    }
  }
  document.getElementById("igKitClose").onclick = () => { igModalId = null; document.getElementById("igKitMask").classList.remove("open"); };
  document.getElementById("igKitMask").onclick = (e) => { if (e.target.id === "igKitMask") { igModalId = null; e.currentTarget.classList.remove("open"); } };
  document.getElementById("igKitZip").onclick = (e) => { const p = findProgram(igModalId); if (p) igDownload(p, e.currentTarget); };
  document.getElementById("igKitCopy").onclick = async () => {
    const ta = document.getElementById("igKitCap");
    if (await copyText(ta.value)) toast("IG 文案已複製 📋");
    else { ta.focus(); ta.select(); toast("自動複製被擋，已幫你全選，按 Ctrl/⌘+C 複製"); }
  };
  // 投稿卡上的按鈕用事件委派（佇列每次重畫都換新 DOM）
  document.getElementById("queue").addEventListener("click", (e) => {
    const t = e.target.closest("[data-igopen],[data-igzip],[data-igcap]");
    if (!t) return;
    const id = t.dataset.igopen || t.dataset.igzip || t.dataset.igcap;
    const p = findProgram(id);
    if (!p) return;
    if (t.dataset.igopen) openIgKit(id, t.dataset.igidx);
    else if (t.dataset.igzip) igDownload(p, t);
    else igCopyCaption(p);
  });

  // ---- 補完 / 編輯計畫 modal ----
  (function initEditCat() {
    const sel = document.getElementById("apEditCat");
    (DB.CATEGORIES || []).forEach((c) => { const o = document.createElement("option"); o.value = c; o.textContent = c; sel.appendChild(o); });
  })();
  let editTargetId = null;
  function openEditProgram(id) {
    const p = pendingProgramsCache.find((x) => x.id === id) || liveProgramsCache.find((x) => x.id === id);
    if (!p) return;
    editTargetId = id;
    const f = document.getElementById("apEditForm");
    f.brand.value = p.brand || ""; f.emoji.value = p.emoji || ""; f.title.value = p.title || "";
    f.category.value = p.category || (DB.CATEGORIES || [])[0] || ""; f.location.value = p.location || "";
    f.summary.value = p.summary === "學生提報，資料待補完。" ? "" : (p.summary || "");
    apTasksList = window.RowList.mount(document.getElementById("apEditTasks"), { values: (p.tasks || []).slice(), placeholder: "例：經營校園社群" });
    apBenefitsList = window.RowList.mount(document.getElementById("apEditBenefits"), { values: (p.benefits || []).slice(), placeholder: "例：時薪 200 元" });
    f.eligibility.value = p.eligibility || ""; f.term.value = p.term || ""; f.deadline.value = p.deadline || "";
    f.paid.checked = !!p.paid; f.recruiting.checked = p.recruiting !== false;
    f.applyUrl.value = p.applyUrl || ""; f.sourceUrl.value = p.sourceUrl || ""; f.slug.value = p.slug || "";
    document.getElementById("apEditErr").textContent = "";
    document.getElementById("apEditMask").classList.add("open");
  }
  async function saveEditProgram(approve) {
    const f = document.getElementById("apEditForm");
    const errEl = document.getElementById("apEditErr");
    const lines = (v) => v.split("\n").map((x) => x.trim()).filter(Boolean);
    if (!f.brand.value.trim() || !f.title.value.trim()) { errEl.textContent = "品牌與標題為必填"; return; }
    const slug = f.slug.value.trim().toLowerCase();
    if (slug && !/^[a-z0-9][a-z0-9-]*$/.test(slug)) { errEl.textContent = "網址代稱只能用小寫英文、數字與連字號，且不能用連字號開頭"; return; }
    const btns = [document.getElementById("apEditSave"), document.getElementById("apEditSaveOnly")];
    btns.forEach((b) => b.disabled = true);
    errEl.textContent = "";
    try {
      const saved = await DB.updateProgram(editTargetId, {
        brand: f.brand.value.trim(), emoji: f.emoji.value.trim() || "📌", category: f.category.value,
        title: f.title.value.trim(), summary: f.summary.value.trim(),
        tasks: apTasksList.getValues(), benefits: apBenefitsList.getValues(),
        eligibility: f.eligibility.value.trim(), term: f.term.value.trim(),
        paid: f.paid.checked, location: f.location.value.trim(),
        deadline: f.deadline.value || null, recruiting: f.recruiting.checked,
        recruitNote: "", applyUrl: f.applyUrl.value.trim(), sourceUrl: f.sourceUrl.value.trim(),
        slug,
      });
      if (approve) await DB.approveProgram(editTargetId);
      document.getElementById("apEditMask").classList.remove("open");
      if (saved && saved.slugSkipped) toast("已儲存，但網址代稱沒存到 —— 請先跑 schema_v15_program_slug.sql");
      else toast(approve ? "已補完並上架 ✓" : "已儲存 ✓");
      if (approve) notifyAndReport(editTargetId);
      if (approve) offerVendorNotice(editTargetId, f.brand.value.trim(), f.title.value.trim(), saved && saved.slugSkipped ? null : slug);
      loadQueue();
    } catch (err) {
      const m = err.message || "儲存失敗";
      // slug 撞名時 Postgres 回的是 duplicate key，翻成人話
      errEl.textContent = /duplicate key|programs_slug_uniq/i.test(m)
        ? `網址代稱「${slug}」已經被其他計畫用了，請換一個`
        : m;
    }
    finally { btns.forEach((b) => b.disabled = false); }
  }
  document.getElementById("apEditClose").onclick = () => document.getElementById("apEditMask").classList.remove("open");
  document.getElementById("apEditMask").onclick = (e) => { if (e.target.id === "apEditMask") e.currentTarget.classList.remove("open"); };
  document.getElementById("apEditForm").onsubmit = (e) => { e.preventDefault(); saveEditProgram(true); };
  document.getElementById("apEditSaveOnly").onclick = () => saveEditProgram(false);
  function bindReviewActions() {
    document.querySelectorAll("[data-rapprove]").forEach(b => b.onclick = async () => {
      b.disabled = true;
      await DB.approveReview(b.dataset.rapprove);
      toast("心得已通過上架 ✓"); loadQueue();
    });
    document.querySelectorAll("[data-rreject]").forEach(b => b.onclick = async () => {
      const reason = prompt("退回原因（選填）：") ?? null;
      if (reason === null) return;
      b.disabled = true;
      await DB.rejectReview(b.dataset.rreject, reason);
      toast("已退回"); loadQueue();
    });
    document.querySelectorAll("[data-delr]").forEach(b => b.onclick = async () => {
      if (!confirm("永久刪除這則心得？\n\n此動作無法復原，資料會從資料庫徹底移除。\n若只是不想上架，請改用「退回」。")) return;
      b.disabled = true;
      try { await DB.deleteReview(b.dataset.delr); toast("已永久刪除 🗑️"); }
      catch (e) { toast("刪除失敗：" + e.message); b.disabled = false; return; }
      loadQueue();
    });
  }

  // ---- 團隊名單（只有 owner 看得到這個 tab）----
  // ---- ⏰ 過期待清 ----
  // 每天 09:17 GitHub Action 會把同一份清單寄到信箱；真正動資料只有這裡：勾選 → 按鈕 → confirm 才下架（status=closed）。
  let expiredView = "todo";        // todo（待清）/ closed（已下架）
  let expiredCache = [];
  const expiredPicked = new Set();
  function attr(s) { return esc(s).replace(/"/g, "&quot;"); }
  function expPastLabel(it) {
    if (it.reason === "deadline") return `已過 ${it.daysPast} 天`;
    return it.deadline ? "手動標已截止（截止日還沒到）" : "手動標已截止";
  }
  async function renderExpired() {
    const queue = document.getElementById("queue");
    queue.innerHTML = `
      <p class="exp-intro">每天早上 9 點自動檢查：<b>截止日已過</b>或<b>被標成已截止</b>、卻還在上架的計畫，有的話寄清單到你信箱。
        系統不會自己動資料——要在這裡勾選、按下架、再確認一次才會執行。下架後心得、收藏都保留，可在「已下架」一鍵重新上架。</p>
      <div class="sub-tabs">
        <button class="sub-tab ${expiredView === "todo" ? "active" : ""}" data-xv="todo">待清</button>
        <button class="sub-tab ${expiredView === "closed" ? "active" : ""}" data-xv="closed">已下架</button>
      </div>
      <div id="expSub"><div class="admin-empty">載入中…</div></div>`;
    queue.querySelectorAll("[data-xv]").forEach(b => b.onclick = () => { expiredView = b.dataset.xv; renderExpired(); });
    const sub = document.getElementById("expSub");
    try {
      if (expiredView === "todo") await renderExpiredTodo(sub);
      else await renderExpiredClosed(sub);
    } catch (err) { sub.innerHTML = `<div class="admin-empty">載入失敗：${esc(err.message)}</div>`; }
  }
  async function renderExpiredTodo(sub) {
    const r = await DB.getExpiredPrograms();
    expiredCache = r.items;
    updateBadge("badgeX", r.items.length);
    // 清單變了（剛下架、或日期跨過一天）→ 勾選只保留還在清單裡的
    [...expiredPicked].forEach(id => { if (!r.items.some(it => it.id === id)) expiredPicked.delete(id); });
    if (!r.items.length) {
      sub.innerHTML = `<div class="admin-empty">${esc(r.today)} 沒有過期還在上架的計畫 🎉</div>`;
      return;
    }
    const nDl = r.items.filter(it => it.reason === "deadline").length;
    const num = (n) => n == null ? "—" : n;
    sub.innerHTML = `
      ${r.partial ? `<div class="exp-warn">⚠️ ${esc(r.warning)}</div>` : ""}
      <p class="exp-sum">${esc(r.today)}（台灣時間）共 <b>${r.items.length}</b> 筆：截止日已過 ${nDl} 筆、手動標已截止 ${r.items.length - nDl} 筆。</p>
      <div class="exp-bar">
        <label class="check-line"><input type="checkbox" id="expAll" /> 全選</label>
        <span class="exp-n" id="expN"></span>
        <button class="btn ghost sm" id="expTest">📧 寄測試信給我</button>
        <button class="btn reject" id="expGo" disabled>⬇️ 下架勾選的計畫</button>
      </div>
      <table class="exp-table">
        <thead><tr><th></th><th>品牌</th><th>計畫名稱</th><th>截止日</th><th>已過幾天</th><th>專屬頁</th><th class="exp-num">心得</th><th class="exp-num">收藏</th></tr></thead>
        <tbody>${r.items.map(it => `
          <tr data-xrow="${attr(it.id)}">
            <td class="exp-check"><input type="checkbox" data-xid="${attr(it.id)}" ${expiredPicked.has(it.id) ? "checked" : ""} aria-label="勾選 ${attr(it.brand)}" /></td>
            <td>${esc(it.emoji)} ${esc(it.brand)}</td>
            <td class="exp-title">${esc(it.title)}</td>
            <td class="exp-date" data-label="截止日">${it.deadline ? esc(it.deadline) : "沒有截止日"}</td>
            <td class="exp-past">${esc(expPastLabel(it))}</td>
            <td data-label="專屬頁"><a href="${attr(it.url)}" target="_blank" rel="noopener">${esc(it.url.replace("https://", ""))}</a></td>
            <td class="exp-num" data-label="💬 心得">${num(it.reviews)}</td>
            <td class="exp-num" data-label="⭐ 收藏">${num(it.favorites)}</td>
          </tr>`).join("")}
        </tbody>
      </table>`;
    const all = document.getElementById("expAll"), go = document.getElementById("expGo"), nEl = document.getElementById("expN");
    function sync() {
      const n = expiredPicked.size;
      nEl.textContent = n ? `已勾 ${n} 筆` : "還沒勾選";
      go.disabled = n === 0;
      go.textContent = n ? `⬇️ 下架勾選的 ${n} 筆` : "⬇️ 下架勾選的計畫";
      all.checked = n === r.items.length;
      all.indeterminate = n > 0 && n < r.items.length;
      sub.querySelectorAll("[data-xrow]").forEach(tr => {
        const on = expiredPicked.has(tr.dataset.xrow);
        tr.classList.toggle("on", on);
        tr.querySelector("[data-xid]").checked = on;
      });
    }
    const toggle = (id, on) => { on ? expiredPicked.add(id) : expiredPicked.delete(id); sync(); };
    sub.querySelectorAll("[data-xid]").forEach(cb => cb.onchange = () => toggle(cb.dataset.xid, cb.checked));
    // 點整列也能勾（點連結、點勾選框本身除外）
    sub.querySelectorAll("[data-xrow]").forEach(tr => tr.onclick = (e) => {
      if (e.target.closest("a, input")) return;
      toggle(tr.dataset.xrow, !expiredPicked.has(tr.dataset.xrow));
    });
    all.onchange = () => { r.items.forEach(it => all.checked ? expiredPicked.add(it.id) : expiredPicked.delete(it.id)); sync(); };
    sync();
    document.getElementById("expTest").onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "寄送中…";
      try {
        const res = await DB.sendExpiredDigestTest();
        toast(res.sent ? `測試信已寄到 ${(res.to || []).join(", ")}` : (res.message || "沒有寄出"));
      } catch (err) { toast("寄信失敗：" + err.message); }
      b.disabled = false; b.textContent = "📧 寄測試信給我";
    };
    go.onclick = () => runExpiredClose(go);
  }
  async function runExpiredClose(go) {
    const picked = expiredCache.filter(it => expiredPicked.has(it.id));
    if (!picked.length) return;
    const revs = picked.reduce((s, it) => s + (it.reviews || 0), 0);
    const favs = picked.some(it => it.favorites == null) ? null : picked.reduce((s, it) => s + it.favorites, 0);
    const names = picked.slice(0, 12).map(it => `• ${it.brand}｜${it.title}`).join("\n")
      + (picked.length > 12 ? `\n…還有 ${picked.length - 12} 筆` : "");
    if (!confirm(`確定下架這 ${picked.length} 筆計畫？\n\n${names}\n\n下架後：前台列表看不到，專屬頁會在下次自動重生（6 小時內）時移除。\n心得 ${revs} 則${favs == null ? "" : `、收藏 ${favs} 筆`}全部保留，之後可在「已下架」一鍵重新上架。`)) return;
    go.disabled = true;
    const fails = [];
    for (let i = 0; i < picked.length; i++) {
      go.textContent = `下架中 ${i + 1}/${picked.length}…`;
      try { await DB.closeProgram(picked[i].id); expiredPicked.delete(picked[i].id); }
      catch (e) { fails.push(`${picked[i].brand}：${e.message}`); }
    }
    const ok = picked.length - fails.length;
    if (fails.length) alert(`下架成功 ${ok} 筆，失敗 ${fails.length} 筆：\n\n${fails.join("\n")}`);
    else toast(`已下架 ${ok} 筆 ⬇️`);
    renderExpired();
  }
  async function renderExpiredClosed(sub) {
    const list = await DB.getClosedPrograms();
    if (!list.length) { sub.innerHTML = '<div class="admin-empty">目前沒有已下架的計畫</div>'; return; }
    sub.innerHTML = `<p class="exp-sum">共 ${list.length} 筆。重新上架後，如果截止日還是過去的日期，明天又會出現在「待清」——記得到「廠商投稿 → 已上架」改截止日。</p>
      ${list.map(p => `<div class="queue-card">
        <div style="display:flex;gap:12px;align-items:start;">
          <div class="card-emoji">${esc(p.emoji || "📌")}</div>
          <div style="flex:1;"><h3>${esc(p.title)}</h3><div class="q-brand">${esc(p.brand)}</div></div>
        </div>
        <div class="q-meta">
          <span class="tag">${p.deadline ? "截止 " + esc(p.deadline) : "沒有截止日"}</span>
          ${p.recruiting === false ? '<span class="tag">已標截止</span>' : ""}
        </div>
        <div class="q-actions"><button class="btn" data-reopen="${attr(p.id)}" style="background:#fff;color:var(--ink);border-color:var(--line-strong);">↩️ 重新上架</button></div>
      </div>`).join("")}`;
    sub.querySelectorAll("[data-reopen]").forEach(b => b.onclick = async () => {
      const p = list.find(x => x.id === b.dataset.reopen);
      if (!p) return;
      const ex = DB.expiryOf({ ...p, status: "live" });
      const warn = ex ? `\n\n⚠️ 它還是符合過期條件（${ex.reason === "deadline" ? "截止日已過" : "被標成已截止"}），明天會再出現在待清清單。建議上架後馬上改截止日或招募狀態。` : "";
      if (!confirm(`重新上架「${p.brand}｜${p.title}」？${warn}`)) return;
      b.disabled = true;
      try { await DB.reopenProgram(p.id); toast("已重新上架 ✓（專屬頁 6 小時內會重新產生）"); }
      catch (e) { toast("重新上架失敗：" + e.message); b.disabled = false; return; }
      renderExpired();
      refreshBadges();   // 待清筆數可能變多（重新上架的還是過期的話）
    });
  }

  async function renderStaff() {
    const queue = document.getElementById("queue");
    queue.innerHTML = '<div class="admin-empty">載入中…</div>';
    let list = [];
    try {
      list = await DB.getStaff();
    } catch (e) {
      queue.innerHTML = `<div class="admin-empty">載入失敗：${esc(e.message)}<br/><br/>
        若訊息提到 staff 不存在，代表 <code>supabase/schema_v18_staff_roles.sql</code> 還沒跑。</div>`;
      return;
    }
    // 用卡片列而不是表格：email 很長，表格在手機會把右邊欄位（含移除鈕）擠出畫面
    const rows = list.map((s) => {
      const owner = s.role === "owner";
      return `<div class="queue-card" style="margin-bottom:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <div style="flex:1;min-width:180px;">
          <div style="font-weight:600;word-break:break-all;">${esc(s.email)}</div>
          <div style="color:var(--ink-soft);font-size:12.5px;margin-top:3px;">
            ${owner ? "主理人 · 權限最高" : "審核夥伴"}${s.added_at ? " · " + esc(String(s.added_at).slice(0, 10)) + " 加入" : ""}
          </div>
        </div>
        ${owner
          ? '<span class="tag paid">主理人</span>'
          : `<span class="tag">審核夥伴</span>
             <button class="mini-del" data-delstaff="${esc(s.email)}" title="移除">🗑️ 移除</button>`}
      </div>`;
    }).join("");

    queue.innerHTML = `
      <h3 style="margin:8px 0 6px;">👥 審核團隊</h3>
      <p style="color:var(--ink-soft);font-size:13.5px;line-height:1.7;margin:0 0 14px;">
        審核夥伴可以做<b>全部的內容審核</b>（通過上架、退回、編輯、下架、永久刪除），
        但看不到這個「團隊」分頁，也<b>無法更動任何人的權限</b>——這是資料庫層擋住的，不是只把按鈕藏起來。
      </p>
      ${rows}

      <h3 style="margin:28px 0 6px;">＋ 新增審核夥伴</h3>
      <p style="color:var(--ink-soft);font-size:13.5px;line-height:1.7;margin:0 0 12px;">
        填他<b>登入這個網站用的 Google 帳號 Email</b>。建議請對方先用 Google 登入過一次網站，確認是哪個信箱再加。<br/>
        加完請他重新整理頁面，頭貼選單就會出現「🛠️ 審核後台」。移除也是即時生效。
      </p>
      <div class="queue-card">
        <div class="field"><label><span>夥伴的 Email</span>
          <input type="email" id="staffEmail" placeholder="partner@gmail.com" autocomplete="off" /></label></div>
        <div class="auth-err" id="staffErr"></div>
        <button class="btn approve" id="staffAdd">＋ 加入團隊</button>
      </div>`;

    queue.querySelectorAll("[data-delstaff]").forEach(b => b.onclick = async () => {
      const email = b.dataset.delstaff;
      if (!confirm(`移除 ${email} 的後台權限？\n\n他會立刻失去所有審核權限（已審過的內容不受影響）。`)) return;
      b.disabled = true;
      try { await DB.removeStaff(email); toast("已移除"); renderStaff(); }
      catch (e) { b.disabled = false; alert(e.message); }
    });
    const addBtn = document.getElementById("staffAdd");
    const emailInput = document.getElementById("staffEmail");
    const errBox = document.getElementById("staffErr");
    async function doAdd() {
      errBox.textContent = "";
      addBtn.disabled = true;
      try {
        const r = await DB.addStaff(emailInput.value);
        toast(`已加入 ${r.email || ""}`.trim());
        renderStaff();
      } catch (e) {
        errBox.textContent = e.message;
        addBtn.disabled = false;
      }
    }
    addBtn.onclick = doAdd;
    emailInput.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doAdd(); } };
  }

  // ---- Tabs ----
  document.querySelectorAll(".admin-tab").forEach(t => t.onclick = () => {
    tab = t.dataset.tab;
    document.querySelectorAll(".admin-tab").forEach(x => x.classList.remove("active"));
    t.classList.add("active");
    loadQueue();
  });

  // ---- 登入 gate ----
  document.getElementById("adLoginBtn").onclick = async () => {
    const email = document.getElementById("adEmail").value.trim();
    const pw = document.getElementById("adPw").value;
    const err = document.getElementById("adErr");
    err.textContent = "";
    try {
      await DB.signIn(email, pw);
      // onAuth 會處理後續
    } catch (e) {
      err.textContent = /invalid login/i.test(e.message) ? "Email 或密碼錯誤" : e.message;
    }
  };
  document.getElementById("adGoogleBtn").onclick = async () => {
    try { await DB.signInWithGoogle(); }
    catch (e) { document.getElementById("adErr").textContent = e.message || "Google 登入失敗"; }
  };
  document.getElementById("adLogout").onclick = async () => { await DB.signOut(); };

  // ---- 啟動 ----
  async function boot() {
    // 每日清單信裡的「到後台確認」帶 ?tab=expired → 直接打開那個分頁
    // （Google 登入回來會把 ?tab= 吃掉，所以先記在 sessionStorage，進到後台再清掉）
    let wantTab = null;
    try {
      wantTab = new URLSearchParams(location.search).get("tab") || sessionStorage.getItem("ue_admin_tab");
      if (wantTab) sessionStorage.setItem("ue_admin_tab", wantTab);
    } catch {}
    const wantBtn = wantTab && wantTab !== "staff" && document.querySelector(`.admin-tab[data-tab="${CSS.escape(wantTab)}"]`);
    if (wantBtn) {
      tab = wantTab;
      document.querySelectorAll(".admin-tab").forEach(x => x.classList.toggle("active", x === wantBtn));
    }
    DB.onAuth((user) => {
      if (DB.isAdmin()) {
        try { sessionStorage.removeItem("ue_admin_tab"); } catch {}
        showPanel();
        // v18 SQL 還沒跑：仍可用（退回舊的單一管理員判斷），但團隊功能不會生效
        if (DB.needsStaffSql && DB.needsStaffSql()) {
          toast("團隊權限的資料庫設定還沒跑，目前是單人模式");
        }
      }
      else if (DB.configured) showGate(user ? `你目前登入的帳號是 ${user.email || "（讀不到 Email）"}，它沒有後台權限。若你是審核夥伴，請把上面這個 Email 一字不差地給主理人加進團隊（常見狀況：手機同時登入多個 Google 帳號，登入時選到另一個）。` : "請以管理員帳號登入後台。");
      else showPanel(); // 本機模式直接進（方便 demo）
    });
    await DB.initAuth();
  }
  boot();
})();
