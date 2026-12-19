// 會員頁 — 我的收藏
(function () {
  const DB = window.DB;
  function toast(m) { const t = document.getElementById("toast"); t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 2200); }
  // 引號也要跳脫：這支的結果會放進 href="…"、data-x="…" 這類屬性裡
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c])); }

  let allPrograms = [];

  function cardHTML(p) {
    const paidTag = p.paid ? '<span class="tag paid">有薪</span>' : '<span class="tag unpaid">無薪</span>';
    const statusSpan = p.recruiting === false
      ? `<span class="deadline closed">${p.deadline ? "本梯已截止" : "招募時間見官方"}</span>`
      : `<span class="deadline">${p.deadline ? p.deadline + " 截止" : "隨到隨審"}</span>`;
    return `<div class="card" data-id="${esc(p.id)}">
      <div class="card-top">
        <div class="card-emoji">${esc(p.emoji || "📌")}</div>
        <button class="fav-btn on" data-unfav="${esc(p.id)}" title="取消收藏"><svg class="fav-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></button>
      </div>
      <div><h3>${esc(p.title)}</h3><div class="brand">${esc(p.brand)}</div></div>
      <div class="desc">${esc(p.summary || "")}</div>
      <div class="tags">${paidTag}<span class="tag">${esc(p.category)}</span><span class="tag">${esc(p.location)}</span></div>
      <div class="card-foot">
        ${statusSpan}
        <a class="btn ghost sm" href="index.html?p=${encodeURIComponent(p.id)}">看詳情</a>
      </div>
    </div>`;
  }

  async function renderFavs() {
    const grid = document.getElementById("favGrid");
    const empty = document.getElementById("favEmpty");
    const countEl = document.getElementById("favCount");
    let favIds = [];
    try { favIds = await DB.getFavorites(); } catch { favIds = []; }
    const favs = allPrograms.filter((p) => favIds.includes(p.id));
    countEl.textContent = `共 ${favs.length} 個收藏`;
    if (!favs.length) { grid.innerHTML = ""; empty.style.display = "block"; return; }
    empty.style.display = "none";
    grid.innerHTML = favs.map(cardHTML).join("");
    grid.querySelectorAll("[data-unfav]").forEach((b) => b.onclick = async (e) => {
      e.stopPropagation();
      await DB.toggleFavorite(b.dataset.unfav);
      toast("已移除收藏");
      renderFavs();
    });
  }

  function showLoggedIn(yes) {
    document.getElementById("memberWrap").style.display = yes ? "block" : "none";
    document.getElementById("needLogin").style.display = yes ? "none" : "block";
  }

  // ---------- 個人檔案 ----------
  let accPickedFile = null, accPreviewUrl = null;
  const accPreview = document.getElementById("accAvatarPreview");
  const accClear = document.getElementById("accAvatarClear");
  function toPreview(file) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2, sy = (img.height - side) / 2;
        const out = Math.min(400, side);
        const c = document.createElement("canvas"); c.width = out; c.height = out;
        c.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, out, out);
        resolve(c.toDataURL("image/jpeg", 0.85)); URL.revokeObjectURL(img.src);
      };
      img.onerror = () => resolve(null);
      img.src = URL.createObjectURL(file);
    });
  }
  document.getElementById("accAvatarFile").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    accPickedFile = f; accPreviewUrl = await toPreview(f);
    accPreview.innerHTML = accPreviewUrl ? `<img src="${Safe.src(accPreviewUrl)}" alt="" />` : "🙂";
    accClear.style.display = "";
  };
  accClear.onclick = () => {
    accPickedFile = null; accPreviewUrl = null;
    document.getElementById("accAvatarFile").value = "";
    accClear.style.display = "none";
    loadAccount();
  };
  async function loadAccount() {
    let acc = null;
    try { acc = await DB.getMyAccount(); } catch {}
    document.getElementById("accNickname").value = acc?.nickname || "";
    if (acc?.avatar_url) { accPreview.innerHTML = `<img src="${Safe.src(acc.avatar_url)}" alt="" />`; accClear.style.display = ""; }
    else { accPreview.innerHTML = "🙂"; accClear.style.display = "none"; }
  }
  document.getElementById("accSave").onclick = async () => {
    const btn = document.getElementById("accSave");
    const nickname = document.getElementById("accNickname").value.trim();
    btn.disabled = true; btn.textContent = "儲存中…";
    try {
      const form = { nickname };
      if (accPickedFile) { btn.textContent = "上傳頭貼中…"; form.avatar_url = await DB.uploadAvatar(accPickedFile); }
      await DB.saveAccount(form);
      accPickedFile = null;
      toast("個人檔案已儲存 ✓");
      loadAccount();
    } catch (e) { toast(e.message || "儲存失敗"); }
    finally { btn.disabled = false; btn.textContent = "儲存個人檔案"; }
  };

  // ---------- 我的積分卡 ----------
  async function renderScore() {
    const card = document.getElementById("scoreCard");
    if (!card) return;
    let s = null;
    try { s = await DB.getMyScore(); } catch {}
    if (!s) { card.style.display = "none"; return; }
    const score = s.score || 0;
    const lv = window.levelOf ? window.levelOf(score) : { emoji: "🌱", name: "新生報到" };
    const nx = window.nextLevel ? window.nextLevel(score) : null;
    const pct = nx ? Math.min(100, Math.round((score / nx.min) * 100)) : 100;
    const nextTxt = nx ? `再 <b>${nx.min - score}</b> 分升上 ${nx.emoji} ${esc(nx.name)}` : "已達最高等級 🏆 外交大使";
    const chip = (label, n, unit) => n > 0 ? `<span>${label} <b>${n}</b>${unit}</span>` : "";
    const breaks = [
      chip("心得文章", s.stories, " 篇"), chip("短評", s.reviews, " 則"), chip("情報", s.notes, " 則"),
      chip("計畫", s.programs, " 筆"), chip("名片", s.profile, ""), chip("活動", s.events, " 場"),
    ].filter(Boolean).join("");
    card.innerHTML = `
      <div class="sc-top">
        <span class="sc-lv">${lv.emoji || "🌱"}</span>
        <div><div class="sc-lv-name">${esc(lv.name)}</div><div class="auth-sub" style="margin:0;font-size:13px;">你的貢獻等級</div></div>
        <div class="sc-score"><b>${score}</b><span>貢獻積分</span></div>
      </div>
      <div class="sc-bar"><i style="width:${pct}%;"></i></div>
      <div class="sc-next">${nextTxt}</div>
      ${breaks ? `<div class="sc-break">${breaks}</div>` : `<div class="sc-next" style="margin-top:14px;">還沒有積分——<a href="story.html">寫一篇大使心得</a>或<a href="network.html">建一張名片</a>就開始累積 👀</div>`}`;
    card.style.display = "block";
  }

  // ---------- 我的名片 ----------
  async function renderMyProfile() {
    const list = document.getElementById("myProfileList");
    const empty = document.getElementById("myProfileEmpty");
    if (!list) return;
    let p = null;
    try { p = await DB.getMyProfile(); } catch { p = null; }
    if (!p) { list.innerHTML = ""; empty.style.display = "block"; return; }
    empty.style.display = "none";
    const STAT = {
      pending: { t: "⏳ 審核中", cls: "" },
      live: { t: "✅ 已上架", cls: "paid" },
      rejected: { t: "❌ 已退回", cls: "unpaid" },
      closed: { t: "📁 已截止", cls: "" },
    };
    const s = STAT[p.status] || STAT.pending;
    const reason = (p.status === "rejected" && p.reject_reason)
      ? `<div class="q-section" style="margin-top:8px;"><b>退回原因</b><div>${esc(p.reject_reason)}</div></div>` : "";
    const av = p.avatar_url
      ? `<img src="" alt="" data-av="1" style="width:44px;height:44px;border-radius:50%;object-fit:cover;" />`
      : `<span style="font-size:34px;">${esc(p.avatar || "👤")}</span>`;
    list.innerHTML = `<div class="queue-card">
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
        ${av}
        <div style="flex:1;min-width:150px;">
          <h3 style="margin:0;">${esc(p.nickname || "我的名片")}</h3>
          <div class="q-brand">${esc([p.school, p.grade].filter(Boolean).join(" · ") || p.headline || "")}</div>
        </div>
        <span class="tag ${s.cls}" style="font-size:13.5px;padding:5px 12px;">${s.t}</span>
        <a class="btn ghost sm" href="share.html">💌 做明信片</a>
        <a class="btn sm" href="network.html?edit=1">✏️ 編輯</a>
      </div>
      ${reason}
    </div>`;
    // 照片用 DOM 設 src（esc 不跳脫引號，不拼進屬性字串）
    const img = list.querySelector("[data-av]");
    if (img) img.src = p.avatar_url;
  }

  // ---------- 我的心得文章 ----------
  async function renderMyStories() {
    const list = document.getElementById("myStoriesList");
    const empty = document.getElementById("myStoriesEmpty");
    if (!list) return;
    let mine = [];
    try { mine = await DB.getMyStories(); } catch { mine = []; }
    if (!mine.length) { list.innerHTML = ""; empty.style.display = "block"; return; }
    empty.style.display = "none";
    const STAT = {
      pending: { t: "⏳ 審核中", cls: "" },
      live: { t: "✅ 已通過", cls: "paid" },
      rejected: { t: "❌ 已退回", cls: "unpaid" },
    };
    list.innerHTML = mine.map((st) => {
      const s = STAT[st.status] || STAT.pending;
      const id = encodeURIComponent(st.id);
      const reason = (st.status === "rejected" && st.reject_reason)
        ? `<div class="q-section" style="margin-top:8px;"><b>退回原因</b><div>${esc(st.reject_reason)}</div></div>` : "";
      // 已通過的：文章頁是系統定時產生的，先留一格，下面查到頁面在了才換成連結
      const actions = st.status === "live"
        ? `<span data-story-page="${encodeURIComponent(st.slug || "")}" style="font-size:13.5px;color:var(--ink-soft);">文章頁產生中，最慢 6 小時內上線</span>`
        : `<a class="btn sm" href="story.html?edit=${id}">✏️ 修改</a><button class="btn ghost sm" data-story-del="${id}">撤回</button>`;
      return `<div class="queue-card" style="margin-bottom:12px;">
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
          <div style="flex:1;min-width:160px;">
            <h3 style="margin:0;">${esc(st.title)}</h3>
            <div class="q-brand">${esc(st.program_name || "")}</div>
          </div>
          <span class="tag ${s.cls}" style="font-size:13.5px;padding:5px 12px;">${s.t}</span>
          ${actions}
        </div>
        ${reason}
      </div>`;
    }).join("");
    list.querySelectorAll("[data-story-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("撤回這篇投稿？\n\n文字和照片都會刪掉，無法復原。")) return;
      b.disabled = true;
      try { await DB.deleteMyStory(decodeURIComponent(b.dataset.storyDel)); toast("已撤回"); }
      catch (e) { toast(e.message || "撤回失敗"); b.disabled = false; return; }
      renderMyStories();
    });
    list.querySelectorAll("[data-story-page]").forEach(async (el) => {
      const slug = el.dataset.storyPage;
      if (!slug) return;
      try {
        const res = await fetch(`/blog/${slug}/`, { method: "HEAD", cache: "no-store" });
        if (!res.ok) return;
        const a = document.createElement("a");
        a.className = "btn sm";
        a.href = `/blog/${slug}/`;
        a.textContent = "看文章";
        el.replaceWith(a);
      } catch {}
    });
  }

  // ---------- 我的提報 ----------
  async function renderMyPrograms() {
    const list = document.getElementById("myReportsList");
    const empty = document.getElementById("myReportsEmpty");
    if (!list) return;
    let mine = [];
    try { mine = await DB.getMyPrograms(); } catch { mine = []; }
    if (!mine.length) { list.innerHTML = ""; empty.style.display = "block"; return; }
    empty.style.display = "none";
    const STAT = {
      pending: { t: "⏳ 審核中", cls: "" },
      live: { t: "✅ 已上架", cls: "paid" },
      rejected: { t: "❌ 已退回", cls: "unpaid" },
      closed: { t: "📁 已截止", cls: "" },
    };
    list.innerHTML = mine.map((p) => {
      const s = STAT[p.status] || STAT.pending;
      const shareBtn = p.status === "live"
        ? `<a class="btn sm" href="share.html?type=scout&brand=${encodeURIComponent(p.brand || p.title || "")}">💌 做明信片</a>`
        : "";
      const reason = (p.status === "rejected" && p.reject_reason)
        ? `<div class="q-section" style="margin-top:8px;"><b>退回原因</b><div>${esc(p.reject_reason)}</div></div>` : "";
      return `<div class="queue-card" style="margin-bottom:12px;">
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
          <div style="flex:1;min-width:160px;">
            <h3 style="margin:0;">${esc(p.title || p.brand)}</h3>
            <div class="q-brand">${esc(p.brand)}</div>
          </div>
          <span class="tag ${s.cls}" style="font-size:13.5px;padding:5px 12px;">${s.t}</span>
          ${shareBtn}
        </div>
        ${reason}
      </div>`;
    }).join("");
  }

  document.getElementById("loginCta").onclick = async () => {
    try { await DB.signInWithGoogle(); } catch (e) { toast(e.message || "登入失敗"); }
  };
  document.getElementById("loginBtn").onclick = async (e) => {
    e.preventDefault();
    if (!DB.configured) { toast("會員系統需先設定 Supabase"); return; }
    try { await DB.signInWithGoogle(); } catch (err) { toast(err.message || "登入失敗"); }
  };

  async function boot() {
    try { allPrograms = await DB.getPrograms(); } catch { allPrograms = []; }
    DB.onAuth((user) => {
      // 本機模式沒有真登入，直接顯示收藏（localStorage）
      const loggedIn = DB.configured ? !!user : true;
      showLoggedIn(loggedIn);
      if (loggedIn) { renderFavs(); loadAccount(); renderScore(); renderMyStories(); renderMyPrograms(); renderMyProfile(); }
    });
    await DB.initAuth();
  }
  boot();
})();
