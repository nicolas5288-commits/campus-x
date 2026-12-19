// 全站共用的內容安全政策（CSP）。
// 網站放在 GitHub Pages，沒辦法設回應標頭，所以用 <meta> 寫在每一頁的 <head> 最前面。
// 改這裡之後，手寫的 .html 也要跟著改（tools/csp.test.mjs 會檢查每一頁是不是同一份）。
//
// 重點是 script-src 沒有 'unsafe-inline'：寫在網頁裡的 <script>…</script> 和 onclick="…" 都不會執行，
// 所以就算哪裡漏了過濾、被塞進一段程式，瀏覽器也不會跑。代價是：程式一律要放在獨立的 .js 檔。
// style-src 有 'unsafe-inline' 是因為全站有兩百多處 style="…"，這次不動。
export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",       // Supabase 套件、後台打包 zip 用的 JSZip
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",                                              // 頭貼、心得照片、產圖預覽
  "connect-src 'self' https://xjoggvwngsvowjnwwrnc.supabase.co wss://xjoggvwngsvowjnwwrnc.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
].join("; ");

export const CSP_META = `  <meta http-equiv="Content-Security-Policy" content="${CSP}" />`;
