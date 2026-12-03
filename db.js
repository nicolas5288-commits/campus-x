// UniEmbassy 資料層（db.js）
// 「雙模式」大腦：config.js 填了 Supabase → 用雲端；沒填 → 用本機 data.js + localStorage。
// app.js / submit / admin 只呼叫這裡的函式，不用管背後是雲端還是本機。
window.DB = (function () {
  const cfg = window.CAMPUSX_CONFIG || {};
  const configured =
    cfg.SUPABASE_URL &&
    cfg.SUPABASE_URL !== "YOUR_SUPABASE_URL" &&
    cfg.SUPABASE_KEY &&
    cfg.SUPABASE_KEY !== "YOUR_SUPABASE_KEY";

  let sb = null;
  if (configured && window.supabase) {
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY);
  }
  const MODE = sb ? "supabase" : "local";

  // ========== 本機儲存（localStorage 當假資料庫）==========
  const LS = {
    favs: "cai_favs",
    store: "cai_store", // { submitted:[program...], overrides:{id:{status,reject_reason}}, reviews:[review...] }
  };
  function loadStore() {
    const d = JSON.parse(localStorage.getItem(LS.store) || "{}");
    // 先 spread 保留所有 key（wishes/notes/programEdits…），再補預設，避免新加的 key 讀出來消失
    return {
      ...d,
      submitted: d.submitted || [], overrides: d.overrides || {}, reviews: d.reviews || [],
      profiles: d.profiles || [], profileOverrides: d.profileOverrides || {},
      events: d.events || [], eventOverrides: d.eventOverrides || {}, eventSignups: d.eventSignups || {},
      reports: d.reports || [], brandWishes: d.brandWishes || [], wishVotes: d.wishVotes || [], featureWishes: d.featureWishes || [],
      // 本機模式永久刪除的墓碑（seed 假資料無法真的刪，靠這個過濾掉）
      deleted: { programs: (d.deleted && d.deleted.programs) || [], events: (d.deleted && d.deleted.events) || [], profiles: (d.deleted && d.deleted.profiles) || [] },
    };
  }
  function saveStore(s) {
    localStorage.setItem(LS.store, JSON.stringify(s));
  }
  const localFavs = {
    get: () => JSON.parse(localStorage.getItem(LS.favs) || "[]"),
    toggle(id) {
      const f = localFavs.get();
      const i = f.indexOf(id);
      if (i >= 0) f.splice(i, 1);
      else f.push(id);
      localStorage.setItem(LS.favs, JSON.stringify(f));
      return f.includes(id);
    },
  };
  // 本機：合併 data.js base + 使用者投稿，套用 override 狀態
  function localAllPrograms() {
    const s = loadStore();
    const base = (window.PROGRAMS || []).map((p) => ({ ...p }));
    const all = base.concat(s.submitted.map((p) => ({ ...p })));
    const tomb = s.deleted.programs;
    return all.filter((p) => !tomb.includes(p.id)).map((p) => {
      let out = { ...p };
      const ov = s.overrides[p.id];
      if (ov) out = { ...out, status: ov.status, reject_reason: ov.reject_reason };
      const ed = (s.programEdits || {})[p.id];   // 管理員本機編輯覆蓋
      if (ed) out = { ...out, ...ed };
      return out;
    });
  }
  function localSetStatus(id, status, reason) {
    const s = loadStore();
    const inSubmitted = s.submitted.find((p) => p.id === id);
    if (inSubmitted) {
      inSubmitted.status = status;
      inSubmitted.reject_reason = reason || null;
    } else {
      s.overrides[id] = { status, reject_reason: reason || null };
    }
    saveStore(s);
  }

  // ========== Auth ==========
  let currentUser = null;
  let currentRole = null;      // 'owner' | 'mod' | null（v18 團隊角色，登入後快取）
  let roleRpcMissing = false;  // true = v18 SQL 還沒跑，isAdmin 退回舊的 email 比對
  const authListeners = [];
  function onAuth(cb) { authListeners.push(cb); cb(currentUser); }
  function emitAuth() { authListeners.forEach((cb) => cb(currentUser)); }

  // 查自己的團隊角色。這是唯讀判斷，所以 v18 沒跑時可以安全退回舊的 email 比對
  // （⚠️ v46 教訓：會「寫入」的功能絕不留降級路徑，只有唯讀判斷可以）
  async function refreshRole(retried) {
    if (!currentUser) { currentRole = null; return; }
    const { data, error } = await sb.rpc("get_my_role");
    if (error) {
      // PGRST202 = 函式不存在（v18 沒跑）→ 退回舊的 email 比對
      const rpcMissing = error.code === "PGRST202" || /could not find|does not exist/i.test(error.message || "");
      // 其他錯誤（多半是網路偶發）：重試一次再放棄，否則審核夥伴會被靜默當成一般會員
      if (!rpcMissing && !retried) {
        await new Promise((r) => setTimeout(r, 1200));
        return refreshRole(true);
      }
      console.warn("[UniEmbassy] 查詢團隊角色失敗：", error.code, error.message);
      roleRpcMissing = rpcMissing;
      const me = String(currentUser.email || "").toLowerCase();
      currentRole = me === String(cfg.ADMIN_EMAIL || "").toLowerCase() ? "owner" : null;
      return;
    }
    roleRpcMissing = false;
    currentRole = data || null;
  }

  async function initAuth() {
    if (!sb) return;
    const { data } = await sb.auth.getSession();
    currentUser = data.session?.user || null;
    await refreshRole();
    emitAuth();
    sb.auth.onAuthStateChange(async (_e, session) => {
      currentUser = session?.user || null;
      await refreshRole();
      emitAuth();
    });
  }
  async function signUp(email, password) {
    if (!sb) throw new Error("尚未設定 Supabase，無法註冊");
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) throw error;
    return data;
  }
  async function signIn(email, password) {
    if (!sb) throw new Error("尚未設定 Supabase，無法登入");
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }
  async function signInWithGoogle() {
    if (!sb) throw new Error("尚未設定 Supabase，無法登入");
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: location.href.split("#")[0].split("?")[0] },
    });
    if (error) throw error;
  }
  async function signOut() { if (sb) await sb.auth.signOut(); }
  function getUser() { return currentUser; }
  // 有後台權限＝在 staff 名單裡（owner 或 mod 都算）
  function isAdmin() {
    if (!sb) return true; // 本機模式：你就是管理員（方便 demo 後台）
    return !!currentUser && currentRole != null;
  }
  // 只有 owner 能管團隊名單
  function isOwner() {
    if (!sb) return true; // 本機模式同上
    return !!currentUser && currentRole === "owner";
  }
  function myRole() { return sb ? currentRole : "owner"; }
  function needsStaffSql() { return !!sb && roleRpcMissing; }

  // ========== 團隊名單 staff（v18）==========
  // 寫入權限由 RLS 保證（只有 owner 能增刪），前端這層只是把話講清楚
  async function getStaff() {
    if (!sb) {
      const s = loadStore();
      return [{ email: cfg.ADMIN_EMAIL, role: "owner", added_at: null }].concat(s.staff || []);
    }
    const { data, error } = await sb.from("staff").select("*").order("added_at", { ascending: true });
    if (error) throw error;
    return data || [];
  }
  async function addStaff(email) {
    const clean = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error("Email 格式看起來不對");
    if (!sb) {
      const s = loadStore();
      s.staff = s.staff || [];
      if (clean === String(cfg.ADMIN_EMAIL || "").toLowerCase() || s.staff.some((x) => x.email === clean)) {
        throw new Error("這個 Email 已經在團隊名單裡了");
      }
      s.staff.push({ email: clean, role: "mod", added_at: new Date().toISOString() });
      saveStore(s);
      return { ok: true, email: clean };
    }
    if (!isOwner()) throw new Error("只有主理人能新增審核夥伴");
    const { error } = await sb.from("staff").insert({
      email: clean, role: "mod", added_by: currentUser ? currentUser.email : null,
    });
    if (error) {
      if (error.code === "23505") throw new Error("這個 Email 已經在團隊名單裡了");
      if (/get_my_role|staff/i.test(error.message || "") && /does not exist/i.test(error.message || "")) {
        throw new Error("團隊功能的資料庫設定還沒跑（schema_v18_staff_roles.sql）");
      }
      throw error;
    }
    return { ok: true, email: clean };
  }
  async function removeStaff(email) {
    if (!sb) {
      const s = loadStore();
      s.staff = (s.staff || []).filter((x) => x.email !== email);
      saveStore(s);
      return { ok: true };
    }
    if (!isOwner()) throw new Error("只有主理人能移除審核夥伴");
    // 回讀確認真的刪到列（RLS 擋下時 delete 不會報錯，只會 0 列——沿用 v12 的防靜默假成功寫法）
    const { data, error } = await sb.from("staff").delete().eq("email", email).select("email");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有移除成功（可能是權限不足，或這是主理人帳號）");
    return { ok: true };
  }

  // 欄位對應：DB(snake_case) → 前台(camelCase)
  function normalizeRow(r) {
    return {
      id: r.id, brand: r.brand, emoji: r.emoji, category: r.category,
      title: r.title, summary: r.summary, tasks: r.tasks || [], benefits: r.benefits || [],
      eligibility: r.eligibility, term: r.term, paid: r.paid, location: r.location,
      deadline: r.deadline, applyUrl: r.apply_url, status: r.status, reject_reason: r.reject_reason,
      recruiting: r.recruiting, recruitNote: r.recruit_note, sourceUrl: r.source_url,
      submittedBy: r.submitted_by, slug: r.slug || null,
    };
  }

  // ========== Programs：讀取 ==========
  async function getPrograms() {
    if (!sb) return localAllPrograms().filter((p) => p.status === "live");
    const { data, error } = await sb.from("programs").select("*")
      .eq("status", "live").order("deadline", { ascending: true });
    if (error) throw error;
    return (data || []).map(normalizeRow);
  }
  async function getPendingPrograms() {
    if (!sb) return localAllPrograms().filter((p) => p.status === "pending");
    const { data, error } = await sb.from("programs").select("*")
      .eq("status", "pending").order("created_at", { ascending: true });
    if (error) throw error;
    const rows = (data || []).map(normalizeRow);
    // 學生提報的補上提報人暱稱（廠商投稿 submittedBy=null，不查）
    const map = await getAccountsMap(rows.map((r) => r.submittedBy).filter(Boolean));
    return rows.map((r) => (r.submittedBy ? { ...r, submitterName: map[r.submittedBy]?.nickname || "學生" } : r));
  }

  // ========== Programs：廠商投稿（免登入，寫入 pending）==========
  async function submitProgram(form) {
    // form: {brand, emoji, category, title, summary, tasks[], benefits[], eligibility, term, paid, location, deadline, applyUrl}
    if (!sb) {
      const s = loadStore();
      const id = "u-" + Date.now();
      s.submitted.push({ ...form, id, applyUrl: form.applyUrl, status: "pending" });
      saveStore(s);
      return { id };
    }
    // 走 RPC（v11）：insert 後 .select() 會要求讀回 pending 列的權限，一般用戶沒有 → 整筆被 RLS 退回。
    // submitted_by / status 由 RPC 端強制決定，這裡不傳。
    const row = {
      brand: form.brand, emoji: form.emoji || "📌", category: form.category,
      title: form.title, summary: form.summary, tasks: form.tasks || [], benefits: form.benefits || [],
      eligibility: form.eligibility, term: form.term, paid: !!form.paid, location: form.location,
      deadline: form.deadline || null, apply_url: form.applyUrl, source_url: form.sourceUrl || null,
      contact_email: form.contactEmail || null,   // RPC 存進 program_contacts（RLS 只給 admin 讀），不進公開的 programs 表
    };
    const { data, error } = await sb.rpc("submit_program", { form: row });
    if (error) throw error;
    return { id: data };
  }

  // ========== Programs：審核 ==========
  async function approveProgram(id) {
    if (!sb) return localSetStatus(id, "live");
    const { error } = await sb.from("programs").update({ status: "live" }).eq("id", id);
    if (error) throw error;
  }
  // 通過上架後寄通知信給廠商（Edge Function notify-approved → Resend）。
  // 回傳 {sent} / {skipped} / {error}，一律不 throw —— 寄信失敗不該讓上架流程看起來失敗。
  async function notifyApproved(id) {
    if (!sb) return { skipped: "local", message: "本機模式不寄信" };
    try {
      const { data, error } = await sb.functions.invoke("notify-approved", { body: { program_id: id } });
      if (error) {
        // FunctionsHttpError 的細節藏在 context 的 response body 裡，撈出來給 toast 用
        let detail = error.message || "寄信失敗";
        try { const body = await error.context.json(); detail = body.error || detail; } catch {}
        return { error: detail };
      }
      return data || { error: "沒有回應內容" };
    } catch (e) {
      return { error: e.message || "寄信失敗" };
    }
  }
  async function rejectProgram(id, reason) {
    if (!sb) return localSetStatus(id, "rejected", reason);
    const { error } = await sb.from("programs").update({ status: "rejected", reject_reason: reason }).eq("id", id);
    if (error) throw error;
  }
  // 永久刪除（不可逆）：RLS prog_admin_delete(v12)；子表(reviews/favorites/notes)on delete cascade 自動清
  async function deleteProgram(id) {
    if (!sb) {
      const s = loadStore();
      s.submitted = s.submitted.filter((p) => p.id !== id);
      delete s.overrides[id];
      if (s.programEdits) delete s.programEdits[id];
      if (!s.deleted.programs.includes(id)) s.deleted.programs.push(id);
      saveStore(s);
      return;
    }
    const { data, error } = await sb.from("programs").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有刪除任何資料（請確認已跑 schema_v12_admin_delete.sql）");
  }

  // ========== Programs：管理員編輯（RLS prog_admin_update 已存在）==========
  // ⚠️ camelCase 前台欄位 → snake_case 明確對應（別用自動轉換，profiles 踩過雷）
  async function updateProgram(id, f) {
    const fields = {
      brand: f.brand, emoji: f.emoji || "📌", category: f.category, title: f.title, summary: f.summary,
      tasks: f.tasks || [], benefits: f.benefits || [], eligibility: f.eligibility, term: f.term,
      paid: !!f.paid, location: f.location, deadline: f.deadline || null,
      recruiting: f.recruiting !== false, recruit_note: f.recruitNote || null,
      apply_url: f.applyUrl || null, source_url: f.sourceUrl || null,
    };
    // slug 選填：沒送這個 key 就不動它（避免其他呼叫端不小心把既有 slug 清掉）
    if ("slug" in f) fields.slug = (f.slug || "").trim() || null;
    if (!sb) {
      const s = loadStore();
      s.programEdits = s.programEdits || {};
      s.programEdits[id] = { ...(s.programEdits[id] || {}), ...f };
      saveStore(s);
      return { ok: true };
    }
    if (!isAdmin()) throw new Error("只有管理員能編輯計畫");
    let { error } = await sb.from("programs").update(fields).eq("id", id);
    // 還沒跑 schema_v15_program_slug.sql 時 slug 欄位不存在 → 拿掉它重試，
    // 別讓「網址代稱」這個選填欄位擋住整個編輯功能。
    if (error && "slug" in fields && /slug/i.test(error.message || "")) {
      const { slug, ...rest } = fields;
      ({ error } = await sb.from("programs").update(rest).eq("id", id));
      if (!error) return { ok: true, slugSkipped: true };
    }
    if (error) throw error;
    return { ok: true };
  }
  // 快捷：切換招募狀態
  async function setRecruiting(id, recruiting) {
    if (!sb) {
      const s = loadStore();
      s.programEdits = s.programEdits || {};
      s.programEdits[id] = { ...(s.programEdits[id] || {}), recruiting };
      saveStore(s);
      return { ok: true };
    }
    if (!isAdmin()) throw new Error("只有管理員能操作");
    const { error } = await sb.from("programs").update({ recruiting }).eq("id", id);
    if (error) throw error;
    return { ok: true };
  }

  // ========== 過期待清（v52）==========
  // 規則：status=live 且（截止日早於今天〔台灣時間〕或 recruiting=false 被手動標已截止）。
  // ⚠️ supabase/functions/expired-programs/index.ts 有同一套規則（函式要整份貼上部署，沒辦法共用檔案），改一邊要改另一邊。
  function taipeiToday() {
    return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function expiryOf(p, today = taipeiToday()) {
    if (!p || p.status !== "live") return null;
    const dl = p.deadline ? String(p.deadline).slice(0, 10) : null;
    const pastDeadline = !!dl && dl < today;
    if (!pastDeadline && p.recruiting !== false) return null;
    return {
      reason: pastDeadline ? "deadline" : "manual",
      daysPast: pastDeadline ? Math.round((Date.parse(today) - Date.parse(dl)) / 86400000) : null,
    };
  }
  function sortExpired(items) {
    // 截止日已過的排前面（過越久越前面），手動標已截止（沒有天數）排後面
    return items.sort((a, b) => (b.daysPast ?? -1) - (a.daysPast ?? -1) || String(a.brand).localeCompare(String(b.brand)));
  }
  function toExpiredItem(p, ex, counts) {
    return {
      id: p.id, slug: p.slug || null, emoji: p.emoji || "📌", brand: p.brand, title: p.title,
      deadline: p.deadline || null, recruiting: p.recruiting !== false,
      reason: ex.reason, daysPast: ex.daysPast,
      url: "https://uniembassy.tw/p/" + encodeURIComponent(p.slug || p.id) + "/",
      reviews: counts.reviews, favorites: counts.favorites,
    };
  }
  // 回傳 { today, items:[...], partial, warning }。只讀，不改任何資料。
  async function getExpiredPrograms() {
    const today = taipeiToday();
    if (!sb) {
      const s = loadStore();
      const favs = localFavs.get();
      const items = localAllPrograms().map((p) => [p, expiryOf(p, today)]).filter(([, ex]) => ex)
        .map(([p, ex]) => toExpiredItem(p, ex, {
          reviews: s.reviews.filter((r) => r.program_id === p.id && r.status === "live").length,
          favorites: favs.includes(p.id) ? 1 : 0,
        }));
      return { today, items: sortExpired(items), partial: false };
    }
    // 雲端：優先問 Edge Function（要 service role 才數得到別人的收藏；跟每日寄信是同一份清單）
    let fnError = null;
    try {
      const { data, error } = await sb.functions.invoke("expired-programs", { body: { action: "list" } });
      if (!error && data && Array.isArray(data.items)) {
        return { today: data.today || today, items: sortExpired(data.items), partial: false };
      }
      fnError = error ? (error.context && error.context.status ? "HTTP " + error.context.status : error.message) : "回應格式不對";
    } catch (e) { fnError = e.message; }
    // 退路：函式還沒部署 → 用前台讀得到的資料算（別人的收藏讀不到，顯示 —）
    const rows = (await getPrograms()).map((p) => [p, expiryOf(p, today)]).filter(([, ex]) => ex);
    const ids = rows.map(([p]) => p.id);
    const revCount = {};
    if (ids.length) {
      const { data } = await sb.from("reviews").select("program_id").eq("status", "live").in("program_id", ids);
      (data || []).forEach((r) => { revCount[r.program_id] = (revCount[r.program_id] || 0) + 1; });
    }
    const items = rows.map(([p, ex]) => toExpiredItem(p, ex, { reviews: revCount[p.id] || 0, favorites: null }));
    return { today, items: sortExpired(items), partial: true, warning: `收藏數要等 expired-programs 函式部署好才看得到（${fnError}）` };
  }
  // 後台「寄一封測試信給我」：同一支函式，寄給按按鈕的人
  async function sendExpiredDigestTest() {
    if (!sb) return { skipped: "local", message: "本機模式不寄信" };
    const { data, error } = await sb.functions.invoke("expired-programs", { body: { action: "digest" } });
    if (error) {
      let detail = error.message || "寄信失敗";
      try { const body = await error.context.json(); detail = body.error || detail; } catch {}
      throw new Error(detail);
    }
    return data;
  }
  // 下架（status=closed）：資料全留（心得/收藏/回報都在），前台與專屬頁看不到，reopenProgram 可救回。
  // 只動「目前是 live」的列，並回讀確認真的改到（RLS 擋下時 update 不報錯、只回 0 列）。
  async function closeProgram(id) {
    if (!sb) {
      const p = localAllPrograms().find((x) => x.id === id);
      if (!p || p.status !== "live") throw new Error("這筆已經不是上架狀態");
      localSetStatus(id, "closed");
      return { ok: true };
    }
    if (!isAdmin()) throw new Error("只有管理員能下架計畫");
    const { data, error } = await sb.from("programs").update({ status: "closed" })
      .eq("id", id).eq("status", "live").select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有下架成功（可能已經不是上架狀態，或權限不足）");
    return { ok: true };
  }
  async function reopenProgram(id) {
    if (!sb) {
      const p = localAllPrograms().find((x) => x.id === id);
      if (!p || p.status !== "closed") throw new Error("這筆不是已下架狀態");
      localSetStatus(id, "live");
      return { ok: true };
    }
    if (!isAdmin()) throw new Error("只有管理員能重新上架");
    const { data, error } = await sb.from("programs").update({ status: "live" })
      .eq("id", id).eq("status", "closed").select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有重新上架成功（可能已經不是下架狀態，或權限不足）");
    return { ok: true };
  }
  async function getClosedPrograms() {
    if (!sb) return localAllPrograms().filter((p) => p.status === "closed");
    if (!isAdmin()) throw new Error("只有管理員能看已下架的計畫");
    const { data, error } = await sb.from("programs").select("*")
      .eq("status", "closed").order("deadline", { ascending: false, nullsFirst: false });
    if (error) throw error;
    return (data || []).map(normalizeRow);
  }

  // ========== 計畫補充/回報 program_notes ==========
  // field/suggest 為 v14 逐格建議制：field=格子代號（NOTE_FIELDS 的 key）、suggest=建議值。
  // 兩者留空＝舊的自由文字回報，行為完全不變。
  async function submitProgramNote(programId, type, content, field = null, suggest = undefined) {
    if (!sb) {
      const s = loadStore();
      s.notes = s.notes || [];
      // 本機模式也擋同格重複待審（跟雲端的 partial unique index 對齊）
      if (field && (s.notes || []).some((n) => n.program_id === programId && n.field === field && n.status === "pending")) {
        throw new Error("你已經補充過這一格，等審核中 🙌");
      }
      s.notes.push({ id: "n-" + Date.now(), program_id: programId, user_id: "local", type, content, field, suggest, status: "pending", created_at: new Date(0).toISOString() });
      saveStore(s);
      return { ok: true };
    }
    if (!currentUser) throw new Error("請先登入再回報");
    const row = { program_id: programId, user_id: currentUser.id, type, content, status: "pending" };
    if (field) { row.field = field; row.suggest = suggest === undefined ? null : suggest; }
    const { error } = await sb.from("program_notes").insert(row);
    if (error) {
      // 撞到 pnote_one_pending_per_field 唯一索引 → 講人話
      if (error.code === "23505" || /duplicate key|unique/i.test(error.message || "")) {
        throw new Error("你已經補充過這一格，等審核中 🙌");
      }
      throw error;
    }
    return { ok: true };
  }
  // 後台對照卡要顯示「目前值」，所以把計畫的主要欄位一起撈回來
  const NOTE_JOIN_COLS = "title, brand, summary, tasks, benefits, eligibility, term, paid, location, deadline, apply_url";
  async function getPendingNotes() {
    if (!sb) {
      const s = loadStore();
      return (s.notes || []).filter((n) => n.status === "pending").map((n) => {
        const p = localAllPrograms().find((x) => x.id === n.program_id);
        return { ...n, programs: p ? { ...p, apply_url: p.applyUrl } : null };
      });
    }
    const { data, error } = await sb.from("program_notes").select(`*, programs(${NOTE_JOIN_COLS})`)
      .eq("status", "pending").order("created_at", { ascending: true });
    if (error) throw error;
    return data || [];
  }
  // 逐格採用：只更新計畫的「那一欄」，不碰其他欄位（updateProgram 是整包覆蓋，不能拿來做這件事）
  async function applyNoteField(programId, fieldKey, value) {
    const spec = (window.NOTE_FIELDS || []).find((f) => f.key === fieldKey);
    if (!spec) throw new Error("未知的欄位：" + fieldKey);
    if (!sb) {
      const s = loadStore();
      s.programEdits = s.programEdits || {};
      // 本機模式的計畫物件用前台 camelCase（localAllPrograms 直接 spread 覆蓋）
      s.programEdits[programId] = { ...(s.programEdits[programId] || {}), [spec.key]: value };
      saveStore(s);
      return { ok: true };
    }
    if (!isAdmin()) throw new Error("只有管理員能採用建議");
    const { error } = await sb.from("programs").update({ [spec.col]: value }).eq("id", programId);
    if (error) throw error;
    return { ok: true };
  }
  async function resolveNote(id, status) {
    if (!sb) {
      const s = loadStore();
      const n = (s.notes || []).find((x) => x.id === id);
      if (n) n.status = status;
      saveStore(s);
      return;
    }
    const { error } = await sb.from("program_notes").update({ status }).eq("id", id);
    if (error) throw error;
  }

  // ========== Favorites ==========
  async function getFavorites() {
    if (!sb || !currentUser) return localFavs.get();
    const { data, error } = await sb.from("favorites").select("program_id").eq("user_id", currentUser.id);
    if (error) throw error;
    return (data || []).map((x) => x.program_id);
  }
  async function toggleFavorite(programId) {
    if (!sb || !currentUser) return localFavs.toggle(programId);
    const current = await getFavorites();
    if (current.includes(programId)) {
      await sb.from("favorites").delete().eq("user_id", currentUser.id).eq("program_id", programId);
      return false;
    }
    await sb.from("favorites").insert({ user_id: currentUser.id, program_id: programId });
    return true;
  }

  // ========== Reviews 學長姐心得 ==========
  async function getReviews(programId) {
    if (!sb) return loadStore().reviews.filter((r) => r.program_id === programId && r.status === "live");
    const { data, error } = await sb.from("reviews").select("*")
      .eq("program_id", programId).eq("status", "live").order("created_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }
  async function getPendingReviews() {
    if (!sb) {
      const reviews = loadStore().reviews.filter((r) => r.status === "pending");
      return reviews.map(attachProgramTitle);
    }
    const { data, error } = await sb.from("reviews").select("*, programs(title, brand)")
      .eq("status", "pending").order("created_at", { ascending: true });
    if (error) throw error;
    return data || [];
  }
  function attachProgramTitle(r) {
    const p = localAllPrograms().find((x) => x.id === r.program_id);
    return { ...r, programs: p ? { title: p.title, brand: p.brand } : null };
  }
  async function submitReview(form) {
    // form: {program_id, type, rating, anonymous, process,questions,tips,result, workload,gains,advice, extra}
    if (!sb) {
      const s = loadStore();
      const id = "r-" + Date.now();
      s.reviews.push({ ...form, id, user_id: "local", status: "pending", created_at: new Date().toISOString() });
      saveStore(s);
      return { id };
    }
    if (!currentUser) throw new Error("請先登入再分享經驗");
    const row = { ...form, user_id: currentUser.id, status: "pending" };
    const { data, error } = await sb.from("reviews").insert(row).select("id").single();
    if (error) throw error;
    return data;
  }
  async function approveReview(id) {
    if (!sb) {
      const s = loadStore();
      const r = s.reviews.find((x) => x.id === id);
      if (r) r.status = "live";
      saveStore(s);
      return;
    }
    const { error } = await sb.from("reviews").update({ status: "live" }).eq("id", id);
    if (error) throw error;
  }
  async function rejectReview(id, reason) {
    if (!sb) {
      const s = loadStore();
      const r = s.reviews.find((x) => x.id === id);
      if (r) { r.status = "rejected"; r.reject_reason = reason || null; }
      saveStore(s);
      return;
    }
    const { error } = await sb.from("reviews").update({ status: "rejected", reject_reason: reason }).eq("id", id);
    if (error) throw error;
  }
  // 永久刪除（不可逆）：RLS rev_admin_delete(v12)
  async function deleteReview(id) {
    if (!sb) {
      const s = loadStore();
      s.reviews = s.reviews.filter((r) => r.id !== id);
      saveStore(s);
      return;
    }
    const { data, error } = await sb.from("reviews").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有刪除任何資料（請確認已跑 schema_v12_admin_delete.sql）");
  }
  // 精選心得（跨計畫，給「關於校園大使」頁做社會證明；只回 live，附品牌名）
  async function getFeaturedReviews(limit = 3) {
    if (!sb) {
      const progs = localAllPrograms();
      return loadStore().reviews
        .filter((r) => r.status === "live")
        .slice(0, limit)
        .map((r) => {
          const p = progs.find((x) => x.id === r.program_id);
          return { ...r, brand: p?.brand || "", title: p?.title || "" };
        });
    }
    const { data, error } = await sb.from("reviews").select("*, programs(title, brand)")
      .eq("status", "live").order("created_at", { ascending: false }).limit(limit);
    if (error) throw error;
    return (data || []).map((r) => ({ ...r, brand: r.programs?.brand || "", title: r.programs?.title || "" }));
  }

  // ========== 我的提報（登入者提報的計畫，含各種狀態）==========
  async function getMyPrograms() {
    if (!sb) {
      // 本機模式沒有真登入 → 「我的提報」＝這台瀏覽器提報的（id 以 u- 開頭），套用 override 狀態
      return localAllPrograms()
        .filter((p) => String(p.id).startsWith("u-"))
        .sort((a, b) => String(b.id).localeCompare(String(a.id)));
    }
    if (!currentUser) return [];
    // 需要 v13 的 prog_read_own policy 才讀得到自己的 pending/rejected；沒跑 v13 只會回 live
    const { data, error } = await sb.from("programs").select("*")
      .eq("submitted_by", currentUser.id).order("created_at", { ascending: false });
    if (error) throw error;
    return (data || []).map(normalizeRow);
  }

  // ========== 廠商查稿（用編號查投稿狀態）==========
  async function getProgramStatus(id) {
    const pid = String(id || "").trim();
    if (!pid) return { found: false };
    if (!sb) {
      const p = localAllPrograms().find((x) => x.id === pid);
      return p
        ? { found: true, title: p.title, brand: p.brand, status: p.status, reject_reason: p.reject_reason || null, slug: p.slug || null }
        : { found: false };
    }
    // 雲端：走 RPC（security definer，只回這一筆的狀態，不會外洩其他待審資料）
    const { data, error } = await sb.rpc("get_program_status", { pid });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    return row ? { found: true, ...row } : { found: false };
  }

  // ========== 名片牆 profiles ==========
  // 本機：合併 data.js 的 PROFILES + localStorage 使用者建立的，套用 override 狀態
  function localAllProfiles() {
    const s = loadStore();
    const base = (window.PROFILES || []).map((p) => ({ ...p }));
    const all = base.concat((s.profiles || []).map((p) => ({ ...p })));
    const tomb = s.deleted.profiles;
    return all.filter((p) => !tomb.includes(p.id)).map((p) => {
      const ov = (s.profileOverrides || {})[p.id];
      return ov ? { ...p, status: ov.status } : p;
    });
  }
  function localSetProfileStatus(id, status, reason) {
    const s = loadStore();
    s.profileOverrides = s.profileOverrides || {};
    const own = (s.profiles || []).find((p) => p.id === id);
    if (own) { own.status = status; if (reason !== undefined) own.reject_reason = reason || null; }
    else s.profileOverrides[id] = { status, ...(reason !== undefined ? { reject_reason: reason || null } : {}) };
    saveStore(s);
  }
  // 大使名片 DB row(snake) → 前端(camel)：igUrl/contactOpen
  function normalizeProfile(r) {
    return { ...r, igUrl: r.ig_url, contactOpen: r.contact_open };
  }
  async function getProfiles() {
    if (!sb) return localAllProfiles().filter((p) => p.status === "live");
    const { data, error } = await sb.from("profiles").select("*").eq("status", "live").order("created_at", { ascending: false });
    if (error) throw error;
    return (data || []).map(normalizeProfile);
  }
  async function getPendingProfiles() {
    if (!sb) return localAllProfiles().filter((p) => p.status === "pending");
    const { data, error } = await sb.from("profiles").select("*").eq("status", "pending");
    if (error) throw error;
    return (data || []).map(normalizeProfile);
  }
  // 目前使用者自己的名片（本機模式用 localStorage 的第一張自建）
  async function getMyProfile() {
    if (!sb) {
      const s = loadStore();
      return (s.profiles || [])[0] || null;
    }
    if (!currentUser) return null;
    const { data, error } = await sb.from("profiles").select("*").eq("user_id", currentUser.id).maybeSingle();
    if (error) throw error;
    return data ? normalizeProfile(data) : null;
  }
  // 建立/更新名片。status 由後端 RPC 決定（v17）：
  // 無名片→pending；pending→維持；rejected→轉回 pending 清原因；live→維持 live 並蓋 edited_at（改完直接生效）
  // 回傳 { ok, status } —— 前端靠 status 決定要說「已送出審核」還是「已更新，立即生效」
  async function saveProfile(form) {
    if (!sb) {
      const s = loadStore();
      s.profiles = s.profiles || [];
      const existing = s.profiles[0];
      // 本機模式也照同一套規則，方便 demo 兩種情境
      const next = !existing ? "pending" : (existing.status === "live" ? "live" : "pending");
      if (existing) {
        // form 沒有 avatar_url 這個 key 時 Object.assign 不會蓋掉既有照片，等同雲端的 coalesce 行為
        Object.assign(existing, form, { status: next, reject_reason: null });
        if (next === "live") existing.edited_at = new Date().toISOString();
      } else {
        s.profiles.push({ ...form, id: "mp-" + Date.now(), badges: [], status: next });
      }
      saveStore(s);
      return { ok: true, status: next };
    }
    if (!currentUser) throw new Error("請先登入");
    // 前端 camelCase → RPC 收的 snake_case（欄位名要對得上）
    const payload = {
      nickname: form.nickname, avatar: form.avatar,
      // 沒重新選照片就不傳這個 key，RPC 那邊 coalesce 會沿用既有照片
      ...(form.avatar_url ? { avatar_url: form.avatar_url } : {}),
      school: form.school, grade: form.grade, headline: form.headline,
      skills: form.skills || [], experiences: form.experiences || [],
      ig_url: form.igUrl || null, contact_open: !!form.contactOpen,
    };
    const { data, error } = await sb.rpc("save_my_profile", { form: payload });
    if (error) {
      // v17 已上線，寫入只走 RPC。剛跑完 SQL 的頭幾分鐘 API 層快取可能還不認得函式，
      // 這裡不降級直接寫表（權限已收掉，只會爆 RLS 誤導人），改請使用者稍後重試。
      if (/save_my_profile|function .* does not exist|schema cache/i.test(error.message || "")) {
        throw new Error("系統剛更新完，請過 1-2 分鐘再存一次");
      }
      throw error;
    }
    return { ok: true, status: data || "pending" };
  }
  // ========== 個人檔案 accounts（會員基本身分，跟大使名片分開）==========
  async function getMyAccount() {
    if (!sb) {
      const s = loadStore();
      return s.account || null;
    }
    if (!currentUser) return null;
    const { data, error } = await sb.from("accounts").select("*").eq("user_id", currentUser.id).maybeSingle();
    if (error) throw error;
    return data || null;
  }
  async function saveAccount(form) {
    // form: { nickname, avatar_url }
    if (!sb) {
      const s = loadStore();
      s.account = { ...(s.account || {}), ...form };
      saveStore(s);
      return { ok: true };
    }
    if (!currentUser) throw new Error("請先登入");
    const row = { user_id: currentUser.id, ...form };
    const { error } = await sb.from("accounts").upsert(row, { onConflict: "user_id" });
    if (error) throw error;
    return { ok: true };
  }
  // 一批 user_id → {user_id: {nickname, avatar_url}}（公開處顯示身分用）
  async function getAccountsMap(userIds) {
    const ids = [...new Set((userIds || []).filter(Boolean))];
    if (!sb || !ids.length) return {};
    const { data, error } = await sb.from("accounts").select("user_id, nickname, avatar_url").in("user_id", ids);
    if (error) return {};
    const map = {};
    (data || []).forEach((a) => { map[a.user_id] = a; });
    return map;
  }

  // 上傳前壓縮：正方形置中裁切、縮到 size、JPEG（沿用購物趣做法）
  function compressImage(file, size = 400, quality = 0.85) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2, sy = (img.height - side) / 2;
        const out = Math.min(size, side);
        const canvas = document.createElement("canvas");
        canvas.width = out; canvas.height = out;
        canvas.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, out, out);
        canvas.toBlob((b) => resolve(b || file), "image/jpeg", quality);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => resolve(file);
      img.src = URL.createObjectURL(file);
    });
  }
  // 頭貼上傳：壓縮 → 上傳 storage → 回 public URL；本機模式回 dataURL
  async function uploadAvatar(file) {
    const blob = await compressImage(file);
    if (!sb || !currentUser) {
      return await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.readAsDataURL(blob);
      });
    }
    const path = `${currentUser.id}/${Date.now()}.jpg`;
    const { error } = await sb.storage.from("avatars").upload(path, blob, { upsert: true, contentType: "image/jpeg" });
    if (error) throw error;
    return sb.storage.from("avatars").getPublicUrl(path).data.publicUrl;
  }

  async function approveProfile(id) {
    if (!sb) return localSetProfileStatus(id, "live");
    const { error } = await sb.from("profiles").update({ status: "live" }).eq("id", id);
    if (error) throw error;
  }
  async function rejectProfile(id, reason) {
    if (!sb) return localSetProfileStatus(id, "rejected", reason);
    const patch = { status: "rejected" };
    if (reason != null) patch.reject_reason = reason;
    let { error } = await sb.from("profiles").update(patch).eq("id", id);
    // v17 沒跑時沒有 reject_reason 欄位 → 拿掉原因重試，別讓退回功能整個壞掉
    if (error && "reject_reason" in patch && /reject_reason/i.test(error.message || "")) {
      ({ error } = await sb.from("profiles").update({ status: "rejected" }).eq("id", id));
      if (!error) return { reasonSkipped: true };
    }
    if (error) throw error;
  }
  // 永久刪除（不可逆）：RLS prof_admin_delete(v12)；子表(reports)on delete cascade
  async function deleteProfile(id) {
    if (!sb) {
      const s = loadStore();
      s.profiles = (s.profiles || []).filter((p) => p.id !== id);
      if (s.profileOverrides) delete s.profileOverrides[id];
      if (!s.deleted.profiles.includes(id)) s.deleted.profiles.push(id);
      saveStore(s);
      return;
    }
    const { data, error } = await sb.from("profiles").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有刪除任何資料（請確認已跑 schema_v12_admin_delete.sql）");
  }

  // ========== 活動 events ==========
  function localAllEvents() {
    const s = loadStore();
    const base = (window.EVENTS || []).map((e) => ({ ...e }));
    const all = base.concat((s.events || []).map((e) => ({ ...e })));
    const tomb = s.deleted.events;
    return all.filter((e) => !tomb.includes(e.id)).map((e) => {
      const ov = (s.eventOverrides || {})[e.id];
      const signups = (s.eventSignups || {})[e.id];
      let out = e;
      if (ov) out = { ...out, status: ov.status };
      if (signups) out = { ...out, signupIds: Array.from(new Set([...(out.signupIds || []), ...signups])) };
      return out;
    });
  }
  function localSetEventStatus(id, status) {
    const s = loadStore();
    s.eventOverrides = s.eventOverrides || {};
    const own = (s.events || []).find((e) => e.id === id);
    if (own) own.status = status;
    else s.eventOverrides[id] = { status };
    saveStore(s);
  }
  // 雲端活動 row → 前端格式（跟本機假資料同 shape：hostId/signupIds）
  function normalizeEvent(e) {
    return {
      id: e.id, hostId: e.host_user_id, title: e.title, type: e.type,
      description: e.description, eventAt: e.event_at, locationType: e.location_type,
      location: e.location, capacity: e.capacity, status: e.status,
      fee: e.fee, signupUrl: e.signup_url,
      signupIds: (e.event_signups || []).map((s) => s.user_id),
    };
  }
  async function getEvents() {
    if (!sb) return localAllEvents().filter((e) => e.status === "live");
    const { data, error } = await sb.from("events").select("*, event_signups(user_id)").eq("status", "live").order("event_at", { ascending: true });
    if (error) throw error;
    return (data || []).map(normalizeEvent);
  }
  async function getPendingEvents() {
    if (!sb) return localAllEvents().filter((e) => e.status === "pending");
    const { data, error } = await sb.from("events").select("*, event_signups(user_id)").eq("status", "pending").order("created_at", { ascending: true });
    if (error) throw error;
    const rows = (data || []).map(normalizeEvent);
    const map = await getAccountsMap(rows.map((r) => r.hostId));
    return rows.map((r) => ({ ...r, hostName: map[r.hostId]?.nickname || "會員" }));
  }
  async function createEvent(form) {
    if (!sb) {
      const s = loadStore();
      s.events = s.events || [];
      s.events.push({ ...form, id: "me-" + Date.now(), signupIds: [], status: "pending" });
      saveStore(s);
      return { ok: true };
    }
    if (!currentUser) throw new Error("請先登入");
    // 前端 camelCase → 資料表 snake_case
    const row = {
      host_user_id: currentUser.id,
      title: form.title, type: form.type, description: form.description,
      event_at: form.eventAt || null, location_type: form.locationType || "offline",
      location: form.location, capacity: form.capacity || null,
      fee: form.fee || null, signup_url: form.signupUrl || null,
      status: "pending",
    };
    const { error } = await sb.from("events").insert(row);
    if (error) throw error;
    return { ok: true };
  }
  async function approveEvent(id) {
    if (!sb) return localSetEventStatus(id, "live");
    const { error } = await sb.from("events").update({ status: "live" }).eq("id", id);
    if (error) throw error;
  }
  async function rejectEvent(id) {
    if (!sb) return localSetEventStatus(id, "rejected");
    const { error } = await sb.from("events").update({ status: "rejected" }).eq("id", id);
    if (error) throw error;
  }
  // 永久刪除（不可逆）：RLS ev_admin_delete(v12)；子表(event_signups)on delete cascade
  async function deleteEvent(id) {
    if (!sb) {
      const s = loadStore();
      s.events = (s.events || []).filter((e) => e.id !== id);
      if (s.eventOverrides) delete s.eventOverrides[id];
      if (s.eventSignups) delete s.eventSignups[id];
      if (!s.deleted.events.includes(id)) s.deleted.events.push(id);
      saveStore(s);
      return;
    }
    const { data, error } = await sb.from("events").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有刪除任何資料（請確認已跑 schema_v12_admin_delete.sql）");
  }
  // 報名（本機模式用固定 demo 身分 'me'）
  async function toggleSignup(eventId) {
    if (!sb) {
      const s = loadStore();
      s.eventSignups = s.eventSignups || {};
      const arr = s.eventSignups[eventId] || [];
      const me = "me";
      const i = arr.indexOf(me);
      if (i >= 0) arr.splice(i, 1);
      else arr.push(me);
      s.eventSignups[eventId] = arr;
      saveStore(s);
      return arr.includes(me);
    }
    if (!currentUser) throw new Error("請先登入");
    const { data: existing } = await sb.from("event_signups").select("*").eq("event_id", eventId).eq("user_id", currentUser.id).maybeSingle();
    if (existing) {
      await sb.from("event_signups").delete().eq("event_id", eventId).eq("user_id", currentUser.id);
      return false;
    }
    await sb.from("event_signups").insert({ event_id: eventId, user_id: currentUser.id });
    return true;
  }
  // 本機模式：我報名了哪些活動
  function localMySignups() {
    const s = loadStore();
    const out = [];
    Object.entries(s.eventSignups || {}).forEach(([eid, arr]) => { if (arr.includes("me")) out.push(eid); });
    return out;
  }

  // ========== 許願池 wishes ==========
  async function submitWish(brandName, reason) {
    if (!sb) {
      const s = loadStore();
      s.wishes = s.wishes || [];
      s.wishes.push({ id: "w-" + Date.now(), brand_name: brandName, reason: reason || null, created_at: new Date(0).toISOString() });
      saveStore(s);
      return { ok: true };
    }
    if (!currentUser) throw new Error("請先登入再許願");
    const { error } = await sb.from("wishes").insert({ user_id: currentUser.id, brand_name: brandName, reason: reason || null });
    if (error) throw error;
    return { ok: true };
  }
  // 後台：依品牌彙總的許願清單
  async function getAdminWishes() {
    if (!sb) {
      const s = loadStore();
      const map = {};
      (s.wishes || []).forEach((w) => { map[w.brand_name] = (map[w.brand_name] || 0) + 1; });
      return Object.entries(map).map(([brand_name, votes]) => ({ brand_name, votes })).sort((a, b) => b.votes - a.votes);
    }
    const { data, error } = await sb.rpc("admin_wishes");
    if (error) throw error;
    return data || [];
  }
  // 後台：數據總覽
  async function getAdminStats() {
    if (!sb) {
      const s = loadStore();
      return {
        users: 0, favorites: localFavs.get().length,
        subscriptions: 0, wishes: (s.wishes || []).length,
        brand_wishes: (s.brandWishes || []).length,
        feature_wishes: (s.featureWishes || []).length,
        profiles_live: localAllProfiles().filter((p) => p.status === "live").length,
        programs_live: localAllPrograms().filter((p) => p.status === "live").length,
        pending_programs: localAllPrograms().filter((p) => p.status === "pending").length,
        pending_reviews: (s.reviews || []).filter((r) => r.status === "pending").length,
        pending_profiles: localAllProfiles().filter((p) => p.status === "pending").length,
        pending_events: localAllEvents().filter((e) => e.status === "pending").length,
        pending_notes: (s.notes || []).filter((n) => n.status === "pending").length,
        pending_reports: (s.reports || []).filter((r) => r.status === "pending").length,
      };
    }
    const { data, error } = await sb.rpc("admin_stats");
    if (error) throw error;
    return data || {};
  }

  // ========== 名片治理：檢舉 profile_reports ==========
  async function reportProfile(profileId, reason, content) {
    if (!sb) {
      const s = loadStore();
      s.reports = s.reports || [];
      s.reports.push({ id: "rp-" + Date.now(), profile_id: profileId, reporter_id: "local", reason, content: content || null, status: "pending", created_at: new Date(0).toISOString() });
      saveStore(s);
      return { ok: true };
    }
    if (!currentUser) throw new Error("請先登入再檢舉");
    const { error } = await sb.from("profile_reports").insert({ profile_id: profileId, reporter_id: currentUser.id, reason, content: content || null, status: "pending" });
    if (error) throw error;
    return { ok: true };
  }
  // 後台：待處理檢舉（join 被檢舉名片摘要）
  async function getPendingReports() {
    if (!sb) {
      const s = loadStore();
      const profs = localAllProfiles();
      return (s.reports || []).filter((r) => r.status === "pending").map((r) => {
        const p = profs.find((x) => x.id === r.profile_id);
        return { ...r, profiles: p ? { id: p.id, nickname: p.nickname, school: p.school, headline: p.headline, status: p.status } : null };
      });
    }
    const { data, error } = await sb.from("profile_reports")
      .select("*, profiles(id, nickname, school, headline, status)")
      .eq("status", "pending").order("created_at", { ascending: true });
    if (error) throw error;
    return data || [];
  }
  async function resolveReport(id, status) {
    if (!sb) {
      const s = loadStore();
      const r = (s.reports || []).find((x) => x.id === id);
      if (r) r.status = status;
      saveStore(s);
      return;
    }
    const { error } = await sb.from("profile_reports").update({ status }).eq("id", id);
    if (error) throw error;
  }
  // 名片下架（=status rejected，資料保留、可救回）
  async function removeProfile(id) {
    // profiles 表沒有 reject_reason 欄位，下架＝只改 status（同 rejectProfile）；下架後不在名片牆（getProfiles 只抓 live）
    if (!sb) return localSetProfileStatus(id, "rejected");
    const { error } = await sb.from("profiles").update({ status: "rejected" }).eq("id", id);
    if (error) throw error;
  }
  // 後台：所有已上架名片（給「已上架」檢視下架用）
  async function getLiveProfilesAdmin() {
    if (!sb) return localAllProfiles().filter((p) => p.status === "live");
    const { data, error } = await sb.from("profiles").select("*").eq("status", "live").order("created_at", { ascending: false });
    if (error) throw error;
    return (data || []).map(normalizeProfile);
  }

  // ========== 許願池 2.0：廠商許願公開牆 brand_wishes ==========
  // 回：[{id, brand_name, reason, anonymous, byName, votes, mine}]（票數降冪；未登入也可讀）
  async function getBrandWishes() {
    if (!sb) {
      const s = loadStore();
      const votes = s.wishVotes || [];
      const list = (s.brandWishes || []).map((w) => ({
        ...w,
        votes: votes.filter((v) => v.wish_id === w.id).length,
        mine: votes.some((v) => v.wish_id === w.id && v.user_id === "me"),
        byName: w.anonymous ? null : "我",
      }));
      return list.sort((a, b) => b.votes - a.votes || (b.created_at > a.created_at ? 1 : -1));
    }
    const [{ data: wishes, error: e1 }, { data: votes, error: e2 }] = await Promise.all([
      sb.from("brand_wishes").select("*"),
      sb.from("wish_votes").select("wish_id, user_id"),
    ]);
    if (e1) throw e1;
    if (e2) throw e2;
    const uid = currentUser?.id;
    // 具名發起人暱稱：查 accounts
    const nameIds = (wishes || []).filter((w) => !w.anonymous).map((w) => w.created_by);
    const nameMap = await getAccountsMap(nameIds);
    const list = (wishes || []).map((w) => ({
      id: w.id, brand_name: w.brand_name, reason: w.reason, anonymous: w.anonymous,
      byName: w.anonymous ? null : (nameMap[w.created_by]?.nickname || "會員"),
      votes: (votes || []).filter((v) => v.wish_id === w.id).length,
      mine: !!uid && (votes || []).some((v) => v.wish_id === w.id && v.user_id === uid),
    }));
    return list.sort((a, b) => b.votes - a.votes || (b.id > a.id ? -1 : 1));
  }
  async function submitBrandWish(brand, reason, anonymous) {
    if (!sb) {
      const s = loadStore();
      s.brandWishes = s.brandWishes || [];
      s.brandWishes.push({ id: "bw-" + Date.now(), brand_name: brand, reason: reason || null, created_by: "me", anonymous: !!anonymous, created_at: new Date().toISOString() });
      saveStore(s);
      return { ok: true };
    }
    if (!currentUser) throw new Error("請先登入再許願");
    const { error } = await sb.from("brand_wishes").insert({ brand_name: brand, reason: reason || null, created_by: currentUser.id, anonymous: !!anonymous });
    if (error) throw error;
    return { ok: true };
  }
  // 投票 / 收回（樂觀更新在前端；這裡回傳投票後狀態 true=已投）
  async function toggleWishVote(wishId) {
    if (!sb) {
      const s = loadStore();
      s.wishVotes = s.wishVotes || [];
      const i = s.wishVotes.findIndex((v) => v.wish_id === wishId && v.user_id === "me");
      if (i >= 0) { s.wishVotes.splice(i, 1); saveStore(s); return false; }
      s.wishVotes.push({ wish_id: wishId, user_id: "me" }); saveStore(s); return true;
    }
    if (!currentUser) throw new Error("請先登入再投票");
    const { data: existing } = await sb.from("wish_votes").select("wish_id").eq("wish_id", wishId).eq("user_id", currentUser.id).maybeSingle();
    if (existing) {
      const { error } = await sb.from("wish_votes").delete().eq("wish_id", wishId).eq("user_id", currentUser.id);
      if (error) throw error;
      return false;
    }
    const { error } = await sb.from("wish_votes").insert({ wish_id: wishId, user_id: currentUser.id });
    if (error) throw error;
    return true;
  }
  async function deleteBrandWish(id) {
    if (!sb) {
      const s = loadStore();
      s.brandWishes = (s.brandWishes || []).filter((w) => w.id !== id);
      s.wishVotes = (s.wishVotes || []).filter((v) => v.wish_id !== id);
      saveStore(s);
      return;
    }
    const { error } = await sb.from("brand_wishes").delete().eq("id", id);
    if (error) throw error;
  }

  // ========== 許願池 2.0：功能許願 feature_wishes（私密）==========
  async function submitFeatureWish(content) {
    if (!sb) {
      const s = loadStore();
      s.featureWishes = s.featureWishes || [];
      s.featureWishes.push({ id: "fw-" + Date.now(), user_id: "local", content, created_at: new Date().toISOString() });
      saveStore(s);
      return { ok: true };
    }
    if (!currentUser) throw new Error("請先登入再許願");
    const { error } = await sb.from("feature_wishes").insert({ user_id: currentUser.id, content });
    if (error) throw error;
    return { ok: true };
  }
  async function getFeatureWishesAdmin() {
    if (!sb) {
      const s = loadStore();
      return [...(s.featureWishes || [])].sort((a, b) => (b.created_at > a.created_at ? 1 : -1));
    }
    const { data, error } = await sb.from("feature_wishes").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }
  async function deleteFeatureWish(id) {
    if (!sb) {
      const s = loadStore();
      s.featureWishes = (s.featureWishes || []).filter((w) => w.id !== id);
      saveStore(s);
      return;
    }
    const { error } = await sb.from("feature_wishes").delete().eq("id", id);
    if (error) throw error;
  }

  // ========== 大使心得文章 stories（v19）==========
  // 學生投稿（引導式四題＋每題一張照片）→ 後台審核 → 通過後 GitHub Action 產生靜態文章頁
  // （tools/build-blog.mjs 讀 status=live 的列）。題目定義在 data.js 的 STORY_QUESTIONS。
  const STORY_BUCKET = "story-images";
  const STORY_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const STORY_RESERVED_SLUGS = ["guides", "stories"];   // 分類頁的網址，文章不能用
  const PHOTO_MAX_SIDE = 1600;
  const PHOTO_MAX_BYTES = 500 * 1024;

  // schema_v19_stories.sql 還沒跑（或剛跑完、API 快取還沒更新）時會收到的錯誤
  function storyNotReady(error) {
    const text = `${(error && error.code) || ""} ${(error && error.message) || ""}`;
    return /PGRST202|PGRST205|42P01|42883|could not find the (table|function)|does not exist/i.test(text);
  }
  const STORY_NOT_READY_MSG = "心得投稿功能還在開通中，請晚一點再試";

  function loadPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("這張照片讀不了，請換一張 JPG 或 PNG")); };
      img.src = url;
    });
  }
  // 心得照片上傳前自動壓縮：等比縮到長邊 1600px、轉 JPEG，壓到 500KB 以內。
  // 先降品質，還是太大再縮尺寸；跟頭貼的 compressImage 不同，這裡不裁成正方形。
  // 讀不了的檔（例如電腦上的 HEIC）直接報錯，不會把原檔傳上去。
  async function compressPhoto(file, maxSide = PHOTO_MAX_SIDE, maxBytes = PHOTO_MAX_BYTES) {
    if (!file || !/^image\//.test(file.type || "")) throw new Error("請選圖片檔（JPG 或 PNG）");
    const img = await loadPhoto(file);
    const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) throw new Error("這張照片讀不了，請換一張 JPG 或 PNG");
    const draw = (side, quality) => new Promise((resolve) => {
      const scale = Math.min(1, side / Math.max(w0, h0));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w0 * scale));
      canvas.height = Math.max(1, Math.round(h0 * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";                       // 透明底的 PNG 轉 JPEG 會變黑，先鋪白
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
    });
    // 最後幾步（800px 以下）是保險：一般照片在前面幾步就過了，只有細節極多的圖才會走到
    const steps = [[maxSide, 0.82], [maxSide, 0.72], [maxSide, 0.6], [1280, 0.7], [1280, 0.55], [1024, 0.6], [800, 0.6],
      [800, 0.45], [640, 0.5], [480, 0.45]]
      .filter(([side]) => side <= maxSide);
    for (const [side, quality] of steps) {
      const blob = await draw(side, quality);
      if (blob && blob.size <= maxBytes) return blob;
    }
    throw new Error("這張照片壓縮後還是太大，請換一張");
  }
  // 存在資料庫裡的是路徑；要顯示時才換成網址（本機模式存的是 dataURL，原樣回傳）
  function storyImageUrl(path) {
    if (!path) return "";
    if (/^data:image\//.test(path)) return path;
    if (!sb) return "";
    return sb.storage.from(STORY_BUCKET).getPublicUrl(path).data.publicUrl;
  }
  // 把照片放上圖片空間，回 { path, url, bytes }。本機模式不上傳，回 dataURL。
  // 傳進來的可以是原檔，也可以是 compressPhoto 壓好的（表單在選照片當下就先壓，馬上告訴使用者壓完多大）；
  // 已經是 500KB 以內的 JPEG 就不再壓第二次。
  async function uploadStoryImage(file) {
    const ready = file && file.type === "image/jpeg" && file.size <= PHOTO_MAX_BYTES;
    if (!sb) {
      // 本機模式只是 demo：壓小一點，免得塞爆 localStorage
      const small = await compressPhoto(file, 800, 120 * 1024);
      const dataUrl = await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.readAsDataURL(small);
      });
      return { path: dataUrl, url: dataUrl, bytes: small.size };
    }
    if (!currentUser) throw new Error("請先登入再上傳照片");
    const blob = ready ? file : await compressPhoto(file);
    const path = `${currentUser.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await sb.storage.from(STORY_BUCKET).upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
    if (error) {
      if (/bucket not found/i.test(error.message || "")) throw new Error(STORY_NOT_READY_MSG);
      throw new Error("照片上傳失敗：" + (error.message || "請再試一次"));
    }
    return { path, url: storyImageUrl(path), bytes: blob.size };
  }
  function storyImagePaths(story) {
    return Object.values((story && story.images) || {}).map((img) => img && img.path).filter((p) => p && !/^data:/.test(p));
  }
  // 刪掉沒人用的圖。失敗不擋主流程（圖留著只是佔一點空間）。
  async function removeStoryImages(paths) {
    if (!sb || !paths || !paths.length) return;
    try { await sb.storage.from(STORY_BUCKET).remove(paths); } catch {}
  }
  function normalizeStory(r) {
    return { ...r, answers: r.answers || {}, images: r.images || {} };
  }
  // 投稿或修改自己的心得。狀態由後端決定（save_my_story）：新投稿和修改後都是待審；已上架的不能改。
  // form: { id?, title, authorName, programId, programName, answers: {why,tasks,gains,advice}, images: {題目key: {path, caption}} }
  async function saveStory(form) {
    const payload = {
      title: form.title, author_name: form.authorName,
      program_id: form.programId || null, program_name: form.programName,
      answers: form.answers || {}, images: form.images || {},
    };
    if (!sb) {
      const s = loadStore();
      s.stories = s.stories || [];
      const now = new Date().toISOString();
      const existing = form.id ? s.stories.find((x) => x.id === form.id) : null;
      if (form.id && !existing) throw new Error("找不到這篇心得");
      if (existing && existing.status === "live") throw new Error("已經上架的心得不能直接修改，想改請聯絡我們");
      if (existing) {
        Object.assign(existing, payload, { status: "pending", reject_reason: null, updated_at: now });
        saveStore(s);
        return { id: existing.id };
      }
      const id = "st-" + Date.now();
      s.stories.push({ ...payload, id, user_id: "local", slug: null, status: "pending", reject_reason: null, created_at: now, updated_at: now, published_at: null });
      saveStore(s);
      return { id };
    }
    if (!currentUser) throw new Error("請先登入再投稿");
    const { data, error } = await sb.rpc("save_my_story", { form: form.id ? { ...payload, id: form.id } : payload });
    if (error) {
      if (storyNotReady(error)) throw new Error(STORY_NOT_READY_MSG);
      throw error;   // 字數不夠這類訊息是資料庫用中文寫的，直接給使用者看
    }
    // 修改時被換掉或移除的舊照片：存檔成功後才清，而且只清這篇已經沒在用的
    const stillUsed = new Set(storyImagePaths(payload));
    await removeStoryImages((form.removedPaths || []).filter((p) => p && !/^data:/.test(p) && !stillUsed.has(p)));
    return { id: data };
  }
  // 我投過的心得（所有狀態），新的在前
  async function getMyStories() {
    if (!sb) {
      return [...(loadStore().stories || [])].map(normalizeStory).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    }
    if (!currentUser) return [];
    const { data, error } = await sb.from("stories").select("*")
      .eq("user_id", currentUser.id).order("created_at", { ascending: false });
    if (error) {
      if (storyNotReady(error)) return [];   // v19 還沒跑：當成沒投過，不要讓會員頁壞掉
      throw error;
    }
    return (data || []).map(normalizeStory);
  }
  // 撤回還沒上架的投稿（已上架的要請管理員下架）
  async function deleteMyStory(id) {
    if (!sb) {
      const s = loadStore();
      const target = (s.stories || []).find((x) => x.id === id);
      if (!target) return;
      if (target.status === "live") throw new Error("已經上架的心得不能自己刪，想下架請聯絡我們");
      s.stories = s.stories.filter((x) => x.id !== id);
      saveStore(s);
      return;
    }
    if (!currentUser) throw new Error("請先登入");
    const { data, error } = await sb.from("stories").delete()
      .eq("id", id).eq("user_id", currentUser.id).neq("status", "live").select("id, images");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有刪到：已經上架的心得不能自己刪，想下架請聯絡我們");
    await removeStoryImages(storyImagePaths(data[0]));
  }
  // ---- 後台 ----
  async function getPendingStories() {
    if (!sb) return (loadStore().stories || []).filter((x) => x.status === "pending").map(normalizeStory);
    const { data, error } = await sb.from("stories").select("*").eq("status", "pending").order("created_at", { ascending: true });
    if (error) {
      if (storyNotReady(error)) throw new Error("請先在 Supabase 跑 schema_v19_stories.sql");
      throw error;
    }
    return (data || []).map(normalizeStory);
  }
  async function getLiveStoriesAdmin() {
    if (!sb) return (loadStore().stories || []).filter((x) => x.status === "live").map(normalizeStory);
    const { data, error } = await sb.from("stories").select("*").eq("status", "live").order("published_at", { ascending: false });
    if (error) {
      if (storyNotReady(error)) throw new Error("請先在 Supabase 跑 schema_v19_stories.sql");
      throw error;
    }
    return (data || []).map(normalizeStory);
  }
  // 通過上架：要給一個網址代稱（/blog/<代稱>/）。文章頁由 GitHub Action 產生，最慢 6 小時後出現。
  async function approveStory(id, slug) {
    const clean = String(slug || "").trim().toLowerCase();
    if (!STORY_SLUG.test(clean)) throw new Error("網址代稱只能用小寫英文、數字和連字號（例：itri-ambassador-story）");
    if (STORY_RESERVED_SLUGS.includes(clean)) throw new Error("這個代稱是分類頁的網址，換一個");
    if (!sb) {
      const s = loadStore();
      const list = s.stories || [];
      if (list.some((x) => x.id !== id && x.slug === clean)) throw new Error("這個網址代稱已經有別篇在用，換一個");
      const target = list.find((x) => x.id === id);
      if (!target) throw new Error("找不到這篇心得");
      Object.assign(target, { status: "live", slug: clean, reject_reason: null, published_at: target.published_at || new Date().toISOString() });
      saveStore(s);
      return { slug: clean };
    }
    // 下架後重新上架的，保留第一次的上架時間（文章日期不會跳）
    const { data: cur, error: readErr } = await sb.from("stories").select("published_at").eq("id", id).maybeSingle();
    if (readErr) throw readErr;
    if (!cur) throw new Error("找不到這篇心得");
    const { data, error } = await sb.from("stories")
      .update({ status: "live", slug: clean, reject_reason: null, published_at: cur.published_at || new Date().toISOString() })
      .eq("id", id).select("id");
    if (error) {
      if (error.code === "23505" || /stories_slug_uniq|duplicate key/i.test(error.message || "")) throw new Error("這個網址代稱已經有別篇在用，換一個");
      throw error;
    }
    if (!data || !data.length) throw new Error("沒有更新到資料（請確認你有後台權限）");
    return { slug: clean };
  }
  // 退回（待審的）或下架（已上架的）：都是把狀態改成 rejected，作者在會員頁看得到原因、可以改完重送。
  async function rejectStory(id, reason) {
    if (!sb) {
      const s = loadStore();
      const target = (s.stories || []).find((x) => x.id === id);
      if (target) { target.status = "rejected"; target.reject_reason = reason || null; }
      saveStore(s);
      return;
    }
    const { data, error } = await sb.from("stories").update({ status: "rejected", reject_reason: reason || null }).eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有更新到資料（請確認你有後台權限）");
  }
  // 永久刪除（不可逆），照片一併清掉
  async function deleteStory(id) {
    if (!sb) {
      const s = loadStore();
      s.stories = (s.stories || []).filter((x) => x.id !== id);
      saveStore(s);
      return;
    }
    const { data, error } = await sb.from("stories").delete().eq("id", id).select("id, images");
    if (error) throw error;
    if (!data || !data.length) throw new Error("沒有刪除任何資料（請確認已跑 schema_v19_stories.sql）");
    await removeStoryImages(storyImagePaths(data[0]));
  }

  // ========== 貢獻積分排行榜 ==========
  // 本機模式：從 localStorage 內容照同權重動態算（demo 用）
  function localScoreCounts() {
    const s = loadStore();
    const stories = (s.stories || []).filter((x) => x.status === "live").length;
    const reviews = new Set((s.reviews || []).filter((r) => r.status === "live").map((r) => r.program_id)).size;
    const notes = (s.notes || []).filter((n) => n.status === "accepted").length;
    const programs = localAllPrograms().filter((p) => String(p.id).startsWith("u-") && p.status === "live").length;
    const own = (s.profiles || [])[0];
    let liveProfile = null;
    if (own) { const m = localAllProfiles().find((p) => p.id === own.id); if (m && m.status === "live") liveProfile = m; }
    const events = (s.events || []).filter((e) => e.status === "live").length;
    const score = reviews * 20 + notes * 10 + programs * 30 + (liveProfile ? 10 : 0) + events * 15 + stories * 50;
    return { reviews, notes, programs, profile: liveProfile ? 1 : 0, events, stories, score, liveProfile };
  }
  async function getMyScore() {
    if (!sb) { const c = localScoreCounts(); return { reviews: c.reviews, notes: c.notes, programs: c.programs, profile: c.profile, events: c.events, stories: c.stories, score: c.score }; }
    if (!currentUser) return null;
    const { data, error } = await sb.rpc("my_score");
    if (error) throw error;
    return data || null;
  }
  async function getLeaderboard(limit = 10) {
    if (!sb) {
      const c = localScoreCounts();
      if (c.score <= 0) return [];
      const acc = loadStore().account || {};
      return [{
        user_id: "you", score: c.score,
        nickname: acc.nickname || (c.liveProfile && c.liveProfile.nickname) || "你",
        avatar_url: acc.avatar_url || (c.liveProfile && c.liveProfile.avatar_url) || null,
        profile_id: c.liveProfile ? c.liveProfile.id : null,
        school: c.liveProfile ? c.liveProfile.school : null,
        badges: c.liveProfile ? (c.liveProfile.badges || []) : [],
      }];
    }
    const { data, error } = await sb.rpc("leaderboard", { limit_n: limit });
    if (error) throw error;
    return data || [];
  }


  return {
    MODE, configured: !!sb,
    initAuth, onAuth, signUp, signIn, signInWithGoogle, signOut, getUser, isAdmin,
    isOwner, myRole, needsStaffSql, getStaff, addStaff, removeStaff,
    getPrograms, getPendingPrograms, getMyPrograms, submitProgram, approveProgram, notifyApproved, rejectProgram, deleteProgram, getProgramStatus,
    updateProgram, setRecruiting,
    expiryOf, getExpiredPrograms, sendExpiredDigestTest, closeProgram, reopenProgram, getClosedPrograms,
    submitProgramNote, getPendingNotes, resolveNote, applyNoteField,
    getFavorites, toggleFavorite,
    getReviews, getPendingReviews, submitReview, approveReview, rejectReview, deleteReview, getFeaturedReviews,
    getProfiles, getPendingProfiles, getMyProfile, saveProfile, approveProfile, rejectProfile, deleteProfile, uploadAvatar,
    getMyAccount, saveAccount, getAccountsMap,
    getEvents, getPendingEvents, createEvent, approveEvent, rejectEvent, deleteEvent, toggleSignup, localMySignups,
    submitWish, getAdminWishes, getAdminStats,
    reportProfile, getPendingReports, resolveReport, removeProfile, getLiveProfilesAdmin,
    getBrandWishes, submitBrandWish, toggleWishVote, deleteBrandWish,
    submitFeatureWish, getFeatureWishesAdmin, deleteFeatureWish,
    getLeaderboard, getMyScore,
    compressPhoto, uploadStoryImage, storyImageUrl,
    saveStory, getMyStories, deleteMyStory,
    getPendingStories, getLiveStoriesAdmin, approveStory, rejectStory, deleteStory,
    cfg,
    CATEGORIES: (window.CATEGORIES || []).filter((c) => c !== "全部"),
  };
})();
