// 查稿進度頁（原本寫在 track.html 裡，為了 CSP 搬出來）
(function () {
  const DB = window.DB;
  if (DB.MODE === "local") {
    document.getElementById("trackNote").textContent = "目前為展示模式：只查得到「這台瀏覽器」投稿的計畫。";
  }
  function esc(s) { return (s == null ? "" : String(s)).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }

  const STATUS_VIEW = {
    pending:  { icon: "🕐", label: "審核中",   note: "已收到投稿，UniEmbassy 審核中，通過後會自動上架。", cls: "" },
    live:     { icon: "✅", label: "已上架",   note: "恭喜！你的計畫已上架，學生可以在計畫列表看到並報名。", cls: "ok" },
    rejected: { icon: "❌", label: "已退回",   note: "很抱歉，這次投稿未通過審核。可依原因調整後重新投稿。", cls: "err" },
    closed:   { icon: "📁", label: "已截止",   note: "此計畫已過截止日或已下架。歡迎再次投稿新一期計畫。", cls: "" },
  };

  async function doTrack() {
    const code = document.getElementById("trackCode").value.trim();
    const box = document.getElementById("trackResult");
    if (!code) { box.innerHTML = '<div class="form-msg err">請先輸入查稿編號</div>'; return; }
    box.innerHTML = '<div class="admin-empty">查詢中…</div>';
    try {
      const r = await DB.getProgramStatus(code);
      if (!r.found) {
        box.innerHTML = '<div class="form-msg err">查無此編號，請確認是否輸入完整（含開頭英文與連字號）。</div>';
        return;
      }
      const v = STATUS_VIEW[r.status] || STATUS_VIEW.pending;
      box.innerHTML = `
        <div class="queue-card">
          <div style="display:flex;gap:14px;align-items:center;">
            <div style="font-size:38px;">${v.icon}</div>
            <div style="flex:1;">
              <h3>${esc(r.title)}</h3>
              <div class="q-brand">${esc(r.brand)}</div>
            </div>
            <span class="tag ${r.status === "live" ? "paid" : r.status === "rejected" ? "unpaid" : ""}" style="font-size:14px;padding:6px 14px;">${v.label}</span>
          </div>
          <div class="q-section" style="margin-top:14px;">${v.note}</div>
          ${r.status === "rejected" && r.reject_reason ? `<div class="q-section"><b>退回原因</b><div>${esc(r.reject_reason)}</div></div>` : ""}
          ${r.status === "rejected" ? `<div class="q-actions"><a class="btn" href="submit.html">調整後重新投稿</a></div>` : ""}
          ${r.status === "live" ? `<div class="q-actions"><a class="btn" href="share.html?type=scout&brand=${encodeURIComponent(r.brand || r.title || "")}">💌 做一張明信片曬一下</a></div>` : ""}
          ${r.status === "live" ? `
          <div class="q-section" style="margin-top:14px;">
            <b>🔗 你的專屬招募連結</b>
            <div style="margin-top:8px;">任何人打開這個連結，就會直接看到你的招募資訊。歡迎貼到官網、社群或傳給有興趣的同學：</div>
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center;">
              <code id="shareUrl" style="flex:1;min-width:220px;padding:10px 12px;background:var(--accent-soft,#f4f4f4);border-radius:10px;font-size:14px;word-break:break-all;">https://uniembassy.tw/p/${encodeURIComponent(r.slug || code)}/</code>
              <button class="btn" id="copyShareUrl" type="button">複製連結</button>
            </div>
          </div>` : ""}
        </div>`;
      const copyBtn = document.getElementById("copyShareUrl");
      if (copyBtn) copyBtn.onclick = () => {
        const url = document.getElementById("shareUrl").textContent;
        if (navigator.clipboard) {
          navigator.clipboard.writeText(url)
            .then(() => { copyBtn.textContent = "已複製 ✓"; setTimeout(() => copyBtn.textContent = "複製連結", 2000); })
            .catch(() => prompt("手動複製這個連結：", url));
        } else prompt("手動複製這個連結：", url);
      };
    } catch (err) {
      box.innerHTML = `<div class="form-msg err">查詢失敗：${esc(err.message || "請稍後再試")}</div>`;
    }
  }
  document.getElementById("trackBtn").onclick = doTrack;
  document.getElementById("trackCode").addEventListener("keydown", (e) => { if (e.key === "Enter") doTrack(); });

  // 支援 ?code=xxx 直接帶入查詢（投稿成功頁的連結會用到）
  const urlCode = new URLSearchParams(location.search).get("code");
  if (urlCode) { document.getElementById("trackCode").value = urlCode; doTrack(); }
})();
