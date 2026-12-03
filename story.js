// 大使心得投稿 — 引導式四題，每題可放一張照片。
// 照片在選的當下就壓縮（長邊 1600px、500KB 以內），送出時才上傳，所以中途放棄不會留下沒用的檔案。
// 寫入走 DB.saveStory：狀態由後端 save_my_story 決定，新投稿和修改後都是「待審」。
// 題目和字數規則在 data.js（STORY_QUESTIONS／STORY_RULES），後端檢查同一套。
(function () {
  const DB = window.DB;
  const QUESTIONS = window.STORY_QUESTIONS || [];
  const RULES = window.STORY_RULES || {};
  const DRAFT_KEY = "cai_story_draft";
  const OTHER = "__other";
  const $ = (id) => document.getElementById(id);
  const one = (sel) => document.querySelector(sel);
  // 跟資料庫的 char_length 一樣算「字」：前後空白不算，表情符號算 1 個
  const len = (s) => Array.from(String(s || "").trim()).length;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function toast(m) { const t = $("toast"); t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 2600); }
  const fmtSize = (bytes) => bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + "MB" : Math.max(1, Math.round(bytes / 1024)) + "KB";

  // 每題的照片：{ blob（新選的，還沒上傳）, path（已經在圖片空間的）, url（預覽用） }
  const photos = {};
  const removedPaths = [];     // 修改時被換掉或移除的舊照片，存檔成功後由 DB.saveStory 清掉
  let programs = [];
  let editing = null;          // 修改模式：原本那篇
  let started = false;

  // ---------- 題目區塊 ----------
  function renderQuestions() {
    $("storyQuestions").innerHTML = QUESTIONS.map((q, i) => `
      <div class="story-q" data-key="${q.key}">
        <div class="field"><label><span>${i + 1}. ${esc(q.heading)} <span class="hint">至少 ${RULES.answerMin} 個字</span></span>
          <textarea data-answer="${q.key}" rows="5" maxlength="${RULES.answerMax}" placeholder="${esc(q.hint)}"></textarea></label>
          <div class="story-count" data-count="${q.key}"></div>
        </div>
        <div class="story-photo">
          <label class="btn ghost sm story-photo-pick">📷 <span data-pick-label="${q.key}">加一張照片（選填）</span><input type="file" accept="image/*" data-file="${q.key}" hidden /></label>
          <span class="hint" data-photo-note="${q.key}">會自動壓縮，不用自己縮圖</span>
          <div class="story-photo-preview" data-preview="${q.key}" style="display:none;">
            <img alt="" data-img="${q.key}" />
            <div class="story-photo-side">
              <input type="text" maxlength="${RULES.captionMax}" data-caption="${q.key}" placeholder="照片說明（選填，例：開幕活動當天的攤位）" />
              <button type="button" class="btn ghost sm" data-remove="${q.key}">移除照片</button>
            </div>
          </div>
        </div>
      </div>`).join("");
    QUESTIONS.forEach((q) => {
      one(`[data-file="${q.key}"]`).addEventListener("change", (e) => pickPhoto(q.key, e.target));
      one(`[data-remove="${q.key}"]`).addEventListener("click", () => setPhoto(q.key, null));
    });
  }
  const answerEl = (key) => one(`[data-answer="${key}"]`);
  const captionEl = (key) => one(`[data-caption="${key}"]`);

  function setPhoto(key, next) {
    const prev = photos[key];
    if (prev) {
      if (prev.blob && prev.url) URL.revokeObjectURL(prev.url);
      if (prev.path && (!next || next.path !== prev.path)) removedPaths.push(prev.path);
    }
    if (next) photos[key] = next; else delete photos[key];
    const preview = one(`[data-preview="${key}"]`);
    preview.style.display = next ? "flex" : "none";
    if (next) one(`[data-img="${key}"]`).src = next.url;      // 用 DOM 設 src，不把網址拼進 HTML 字串
    else { one(`[data-img="${key}"]`).removeAttribute("src"); captionEl(key).value = ""; }
    one(`[data-pick-label="${key}"]`).textContent = next ? "換一張照片" : "加一張照片（選填）";
    if (!next) one(`[data-photo-note="${key}"]`).textContent = "會自動壓縮，不用自己縮圖";
  }
  async function pickPhoto(key, input) {
    const file = input.files && input.files[0];
    input.value = "";            // 清掉，之後再選同一張也會觸發
    if (!file) return;
    const note = one(`[data-photo-note="${key}"]`);
    note.textContent = "壓縮中…";
    try {
      const blob = await DB.compressPhoto(file);
      setPhoto(key, { blob, url: URL.createObjectURL(blob) });
      note.textContent = blob.size < file.size
        ? `已自動壓縮：${fmtSize(file.size)} → ${fmtSize(blob.size)}`
        : `照片大小 ${fmtSize(blob.size)}`;
    } catch (err) {
      note.textContent = err.message || "這張照片讀不了，請換一張";
      toast(note.textContent);
    }
  }

  // ---------- 計畫選單 ----------
  function fillPrograms() {
    const sel = $("programSelect");
    const list = [...programs].sort((a, b) => String(a.brand || "").localeCompare(String(b.brand || ""), "zh-Hant"));
    sel.innerHTML = '<option value="">請選擇</option>' +
      list.map((p) => `<option value="${esc(p.id)}">${esc(p.title || p.brand)}</option>`).join("") +
      `<option value="${OTHER}">不在清單裡（自己填計畫名稱）</option>`;
  }
  function syncProgramField() {
    $("programNameField").style.display = $("programSelect").value === OTHER ? "flex" : "none";
  }
  function setProgram(programId, programName) {
    const sel = $("programSelect");
    const known = programId && programs.some((p) => String(p.id) === String(programId));
    if (known) sel.value = String(programId);
    else if (programName) { sel.value = OTHER; $("programName").value = programName; }
    syncProgramField();
  }
  function readProgram() {
    const v = $("programSelect").value;
    if (!v) return { programId: null, programName: "" };
    if (v === OTHER) return { programId: null, programName: $("programName").value.trim() };
    const p = programs.find((x) => String(x.id) === v);
    return { programId: v, programName: p ? String(p.title || p.brand || "").trim() : "" };
  }

  // ---------- 字數 ----------
  function updateCounts() {
    let total = 0;
    QUESTIONS.forEach((q) => {
      const n = len(answerEl(q.key).value);
      total += n;
      const el = one(`[data-count="${q.key}"]`);
      el.textContent = n === 0 ? "" : (n < RULES.answerMin ? `${n} 個字，還差 ${RULES.answerMin - n} 個字` : `${n} 個字 ✓`);
      el.classList.toggle("ok", n >= RULES.answerMin);
    });
    const tn = len($("storyTitle").value);
    const tc = $("titleCount");
    tc.textContent = tn === 0 ? "" : (tn < RULES.titleMin ? `${tn} 個字，還差 ${RULES.titleMin - tn} 個字` : `${tn} 個字 ✓`);
    tc.classList.toggle("ok", tn >= RULES.titleMin);
    const tot = $("storyTotal");
    tot.textContent = total === 0 ? "" : (total < RULES.totalMin
      ? `四題合計 ${total} 個字，至少要 ${RULES.totalMin} 個字（還差 ${RULES.totalMin - total}）`
      : `四題合計 ${total} 個字 ✓`);
    tot.classList.toggle("ok", total >= RULES.totalMin);
    return total;
  }

  // ---------- 草稿（只存文字，照片不存）----------
  let draftTimer = null;
  function saveDraftSoon() {
    if (editing) return;         // 修改模式不動草稿，免得蓋掉另一篇寫到一半的
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const d = {
        program: $("programSelect").value, programName: $("programName").value,
        title: $("storyTitle").value, authorName: $("authorName").value,
        answers: Object.fromEntries(QUESTIONS.map((q) => [q.key, answerEl(q.key).value])),
      };
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch {}
    }, 400);
  }
  function restoreDraft() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch {}
    if (!d) return false;
    if (d.program && [...$("programSelect").options].some((o) => o.value === d.program)) $("programSelect").value = d.program;
    $("programName").value = d.programName || "";
    $("storyTitle").value = d.title || "";
    if (d.authorName) $("authorName").value = d.authorName;
    QUESTIONS.forEach((q) => { answerEl(q.key).value = (d.answers && d.answers[q.key]) || ""; });
    syncProgramField();
    return QUESTIONS.some((q) => answerEl(q.key).value.trim()) || !!$("storyTitle").value.trim();
  }

  // ---------- 檢查 ----------
  function validate() {
    const prog = readProgram();
    if (!$("programSelect").value) return { msg: "請選你參加的計畫", el: $("programSelect") };
    if (len(prog.programName) < RULES.programMin || len(prog.programName) > RULES.programMax) {
      return { msg: `請填計畫名稱（${RULES.programMin} 到 ${RULES.programMax} 個字）`, el: $("programName") };
    }
    const tn = len($("storyTitle").value);
    if (tn < RULES.titleMin || tn > RULES.titleMax) return { msg: `標題要 ${RULES.titleMin} 到 ${RULES.titleMax} 個字`, el: $("storyTitle") };
    const an = len($("authorName").value);
    if (an < 1 || an > RULES.authorMax) return { msg: `請填作者名字（最多 ${RULES.authorMax} 個字）`, el: $("authorName") };
    let total = 0;
    for (let i = 0; i < QUESTIONS.length; i++) {
      const n = len(answerEl(QUESTIONS[i].key).value);
      total += n;
      if (n < RULES.answerMin) return { msg: `第 ${i + 1} 題至少寫 ${RULES.answerMin} 個字（現在 ${n} 個字）`, el: answerEl(QUESTIONS[i].key) };
      if (n > RULES.answerMax) return { msg: `第 ${i + 1} 題最多 ${RULES.answerMax} 個字`, el: answerEl(QUESTIONS[i].key) };
    }
    if (total < RULES.totalMin) return { msg: `四題加起來至少要 ${RULES.totalMin} 個字（現在 ${total} 個字）`, el: answerEl(QUESTIONS[0].key) };
    if (!$("storyAgree").checked) return { msg: "請勾選同意公開這篇心得和照片", el: $("storyAgree") };
    return null;
  }

  // ---------- 送出 ----------
  const submitLabel = () => (editing ? "重新送出審核" : "送出審核");
  $("storyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("storyErr");
    const btn = $("storySubmit");
    errEl.textContent = "";
    const bad = validate();
    if (bad) {
      errEl.textContent = bad.msg;
      bad.el.focus();
      bad.el.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    btn.disabled = true;
    try {
      const images = {};
      const waiting = QUESTIONS.filter((q) => photos[q.key] && photos[q.key].blob).length;
      let done = 0;
      for (const q of QUESTIONS) {
        const ph = photos[q.key];
        if (!ph) continue;
        if (ph.blob) {
          btn.textContent = `照片上傳中（${++done}／${waiting}）…`;
          const up = await DB.uploadStoryImage(ph.blob);
          ph.path = up.path;     // 記下來：後面存檔失敗再按一次送出時，不會重傳
          ph.blob = null;
        }
        images[q.key] = { path: ph.path, caption: captionEl(q.key).value.trim() };
      }
      btn.textContent = "送出中…";
      const prog = readProgram();
      await DB.saveStory({
        id: editing ? editing.id : undefined,
        title: $("storyTitle").value.trim(),
        authorName: $("authorName").value.trim(),
        programId: prog.programId, programName: prog.programName,
        answers: Object.fromEntries(QUESTIONS.map((q) => [q.key, answerEl(q.key).value.trim()])),
        images, removedPaths,
      });
      if (!editing) { try { localStorage.removeItem(DRAFT_KEY); } catch {} }
      await showSuccess();
    } catch (err) {
      errEl.textContent = err.message || "送出失敗，請再試一次";
    } finally {
      btn.disabled = false;
      btn.textContent = submitLabel();
    }
  });

  async function showSuccess() {
    $("formWrap").style.display = "none";
    $("successWrap").style.display = "block";
    window.scrollTo({ top: 0, behavior: "smooth" });
    // 提醒把名片和 IG 準備好：這是文章底下會不會出現 IG 按鈕的關鍵
    let p = null;
    try { p = await DB.getMyProfile(); } catch {}
    const nudge = $("storyNudge");
    if (!p) {
      nudge.innerHTML = '<b>還沒有大使名片</b><span>建一張並填上 IG、勾「開放聯繫」，文章底下就會出現你的名片和 IG 按鈕。</span><a href="network.html?edit=1" class="btn sm">建立大使名片</a>';
    } else if (!(p.igUrl && p.contactOpen)) {
      nudge.innerHTML = '<b>想讓讀者找到你的 IG？</b><span>到名片填上 IG 並勾「開放聯繫」，文章底下才會出現 IG 按鈕。</span><a href="network.html?edit=1" class="btn sm">編輯名片</a>';
    } else if (p.status !== "live") {
      nudge.innerHTML = "<b>你的名片還在審核中</b><span>名片通過後，文章底下會自動帶出你的名片和 IG。</span>";
    } else {
      nudge.innerHTML = "<b>名片和 IG 都準備好了 ✓</b><span>文章上架後，底下會自動帶出你的大使名片和 IG 按鈕。</span>";
    }
    nudge.style.display = "flex";
  }

  // ---------- 啟動 ----------
  function showBanner(html) {
    const b = $("storyBanner");
    b.innerHTML = html;
    b.style.display = "block";
  }
  async function startForm() {
    // 作者名字先帶名片或個人檔案上的暱稱
    let nickname = "";
    try { nickname = ((await DB.getMyProfile()) || {}).nickname || ""; } catch {}
    if (!nickname) { try { nickname = ((await DB.getMyAccount()) || {}).nickname || ""; } catch {} }
    $("authorName").value = nickname;

    const params = new URLSearchParams(location.search);
    const editId = params.get("edit");
    if (editId) {
      let mine = [];
      try { mine = await DB.getMyStories(); } catch {}
      const found = mine.find((x) => String(x.id) === editId);
      if (found && found.status === "live") {
        // 聯絡方式跟著 config.js 走，不在這裡寫死帳號
        const contactIg = (window.CAMPUSX_CONFIG || {}).CONTACT_IG;
        showBanner("這篇心得已經上架，不能直接修改。想改內容請" +
          (contactIg ? `<a href="${esc(contactIg)}" target="_blank" rel="noopener">到 Instagram 私訊我們</a>。` : "跟我們聯絡。"));
        $("storyForm").style.display = "none";
        $("formWrap").style.display = "block";
        return;
      }
      if (found) {
        editing = found;
        setProgram(found.program_id, found.program_name);
        $("storyTitle").value = found.title || "";
        $("authorName").value = found.author_name || nickname;
        QUESTIONS.forEach((q) => {
          answerEl(q.key).value = (found.answers && found.answers[q.key]) || "";
          const img = found.images && found.images[q.key];
          if (img && img.path) {
            setPhoto(q.key, { path: img.path, url: DB.storyImageUrl(img.path) });
            captionEl(q.key).value = img.caption || "";
          }
        });
        removedPaths.length = 0;   // 上面帶入舊照片不算「移除」
        showBanner(found.status === "rejected"
          ? `<b>這篇被退回了。</b>${found.reject_reason ? `原因：${esc(found.reject_reason)}。` : ""}改完再送出一次，就會重新審核。`
          : "這篇還在審核中。你可以先修改，改完會重新排隊審核。");
        $("storySubmit").textContent = submitLabel();
      } else {
        toast("找不到要修改的那篇心得，先開一篇新的");
      }
    }
    if (!editing) {
      const wantProgram = params.get("program");
      const restored = restoreDraft();
      if (wantProgram && !$("programSelect").value) setProgram(wantProgram, "");
      if (restored) toast("已帶回你上次寫到一半的內容");
    }
    updateCounts();
    $("formWrap").style.display = "block";
  }

  $("programSelect").addEventListener("change", () => { syncProgramField(); saveDraftSoon(); });
  $("storyForm").addEventListener("input", () => { updateCounts(); saveDraftSoon(); });
  async function login(e) {
    if (e) e.preventDefault();
    if (!DB.configured) { toast("會員系統需先設定 Supabase"); return; }
    try { await DB.signInWithGoogle(); } catch (err) { toast(err.message || "登入失敗"); }
  }
  $("loginCta").addEventListener("click", login);
  $("loginBtn").addEventListener("click", login);

  async function boot() {
    renderQuestions();
    try { programs = await DB.getPrograms(); } catch { programs = []; }
    fillPrograms();
    DB.onAuth(async (user) => {
      // 本機模式沒有真登入，直接開放（方便 demo）
      const loggedIn = DB.configured ? !!user : true;
      $("loadingWrap").style.display = "none";
      $("needLogin").style.display = loggedIn ? "none" : "block";
      if (!loggedIn) { $("formWrap").style.display = "none"; return; }
      // 登入狀態會重複通知（例如憑證更新）：表單只準備一次，免得把寫到一半的內容蓋掉
      if (started) { if ($("successWrap").style.display === "none") $("formWrap").style.display = "block"; return; }
      started = true;
      await startForm();
    });
    await DB.initAuth();
  }
  boot();
})();
