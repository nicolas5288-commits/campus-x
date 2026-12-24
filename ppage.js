// 計畫獨立頁 /p/<代稱>/ 用的小程式（原本寫在產頁工具產出的 HTML 裡，為了 CSP 搬出來）。
// 要排在 applygate.js 後面載入。
(function () {
  var copyBtn = document.getElementById("copyBtn");
  if (copyBtn) copyBtn.onclick = function () {
    var url = document.getElementById("shareUrl").textContent;
    var btn = this;
    function done() { btn.textContent = "已複製 ✓"; setTimeout(function () { btn.textContent = "複製連結"; }, 2000); }
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () { prompt("手動複製這個連結：", url); });
    else prompt("手動複製這個連結：", url);
  };
  // 會員登入＋報名連結的鎖
  if (window.ApplyGate) window.ApplyGate.mountPage();
})();
