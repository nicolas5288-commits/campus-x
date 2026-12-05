// 大使明信片 — 填品牌和名字、挑配色，產一張可以發 IG 限動的明信片
// 畫圖的部分在 postcard.js，這支管表單、帶入名片資料、分享和下載。
(function () {
  const DB = window.DB, P = window.Postcard;
  const $ = (id) => document.getElementById(id);
  const canvas = $("cardCanvas");
  const wrap = canvas.parentElement;
  function toast(m) { const t = $("toast"); t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 2600); }

  const state = {
    type: "join", brand: "", cohort: "", name: "", school: "",
    palette: P.PALETTES[0], palettePicked: false,   // palettePicked：使用者自己挑過配色，就不再自動換
    avatarImg: null, showAvatar: true,
  };
  // 使用者自己打過字的欄位，之後帶入名片資料時不要蓋掉
  const touched = { brand: false, cohort: false, name: false, school: false };

  // ---------- 把表單整理成要畫的資料 ----------
  const pad = (n) => String(n).padStart(2, "0");
  function cardData() {
    const T = P.TYPES[state.type] || P.TYPES.join;
    let brand = state.brand.trim().replace(/\s+/g, " ");
    // 卡片上本來就會寫「校園大使」，名稱結尾又打一次就不重複顯示
    if (state.type !== "event") brand = brand.replace(/\s*校園星?大使$/, "") || brand;
    const name = state.name.trim(), school = state.school.trim();
    const now = new Date();
    return {
      type: state.type, brand,
      cohort: T.cohort ? state.cohort.trim() : "",
      name: name || (school ? "" : "校園大使"), school,
      year: now.getFullYear(),
      date: `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`, // 郵戳日期＝今天
      avatarImg: state.showAvatar ? state.avatarImg : null,
    };
  }

  // ---------- 畫 ----------
  // canvas 不會等字體，所以先等這張卡要用的字載好再畫。
  // 字體太慢就先用手機內建字畫一版，等字到了會自動重畫一次。
  let token = 0, painted = false, timer = null;
  function render() {
    const my = ++token, data = cardData(), pal = state.palette;
    let done = false;
    const paint = () => {
      if (my !== token) return;          // 期間使用者又改了內容，這次就不畫了
      P.draw(canvas, data, pal);
      done = true;
      if (!painted) { painted = true; wrap.classList.remove("loading"); }
    };
    P.loadFonts(data).then(paint, paint);
    setTimeout(() => { if (!done) paint(); }, painted ? 700 : 3000);
  }
  // 打字時不要每個字都重畫整張（1080×1920，手機會頓）
  function renderSoon() { clearTimeout(timer); timer = setTimeout(render, 90); }

  // ---------- 配色 ----------
  const picker = $("colorPicker");
  function syncPicker() {
    picker.querySelectorAll(".color-opt").forEach((b) => {
      const on = b.dataset.key === state.palette.key;
      b.classList.toggle("sel", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  P.PALETTES.forEach((p) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "color-opt"; b.dataset.key = p.key;
    b.style.background = p.bg; b.title = p.name; b.setAttribute("aria-label", "配色：" + p.name);
    const dot = document.createElement("span"); dot.style.background = p.shape; b.appendChild(dot);
    b.onclick = () => { state.palette = p; state.palettePicked = true; syncPicker(); render(); };
    picker.appendChild(b);
  });
  // 品牌是帶進來的（網址、名片）而且使用者還沒挑過配色 → 依品牌自動配一組，不同品牌顏色不一樣
  function autoPalette() { if (!state.palettePicked && state.brand.trim()) { state.palette = P.paletteFor(state.brand); syncPicker(); } }

  // ---------- 表單 ----------
  const typeSel = $("cardType");
  function setField(id, key, value) { state[key] = value; $(id).value = value; }
  function syncTypeUI() {
    const T = P.TYPES[state.type] || P.TYPES.join;
    const isEvent = state.type === "event";
    $("brandLabel").textContent = isEvent ? "活動名稱" : "品牌名稱";
    $("brandHint").textContent = isEvent ? "" : "寫品牌就好，後面會自動接「校園大使」";
    $("brandInput").placeholder = isEvent ? "例：校園大使交流之夜" : "例：工研院、JLab、foodpanda";
    $("cohortField").hidden = !T.cohort;
  }
  typeSel.onchange = () => { state.type = typeSel.value; syncTypeUI(); render(); };
  [["brandInput", "brand"], ["cohortInput", "cohort"], ["nameInput", "name"], ["schoolInput", "school"]].forEach(([id, key]) => {
    $(id).oninput = (e) => { state[key] = e.target.value; touched[key] = true; renderSoon(); };
  });
  $("avatarToggle").onchange = (e) => { state.showAvatar = e.target.checked; render(); };

  // ---------- 從名片帶入 ----------
  // 名片上的「大使經歷」可以點一下直接帶進來，不用重打
  function yearsOf(e) { // 找出這筆經歷寫到的年份（西元或民國都認），回傳 [最晚, 最早]，用來把最近的排前面
    const text = [e.year, e.cohort, e.programName].join(" ");
    const years = (text.match(/20\d{2}/g) || []).map(Number);
    // 民國 100～119 年。不用「往回看」的寫法，舊版 iPhone 看不懂會整支壞掉
    text.replace(/(^|\D)(1[01]\d)(?=\D|$)/g, (m, _pre, n) => { years.push(Number(n) + 1911); return m; });
    return years.length ? [Math.max(...years), Math.min(...years)] : [0, 0];
  }
  function applyExperience(x) {
    setField("brandInput", "brand", x.brand);
    setField("cohortInput", "cohort", x.cohort || "");
    if (!P.TYPES[state.type].cohort) { state.type = "join"; typeSel.value = "join"; syncTypeUI(); }
    autoPalette();
    render();
  }
  function renderExperiences(exps) {
    const box = $("fromProfile"), list = $("fromProfileList");
    const seen = new Set();
    const items = (Array.isArray(exps) ? exps : [])
      .map((e, i) => ({ e, i, y: yearsOf(e || {}) }))
      .sort((a, b) => b.y[0] - a.y[0] || b.y[1] - a.y[1] || a.i - b.i) // 結束年份晚的在前；一樣就比誰比較晚開始
      .map(({ e }) => P.cleanExperience(e)).filter(Boolean)
      .filter((x) => { const k = x.brand + "|" + x.cohort; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 8);
    list.innerHTML = "";
    box.hidden = !items.length;
    items.forEach((x) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip";
      b.textContent = x.brand + (x.cohort ? " " + x.cohort : "");
      b.onclick = () => { touched.brand = touched.cohort = true; applyExperience(x); };
      list.appendChild(b);
    });
    // 品牌還空著（不是從別頁帶品牌過來，使用者也還沒打字）→ 先幫他帶最近的一筆
    if (items.length && !state.brand.trim() && !touched.brand) applyExperience(items[0]);
  }

  // ---------- 頭貼 ----------
  let avatarUrl = "";
  function loadAvatar(url) {
    if (!url || url === avatarUrl) return;
    avatarUrl = url;
    const img = new Image();
    if (!/^data:/.test(url)) img.crossOrigin = "anonymous"; // 沒有這行，照片畫進去之後整張圖就不能存檔
    img.onload = () => { if (url !== avatarUrl) return; state.avatarImg = img; $("avatarField").hidden = false; render(); };
    img.src = url;
  }

  // ---------- 帶入自己的名片和個人檔案（要登入才有）----------
  let mineToken = 0;
  async function loadMine() {
    const my = ++mineToken;
    let acc = null, prof = null;
    try { acc = await DB.getMyAccount(); } catch { /* 讀不到就當作沒有，不影響做卡片 */ }
    try { prof = await DB.getMyProfile(); } catch { /* 同上 */ }
    if (my !== mineToken) return;
    const name = (acc && acc.nickname) || (prof && prof.nickname) || "";
    if (name && !touched.name) setField("nameInput", "name", name);
    if (prof && prof.school && !touched.school) setField("schoolInput", "school", prof.school);
    loadAvatar((acc && acc.avatar_url) || (prof && prof.avatar_url) || "");
    renderExperiences(prof && prof.experiences);
    render();
  }

  // ---------- 存檔、分享 ----------
  const FILE_NAME = "UniEmbassy-大使明信片.jpg";
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // LINE／IG／FB 的內建瀏覽器不能下載檔案，iPhone 的下載會跑去「檔案」而不是相簿，這兩種都改成「長按圖片儲存」
  const longPressSave = P.isInAppBrowser(ua) || isIOS;

  function exportDataUrl() {
    // 存成 JPG：這張圖有很多顆粒，存 PNG 會到 3MB，JPG 大概 1MB 以內
    try { return canvas.toDataURL("image/jpeg", 0.92); }
    catch { // 頭貼的來源不允許被存成圖片 → 拿掉頭貼重畫一次再存
      state.avatarImg = null; $("avatarField").hidden = true;
      P.draw(canvas, cardData(), state.palette);
      return canvas.toDataURL("image/jpeg", 0.92);
    }
  }
  function dataUrlToFile(dataUrl) {
    const bin = atob(dataUrl.split(",")[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], FILE_NAME, { type: "image/jpeg" });
  }
  function download(dataUrl) {
    const a = document.createElement("a");
    a.href = dataUrl; a.download = FILE_NAME;
    document.body.appendChild(a); a.click(); a.remove();
  }
  // 「長按圖片儲存」的畫面
  function openSaveSheet(dataUrl) {
    const sheet = $("saveSheet");
    $("saveSheetImg").src = dataUrl;
    sheet.hidden = false;
    document.body.style.overflow = "hidden";
    $("saveSheetClose").focus();
  }
  function closeSaveSheet() { $("saveSheet").hidden = true; document.body.style.overflow = ""; }
  $("saveSheetClose").onclick = closeSaveSheet;
  $("saveSheet").onclick = (e) => { if (e.target === e.currentTarget) closeSaveSheet(); };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("saveSheet").hidden) closeSaveSheet(); });

  $("downloadBtn").onclick = () => {
    const url = exportDataUrl();
    if (longPressSave) { openSaveSheet(url); return; }
    download(url);
    toast("已下載！去 IG 發限動吧");
  };
  // 手機按分享會跳系統的分享面板，可以直接選 IG 限動。
  // 這裡全部同步做完才呼叫 navigator.share——中間只要等一下，iPhone 就會說「不是使用者按的」而擋掉
  $("shareBtn").onclick = () => {
    const url = exportDataUrl();
    const file = dataUrlToFile(url);
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch((err) => {
        if (err && err.name === "AbortError") return;   // 使用者自己關掉分享面板，不算錯
        openSaveSheet(url);
      });
    } else if (longPressSave || "ontouchstart" in window) {
      openSaveSheet(url);
    } else {
      download(url);
      toast("電腦不能直接發限動，已經幫你下載圖片了");
    }
  };

  // ---------- 啟動 ----------
  // 別的頁面帶過來的預填：share.html?type=scout&brand=XXX（提報上架、查稿頁會帶）
  function applyUrlParams() {
    const q = new URLSearchParams(location.search);
    const type = q.get("type");
    if (type && P.TYPES[type]) { state.type = type; typeSel.value = type; }
    const brand = q.get("brand");
    if (brand) { setField("brandInput", "brand", brand.slice(0, 40)); touched.brand = true; }
    const cohort = q.get("cohort");
    if (cohort) { setField("cohortInput", "cohort", cohort.slice(0, 16)); touched.cohort = true; }
    syncTypeUI();
    autoPalette();
  }

  applyUrlParams();
  syncPicker();
  render();
  // 等字體真的都到了再補畫一次（有些瀏覽器第一次回報「載好了」時字還沒套上）
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => render());

  $("loginBtn").onclick = async (e) => {
    e.preventDefault();
    if (!DB.configured) { toast("會員系統需先設定 Supabase"); return; }
    try { await DB.signInWithGoogle(); } catch (err) { toast(err.message || "登入失敗"); }
  };
  $("loginHintLink").onclick = (e) => { e.preventDefault(); $("loginBtn").click(); };
  // 登入狀態確定之後才讀名片（以前是還沒確定就讀，所以永遠讀不到）
  let authReady = false; // 還不知道有沒有登入之前，先不要跳「登入後可以帶入」的提示
  DB.onAuth((user) => {
    if (authReady) $("loginHint").hidden = !!user;
    loadMine();
  });
  Promise.resolve(DB.initAuth && DB.initAuth()).catch(() => {}).then(() => {
    authReady = true;
    $("loginHint").hidden = !DB.configured || !!(DB.getUser && DB.getUser());
  });
})();
