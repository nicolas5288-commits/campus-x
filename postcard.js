// 大使明信片產圖（canvas 2D，1080×1920，IG 限動尺寸）
// 這支只管「給資料、畫出來」；表單、分享、下載在 share.js。
// 設計：大膽的撞色底，上面斜放一張有郵票、郵戳、航空信紅藍邊的明信片。
// 不用表情符號（每台手機長得不一樣），圖示都自己用線條畫。
(function () {
  const W = 1080, H = 1920;
  // 字體：先用 Google Fonts 的開源字，載不到就退回手機內建的
  const SANS = '"Bricolage Grotesque", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  const SERIF = '"Instrument Serif", "Noto Serif TC", "Songti TC", serif';
  const SERIF_TC = '"Noto Serif TC", "Songti TC", "PMingLiU", serif';
  const HAND = '"LXGW WenKai TC", "Kaiti TC", "BiauKai", "DFKai-SB", cursive';
  const MONO = '"DM Mono", "Noto Sans TC", ui-monospace, Menlo, monospace';

  const INK = "#1B1A2B", PAPER = "#FBF6EA", STAMP_INK = "#24337A";

  // 配色：bg 底色／shape 左下大圓／shape2 右上圓環／back 後面墊的色卡／marker 螢光筆和紙膠帶／stamp 郵票
  const PALETTES = [
    { key: "cobalt", name: "鈷藍", bg: "#2236D8", shape: "#FF6427", shape2: "#FFC4E4", back: "#FFD64A", marker: "#FFD64A", stamp: "#FF6427" },
    { key: "vermilion", name: "朱紅", bg: "#E8502A", shape: "#FFD64A", shape2: "#2236D8", back: "#BFE6FF", marker: "#FFB8E0", stamp: "#2236D8" },
    { key: "forest", name: "森綠", bg: "#0D5A45", shape: "#F5DE5A", shape2: "#FF8CC4", back: "#FFB8D8", marker: "#F5DE5A", stamp: "#E8502A" },
    { key: "berry", name: "莓紅", bg: "#E22C7E", shape: "#FFD23F", shape2: "#1F2BB8", back: "#C6F1E3", marker: "#FFD23F", stamp: "#1F2BB8" },
    { key: "ink", name: "墨黑", bg: "#17151F", shape: "#D8FF3F", shape2: "#FF5FA8", back: "#FF6427", marker: "#D8FF3F", stamp: "#2236D8" },
  ];

  // 各種卡片的文案。brand 那一行是使用者填的品牌／活動名稱；cohort: true 表示這種卡會寫屆數
  const TYPES = {
    join: { hi: "嗨！跟你說個好消息，", pre: "我現在是", post: c => `${c ? c + " " : ""}校園大使`, to: "也想當校園大使的你", placeholder: "品牌名稱", cohort: true },
    grad: { hi: "嗨！跟你說個好消息，", pre: "我完成了", post: c => `${c ? c + " " : ""}校園大使任期`, to: "也想當校園大使的你", placeholder: "品牌名稱", cohort: true },
    review: { hi: "嗨！我在 UniEmbassy", pre: "分享了", post: () => "校園大使的心得", to: "還在考慮要不要報名的你", placeholder: "品牌名稱" },
    event: { hi: "嗨！跟你說個好消息，", pre: "我發起了活動", post: () => "快來報名一起參加", to: "想一起來的你", placeholder: "活動名稱" },
    scout: { hi: "嗨！跟你說個好消息，", pre: "我提報的", post: () => "校園大使計畫上架了", to: "正在找機會的你", badge: "＋30 貢獻積分", placeholder: "品牌名稱" },
  };

  // ---------- 小工具 ----------
  function hash(str) { let h = 2166136261; for (const c of String(str)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function setFont(ctx, weight, size, family, italic) { ctx.font = `${italic ? "italic " : ""}${weight} ${size}px ${family}`; }
  function fitSize(ctx, text, maxW, start, min, weight, family) {
    let s = start; setFont(ctx, weight, s, family);
    while (ctx.measureText(text).width > maxW && s > min) { s -= 2; setFont(ctx, weight, s, family); }
    return s;
  }
  // 逐字畫，字距自己控制（不靠 ctx.letterSpacing，舊版 Safari 沒有）
  function trackedWidth(ctx, text, spacing) { const cs = [...text]; return cs.reduce((a, c) => a + ctx.measureText(c).width, 0) + spacing * (cs.length - 1); }
  function tracked(ctx, text, x, y, spacing, align) {
    const cs = [...text]; const total = trackedWidth(ctx, text, spacing);
    let cx = align === "center" ? x - total / 2 : align === "right" ? x - total : x;
    const prev = ctx.textAlign; ctx.textAlign = "left";
    for (const c of cs) { ctx.fillText(c, cx, y); cx += ctx.measureText(c).width + spacing; }
    ctx.textAlign = prev; return total;
  }
  // 圓角矩形路徑（舊 Safari 沒有 ctx.roundRect，自己畫）
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function disc(ctx, x, y, r, fill) { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  function isLight(hex) { const h = hex.replace("#", ""); return (0.2126 * parseInt(h.slice(0, 2), 16) + 0.7152 * parseInt(h.slice(2, 4), 16) + 0.0722 * parseInt(h.slice(4, 6), 16)) / 255 > 0.6; }
  function hexA(hex, a) { const h = hex.replace("#", ""); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; }

  // 顆粒：一小塊雜訊貼滿整張，疊上去才有印刷的質感
  let grainTile = null;
  function grain(ctx, alpha, x, y, w, h) {
    if (!grainTile) {
      grainTile = document.createElement("canvas"); grainTile.width = grainTile.height = 256;
      const g = grainTile.getContext("2d"); const img = g.createImageData(256, 256); const r = rng(20261205);
      for (let i = 0; i < img.data.length; i += 4) { const v = Math.floor(r() * 256); img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
      g.putImageData(img, 0, 0);
    }
    ctx.save(); ctx.globalAlpha = alpha; ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = ctx.createPattern(grainTile, "repeat"); ctx.fillRect(x, y, w, h); ctx.restore();
  }

  // 喇叭圖示（網站的標誌）。以左上角為原點，原始大小約 160×105
  function megaphone(ctx, x, y, s, c) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = c.ray; ctx.lineWidth = 4.5; ctx.beginPath();
    ctx.moveTo(86, 30); ctx.lineTo(142, 0); ctx.moveTo(98, 54); ctx.lineTo(158, 42); ctx.moveTo(92, 84); ctx.lineTo(148, 102); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(18, 52); ctx.lineTo(72, 26); ctx.lineTo(78, 102); ctx.lineTo(24, 82); ctx.closePath();
    ctx.fillStyle = c.cone; ctx.fill(); ctx.strokeStyle = c.ink; ctx.lineWidth = 4; ctx.stroke();
    rr(ctx, 0, 56, 24, 26, 4); ctx.fillStyle = c.grip; ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  function logo(ctx, x, y, size, color) { // 置中的「● UniEmbassy」
    setFont(ctx, 800, size, SANS); ctx.textBaseline = "alphabetic";
    const tw = ctx.measureText("UniEmbassy").width, r = size * 0.19, gap = size * 0.3, left = x - (r * 2 + gap + tw) / 2;
    disc(ctx, left + r, y - size * 0.33, r, color);
    ctx.fillStyle = color; ctx.textAlign = "left"; ctx.fillText("UniEmbassy", left + r * 2 + gap, y);
  }
  // 沿著圓弧排字，mid 是整串字的中心角度。bottom=true 是排在下半圈（由左讀到右）
  function arcText(ctx, text, cx, cy, r, mid, spacing, bottom) {
    const cs = [...text]; const ws = cs.map(c => ctx.measureText(c).width + spacing);
    const total = ws.reduce((a, b) => a + b, 0) / r, dir = bottom ? -1 : 1; let a = mid - (dir * total) / 2;
    ctx.save(); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    cs.forEach((c, i) => { const half = (dir * ws[i]) / r / 2; a += half; ctx.save(); ctx.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r); ctx.rotate(a + (dir * Math.PI) / 2); ctx.fillText(c, 0, 0); ctx.restore(); a += half; });
    ctx.restore();
  }

  // ---------- 品牌名排版：短的放大一行，長的自動拆成兩三行 ----------
  // 英文單字不拆開，中文可以逐字換行
  function tokenize(text) {
    const out = []; let word = "";
    for (const ch of text) {
      if (/\s/.test(ch)) { if (word) { out.push(word); word = ""; } out.push(" "); }
      else if (/[⺀-鿿豈-﫿＀-￯　-〿]/.test(ch)) { if (word) { out.push(word); word = ""; } out.push(ch); }
      else word += ch;
    }
    if (word) out.push(word);
    return out;
  }
  function splitLines(ctx, text, n) { // 盡量把寬度平均分成 n 行
    const tokens = tokenize(text.trim());
    if (n <= 1 || tokens.length < 2) return [text.trim()];
    const widths = tokens.map(t => ctx.measureText(t).width);
    const total = widths.reduce((a, b) => a + b, 0);
    const lines = []; let cur = "", acc = 0, used = 0;
    tokens.forEach((t, i) => {
      const left = n - lines.length;                    // 還能開幾行（含目前這行）
      const target = (total - used) / left;
      if (cur.trim() && left > 1 && acc + widths[i] / 2 > target) { lines.push(cur.trim()); used += acc; cur = ""; acc = 0; }
      cur += t; acc += widths[i];
    });
    if (cur.trim()) lines.push(cur.trim());
    return lines;
  }
  // maxH：這一塊最多能有多高。行數越多，字就要越小，才不會壓到下面的寄件資料
  const BRAND_LH = 1.08; // 多行時的行高（字級的倍數）
  function layoutBrand(ctx, text, maxW, family, maxH) {
    const plans = [[1, 250, 128], [2, 156, 84], [3, 104, 56]]; // [行數, 最大字級, 最小字級]
    const cap = n => Math.floor(maxH / (0.9 + BRAND_LH * (n - 1)));
    let last = null;
    for (const [n, start, min] of plans) {
      setFont(ctx, 900, 100, family);
      const lines = splitLines(ctx, text, n);
      let size = Math.min(start, cap(n));
      const tooWide = s => { setFont(ctx, 900, s, family); return lines.some(l => ctx.measureText(l).width > maxW); };
      while (size > min && tooWide(size)) size -= 2;
      last = { lines, size };
      if (!tooWide(size)) return last;
    }
    // 三行最小字還放不下（非常長的名稱）：改成一行一行塞滿，第三行塞不完就截掉加「…」
    const size = Math.min(plans[plans.length - 1][2], cap(3));
    setFont(ctx, 900, size, family);
    const lines = [""];
    for (const tok of tokenize(text.trim())) {
      const pieces = ctx.measureText(tok).width > maxW ? [...tok] : [tok]; // 單一個英文字就比一行寬，只好拆開
      for (const piece of pieces) {
        const cur = lines[lines.length - 1];
        if (!cur.trim() && piece === " ") continue;
        if (cur && ctx.measureText(cur + piece).width > maxW) lines.push(piece === " " ? "" : piece);
        else lines[lines.length - 1] = cur + piece;
      }
    }
    const kept = lines.slice(0, 3).map(l => l.trim());
    if (lines.length > 3) kept[2] = clip(ctx, kept[2] + "…", maxW, true);
    return { lines: kept, size };
  }
  // 太長就從尾巴截掉、補上「…」。forced=true 表示字串本來就以「…」結尾，要保留它
  function clip(ctx, text, maxW, forced) {
    if (ctx.measureText(text).width <= maxW) return text;
    let cs = [...(forced ? text.slice(0, -1) : text)];
    while (cs.length > 1 && ctx.measureText(cs.join("") + "…").width > maxW) cs = cs.slice(0, -1);
    return cs.join("").trimEnd() + "…";
  }

  // ---------- 郵票、郵戳 ----------
  function stamp(ctx, x, y, w, h, p, d) {
    const light = "#FFF6E8";
    ctx.save(); ctx.translate(x + w / 2, y + h / 2); ctx.rotate(0.035); ctx.translate(-w / 2, -h / 2);
    ctx.save(); ctx.shadowColor = "rgba(40,30,10,.28)"; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4; ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, w, h); ctx.restore();
    // 齒孔：沿著四邊用明信片紙色的小圓蓋掉
    const rad = 7.5, nx = Math.round(w / 22), ny = Math.round(h / 22);
    for (let i = 0; i <= nx; i++) { disc(ctx, (w / nx) * i, 0, rad, PAPER); disc(ctx, (w / nx) * i, h, rad, PAPER); }
    for (let i = 0; i <= ny; i++) { disc(ctx, 0, (h / ny) * i, rad, PAPER); disc(ctx, w, (h / ny) * i, rad, PAPER); }
    const m = 17; ctx.fillStyle = p.stamp; ctx.fillRect(m, m, w - m * 2, h - m * 2);
    megaphone(ctx, w / 2 - 61, 62, 0.8, { ink: light, cone: p.stamp, grip: light, ray: light });
    ctx.fillStyle = light; ctx.textBaseline = "alphabetic";
    setFont(ctx, 800, 30, SANS); ctx.textAlign = "left"; ctx.fillText(String(d.year), m + 12, m + 38);
    setFont(ctx, 900, 25, SANS); tracked(ctx, "校園大使", w / 2, h - m - 36, 5, "center");
    setFont(ctx, 500, 11.5, MONO); tracked(ctx, "CAMPUS AMBASSADOR", w / 2, h - m - 14, 1.6, "center");
    ctx.restore();
  }
  function postmark(ctx, cx, cy, r, d) {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.12); ctx.globalAlpha = 0.82;
    ctx.strokeStyle = STAMP_INK; ctx.fillStyle = STAMP_INK; ctx.lineCap = "round";
    ctx.lineWidth = 4.5; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, r - 35, 0, Math.PI * 2); ctx.stroke();
    setFont(ctx, 500, 17, MONO);
    arcText(ctx, "UNIEMBASSY POST", 0, 0, r - 17, -Math.PI / 2, 3.6);
    arcText(ctx, "TAIWAN", 0, 0, r - 17, Math.PI / 2, 5, true);
    disc(ctx, -(r - 17), 0, 3.2, STAMP_INK); disc(ctx, r - 17, 0, 3.2, STAMP_INK);
    const [yy, ...rest] = String(d.date).split("."); // 2026.12.05 → 上面年、下面月日
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    setFont(ctx, 500, 31, MONO); ctx.fillText(yy, 0, -17); ctx.fillText(rest.join("."), 0, 19);
    ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-40, 1); ctx.lineTo(40, 1); ctx.stroke();
    ctx.lineWidth = 3.5; // 波浪郵戳線，往左延伸
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      for (let t = 0; t <= 1.001; t += 0.02) { const px = -r - 16 - t * 236, py = i * 22 + Math.sin(t * Math.PI * 5) * 7; t === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); }
      ctx.stroke();
    }
    ctx.restore();
  }
  // 橡皮章樣式的小標（目前只有「提報上架」那種卡會蓋）
  function rubberStamp(ctx, text, right, cy) {
    ctx.save(); setFont(ctx, 900, 32, SANS);
    const w = trackedWidth(ctx, text, 2) + 44, h = 68;
    ctx.translate(right - w / 2, cy); ctx.rotate(-0.09); ctx.globalAlpha = 0.86;
    ctx.strokeStyle = STAMP_INK; ctx.fillStyle = STAMP_INK;
    ctx.lineWidth = 4; rr(ctx, -w / 2, -h / 2, w, h, 10); ctx.stroke();
    ctx.lineWidth = 1.5; rr(ctx, -w / 2 + 7, -h / 2 + 7, w - 14, h - 14, 6); ctx.stroke();
    ctx.textBaseline = "middle"; tracked(ctx, text, 0, 2, 2, "center");
    ctx.restore();
  }

  // ---------- 主畫面 ----------
  function drawPostcard(ctx, d, p) {
    const T = TYPES[d.type] || TYPES.join;
    ctx.fillStyle = p.bg; ctx.fillRect(0, 0, W, H);
    disc(ctx, 40, 1820, 780, p.shape);                                         // 左下大圓
    disc(ctx, W + 40, -40, 450, p.shape2); disc(ctx, W + 40, -40, 290, p.bg);   // 右上圓環
    grain(ctx, 0.2, 0, 0, W, H);
    logo(ctx, W / 2, 238, 44, "#FFFFFF");

    const CW = 860, CH = 1250, CX = 540, CY = 968;
    // 後面墊一張色卡
    ctx.save(); ctx.translate(CX + 16, CY + 14); ctx.rotate(0.062);
    ctx.shadowColor = "rgba(0,0,0,.25)"; ctx.shadowBlur = 40; ctx.shadowOffsetY = 20;
    rr(ctx, -CW / 2, -CH / 2, CW, CH, 22); ctx.fillStyle = p.back; ctx.fill(); ctx.restore();

    // 主卡
    ctx.save(); ctx.translate(CX, CY); ctx.rotate(-0.04);
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.38)"; ctx.shadowBlur = 70; ctx.shadowOffsetY = 36;
    rr(ctx, -CW / 2, -CH / 2, CW, CH, 20); ctx.fillStyle = PAPER; ctx.fill(); ctx.restore();
    ctx.translate(-CW / 2, -CH / 2);

    // 航空信的紅藍斜紋邊
    ctx.save(); rr(ctx, 0, 0, CW, CH, 20); ctx.clip();
    const stripe = ["#E2402B", PAPER, "#2B48C2", PAPER];
    for (let i = -40; i < 80; i++) { ctx.fillStyle = stripe[((i % 4) + 4) % 4]; ctx.beginPath(); const sx = i * 30; ctx.moveTo(sx, 0); ctx.lineTo(sx + 30, 0); ctx.lineTo(sx + 30 - CH * 0.55, CH); ctx.lineTo(sx - CH * 0.55, CH); ctx.closePath(); ctx.fill(); }
    rr(ctx, 20, 20, CW - 40, CH - 40, 8); ctx.fillStyle = PAPER; ctx.fill();
    ctx.restore();

    // 抬頭
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = INK;
    setFont(ctx, 400, 84, SERIF, true); ctx.fillText("Post Card", 68, 156);
    setFont(ctx, 500, 19, MONO); ctx.fillStyle = hexA(INK, 0.62); tracked(ctx, "CAMPUS AMBASSADOR · 校園大使", 72, 198, 3.4);

    stamp(ctx, 608, 62, 182, 222, p, d);
    postmark(ctx, 522, 312, 104, d);

    // 手寫內文。品牌名的字級和行數不一定，整段在郵戳和寄件資料之間上下置中
    const ay = CH - 240, top = 444, avail = ay - 24 - top, fixedH = 128 + 44 + 122 + 24; // fixedH：品牌名以外那幾行固定佔的高度
    const brand = layoutBrand(ctx, d.brand || T.placeholder, 716, SERIF_TC, avail - fixedH);
    const lh = brand.size * BRAND_LH;
    const brandH = brand.size * 0.9 + lh * (brand.lines.length - 1);
    const m0 = top + 56 + Math.max(0, (avail - fixedH - brandH) / 2);
    ctx.fillStyle = INK; ctx.textAlign = "left";
    setFont(ctx, 700, 50, HAND); ctx.fillText(T.hi, 70, m0); ctx.fillText(T.pre, 70, m0 + 78);
    if (T.badge) rubberStamp(ctx, T.badge, CW - 78, m0 + 52);

    const b0 = m0 + 78 + 44 + brand.size * 0.9;                 // 品牌第一行的基線
    const by = b0 + lh * (brand.lines.length - 1);              // 最後一行的基線
    setFont(ctx, 900, brand.size, SERIF_TC);
    const lastW = ctx.measureText(brand.lines[brand.lines.length - 1]).width;
    // 螢光筆底線壓在最後一行（先畫，字壓在上面）
    ctx.save(); ctx.strokeStyle = p.marker; ctx.lineWidth = Math.max(22, brand.size * 0.17); ctx.lineCap = "round"; ctx.globalAlpha = 0.95;
    ctx.beginPath(); ctx.moveTo(74, by + brand.size * 0.03); ctx.bezierCurveTo(74 + lastW * 0.3, by - brand.size * 0.03, 74 + lastW * 0.7, by + brand.size * 0.08, 74 + lastW + 14, by); ctx.stroke(); ctx.restore();
    ctx.fillStyle = INK;
    brand.lines.forEach((line, i) => ctx.fillText(line, 66, b0 + lh * i));

    const post = T.post(d.cohort || "");
    setFont(ctx, 700, fitSize(ctx, post, 716, 72, 40, 700, HAND), HAND); ctx.fillText(clip(ctx, post, 716), 70, by + 122);

    // 寄件資料
    ctx.save(); ctx.strokeStyle = hexA(INK, 0.3); ctx.lineWidth = 2; ctx.setLineDash([3, 9]); ctx.beginPath(); ctx.moveTo(70, ay); ctx.lineTo(CW - 70, ay); ctx.stroke(); ctx.restore();
    const rows = [["FROM", [d.name, d.school].filter(Boolean).join("・")], ["TO", T.to]];
    rows.forEach(([k, v], i) => {
      const ry = ay + 78 + i * 78;
      ctx.textAlign = "left"; setFont(ctx, 500, 20, MONO); ctx.fillStyle = hexA(INK, 0.6); tracked(ctx, k, 72, ry - 4, 3.5);
      setFont(ctx, 700, fitSize(ctx, v, 446, 46, 26, 700, HAND), HAND); ctx.fillStyle = INK; ctx.fillText(clip(ctx, v, 446), 168, ry);
      ctx.strokeStyle = hexA(INK, 0.28); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(164, ry + 17); ctx.lineTo(618, ry + 17); ctx.stroke();
    });
    // 右下角：有頭貼照片放照片，沒有就放喇叭
    if (d.avatarImg) {
      const ax = CW - 70 - 56, acy = ay + 76, ar = 54, im = d.avatarImg;
      ctx.save(); ctx.beginPath(); ctx.arc(ax, acy, ar, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
      const s = Math.max((ar * 2) / im.width, (ar * 2) / im.height);
      ctx.drawImage(im, ax - (im.width * s) / 2, acy - (im.height * s) / 2, im.width * s, im.height * s);
      ctx.restore();
      ctx.lineWidth = 4; ctx.strokeStyle = INK; ctx.beginPath(); ctx.arc(ax, acy, ar, 0, Math.PI * 2); ctx.stroke();
    } else {
      megaphone(ctx, CW - 70 - 110, ay + 44, 0.7, { ink: INK, cone: "#ffcaa8", grip: "#a9d9ea", ray: "#e6a700" });
    }
    setFont(ctx, 500, 20, MONO); ctx.fillStyle = hexA(INK, 0.7); ctx.textAlign = "right"; ctx.fillText("uniembassy.tw", CW - 70, ay + 170);

    grain(ctx, 0.16, 0, 0, CW, CH);

    // 紙膠帶
    ctx.save(); ctx.translate(CW / 2 - 30, -6); ctx.rotate(0.05); ctx.globalAlpha = 0.9;
    ctx.fillStyle = p.marker; ctx.fillRect(-120, -34, 240, 68);
    ctx.globalAlpha = 0.25; ctx.fillStyle = "#FFFFFF"; for (let i = -120; i < 120; i += 24) ctx.fillRect(i, -34, 12, 68);
    ctx.restore();
    ctx.restore();

    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    // 這行字壓在左下的大圓上：圓是亮色（黃、螢光綠）就用深色字，不然白字會看不清楚
    setFont(ctx, 500, 30, SANS); ctx.fillStyle = isLight(p.shape) ? hexA(INK, 0.9) : "rgba(255,255,255,.92)"; ctx.fillText("在 UniEmbassy 找校園大使機會", W / 2, 1712);
  }

  // ---------- 對外 ----------
  function draw(canvas, data, palette) {
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const ctx = canvas.getContext("2d");
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    drawPostcard(ctx, data, palette || PALETTES[0]);
    ctx.restore();
  }
  // 沒指定配色時，同一個品牌固定落在同一組顏色，不同品牌自然會不一樣
  function paletteFor(brand) { return PALETTES[hash(String(brand || "").trim().toLowerCase()) % PALETTES.length]; }

  // canvas 不會自己等字體，要先把這張卡會用到的字載進來。
  // Google Fonts 的中文字是切成很多小檔的，所以要把實際會畫的字傳進去。
  function fontJobs(d) {
    const T = TYPES[d.type] || TYPES.join;
    const hand = T.hi + T.pre + T.post(d.cohort || "") + T.to + (d.name || "") + (d.school || "") + "・…";
    return [
      ['900 40px "Noto Serif TC"', (d.brand || T.placeholder) + "…"],
      ['700 40px "LXGW WenKai TC"', hand],
      ['italic 400 40px "Instrument Serif"', "Post Card"],
      ['500 40px "DM Mono"', "CAMPUS AMBASSADOR UNIEMBASSY POST TAIWAN FROM TO uniembassy.tw 0123456789."],
      ['800 40px "Bricolage Grotesque"', "UniEmbassy0123456789"],
      ['900 40px "Noto Sans TC"', "校園大使" + (T.badge || "")],
      ['500 40px "Noto Sans TC"', "在找校園大使機會·"],
    ];
  }
  function loadFonts(d, timeoutMs) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve(false);
    const all = Promise.all(fontJobs(d).map(([face, text]) => document.fonts.load(face, text).catch(() => null))).then(() => true);
    const timeout = new Promise(ok => setTimeout(() => ok(false), timeoutMs || 8000)); // 字體載太久就先用內建字，不讓畫面卡住
    return Promise.race([all, timeout]);
  }

  // 人脈網名片裡的「大使經歷」是自由填寫的，帶進明信片前整理一下：
  // 把夾在名稱裡的屆數、年份拆出來，結尾的「校園大使」拿掉（卡片上本來就會寫）
  function cleanExperience(e) {
    let name = String((e && e.programName) || "").trim(), cohort = String((e && e.cohort) || "").trim();
    const parts = name.split(/\s*[\/／]\s*/).map(s => s.trim()).filter(Boolean);       // 有人把「計畫／屆數／年份」整串打在名稱裡
    if (parts.length > 1 || /^[\/／]/.test(name)) {
      const isMeta = s => /^(第?\s*[0-9０-９一二三四五六七八九十百]+\s*[屆期梯]|[0-9]{2,4}\s*(學年度?|年度?)?([~\-–—至到][0-9]{2,4}年?)?|.*(學年|年度))$/.test(s);
      if (!cohort) cohort = parts.find(s => /屆|期|梯|學年|年度/.test(s) && isMeta(s)) || "";
      name = parts.find(s => !isMeta(s)) || "";
    }
    const m = name.match(/第\s*[0-9０-９一二三四五六七八九十百]+\s*[屆期梯]/);                // 「MOOD第一屆校園大使」→ MOOD＋第一屆
    if (m) { if (!cohort) cohort = m[0].replace(/\s+/g, ""); name = name.replace(m[0], " "); }
    name = name.replace(/\s+(19|20)\d{2}([~\-–—](19|20)?\d{2})?\s*年?\s*$/, " ");            // 結尾的年份
    name = name.replace(/\s*校園星?大使(計畫|招募)?\s*$/, "");                              // 結尾的「校園大使」（「品牌大使」這種不動）
    name = name.replace(/[\s@＠·・\-_｜|,，、]+$/, "").replace(/\s+/g, " ").trim();
    return name ? { brand: name, cohort } : null;
  }

  // LINE、IG、FB、Threads 的內建瀏覽器通常不能下載或分享圖片，要改成「長按圖片儲存」
  function isInAppBrowser(ua) { return /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|Barcelona|MicroMessenger/i.test(String(ua || "")); }

  window.Postcard = { W, H, PALETTES, TYPES, draw, paletteFor, fontJobs, loadFonts, cleanExperience, isInAppBrowser, _layoutBrand: layoutBrand };
})();
