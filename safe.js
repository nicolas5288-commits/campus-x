// 把使用者填的資料放進網頁之前的共用過濾（safe.js）。
// 要排在 db.js 前面載入；首頁、人脈網、活動、會員、後台都會用到。
//
// 為什麼要有這支：以前各頁自己的過濾只擋 < > &，沒擋引號。資料一旦放進 href="…"、src="…"
// 這種屬性裡，對方填一個引號就能把屬性提前關掉，後面接的字會被瀏覽器當成指令執行。
(function () {
  "use strict";

  // 文字：放進標籤內文或屬性值都安全
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"'`]/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));
  }

  // 連結：只放行 http／https，其他（javascript:、data:、vbscript:…）一律回空字串。
  // 回傳的是「還沒過濾過的網址」，放進 HTML 時還是要再包一層 esc()。
  function url(u) {
    const s = String(u == null ? "" : u).trim();
    // 瀏覽器會忽略網址裡的換行和 Tab，先拿掉再判斷，免得「java\nscript:」這種寫法混過去
    const flat = s.replace(/[\u0000-\u001f\u007f]/g, "");
    return /^https?:\/\//i.test(flat) ? flat : "";
  }

  // 圖片：多放行本機預覽會用到的 blob: 和 data:image/（點陣圖格式，不含 SVG）
  function img(u) {
    const s = String(u == null ? "" : u).trim();
    const flat = s.replace(/[\u0000-\u001f\u007f]/g, "");
    if (/^https?:\/\//i.test(flat)) return flat;
    if (/^blob:/i.test(flat)) return flat;
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(flat)) return flat;
    return "";
  }

  // 直接拿去放進屬性的版本：已經過濾好，不用再包 esc()
  function href(u) { return esc(url(u)); }
  function src(u) { return esc(img(u)); }

  const api = { esc, url, img, href, src };
  if (typeof window !== "undefined") window.Safe = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
