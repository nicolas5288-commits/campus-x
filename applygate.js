// 報名連結的鎖（applygate.js）— 首頁計畫彈窗、比較表、計畫獨立頁（/p/<代稱>/）共用。
//
// 沒登入的人看到的是一張鎖頭卡片，註冊／登入之後才會出現「前往報名」的連結。
// 這是前端的門檻，不是資安：報名連結本來就是公開資料，直接問資料庫還是拿得到。
//
// 計畫獨立頁上的鎖頭卡片也是這裡產的（tools/build-program-pages.mjs 會載入這個檔），
// 所以「產 HTML」的函式不能用到 document／window 上的東西，要用的話放進函式裡面再拿。
(function () {
  const INTENT_KEY = "ue_unlock";          // 登入前先記住「想解鎖哪個計畫」，登入回來直接打開
  const INTENT_TTL = 30 * 60 * 1000;       // 記 30 分鐘（Email 註冊要去信箱點驗證信，會開新分頁，所以放 localStorage）
  const AUTH_WAIT = 5000;                  // 登入狀態最多等 5 秒，還沒回來就當成沒登入

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // 連結只放行一般網址（和少數 App 連結），擋掉 javascript: 這類會執行程式的寫法
  function safeUrl(u) {
    const s = String(u == null ? "" : u).trim();
    return /^(https?:|mailto:|line:)/i.test(s) ? s : "";
  }

  // ---------- 鎖頭（蠟筆風：黑框、黃色鎖身；解鎖時鎖勾彈開、鎖身變綠）----------
  const LOCK_SVG =
    '<svg viewBox="0 0 48 48" fill="none" stroke="#1a1a1a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path class="al-shackle" d="M15.5 23V15.6c0-4.9 3.7-8.6 8.4-8.6 4.8 0 8.6 3.6 8.6 8.5V23"/>' +
    '<path class="al-lock-body" d="M12.5 21.6c6.5-1 16.5-.8 23.3-.1 2.6.3 3.8 1.9 3.7 4.5-.1 4.5.1 8.5-.3 12.6-.2 2.8-1.8 4.2-4.4 4.4-7.3.5-14.8.4-21.8-.1-2.6-.2-4.1-1.7-4.2-4.3-.2-4.2-.3-8.6.1-13 .2-2.4 1.4-3.7 3.6-4Z"/>' +
    '<path d="M13.6 27c.1-1.3.8-2 2.1-2.1" stroke="#fff" stroke-width="2.2"/>' +
    '<circle cx="24" cy="30.4" r="2.6" fill="#1a1a1a" stroke="none"/>' +
    '<path d="M24 32v5"/>' +
    '<g class="al-spark" stroke-width="2.4"><path d="M37.5 8.5l2.6-3.2"/><path d="M41 14.4l3.8-1.1"/><path d="M32.6 5l.5-3.6"/></g>' +
    "</svg>";

  // 按鈕裡用的小鎖頭（跟文字同色）
  const LOCK_MINI =
    '<svg class="al-mini-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M8 11V7.6a4 4 0 0 1 8 0V11"/><rect x="5" y="11" width="14" height="10" rx="3"/><path d="M12 15v2.4"/></svg>';

  const GOOGLE_SVG =
    '<svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.5 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.5 29.6 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.5 0 10.3-2.1 14-5.6l-6.5-5.3C29.5 34.5 26.9 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.6 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.5l6.5 5.3C41.4 36.4 44 30.7 44 24c0-1.3-.1-2.3-.4-3.5z"/></svg>';

  // 沒有 JS（或程式沒載到）時按鈕要去的地方：回首頁打開同一個計畫，並直接跳出註冊視窗
  function fallbackHref(key) {
    return "/?p=" + encodeURIComponent(key || "") + "&unlock=1";
  }

  // ---------- 產 HTML（這一段產頁工具也會用，不能碰 document）----------
  // closed＝這個計畫已截止（按鈕原本是「查看官方頁」）
  function lockedHTML(opts) {
    const o = opts || {};
    const href = esc(fallbackHref(o.key));
    return (
      '<div class="apply-lock" data-apply-lock>' +
        '<div class="al-ico">' + LOCK_SVG + "</div>" +
        '<div class="al-body">' +
          '<b class="al-title">' + (o.closed ? "官方頁連結上鎖中" : "報名連結上鎖中") + "</b>" +
          '<p class="al-sub">' + (o.closed
            ? "這一梯已經截止。免費註冊就能打開官方頁，看下一梯什麼時候開。"
            : "免費註冊就能解鎖，直接連到官方報名頁。") + "</p>" +
          '<div class="al-actions">' +
            '<a class="btn al-google" href="' + href + '" data-al-google>' + GOOGLE_SVG + "用 Google 註冊解鎖</a>" +
            '<a class="al-email" href="' + href + '" data-al-email>用 Email 註冊／登入</a>' +
          "</div>" +
          '<p class="al-hint" data-al-hint hidden></p>' +
        "</div>" +
      "</div>"
    );
  }

  // 剛登入解鎖的那一次：鎖頭彈開，下面直接是報名按鈕
  function unlockedHTML(opts) {
    const o = opts || {};
    return (
      '<div class="apply-lock is-open" data-apply-lock>' +
        '<div class="al-ico">' + LOCK_SVG + "</div>" +
        '<div class="al-body">' +
          '<b class="al-title">解鎖成功！</b>' +
          '<p class="al-sub">' + (o.closed ? "官方頁的連結打開了。" : "報名連結打開了，祝你錄取 🎉") + "</p>" +
          '<div class="al-actions">' + applyLinkHTML(o) + "</div>" +
        "</div>" +
      "</div>"
    );
  }

  // 真的報名按鈕。全站只有這裡會把報名連結放進 href。
  function applyLinkHTML(opts) {
    const o = opts || {};
    const url = safeUrl(o.applyUrl);
    if (!url) return "";
    return '<a href="' + esc(url) + '" target="_blank" rel="noopener" class="btn' + (o.small ? " sm" : "") + '" data-apply-link>' +
      (o.closed ? "查看官方頁 ↗" : "前往報名 ↗") + "</a>";
  }

  // 還在確認登入狀態（瀏覽器裡有登入紀錄，但還沒問到結果）
  function waitingHTML(opts) {
    return '<span class="btn ghost al-wait' + (opts && opts.small ? " sm" : "") + '" aria-busy="true">讀取報名連結…</span>';
  }

  // 比較表裡的小按鈕
  function miniLockHTML(id) {
    return '<button type="button" class="btn ghost sm al-mini" data-al-unlock="' + esc(id) + '">' + LOCK_MINI + "註冊解鎖</button>";
  }

  // ---------- 記住想解鎖哪個計畫 ----------
  function store() { try { return window.localStorage; } catch { return null; } }
  function remember(id) {
    const s = store();
    if (!s || !id) return;
    try { s.setItem(INTENT_KEY, JSON.stringify({ id: String(id), t: Date.now() })); } catch {}
  }
  function readIntent() {
    const s = store();
    if (!s) return null;
    try {
      const v = JSON.parse(s.getItem(INTENT_KEY) || "null");
      if (!v || typeof v.id !== "string" || !v.id) return null;
      if (!(Date.now() - Number(v.t) < INTENT_TTL)) { s.removeItem(INTENT_KEY); return null; }
      return v.id;
    } catch { return null; }
  }
  /** 拿出來就清掉（只用一次）。有給 onlyId 的話，不是這個計畫就不動它。 */
  function takeIntent(onlyId) {
    const id = readIntent();
    if (!id || (onlyId && id !== String(onlyId))) return null;
    try { store().removeItem(INTENT_KEY); } catch {}
    return id;
  }

  // ---------- 現在是鎖著還是開著 ----------
  let authSettled = false;   // 登入狀態問到結果了沒
  const listeners = [];
  function fire() { listeners.slice().forEach((cb) => { try { cb(); } catch (err) { console.error(err); } }); }
  /** 登入狀態有變（登入、登出、剛確認完）就會叫 cb */
  function onChange(cb) { listeners.push(cb); }

  function hasStoredSession() {
    const s = store();
    if (!s) return false;
    try {
      for (let i = 0; i < s.length; i++) if (/^sb-.+-auth-token$/.test(s.key(i) || "")) return true;
    } catch {}
    return false;
  }

  /** "open"＝看得到報名連結；"locked"＝要先註冊；"checking"＝還在確認登入狀態 */
  function state() {
    const DB = window.DB;
    if (!DB || !DB.configured) return "open";   // 本機模式沒有會員系統，不鎖
    if (DB.getUser()) return "open";
    if (!authSettled && hasStoredSession()) return "checking";
    return "locked";
  }

  function inAppBrowser(ua) {
    return /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|Barcelona|MicroMessenger/i.test(String(ua || ""));
  }

  // LINE／IG／FB 的內建瀏覽器裡，Google 不讓人登入。先講清楚，免得按下去撞牆。
  function fillHint(root) {
    const hint = root.querySelector("[data-al-hint]");
    if (!hint) return;
    const ua = navigator.userAgent || "";
    if (!inAppBrowser(ua)) return;
    let html = "你現在是在 App 裡面開網頁，Google 登入會被擋。請從右上角選單改用瀏覽器開啟，或改用 Email 註冊。";
    if (/\bLine\//i.test(ua)) {
      const u = new URL(location.href);
      u.searchParams.set("openExternalBrowser", "1");
      html = 'LINE 裡面沒辦法用 Google 登入。<a href="' + esc(u.toString()) + '">改用瀏覽器開這一頁</a>，或改用 Email 註冊。';
    }
    hint.innerHTML = html;
    hint.hidden = false;
  }

  /**
   * 把鎖頭卡片上的按鈕接起來。
   * onEmail：按「用 Email」要做的事（首頁是打開註冊視窗）；沒給就照連結走，回首頁處理。
   */
  function bind(root, opts) {
    const o = opts || {};
    const g = root.querySelector("[data-al-google]");
    if (g) g.onclick = async (e) => {
      const DB = window.DB;
      if (!DB || !DB.configured) return;        // 會員系統沒載到：照連結回首頁
      e.preventDefault();
      remember(o.programId);
      try { await DB.signInWithGoogle(); }
      catch (err) { if (o.onError) o.onError(err); else alert((err && err.message) || "Google 登入失敗，請再試一次"); }
    };
    const m = root.querySelector("[data-al-email]");
    if (m) m.onclick = (e) => {
      remember(o.programId);
      if (o.onEmail) { e.preventDefault(); o.onEmail(); }
    };
    fillHint(root);
  }

  // ---------- 計畫獨立頁（/p/<代稱>/）----------
  // 頁面本身是靜態的，HTML 裡沒有報名連結；登入之後才去資料庫拿，把鎖換成按鈕。
  function mountPage() {
    const DB = window.DB;
    if (!DB) return;
    const box = document.querySelector("[data-apply-gate]");
    const src = document.querySelector("[data-source-line]");
    let token = 0;

    async function paint() {
      if (!box) return;
      const my = ++token;
      const id = box.dataset.program;
      const closed = box.dataset.closed === "1";
      const st = state();
      if (st === "checking") { box.innerHTML = '<div class="modal-actions">' + waitingHTML() + "</div>"; return; }
      if (st === "locked") {
        box.innerHTML = lockedHTML({ key: box.dataset.key || id, closed });
        bind(box, { programId: id });
        if (src) src.textContent = "資料來源：官方頁面（註冊後可開）";
        return;
      }
      let p = null;
      try { p = (await DB.getPrograms()).find((x) => x.id === id) || null; } catch {}
      if (my !== token) return;                 // 等資料的時候狀態又變了，這次作廢
      const url = p ? safeUrl(p.applyUrl) : "";
      if (!url) {
        box.innerHTML = '<div class="modal-actions"><a href="/" class="btn">看其他計畫</a></div>';
      } else if (DB.getUser() && takeIntent(id)) {
        box.innerHTML = unlockedHTML({ applyUrl: url, closed });
      } else {
        box.innerHTML = '<div class="modal-actions">' + applyLinkHTML({ applyUrl: url, closed }) + "</div>";
      }
      const source = p ? safeUrl(p.sourceUrl) : "";
      if (src && source) src.innerHTML = '資料來源：<a href="' + esc(source) + '" target="_blank" rel="noopener">官方頁面 ↗</a>';
    }

    onChange(paint);
    paint();
    // 這一步也負責把 Google 登入帶回來的身分收下來（從首頁彈窗登入時，會跳回這一頁）
    Promise.resolve(DB.initAuth()).catch((err) => { console.error(err); authSettled = true; fire(); });
  }

  // 登入狀態：第一次是 db.js 一註冊就回的「還不知道」，之後每一次才是真的結果
  if (window.DB && window.DB.onAuth) {
    let calls = 0;
    window.DB.onAuth(() => {
      calls += 1;
      if (calls === 1) return;
      authSettled = true;
      fire();
    });
    setTimeout(() => { if (!authSettled) { authSettled = true; fire(); } }, AUTH_WAIT);
  }

  window.ApplyGate = {
    state, onChange, remember, takeIntent, bind, mountPage,
    lockedHTML, unlockedHTML, applyLinkHTML, waitingHTML, miniLockHTML,
    fallbackHref, safeUrl, inAppBrowser,
    INTENT_KEY, INTENT_TTL,
  };
})();
