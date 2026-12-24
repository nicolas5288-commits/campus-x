// 404 頁：計畫獨立頁還沒產出來時轉回首頁（原本寫在 404.html 裡，為了 CSP 搬出來）
// 計畫獨立頁 /p/<代稱>/ 是由 GitHub Action 定時產生的靜態檔。
// 剛上架、Action 還沒跑到的空窗期，連結會落到這裡 —— 轉回首頁用深連結開詳情，
// 讓廠商拿到手的連結「當下就能用」，等 Action 跑完再自動變成真正的獨立頁。
(function () {
  var m = location.pathname.match(/^\/p\/([A-Za-z0-9-]+)\/?$/);
  if (m) location.replace("/?p=" + encodeURIComponent(m[1]));
})();
