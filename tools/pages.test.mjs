// 每個會被人貼到 LINE／FB／IG 的頁面，都要有連結預覽的設定：node --test tools/pages.test.mjs
// 起因：story.html 上線時漏了 og:image，LINE 改抓網站小圖示，而那張圖示又剛好是一張全白的圖，
// 貼出去的預覽就是一塊白。這裡把「有沒有設定」和「圖示是不是空白」都擋下來。
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { inflateSync } from "node:zlib";

const ROOT = new URL("../", import.meta.url);

// 不需要連結預覽的頁面：後台、找不到頁面、Google 驗證檔、拿來截預覽圖的版型
const SKIP = new Set(["admin.html", "404.html", "og-card.html"]);
const isPublicPage = name => name.endsWith(".html") && !SKIP.has(name) && !/^google[0-9a-f]+\.html$/.test(name);

const meta = (html, key) => {
  const m = html.match(new RegExp(`<meta\\s+(?:property|name)="${key}"\\s+content="([^"]*)"`));
  return m ? m[1] : null;
};

test("每個公開頁面都有連結預覽的標題、說明、圖片", async () => {
  const pages = (await readdir(ROOT)).filter(isPublicPage).sort();
  assert.ok(pages.includes("story.html") && pages.includes("index.html"), "應該找得到 story.html 和 index.html");
  for (const name of pages) {
    const html = await readFile(new URL(name, ROOT), "utf8");
    assert.ok(meta(html, "og:title"), `${name} 少了 og:title`);
    assert.ok(meta(html, "og:description"), `${name} 少了 og:description`);
    const image = meta(html, "og:image");
    assert.ok(image, `${name} 少了 og:image`);
    assert.match(image, /^https:\/\/uniembassy\.tw\/[^"]+\.(png|jpg)(\?v=\d+)?$/, `${name} 的 og:image 要是完整網址`);
    const url = meta(html, "og:url");
    assert.ok(url, `${name} 少了 og:url`);
    const expected = name === "index.html" ? "https://uniembassy.tw/" : `https://uniembassy.tw/${name}`;
    assert.equal(url, expected, `${name} 的 og:url 指到別的頁面`);
  }
});

test("預覽圖檔案真的存在", async () => {
  const html = await readFile(new URL("story.html", ROOT), "utf8");
  const file = meta(html, "og:image").replace("https://uniembassy.tw/", "").replace(/\?v=\d+$/, "");
  const png = await readFile(new URL(file, ROOT));
  assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
  assert.equal(png.readUInt32BE(16), 1200, "預覽圖寬度要 1200");
  assert.equal(png.readUInt32BE(20), 630, "預覽圖高度要 630");
});

// 把 PNG 解開，數出現過幾種顏色。只支援這個站圖示用的格式（8 位元、RGB 或 RGBA、沒有交錯）。
function pngColors(buf) {
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  const depth = buf[24], type = buf[25], interlace = buf[28];
  assert.equal(depth, 8, "只支援 8 位元 PNG");
  assert.ok(type === 2 || type === 6, "只支援 RGB／RGBA 的 PNG");
  assert.equal(interlace, 0, "不支援交錯 PNG");
  const bpp = type === 2 ? 3 : 4;
  const chunks = [];
  for (let pos = 8; pos < buf.length;) {
    const len = buf.readUInt32BE(pos), kind = buf.toString("latin1", pos + 4, pos + 8);
    if (kind === "IDAT") chunks.push(buf.subarray(pos + 8, pos + 8 + len));
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * bpp + 1;
  const colors = new Map();
  let prev = Buffer.alloc(width * bpp);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * stride];
    const row = Buffer.from(raw.subarray(y * stride + 1, (y + 1) * stride));
    for (let i = 0; i < row.length; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[i] = (row[i] + add) & 255;
    }
    for (let x = 0; x < width; x++) {
      const key = (row[x * bpp] << 16) | (row[x * bpp + 1] << 8) | row[x * bpp + 2];
      colors.set(key, (colors.get(key) || 0) + 1);
    }
    prev = row;
  }
  return { width, height, colors };
}

test("網站圖示不是空白的，圖案也沒有被切掉", async () => {
  const icons = [["icons/apple-touch-icon.png", 180], ["icons/icon-192.png", 192], ["icons/icon-512.png", 512]];
  for (const [file, size] of icons) {
    const { width, height, colors } = pngColors(await readFile(new URL(file, ROOT)));
    assert.equal(width, size, `${file} 寬度不對`);
    assert.equal(height, size, `${file} 高度不對`);
    const background = Math.max(...colors.values());
    const drawn = 1 - background / (width * height);
    // 正常的喇叭圖案大約佔 9%。全白是 0%，圖案被切到只剩一角大約 1%
    assert.ok(drawn > 0.05, `${file} 幾乎是空白的（有畫東西的地方只佔 ${(drawn * 100).toFixed(1)}%）`);
  }
});
