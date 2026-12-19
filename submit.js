// 廠商投稿頁（原本寫在 submit.html 裡，為了 CSP 搬出來）
(function () {
  const EMOJIS = ["📌","🎧","🐼","🧴","🏦","📝","💄","👜","💼","✈️","📚","🍔","🎮","👟","☕","🎬","📱","💡","🌱","🎨"];
  let picked = "📌";
  const picker = document.getElementById("emojiPicker");
  EMOJIS.forEach((e, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "emoji-opt" + (i === 0 ? " sel" : ""); b.textContent = e;
    b.onclick = () => { picked = e; document.querySelectorAll(".emoji-opt").forEach(x => x.classList.remove("sel")); b.classList.add("sel"); };
    picker.appendChild(b);
  });

  // 分類選項
  const sel = document.getElementById("categorySel");
  (window.DB.CATEGORIES || []).forEach((c) => {
    const o = document.createElement("option"); o.value = c; o.textContent = c; sel.appendChild(o);
  });

  // 任務／福利：一列一框元件
  const subTasksList = window.RowList.mount(document.getElementById("subTasks"), { placeholder: "例：校園與社群推廣" });
  const subBenefitsList = window.RowList.mount(document.getElementById("subBenefits"), { placeholder: "例：每月任務獎金" });

  function toast(msg) {
    const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show");
    setTimeout(() => t.classList.remove("show"), 2200);
  }

  document.getElementById("submitForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = document.getElementById("submitBtn");
    const msg = document.getElementById("formMsg");
    msg.innerHTML = "";
    const form = {
      brand: f.brand.value.trim(),
      emoji: picked,
      category: f.category.value,
      title: f.title.value.trim(),
      summary: f.summary.value.trim(),
      tasks: subTasksList.getValues(),
      benefits: subBenefitsList.getValues(),
      eligibility: f.eligibility.value.trim(),
      term: f.term.value.trim(),
      paid: f.paid.checked,
      location: f.location.value.trim(),
      deadline: f.deadline.value || null,
      applyUrl: f.applyUrl.value.trim(),
      contactEmail: f.contactEmail.value.trim(),
    };
    btn.disabled = true; btn.textContent = "送出中…";
    try {
      const res = await window.DB.submitProgram(form);
      // 顯示查稿編號
      document.getElementById("trackCodeText").textContent = res.id;
      document.getElementById("goTrackBtn").href = "track.html?code=" + encodeURIComponent(res.id);
      document.getElementById("copyCodeBtn").onclick = async () => {
        try { await navigator.clipboard.writeText(res.id); toast("已複製編號 📋"); }
        catch { toast("複製失敗，請手動選取"); }
      };
      document.getElementById("formWrap").style.display = "none";
      document.getElementById("successWrap").style.display = "block";
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      msg.innerHTML = `<div class="form-msg err">送出失敗：${err.message || "請稍後再試"}</div>`;
      btn.disabled = false; btn.textContent = "送出審核";
    }
  };
})();
