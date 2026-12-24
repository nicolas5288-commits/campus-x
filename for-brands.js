// 品牌頁的頁尾聯絡圖示（原本寫在 for-brands.html 裡，為了 CSP 搬出來）
// 頁尾聯絡圖示（config 有填才顯示）
(function () {
  var cfg = (window.DB && window.DB.cfg) || {};
  var ig = document.getElementById("footIg"), mail = document.getElementById("footMail");
  if (ig) { if (cfg.CONTACT_IG) ig.href = cfg.CONTACT_IG; else ig.style.display = "none"; }
  if (mail) { if (cfg.CONTACT_EMAIL) mail.href = "mailto:" + cfg.CONTACT_EMAIL + "?subject=UniEmbassy%20廠商合作洽詢"; else mail.style.display = "none"; }
})();
