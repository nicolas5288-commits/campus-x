// UniEmbassy — 前台邏輯（Phase 2：改用 DB 資料層，支援雲端 / 本機雙模式）
(function () {
  const grid = document.getElementById("grid");
  const empty = document.getElementById("empty");
  const catSelect = document.getElementById("catSelect");
  const paidOnly = document.getElementById("paidOnly");
  const recruitingOnly = document.getElementById("recruitingOnly");
  const searchInput = document.getElementById("searchInput");
  const resultCount = document.getElementById("resultCount");

  let livePrograms = []; // 由 DB 載入
  let favSet = new Set(); // 目前使用者的收藏（快取）
  // 圓潤飽滿的愛心（實心＝已收藏、空心＝未收藏）
  const HEART_FILL = '<svg class="fav-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
  const HEART_LINE = '<svg class="fav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
  // ⋯ 更多：用圖示，不用文字字元（讀螢幕軟體念 aria-label「更多」）
  const MORE_ICON = '<svg class="more-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  let activeCat = "全部";

  // ---------- 分類下拉選單 ----------
  // index.html 裡已經先寫好一份選項（給不跑 JS 的爬蟲看），這裡清掉重建，免得重複
  catSelect.textContent = "";
  window.CATEGORIES.forEach((cat) => {
    const o = document.createElement("option");
    o.value = cat;
    o.textContent = cat === "全部" ? "全部產業" : cat;
    catSelect.appendChild(o);
  });
  catSelect.onchange = () => {
    activeCat = catSelect.value;
    render();
  };

  // ---------- 截止日 ----------
  function daysLeft(dateStr) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const d = new Date(dateStr);
    return Math.ceil((d - today) / 86400000);
  }
  function fmtDeadline(dateStr) {
    if (!dateStr) return { text: "長期招募", soon: false };
    const dl = daysLeft(dateStr);
    if (dl < 0) return { text: "已截止", soon: false };
    if (dl <= 7) return { text: `剩 ${dl} 天截止`, soon: true };
    return { text: `${dateStr} 截止`, soon: false };
  }
  // 是否還開放報名：recruiting 旗標是手動維護的，截止日過了旗標可能還沒翻，兩者都要看
  function isOpen(p) {
    if (p.recruiting === false) return false;
    if (p.deadline && daysLeft(p.deadline) < 0) return false;
    return true;
  }

  // ---------- 篩選 ----------
  function getFiltered() {
    const q = searchInput.value.trim().toLowerCase();
    const list = livePrograms.filter((p) => {
      if (activeCat !== "全部" && p.category !== activeCat) return false;
      if (paidOnly.checked && !p.paid) return false;
      if (recruitingOnly.checked && !isOpen(p)) return false;
      if (q) {
        const hay = (p.brand + p.title + p.summary + p.category).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // 預設排序：招募中排前面，已截止的沉底（stable sort 維持組內原序）
    return list.sort((a, b) => (isOpen(a) ? 0 : 1) - (isOpen(b) ? 0 : 1));
  }

  // ---------- ⋯ 選單（依身分變臉）----------
  function moreMenuHTML(p) {
    const admin = window.DB.isAdmin && window.DB.isAdmin();
    const adminItems = admin
      ? `<button type="button" data-editp="${escapeHtml(p.id)}">✏️ 編輯計畫</button>
         <button type="button" data-togglerec="${escapeHtml(p.id)}">${p.recruiting === false ? "🟢 標為招募中" : "🔴 標為已截止"}</button>`
      : "";
    // 選單項目先放在 <template> 裡，按 ⋯ 才放進選單：
    // 不然每張卡片都藏著一份「補充 / 回報資訊」，頁面文字會多出一堆看不到的重複字
    return `<div class="more-wrap">
        <button class="more-btn" type="button" data-more="${escapeHtml(p.id)}" title="更多" aria-label="更多">${MORE_ICON}</button>
        <div class="more-menu"></div>
        <template>
          ${adminItems}
          <button type="button" data-notep="${escapeHtml(p.id)}">📝 補充 / 回報資訊</button>
        </template>
      </div>`;
  }
  // 綁定：⋯ 開合 + 三個動作（可在 grid 卡片或 modal 內共用）
  function bindMoreMenus(root) {
    root.querySelectorAll(".more-btn").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const wrap = btn.closest(".more-wrap");
        const wasOpen = wrap.classList.contains("open");
        closeMenus();
        if (wasOpen) return;
        const menu = wrap.querySelector(".more-menu");
        if (!menu.childElementCount) {
          menu.append(wrap.querySelector("template").content.cloneNode(true));
          bindMenuItems(menu);
        }
        wrap.classList.add("open");
      };
    });
  }
  function bindMenuItems(menu) {
    menu.querySelectorAll("[data-notep]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); closeMenus(); openNote(b.dataset.notep); });
    menu.querySelectorAll("[data-editp]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); closeMenus(); openEdit(b.dataset.editp); });
    menu.querySelectorAll("[data-togglerec]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); closeMenus(); toggleRecruiting(b.dataset.togglerec); });
  }
  function closeMenus() { document.querySelectorAll(".more-wrap.open").forEach((w) => w.classList.remove("open")); }
  document.addEventListener("click", closeMenus);

  // ---------- 卡片 ----------
  function cardHTML(p) {
    const isFav = favSet.has(p.id);
    const dl = fmtDeadline(p.deadline);
    // 非招募中：不顯示倒數，改標明狀態
    const statusSpan = p.recruiting === false
      ? `<span class="deadline closed">${p.deadline ? "本梯已截止" : "招募時間見官方"}</span>`
      : `<span class="deadline ${dl.soon ? "soon" : ""}">${dl.text}</span>`;
    const paidTag = p.paid
      ? '<span class="tag paid">有薪</span>'
      : '<span class="tag unpaid">無薪</span>';
    return `
      <div class="card" data-id="${escapeHtml(p.id)}">
        <div class="card-top">
          <div class="card-emoji">${escapeHtml(p.emoji)}</div>
          <div class="card-top-actions">
            ${moreMenuHTML(p)}
            <button class="fav-btn ${isFav ? "on" : ""}" data-fav="${escapeHtml(p.id)}" title="收藏">${isFav ? HEART_FILL : HEART_LINE}</button>
          </div>
        </div>
        <div>
          <h3>${p.title}</h3>
          <div class="brand">${p.brand}</div>
        </div>
        <div class="desc">${p.summary}</div>
        <div class="tags">
          ${paidTag}
          ${p.category ? `<span class="tag">${p.category}</span>` : ""}
          ${p.location ? `<span class="tag">${p.location}</span>` : ""}
        </div>
        <div class="card-foot">
          ${statusSpan}
          <span style="display:flex;gap:6px;">
            <button class="btn ghost sm cmp-add ${compareSet.has(p.id) ? "on" : ""}" data-cmp="${escapeHtml(p.id)}">${compareSet.has(p.id) ? "✓ 比較中" : "＋比較"}</button>
            <span class="btn ghost sm">看詳情</span>
          </span>
        </div>
      </div>`;
  }

  function render() {
    const list = getFiltered();
    resultCount.textContent = `共 ${list.length} 個計畫`;
    if (list.length === 0) {
      grid.innerHTML = "";
      empty.style.display = "block";
      return;
    }
    empty.style.display = "none";
    grid.innerHTML = list.map(cardHTML).join("");

    grid.querySelectorAll(".card").forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest("[data-fav]") || e.target.closest("[data-cmp]") || e.target.closest(".more-wrap")) return;
        openModal(el.dataset.id);
      };
    });
    bindMoreMenus(grid);
    grid.querySelectorAll("[data-fav]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        await handleFav(btn.dataset.fav);
      };
    });
    grid.querySelectorAll("[data-cmp]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        toggleCompare(btn.dataset.cmp);
      };
    });
  }

  // ---------- 計畫比較 ----------
  const compareSet = new Set();
  function toggleCompare(id) {
    if (compareSet.has(id)) compareSet.delete(id);
    else {
      if (compareSet.size >= 3) { toast("最多同時比較 3 個計畫"); return; }
      compareSet.add(id);
    }
    render();
    renderCompareBar();
  }
  function renderCompareBar() {
    const bar = document.getElementById("cmpBar");
    if (compareSet.size === 0) { bar.classList.remove("show"); return; }
    const names = [...compareSet]
      .map((id) => livePrograms.find((p) => p.id === id))
      .filter(Boolean)
      .map((p) => `${p.emoji} ${p.brand}`)
      .join("　vs　");
    document.getElementById("cmpNames").textContent = `已選 ${compareSet.size}/3：${names}`;
    bar.classList.add("show");
  }
  document.getElementById("cmpClearBtn").onclick = () => {
    compareSet.clear();
    render();
    renderCompareBar();
  };
  document.getElementById("cmpOpenBtn").onclick = () => openCompare();

  async function openCompare() {
    const progs = [...compareSet].map((id) => livePrograms.find((p) => p.id === id)).filter(Boolean);
    if (progs.length < 2) { toast("至少選 2 個計畫才能比較"); return; }
    // 各計畫的學長姐平均推薦度
    const ratings = await Promise.all(progs.map(async (p) => {
      try {
        const rs = await window.DB.getReviews(p.id);
        if (!rs.length) return null;
        return (rs.reduce((a, r) => a + (r.rating || 0), 0) / rs.length).toFixed(1);
      } catch { return null; }
    }));
    const col = (fn) => progs.map((p, i) => `<td>${fn(p, i)}</td>`).join("");
    document.getElementById("cmpBody").innerHTML = `
      <button class="modal-close" id="cmpClose">✕</button>
      <h2>計畫比較</h2>
      <div class="cmp-table-wrap">
        <table class="cmp-table">
          <tr><th></th>${col((p) => `<div style="font-size:26px;">${escapeHtml(p.emoji)}</div><div class="c-title">${escapeHtml(p.title)}</div><div class="c-brand">${escapeHtml(p.brand)}</div>`)}</tr>
          <tr><th>產業</th>${col((p) => escapeHtml(p.category))}</tr>
          <tr><th>有薪</th>${col((p) => p.paid ? '<span class="tag paid">有薪</span>' : '<span class="tag unpaid">無薪</span>')}</tr>
          <tr><th>地區</th>${col((p) => escapeHtml(p.location || "—"))}</tr>
          <tr><th>任期</th>${col((p) => escapeHtml(p.term || "—"))}</tr>
          <tr><th>截止日</th>${col((p) => escapeHtml(p.deadline || "長期招募"))}</tr>
          <tr><th>招募對象</th>${col((p) => escapeHtml(p.eligibility || "—"))}</tr>
          <tr><th>任務內容</th>${col((p) => (p.tasks || []).length ? `<ul>${p.tasks.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : "—")}</tr>
          <tr><th>大使福利</th>${col((p) => (p.benefits || []).length ? `<ul>${p.benefits.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>` : "—")}</tr>
          <tr><th>學長姐推薦</th>${col((_p, i) => ratings[i] ? `<span class="stars">★</span> ${ratings[i]} / 5` : "尚無心得")}</tr>
          <tr><th>報名</th>${col((p) => applyCellHTML(p))}</tr>
        </table>
      </div>`;
    document.getElementById("cmpMask").classList.add("open");
    document.getElementById("cmpClose").onclick = closeCompare;
    // 鎖著的格子：先關掉比較表（它會蓋住註冊視窗），再請對方註冊；登入後會直接打開那個計畫
    document.querySelectorAll("#cmpBody [data-al-unlock]").forEach((b) => {
      b.onclick = () => { closeCompare(); askUnlock(b.dataset.alUnlock); };
    });
  }
  function closeCompare() { document.getElementById("cmpMask").classList.remove("open"); }
  document.getElementById("cmpMask").onclick = (e) => { if (e.target.id === "cmpMask") closeCompare(); };

  // ---------- 收藏 ----------
  async function handleFav(id) {
    // 雲端模式但沒登入 → 引導登入
    if (window.DB.configured && !window.DB.getUser()) {
      openAuth("login", "登入後就能收藏計畫囉！");
      return;
    }
    const on = await window.DB.toggleFavorite(id);
    if (on) favSet.add(id);
    else favSet.delete(id);
    // 更新畫面上的按鈕（卡片＋modal）
    document.querySelectorAll(`[data-fav="${id}"]`).forEach((b) => {
      if (b.id === "modalFav") return; // modal 按鈕另外處理（含文字）
      b.classList.toggle("on", on);
      b.innerHTML = on ? HEART_FILL : HEART_LINE;
    });
    const mf = document.getElementById("modalFav");
    if (mf && mf.dataset.id === id) mf.innerHTML = on ? HEART_FILL + " 已收藏" : HEART_LINE + " 收藏";
    toast(on ? "已加入收藏 ♥" : "已移除收藏");
  }

  // ---------- 報名連結的鎖（鎖頭卡片本身在 applygate.js）----------
  // 沒登入：「前往報名」換成鎖頭卡片，資料來源也不給連結（很多計畫的來源就是報名頁）。
  // 報名連結一律從 Gate.applyLinkHTML 出去，不要在別的地方自己組 href。
  const Gate = window.ApplyGate;
  let modalProgramId = null;   // 目前開著哪個計畫的彈窗
  let justUnlockedId = null;   // 剛註冊解鎖的計畫：彈窗裡顯示一次「解鎖成功」

  function applyCellHTML(p) {
    const st = Gate.state();
    if (st === "locked") return Gate.miniLockHTML(p.id);
    if (st === "checking") return Gate.waitingHTML({ small: true });
    return Gate.applyLinkHTML({ applyUrl: p.applyUrl, closed: !isOpen(p), small: true }) || "—";
  }

  function renderApplyZone(p) {
    const zone = document.getElementById("applyZone");
    if (!zone) return;
    const st = Gate.state();
    const closed = !isOpen(p);
    const fresh = st === "open" && justUnlockedId === p.id;
    const link = Gate.applyLinkHTML({ applyUrl: p.applyUrl, closed });
    const card = st === "locked" ? Gate.lockedHTML({ key: p.slug || p.id, closed })
      : (fresh && link ? Gate.unlockedHTML({ applyUrl: p.applyUrl, closed }) : "");
    const first = st === "checking" ? Gate.waitingHTML() : (card ? "" : link);
    const sourceUrl = Gate.safeUrl(p.sourceUrl);
    zone.innerHTML = `${card}
      <div class="modal-actions">
        ${first}
        <button class="btn ghost" id="modalFav" data-fav="${escapeHtml(p.id)}" data-id="${escapeHtml(p.id)}">${favSet.has(p.id) ? HEART_FILL + " 已收藏" : HEART_LINE + " 收藏"}</button>
        <button class="btn ghost" id="modalShare">🔗 分享</button>
      </div>
      ${sourceUrl ? `<div class="source-line">資料來源：${st === "open"
        ? `<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener">官方頁面 ↗</a>`
        : "官方頁面（註冊後可開）"}　·　查證日 2026-07-20</div>` : ""}`;
    document.getElementById("modalFav").onclick = () => handleFav(p.id);
    document.getElementById("modalShare").onclick = () => shareProgram(p);
    if (st === "locked") {
      Gate.bind(zone, {
        programId: p.id,
        onEmail: () => openUnlockAuth(),
        onError: (err) => toast((err && err.message) || "Google 登入失敗，請再試一次"),
      });
    }
  }

  function openUnlockAuth() {
    openAuth("signup", "", "免費註冊，報名連結馬上解鎖。已經有帳號就切到「登入」。");
  }
  // 從比較表、或網址帶 ?unlock=1 進來：記住要解鎖哪個計畫，再打開註冊視窗
  function askUnlock(id) {
    Gate.remember(id);
    openUnlockAuth();
  }

  // 登入狀態變了：剛註冊解鎖的 → 直接打開那個計畫；其他情況把開著的彈窗和比較表重畫
  Gate.onChange(() => {
    const modalOpen = document.getElementById("modalMask").classList.contains("open");
    if (Gate.state() === "open" && window.DB.getUser()) {
      const want = Gate.takeIntent();
      const hit = want && livePrograms.find((x) => x.id === want);
      if (hit) {
        justUnlockedId = hit.id;
        closeAuth();
        closeCompare();
        if (modalOpen && modalProgramId === hit.id) renderApplyZone(hit);
        else openModal(hit.id);
        toast("報名連結解鎖了 🔓");
        return;
      }
    }
    const cur = modalOpen && livePrograms.find((x) => x.id === modalProgramId);
    if (cur) renderApplyZone(cur);
    if (document.getElementById("cmpMask").classList.contains("open")) openCompare();
  });

  // ---------- 詳情 modal ----------
  function openModal(id) {
    const p = livePrograms.find((x) => x.id === id);
    if (!p) return;
    const body = document.getElementById("modalBody");
    const paidTag = p.paid
      ? '<span class="tag paid">有薪</span>'
      : '<span class="tag unpaid">無薪</span>';
    body.innerHTML = `
      <button class="modal-close" id="modalClose">✕</button>
      <div class="modal-more">${moreMenuHTML(p)}</div>
      <div class="modal-emoji">${escapeHtml(p.emoji)}</div>
      <h2>${p.title}</h2>
      <div class="m-brand">${p.brand}</div>
      <div class="m-tags">${paidTag}<span class="tag">${p.category}</span><span class="tag">${p.location}</span></div>
      <p style="color:var(--ink-soft);font-size:15.5px;">${p.summary}</p>
      ${!isOpen(p)
        ? `<div class="recruit-banner closed">🔴 ${p.recruiting === false && p.recruitNote ? p.recruitNote : "本梯報名已截止"}</div>`
        : (p.recruitNote ? `<div class="recruit-banner open">🟢 ${p.recruitNote}</div>` : "")}

      <div class="meta-grid">
        <div class="m"><span>招募對象</span><b>${p.eligibility || "—"}</b></div>
        <div class="m"><span>任期</span><b>${p.term || "—"}</b></div>
        <div class="m"><span>地區</span><b>${p.location || "—"}</b></div>
        <div class="m"><span>報名狀態</span><b>${!isOpen(p) ? (p.deadline ? "已截止 " + p.deadline : "見官方公告") : (p.deadline || "隨到隨審")}</b></div>
      </div>

      <h4>任務內容</h4>
      <ul>${(p.tasks || []).map((t) => `<li>${t}</li>`).join("")}</ul>

      <h4>大使福利</h4>
      <div class="benefit-pills">${(p.benefits || []).length ? p.benefits.map((b) => `<span>${b}</span>`).join("") : '<span style="background:var(--accent-soft);color:var(--ink-soft);">詳見官方頁</span>'}</div>

      <div id="applyZone"></div>

      <div class="reviews-block">
        <div class="reviews-head">
          <h4>學長姐怎麼說</h4>
          <button class="btn ghost sm" id="shareExpBtn">＋ 分享我的經驗</button>
        </div>
        <div class="rev-tabs" id="revViewTabs">
          <button class="rev-tab active" data-rv="interview">面試經驗</button>
          <button class="rev-tab" data-rv="experience">短評</button>
          ${(window.DCARD_LINKS && window.DCARD_LINKS[p.id] && window.DCARD_LINKS[p.id].length) ? '<button class="rev-tab" data-rv="dcard">💬 Dcard 討論</button>' : ""}
        </div>
        <div id="revList"><div class="rev-empty">載入中…</div></div>
        <a class="rev-story-link" href="/story.html?program=${encodeURIComponent(p.id)}">想寫完整一點？寫一篇大使心得文章，上架 +50 積分 →</a>
      </div>`;

    document.getElementById("modalMask").classList.add("open");
    // 網址列同步成專屬頁網址 → 直接複製網址列也是對的連結；重新整理會落到獨立頁（內容一致）
    try { history.replaceState({ p: p.id }, "", `/p/${encodeURIComponent(p.slug || p.id)}/`); } catch {}
    document.getElementById("modalClose").onclick = closeModal;
    modalProgramId = p.id;
    renderApplyZone(p);
    document.getElementById("shareExpBtn").onclick = () => openReview(p);
    bindMoreMenus(body);

    // 載入該計畫的心得
    loadProgramReviews(p);
  }

  // ---------- 學長姐怎麼說 ----------
  let reviewViewType = "interview";
  let reviewAccounts = {};
  async function loadProgramReviews(p) {
    let reviews = [];
    try { reviews = await window.DB.getReviews(p.id); } catch { reviews = []; }
    try { reviewAccounts = await window.DB.getAccountsMap(reviews.map((r) => r.user_id)); } catch { reviewAccounts = {}; }
    const tabs = document.getElementById("revViewTabs");
    if (!tabs) return; // modal 已關
    tabs.querySelectorAll(".rev-tab").forEach((t) => {
      t.onclick = () => {
        reviewViewType = t.dataset.rv;
        tabs.querySelectorAll(".rev-tab").forEach((x) => x.classList.remove("active"));
        t.classList.add("active");
        renderReviewList(reviews, p);
      };
    });
    renderReviewList(reviews, p);
  }
  function renderReviewList(reviews, p) {
    const box = document.getElementById("revList");
    if (!box) return;
    // Dcard 討論分頁：外連整理，非站內心得
    if (reviewViewType === "dcard") {
      const links = (window.DCARD_LINKS && window.DCARD_LINKS[p.id]) || [];
      box.innerHTML =
        links.map((l) =>
          `<a class="dcard-rev" href="${Safe.href(l.url)}" target="_blank" rel="noopener">
             <span class="dcard-rev-badge">Dcard</span>
             <span class="dcard-rev-title">${escapeHtml(l.title)}</span>
             <span class="dcard-rev-go">看全文 →</span>
           </a>`).join("") +
        `<div class="dcard-rev-note">以上為 Dcard 公開文章連結，內容版權屬原作者。</div>`;
      return;
    }
    const list = reviews.filter((r) => r.type === reviewViewType);
    if (!list.length) {
      box.innerHTML = `<div class="rev-empty">還沒有${reviewViewType === "interview" ? "面試經驗" : "短評"}，當第一個分享的人吧 👋</div>`;
      return;
    }
    box.innerHTML = list.map((r) => reviewItemHTML(r, p)).join("");
  }
  function reviewItemHTML(r, p) {
    // 品牌名常已含「大使/校園大使」，去掉尾綴避免疊字（JLab 校園大使 → 前 JLab 大使）
    const shortBrand = (p.brand || "").replace(/\s*(校園)?大使\s*$/, "").trim();
    const acc = reviewAccounts[r.user_id];
    const who = r.anonymous ? `前 ${shortBrand} 大使` : (acc?.nickname || "校園大使");
    const avatar = (!r.anonymous && acc?.avatar_url)
      ? `<img src="${Safe.src(acc.avatar_url)}" alt="" style="width:20px;height:20px;border-radius:50%;object-fit:cover;vertical-align:middle;" />`
      : "👤";
    const stars = "★".repeat(r.rating || 0) + "☆".repeat(5 - (r.rating || 0));
    const rows = r.type === "interview"
      ? [["面試流程", r.process], ["被問了什麼", r.questions], ["準備建議", r.tips], ["結果", r.result]]
      : [["任務量", r.workload], ["收穫", r.gains], ["建議", r.advice]];
    const body = rows.filter(([, v]) => v).map(([k, v]) =>
      `<div class="rev-q">${k}</div><div class="rev-a">${escapeHtml(v)}</div>`).join("");
    return `<div class="rev-item">
      <div class="rev-who">${avatar} ${escapeHtml(who)} <span class="stars">${stars}</span></div>
      ${body}
      ${r.extra ? `<div class="rev-q">補充</div><div class="rev-a">${escapeHtml(r.extra)}</div>` : ""}
    </div>`;
  }
  // 引號也要跳脫：這支的結果會放進 href="…"、src="…" 這類屬性裡
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));
  }
  // 短別名（逐格補充 modal 用；也順手把引號跳脫，因為會塞進 value="…"）
  function esc(s) { return escapeHtml(s).replace(/"/g, "&quot;"); }

  // ---------- 分享經驗 Modal ----------
  let reviewFormType = "interview";
  let reviewTargetProgram = null;
  function openReview(p) {
    // 雲端模式需登入
    if (window.DB.configured && !window.DB.getUser()) {
      openAuth("login", "登入後就能分享你的經驗給學弟妹！");
      return;
    }
    reviewTargetProgram = p;
    document.getElementById("reviewFor").textContent = `${p.title}（${p.brand}）`;
    document.getElementById("reviewErr").textContent = "";
    document.getElementById("reviewForm").reset();
    setReviewFormType("interview");
    document.getElementById("reviewMask").classList.add("open");
  }
  function closeReview() { document.getElementById("reviewMask").classList.remove("open"); }
  function setReviewFormType(type) {
    reviewFormType = type;
    document.querySelectorAll("#revTypeTabs .rev-tab").forEach((t) =>
      t.classList.toggle("active", t.dataset.type === type));
    document.getElementById("revInterview").style.display = type === "interview" ? "" : "none";
    document.getElementById("revExperience").style.display = type === "experience" ? "" : "none";
  }
  document.querySelectorAll("#revTypeTabs .rev-tab").forEach((t) => {
    t.onclick = () => setReviewFormType(t.dataset.type);
  });
  // 推薦度星星選擇
  let pickedRating = 5;
  (function initRating() {
    const box = document.getElementById("ratingPick");
    box.innerHTML = "";
    for (let i = 1; i <= 5; i++) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "rev-tab" + (i <= pickedRating ? " active" : "");
      b.textContent = "★"; b.dataset.star = i;
      b.onclick = () => {
        pickedRating = i;
        box.querySelectorAll(".rev-tab").forEach((x) =>
          x.classList.toggle("active", +x.dataset.star <= i));
      };
      box.appendChild(b);
    }
  })();
  document.getElementById("reviewClose").onclick = closeReview;
  document.getElementById("reviewMask").onclick = (e) => { if (e.target.id === "reviewMask") closeReview(); };
  document.getElementById("reviewForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const errEl = document.getElementById("reviewErr");
    const btn = document.getElementById("reviewSubmit");
    errEl.textContent = "";
    const form = {
      program_id: reviewTargetProgram.id,
      type: reviewFormType,
      rating: pickedRating,
      anonymous: f.anonymous.checked,
      process: f.process.value.trim(), questions: f.questions.value.trim(),
      tips: f.tips.value.trim(), result: f.result.value,
      workload: f.workload.value.trim(), gains: f.gains.value.trim(), advice: f.advice.value.trim(),
      extra: f.extra.value.trim(),
    };
    // 至少填一欄
    const hasContent = form.type === "interview"
      ? (form.process || form.questions || form.tips)
      : (form.workload || form.gains || form.advice);
    if (!hasContent) { errEl.textContent = "至少填一個欄位再送出喔"; return; }
    btn.disabled = true; btn.textContent = "送出中…";
    try {
      await window.DB.submitReview(form);
      closeReview();
      toast("感謝分享！審核通過後就會顯示 🙌");
    } catch (err) {
      errEl.textContent = err.message || "送出失敗，請稍後再試";
    } finally {
      btn.disabled = false; btn.textContent = "送出（審核後上架）";
    }
  };
  function closeModal() {
    document.getElementById("modalMask").classList.remove("open");
    modalProgramId = null;
    justUnlockedId = null;
    // 關閉還原成首頁網址（開窗時改過網址列）
    if (location.pathname.startsWith("/p/")) {
      try { history.replaceState({}, "", "/"); } catch {}
    }
  }

  // 計畫專屬網址：/p/<代稱>/ 獨立頁（Action 還沒產出前，404.html 會轉回 ?p= 深連結，連結不會壞）
  function programUrl(p) {
    return `https://uniembassy.tw/p/${encodeURIComponent(p.slug || p.id)}/`;
  }

  // 分享計畫專屬連結
  function shareProgram(p) {
    const url = programUrl(p);
    const title = `${p.brand}「${p.title}」校園大使招募中！`;
    // 手機跳系統分享面板（可直接傳 LINE / IG）；桌機直接複製連結
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      navigator.share({ title, url }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(url)
        .then(() => toast("已複製專屬連結 🔗 貼給任何人，打開就是這格"))
        .catch(() => prompt("手動複製這個連結：", url));
    } else {
      prompt("手動複製這個連結：", url);
    }
  }
  document.getElementById("modalMask").onclick = (e) => {
    if (e.target.id === "modalMask") closeModal();
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeModal(); closeAuth(); closeReview(); closeCompare();
      document.getElementById("noteMask").classList.remove("open");
      document.getElementById("editMask").classList.remove("open");
    }
  });

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  // ---------- Auth Modal ----------
  let authMode = "login";
  let authSubOverride = "";   // 有給的話，標題下面那行說明改用這句（切換登入／註冊也不變，關掉才清）
  const authMask = document.getElementById("authMask");
  function openAuth(mode = "login", note = "", sub = "") {
    if (!window.DB.configured) {
      toast("會員系統需要先設定 Supabase（見 config.js）🔑");
      return;
    }
    authSubOverride = sub;
    setAuthMode(mode);
    document.getElementById("authErr").textContent = "";
    document.getElementById("authNote").textContent = note;
    authMask.classList.add("open");
  }
  function closeAuth() { authMask.classList.remove("open"); }
  function setAuthMode(mode) {
    authMode = mode;
    document.querySelectorAll(".auth-tab").forEach((t) =>
      t.classList.toggle("active", t.dataset.mode === mode));
    document.getElementById("authTitle").textContent = mode === "login" ? "歡迎回來" : "建立帳號";
    document.getElementById("authSub").textContent = authSubOverride ||
      (mode === "login" ? "登入後可收藏計畫、分享心得。" : "註冊後即可收藏你有興趣的計畫。");
    document.getElementById("authSubmit").textContent = mode === "login" ? "登入" : "註冊";
  }
  document.querySelectorAll(".auth-tab").forEach((t) => {
    t.onclick = () => { setAuthMode(t.dataset.mode); document.getElementById("authErr").textContent = ""; };
  });
  document.getElementById("authClose").onclick = closeAuth;
  authMask.onclick = (e) => { if (e.target.id === "authMask") closeAuth(); };
  document.getElementById("googleBtn").onclick = async () => {
    try { await window.DB.signInWithGoogle(); }
    catch (err) { document.getElementById("authErr").textContent = err.message || "Google 登入失敗"; }
  };

  document.getElementById("authForm").onsubmit = async (e) => {
    e.preventDefault();
    const email = document.getElementById("authEmail").value.trim();
    const pw = document.getElementById("authPassword").value;
    const errEl = document.getElementById("authErr");
    const submitBtn = document.getElementById("authSubmit");
    errEl.textContent = "";
    submitBtn.disabled = true;
    submitBtn.textContent = "處理中…";
    try {
      if (authMode === "signup") {
        const res = await window.DB.signUp(email, pw);
        if (!res.session) {
          // 需 email 驗證的情況
          toast("註冊成功！請到信箱收驗證信後再登入 ✉️");
          setAuthMode("login");
        } else {
          toast("註冊成功，已自動登入 🎉");
          closeAuth();
        }
      } else {
        await window.DB.signIn(email, pw);
        toast("登入成功 👋");
        closeAuth();
      }
    } catch (err) {
      errEl.textContent = friendlyAuthError(err);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = authMode === "login" ? "登入" : "註冊";
    }
  };
  function friendlyAuthError(err) {
    const m = (err && err.message) || "發生錯誤";
    if (/invalid login/i.test(m)) return "Email 或密碼錯誤";
    if (/already registered|already exists/i.test(m)) return "這個 Email 已經註冊過了，直接登入吧";
    if (/password/i.test(m)) return "密碼至少要 6 碼";
    return m;
  }

  // 登入狀態改變 → 重載收藏 + 重繪（右上角使用者選單由 authui.js 負責）
  async function refreshFavs() {
    try {
      favSet = new Set(await window.DB.getFavorites());
    } catch { favSet = new Set(); }
    render();
  }

  // ---------- 首頁貢獻排行 band（前 3 名頭貼）----------
  (async function initHomeLb() {
    const sec = document.getElementById("homeLb");
    const avs = document.getElementById("homeLbAvs");
    if (!sec || !avs) return;
    const e = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    let rows = [];
    try { rows = await window.DB.getLeaderboard(3); } catch {}
    if (!rows.length) return;
    avs.innerHTML = rows.map((r) => `<span class="a">${r.avatar_url ? `<img src="${e(r.avatar_url)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : e((r.nickname || "?")[0])}</span>`).join("");
    sec.style.display = "";
  })();

  // ---------- 登入按鈕 ----------
  document.getElementById("loginBtn").onclick = (e) => {
    e.preventDefault();
    openAuth("login");
  };

  // ---------- 補充 / 回報 Modal ----------
  const noteMask = document.getElementById("noteMask");
  let noteTargetId = null, notePickedField = null;
  const FREE_KEY = "__free__";   // 舊制自由文字回報

  function openNote(id) {
    // 需登入（雲端模式）
    if (window.DB.configured && !window.DB.getUser()) {
      openAuth("login", "登入後就能回報 / 補充計畫資訊！");
      return;
    }
    const p = livePrograms.find((x) => x.id === id);
    noteTargetId = id;
    document.getElementById("noteFor").textContent = p ? `${p.title}（${p.brand}）` : "";
    showNoteStep1();
    noteMask.classList.add("open");
  }
  function closeNote() { noteMask.classList.remove("open"); }
  document.getElementById("noteClose").onclick = closeNote;
  noteMask.onclick = (e) => { if (e.target.id === "noteMask") closeNote(); };
  document.getElementById("noteBack").onclick = showNoteStep1;

  // ---- Step 1：格子清單（空白格排前面，鼓勵補洞）----
  function showNoteStep1() {
    notePickedField = null;
    document.getElementById("noteStep1").style.display = "";
    document.getElementById("noteStep2").style.display = "none";
    const p = livePrograms.find((x) => x.id === noteTargetId);
    const picker = document.getElementById("noteFieldPicker");
    const isEmpty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
    const items = (window.NOTE_FIELDS || []).map((f) => {
      const cur = window.noteFieldValue(p, f.key);
      // 有薪/無薪是 boolean，false 也是有效值，不算空
      const empty = f.type === "bool" ? (cur === null || cur === undefined) : isEmpty(cur);
      return { f, empty };
    });
    items.sort((a, b) => (a.empty === b.empty ? 0 : a.empty ? -1 : 1));
    picker.innerHTML = items.map(({ f, empty }) => `
      <button type="button" class="note-field-chip${empty ? " empty" : ""}" data-nf="${f.key}">
        <span class="nf-label">${esc(f.label)}</span>
        <span class="nf-state">${empty ? "目前空白 · 幫忙補" : "已有資料 · 可修正"}</span>
      </button>`).join("") + `
      <button type="button" class="note-field-chip free" data-nf="${FREE_KEY}">
        <span class="nf-label">🚩 其他問題回報</span>
        <span class="nf-state">計畫倒了 / 連結失效 / 其他</span>
      </button>`;
    picker.querySelectorAll("[data-nf]").forEach((b) => b.onclick = () => pickNoteField(b.dataset.nf));
  }

  // ---- Step 2：依格子型別長出輸入控件 ----
  function pickNoteField(key) {
    notePickedField = key;
    const p = livePrograms.find((x) => x.id === noteTargetId);
    const slot = document.getElementById("noteInputSlot");
    const curBox = document.getElementById("noteCurrent");
    document.getElementById("noteErr").textContent = "";

    if (key === FREE_KEY) {
      document.getElementById("noteInputLabel").innerHTML = '回報內容 <span class="hint">必填</span>';
      document.getElementById("noteInputHint").textContent = "不屬於任何欄位的問題都可以寫這裡";
      curBox.innerHTML = `<select name="freeType" id="noteFreeType" style="width:100%;">
        <option value="資訊有誤">資訊有誤</option>
        <option value="已截止或重新開放">已截止 / 重新開放</option>
        <option value="連結失效">連結失效</option>
        <option value="其他補充">其他補充</option>
      </select>`;
      document.querySelector(".note-current-label").textContent = "問題類型";
      slot.innerHTML = `<textarea id="noteInput" required placeholder="請描述問題或要補充的內容…"></textarea>`;
    } else {
      const f = window.noteFieldOf(key);
      const cur = window.noteFieldValue(p, key);
      const disp = window.noteFieldDisplay(key, cur);
      document.querySelector(".note-current-label").textContent = `目前的「${f.label}」`;
      curBox.innerHTML = disp
        ? (f.type === "list" ? `<ul class="note-cur-list">${disp.split("\n").map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : esc(disp))
        : `<span class="note-empty">目前沒有資料 — 你的補充會直接幫到後面看的人 🙌</span>`;
      document.getElementById("noteInputLabel").innerHTML = `你建議的「${esc(f.label)}」 <span class="hint">必填</span>`;
      document.getElementById("noteInputHint").textContent = f.hint || "";
      const val = disp || "";
      if (f.type === "list") {
        // 一列一框元件（取代原本的「一行一項」大框）
        slot.innerHTML = `<div id="noteRowList"></div>`;
        window.RowList.mount(document.getElementById("noteRowList"), {
          values: Array.isArray(cur) ? cur.slice() : (val ? val.split("\n") : []),
          placeholder: f.hint || "",
        });
      }
      else if (f.type === "textarea") slot.innerHTML = `<textarea id="noteInput" required>${esc(val)}</textarea>`;
      else if (f.type === "bool") slot.innerHTML = `<select id="noteInput"><option value="true"${cur === true ? " selected" : ""}>有薪</option><option value="false"${cur === false ? " selected" : ""}>無薪</option></select>`;
      else if (f.type === "date") slot.innerHTML = `<input type="date" id="noteInput" required value="${esc(val)}" />`;
      else if (f.type === "url") slot.innerHTML = `<input type="url" id="noteInput" required placeholder="https://…" value="${esc(val)}" />`;
      else slot.innerHTML = `<input type="text" id="noteInput" required value="${esc(val)}" />`;
    }
    document.getElementById("noteStep1").style.display = "none";
    document.getElementById("noteStep2").style.display = "";
  }

  document.getElementById("noteForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById("noteSubmit");
    const errEl = document.getElementById("noteErr");
    const input = document.getElementById("noteInput");        // list 型別沒有這個，改用 RowList
    const rowList = document.getElementById("noteRowList");
    errEl.textContent = "";
    const raw = input ? (input.value || "").trim() : "";
    if (!raw && !rowList && notePickedField !== FREE_KEY) { errEl.textContent = "請填寫建議內容"; return; }

    let type, content, field = null, suggest;
    if (notePickedField === FREE_KEY) {
      type = document.getElementById("noteFreeType").value;
      content = raw;
      if (!content) { errEl.textContent = "請填寫回報內容"; return; }
    } else {
      const f = window.noteFieldOf(notePickedField);
      const p = livePrograms.find((x) => x.id === noteTargetId);
      // 依型別把輸入轉成要存的值
      if (f.type === "list") suggest = rowList.__rowlist.getValues();
      else if (f.type === "bool") suggest = input.value === "true";
      else suggest = raw;
      if (f.type === "list" && !suggest.length) { errEl.textContent = "請至少填一項"; return; }
      // 擋「跟目前一模一樣」的空建議
      const cur = window.noteFieldValue(p, notePickedField);
      const same = f.type === "list"
        ? JSON.stringify(Array.isArray(cur) ? cur : []) === JSON.stringify(suggest)
        : String(cur === null || cur === undefined ? "" : cur) === String(suggest);
      if (same) { errEl.textContent = "跟目前的內容一樣，換點不一樣的再送出 🙂"; return; }
      type = "格子補充";
      field = f.key;
      content = `建議「${f.label}」：${f.type === "list" ? suggest.join("、") : window.noteFieldDisplay(f.key, suggest)}`;
    }

    btn.disabled = true; btn.textContent = "送出中…";
    try {
      await window.DB.submitProgramNote(noteTargetId, type, content, field, suggest);
      toast(field ? "已送出！審核採用後 +10 積分 🎉" : "已送出，感謝回報！我們會盡快確認 🙌");
      if (field) showNoteStep1();   // 補完一格可以接著補下一格
      else closeNote();
    } catch (err) {
      errEl.textContent = err.message || "送出失敗，請稍後再試";
    } finally {
      btn.disabled = false; btn.textContent = "送出建議";
    }
  };

  // ---------- 管理員：編輯計畫 Modal ----------
  const editMask = document.getElementById("editMask");
  let editTargetId = null;
  let editTasksList = null, editBenefitsList = null;   // RowList 實例（openEdit 時 mount）
  // 分類下拉
  (function fillEditCat() {
    const sel = document.getElementById("editCat");
    if (!sel) return;
    (window.CATEGORIES || []).filter((c) => c !== "全部").forEach((c) => {
      const o = document.createElement("option"); o.value = c; o.textContent = c; sel.appendChild(o);
    });
  })();
  function openEdit(id) {
    const p = livePrograms.find((x) => x.id === id);
    if (!p) return;
    editTargetId = id;
    const f = document.getElementById("editForm");
    f.brand.value = p.brand || "";
    f.emoji.value = p.emoji || "";
    f.title.value = p.title || "";
    f.category.value = p.category || "";
    f.location.value = p.location || "";
    f.summary.value = p.summary || "";
    editTasksList = window.RowList.mount(document.getElementById("editTasks"), { values: (p.tasks || []).slice(), placeholder: "例：經營校園社群" });
    editBenefitsList = window.RowList.mount(document.getElementById("editBenefits"), { values: (p.benefits || []).slice(), placeholder: "例：時薪 200 元" });
    f.eligibility.value = p.eligibility || "";
    f.term.value = p.term || "";
    f.deadline.value = p.deadline || "";
    f.paid.checked = !!p.paid;
    f.recruiting.checked = p.recruiting !== false;
    f.recruitNote.value = p.recruitNote || "";
    f.applyUrl.value = p.applyUrl || "";
    f.sourceUrl.value = p.sourceUrl || "";
    document.getElementById("editErr").textContent = "";
    editMask.classList.add("open");
  }
  function closeEdit() { editMask.classList.remove("open"); }
  document.getElementById("editClose").onclick = closeEdit;
  editMask.onclick = (e) => { if (e.target.id === "editMask") closeEdit(); };
  document.getElementById("editForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = document.getElementById("editSubmit");
    const errEl = document.getElementById("editErr");
    errEl.textContent = "";
    btn.disabled = true; btn.textContent = "儲存中…";
    const lines = (v) => v.split("\n").map((x) => x.trim()).filter(Boolean);
    try {
      await window.DB.updateProgram(editTargetId, {
        brand: f.brand.value.trim(), emoji: f.emoji.value.trim() || "📌", category: f.category.value,
        title: f.title.value.trim(), summary: f.summary.value.trim(),
        tasks: editTasksList.getValues(), benefits: editBenefitsList.getValues(),
        eligibility: f.eligibility.value.trim(), term: f.term.value.trim(),
        paid: f.paid.checked, location: f.location.value.trim(),
        deadline: f.deadline.value || null, recruiting: f.recruiting.checked,
        recruitNote: f.recruitNote.value.trim(), applyUrl: f.applyUrl.value.trim(), sourceUrl: f.sourceUrl.value.trim(),
      });
      closeEdit();
      toast("計畫已更新 ✓");
      await reloadPrograms(editTargetId);
    } catch (err) {
      errEl.textContent = err.message || "儲存失敗";
    } finally {
      btn.disabled = false; btn.textContent = "儲存變更";
    }
  };

  // 管理員快捷：切換招募狀態
  async function toggleRecruiting(id) {
    const p = livePrograms.find((x) => x.id === id);
    if (!p) return;
    const next = p.recruiting === false; // 目前已截止→改招募中；反之亦然
    try {
      await window.DB.setRecruiting(id, next);
      toast(next ? "已標為 🟢 招募中" : "已標為 🔴 已截止");
      await reloadPrograms(id);
    } catch (err) { toast(err.message || "操作失敗"); }
  }

  // 重新載入計畫並重繪；若該計畫詳情正開著就刷新
  async function reloadPrograms(refreshId) {
    try { livePrograms = await window.DB.getPrograms(); } catch {}
    document.getElementById("statCount").textContent = livePrograms.length;
    document.getElementById("statPaid").textContent = livePrograms.filter((p) => p.paid).length;
    render();
    if (refreshId && document.getElementById("modalMask").classList.contains("open")) {
      openModal(refreshId);
    }
  }
  // 供 admin 深連結：index.html?p=id&edit=1（管理員看完回報一鍵編輯）
  window.__openEditFromDeepLink = (id) => openEdit(id);

  // ---------- 「我是廠商」下拉選單 ----------
  (function initVendorDd() {
    const dd = document.getElementById("vendorDd");
    const trigger = document.getElementById("vendorTrigger");
    if (!dd || !trigger) return;
    trigger.onclick = (e) => { e.stopPropagation(); dd.classList.toggle("open"); };
    document.addEventListener("click", () => dd.classList.remove("open"));
  })();

  // ---------- 聯絡我們（footer 連結）----------
  (function initContact() {
    const cfg = window.DB.cfg || {};
    const ig = document.getElementById("footIg");
    const mail = document.getElementById("footMail");
    if (ig) { if (cfg.CONTACT_IG) ig.href = cfg.CONTACT_IG; else ig.style.display = "none"; }
    if (mail) {
      if (cfg.CONTACT_EMAIL) mail.href = "mailto:" + cfg.CONTACT_EMAIL + "?subject=UniEmbassy%20聯絡";
      else mail.style.display = "none";
    }
  })();

  // ---------- 事件 ----------
  paidOnly.onchange = render;
  recruitingOnly.onchange = render;
  searchInput.oninput = render;

  // ---------- 啟動 ----------
  async function boot() {
    // 載入計畫
    try {
      livePrograms = await window.DB.getPrograms();
    } catch (err) {
      console.error(err);
      toast("計畫載入失敗，改用本機資料");
      livePrograms = (window.PROGRAMS || []).filter((p) => p.status === "live");
    }
    document.getElementById("statCount").textContent = livePrograms.length;
    document.getElementById("statPaid").textContent = livePrograms.filter((p) => p.paid).length;

    // 從會員頁「看詳情」帶 ?p=id 進來 → 自動開該計畫詳情
    // admin 深連結 ?p=id&edit=1（後台看完回報一鍵編輯）
    const params = new URLSearchParams(location.search);
    // ?p= 可以是系統編號或網址代稱（獨立頁還沒產出時，404.html 會把 /p/<代稱>/ 轉成 ?p=<代稱>）
    const wantP = params.get("p");
    const target = wantP && livePrograms.find((x) => x.id === wantP || x.slug === wantP);
    if (target) {
      const wantEdit = params.get("edit") === "1";
      setTimeout(() => {
        if (wantEdit && window.DB.isAdmin && window.DB.isAdmin()) openEdit(target.id);
        else openModal(target.id);
      }, 400);
    }

    // Auth：狀態變化時重載收藏（nav 由 authui.js 處理）
    window.DB.onAuth(() => { refreshFavs(); });
    await window.DB.initAuth();

    // 計畫獨立頁的鎖頭按鈕會帶 ?p=…&unlock=1 過來：還沒登入就直接跳出註冊視窗
    if (target && params.get("unlock") === "1" && Gate.state() === "locked") {
      setTimeout(() => askUnlock(target.id), 500);
    }

    // 若本機模式，onAuth 已用 null 觸發一次 refreshFavs；確保至少 render 一次
    if (!window.DB.configured) await refreshFavs();
  }

  boot();
})();
