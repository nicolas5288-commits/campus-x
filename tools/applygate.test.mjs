// 報名連結的鎖：node --test tools/applygate.test.mjs
// 規則：沒登入的人拿不到報名連結。這裡檢查鎖頭卡片本身、登入狀態的判斷、
// 計畫獨立頁的 HTML 有沒有漏出連結，還有前台是不是都從同一個出口放連結。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { pageHTML } from "./build-program-pages.mjs";

const ROOT = new URL("../", import.meta.url);
const read = (name) => readFile(new URL(name, ROOT), "utf8");
const src = await read("applygate.js");

// applygate.js 是給瀏覽器用的，這裡給它假的 window、假的儲存空間、假的計時器
function loadGate({ db, items = {} } = {}) {
  const data = new Map(Object.entries(items));
  const localStorage = {
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
  const timers = [];
  const win = { localStorage, DB: db };
  new Function("window", "document", "setTimeout", src)(win, {}, (fn) => { timers.push(fn); });
  return { gate: win.ApplyGate, data, runTimers: () => timers.splice(0).forEach((fn) => fn()) };
}

// 假的 db.js：onAuth 一註冊就先回一次（跟真的一樣），之後用 emit 模擬登入狀態變化
function fakeDB({ user = null, configured = true } = {}) {
  const cbs = [];
  const db = {
    configured,
    user,
    getUser: () => db.user,
    onAuth: (cb) => { cbs.push(cb); cb(db.user); },
    emit: () => cbs.forEach((cb) => cb(db.user)),
  };
  return db;
}

const APPLY = "https://forms.gle/secretApplyForm";
const SOURCE = "https://example.edu.tw/official-page";
const program = (extra = {}) => ({
  id: "demo-2026", title: "示範校園大使", brand: "示範品牌", emoji: "📌", summary: "示範用的計畫。",
  paid: true, recruiting: true, category: "3C 科技", location: "遠距", tasks: ["經營社群"], benefits: ["時薪 200 元"],
  apply_url: APPLY, source_url: SOURCE, created_at: "2026-12-01T00:00:00Z", ...extra,
});

test("鎖頭卡片裡沒有任何外部連結，按鈕都先指回首頁", () => {
  const { gate } = loadGate();
  const html = gate.lockedHTML({ key: "demo-2026" });
  assert.match(html, /data-apply-lock/);
  assert.match(html, /data-al-google/);
  assert.match(html, /data-al-email/);
  assert.match(html, /報名連結上鎖中/);
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, ["/?p=demo-2026&amp;unlock=1", "/?p=demo-2026&amp;unlock=1"]);
  assert.doesNotMatch(html, /https?:\/\//);
  assert.match(gate.lockedHTML({ key: "x", closed: true }), /官方頁連結上鎖中/);
});

test("報名按鈕：一般網址照放，會執行程式的寫法不放", () => {
  const { gate } = loadGate();
  const html = gate.applyLinkHTML({ applyUrl: 'https://a.example/?x="1"&y=<2>' });
  assert.match(html, /href="https:\/\/a\.example\/\?x=&quot;1&quot;&amp;y=&lt;2&gt;"/);
  assert.match(html, /前往報名/);
  assert.match(gate.applyLinkHTML({ applyUrl: APPLY, closed: true }), /查看官方頁/);
  assert.equal(gate.applyLinkHTML({ applyUrl: "javascript:alert(1)" }), "");
  assert.equal(gate.applyLinkHTML({ applyUrl: " JavaScript:alert(1)" }), "");
  assert.equal(gate.applyLinkHTML({ applyUrl: "data:text/html,<script>" }), "");
  assert.equal(gate.applyLinkHTML({ applyUrl: "" }), "");
  assert.equal(gate.applyLinkHTML({}), "");
  // 剛解鎖的卡片裡要有真的連結
  assert.ok(gate.unlockedHTML({ applyUrl: APPLY }).includes(`href="${APPLY}"`));
});

test("沒登入＝鎖著；登入＝打開；本機模式（沒有會員系統）不鎖", () => {
  assert.equal(loadGate().gate.state(), "open", "沒有 db.js 的頁面不鎖");
  assert.equal(loadGate({ db: fakeDB({ configured: false }) }).gate.state(), "open");
  assert.equal(loadGate({ db: fakeDB() }).gate.state(), "locked");
  assert.equal(loadGate({ db: fakeDB({ user: { id: "u1" } }) }).gate.state(), "open");
});

test("瀏覽器裡有登入紀錄時，先顯示讀取中，等問到結果才決定", () => {
  const db = fakeDB();
  const { gate } = loadGate({ db, items: { "sb-abcd-auth-token": "{}" } });
  let changed = 0;
  gate.onChange(() => { changed += 1; });
  assert.equal(gate.state(), "checking");
  assert.equal(changed, 0, "一註冊就回的那一次不算結果");
  db.user = { id: "u1" };
  db.emit();
  assert.equal(changed, 1);
  assert.equal(gate.state(), "open");
  db.user = null;
  db.emit();
  assert.equal(gate.state(), "locked", "問過了、確定沒登入，就是鎖著");
});

test("登入狀態一直沒回來，等夠久就當成沒登入，不會卡在讀取中", () => {
  const { gate, runTimers } = loadGate({ db: fakeDB(), items: { "sb-abcd-auth-token": "{}" } });
  let changed = 0;
  gate.onChange(() => { changed += 1; });
  assert.equal(gate.state(), "checking");
  runTimers();
  assert.equal(gate.state(), "locked");
  assert.equal(changed, 1);
});

test("記住想解鎖哪個計畫：只能用一次、指定計畫時別的不動、太久會過期", () => {
  const { gate, data } = loadGate();
  assert.equal(gate.takeIntent(), null);
  gate.remember("demo-2026");
  assert.equal(gate.takeIntent("other"), null, "不是這個計畫就不拿");
  assert.equal(gate.takeIntent("demo-2026"), "demo-2026");
  assert.equal(gate.takeIntent("demo-2026"), null, "拿過就沒了");

  gate.remember("demo-2026");
  const saved = JSON.parse(data.get(gate.INTENT_KEY));
  data.set(gate.INTENT_KEY, JSON.stringify({ ...saved, t: saved.t - gate.INTENT_TTL - 1000 }));
  assert.equal(gate.takeIntent(), null, "過期的不算");
  assert.equal(data.has(gate.INTENT_KEY), false, "過期的順手清掉");

  data.set(gate.INTENT_KEY, "不是 JSON");
  assert.equal(gate.takeIntent(), null);
});

test("LINE／IG／FB 的內建瀏覽器認得出來", () => {
  const { gate } = loadGate();
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
  assert.equal(gate.inAppBrowser(iphone + " Safari/604.1"), false);
  assert.equal(gate.inAppBrowser(iphone + " Safari Line/14.9.0"), true);
  assert.equal(gate.inAppBrowser(iphone + " Instagram 330.0"), true);
  assert.equal(gate.inAppBrowser(iphone + " [FBAN/FBIOS;FBAV/460.0]"), true);
});

test("計畫獨立頁的 HTML 裡沒有報名連結，也沒有資料來源連結", async () => {
  const html = pageHTML(program(), "demo-2026");
  assert.ok(!html.includes(APPLY), "報名連結不能出現在頁面原始碼");
  assert.ok(!html.includes("forms.gle"), "連網域都不該出現");
  assert.ok(!html.includes(SOURCE), "資料來源連結也要鎖（很多計畫的來源就是報名頁）");
  assert.match(html, /data-apply-gate data-program="demo-2026" data-key="demo-2026" data-closed="0"/);
  assert.match(html, /報名連結上鎖中/);
  assert.match(html, /data-source-line>資料來源：官方頁面（註冊後可開）/);
  // 結構化資料給的是這一頁的網址
  assert.match(html, /"url": "https:\/\/uniembassy\.tw\/p\/demo-2026\/"/);
  // 登入後要能把鎖換成按鈕：會員系統和鎖的程式都要載
  for (const file of ["supabase.js", "/config.js", "/db.js", "/applygate.js"]) assert.ok(html.includes(file), `少載了 ${file}`);
  // 啟動的那一行為了 CSP 搬到 ppage.js（網頁裡不能直接寫程式），要排在 applygate.js 後面
  assert.ok(html.indexOf("/ppage.js") > html.indexOf("/applygate.js"), "ppage.js 要排在 applygate.js 後面");
  assert.match(await read("ppage.js"), /ApplyGate\.mountPage\(\)/);
});

test("已截止的計畫，鎖頭卡片寫的是官方頁；沒有報名連結的計畫不放鎖", () => {
  const closed = pageHTML(program({ recruiting: false }), "demo-2026");
  assert.match(closed, /data-closed="1"/);
  assert.match(closed, /官方頁連結上鎖中/);
  assert.ok(!closed.includes(APPLY));

  const none = pageHTML(program({ apply_url: "", source_url: "" }), "demo-2026");
  assert.ok(!none.includes("data-apply-gate"));
  assert.match(none, /看其他計畫/);
  assert.ok(none.includes("/applygate.js"), "沒有鎖的頁面也要載：從首頁彈窗登入會跳回這一頁收登入結果");
});

test("首頁：報名連結只從鎖的出口放出去", async () => {
  const app = await read("app.js");
  assert.doesNotMatch(app, /href="\$\{p\.applyUrl\}"/, "app.js 不要自己組報名連結，改用 Gate.applyLinkHTML");
  assert.doesNotMatch(app, /href="\$\{p\.sourceUrl\}"/, "資料來源連結要跟著鎖，寫在 renderApplyZone 裡");
  assert.match(app, /Gate\.applyLinkHTML\(/);
  assert.match(app, /Gate\.lockedHTML\(/);

  const home = await read("index.html");
  const order = ["db.js", "applygate.js", "app.js"].map((f) => home.search(new RegExp(`<script src="${f.replace(".", "\\.")}\\?v=\\d+">`)));
  assert.ok(order.every((i) => i > 0), "首頁要載 db.js、applygate.js、app.js");
  assert.ok(order[0] < order[1] && order[1] < order[2], "applygate.js 要排在 db.js 後面、app.js 前面");

  const css = await read("styles.css");
  for (const cls of [".apply-lock", ".al-ico", ".al-shackle", ".apply-lock.is-open"]) assert.ok(css.includes(cls), `styles.css 少了 ${cls}`);
});
