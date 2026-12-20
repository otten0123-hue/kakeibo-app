// 給与明細PDFの読み取り（ライブラリなし）
//   会社の明細PDFは「表の画像」が1枚入っているだけで文字データがない（794×559、文字は黒・罫線は紺・項目名は水色の背景）。
//   そこで画像の中の表を罫線で区切り、文字の形を「見本の形」と比べて読む（フォントが決まっているのでAIやOCRは使わない）。
//   Gmailの明細は RC4 128bit で暗号化されているので、パスワードで解除してから画像を取り出す。

import { SHAPES } from './payslip-shapes.js?v=39';
// =====================================================================
// PDF: 画像の取り出し（暗号の解除を含む）
// =====================================================================
const latin = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return s; };

export class PasswordError extends Error {}

// PDFの中の画像（1ページ目の XObject Image）を返す。{ W, H, rgb(Uint8Array) } または { W, H, jpeg(Uint8Array) }
export async function pdfImage(bytes, password = '') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const s = latin(u8);
  const crypt = await encryption(s, password);
  const re = /(\d+)\s+(\d+)\s+obj\s*<<([\s\S]*?)>>\s*stream\r?\n/g;
  let m;
  while ((m = re.exec(s))) {
    const dict = m[3];
    if (!/\/Subtype\s*\/Image/.test(dict)) continue;
    const len = Number((/\/Length\s+(\d+)/.exec(dict) || [])[1]);
    const W = Number((/\/Width\s+(\d+)/.exec(dict) || [])[1]);
    const H = Number((/\/Height\s+(\d+)/.exec(dict) || [])[1]);
    const start = m.index + m[0].length;
    let data = u8.slice(start, start + len);
    if (crypt) data = rc4(objectKey(crypt.key, Number(m[1]), Number(m[2])), data);
    if (/\/DCTDecode/.test(dict)) return { W, H, jpeg: data, dict, raw: data };
    if (/\/FlateDecode/.test(dict)) return { W, H, rgb: await inflate(data), dict, raw: data };
    throw new Error('対応していない画像の形式です');
  }
  throw new Error('PDFの中に明細の画像が見つかりません');
}

export function isEncrypted(bytes) {
  return /\/Encrypt\s+\d+\s+\d+\s+R/.test(latin(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)));
}

async function inflate(data) {
  // 末尾の余分なバイトで止まらないよう、読めたところまで使う
  const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = ds.getReader();
  const parts = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      n += value.length;
    }
  } catch (e) {
    if (!n) throw e;
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- 暗号（PDF Standard Security Handler V2 / R3 = RC4 128bit） ----------
const PAD = Uint8Array.from([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);

function pdfString(src) {
  // ( ... ) のリテラル文字列か < ... > の16進文字列をバイト列にする
  src = src.trim();
  if (src[0] === '<') {
    const hex = src.slice(1, src.indexOf('>')).replace(/\s+/g, '');
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }
  const out = [];
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '(') { if (depth++ === 0) continue; }
    else if (c === ')') { if (--depth === 0) break; }
    else if (c === '\\') {
      const n = src[++i];
      const map = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
      if (n in map) { out.push(map[n]); continue; }
      if (/[0-7]/.test(n)) {
        let oct = n;
        while (oct.length < 3 && /[0-7]/.test(src[i + 1])) oct += src[++i];
        out.push(parseInt(oct, 8) & 255);
        continue;
      }
      if (n === '\r') { if (src[i + 1] === '\n') i++; continue; }
      if (n === '\n') continue;
      out.push(n.charCodeAt(0));
      continue;
    }
    out.push(c.charCodeAt(0) & 255);
  }
  return Uint8Array.from(out);
}

function dictValue(dict, key) {
  const i = dict.search(new RegExp('/' + key + '(?![A-Za-z])'));
  if (i < 0) return null;
  return dict.slice(i + key.length + 1);
}

async function encryption(s, password) {
  const ref = /\/Encrypt\s+(\d+)\s+(\d+)\s+R/.exec(s);
  if (!ref) return null;
  const obj = new RegExp(`(?:^|[^0-9])${ref[1]}\\s+${ref[2]}\\s+obj\\s*<<([\\s\\S]*?)>>\\s*endobj`).exec(s);
  if (!obj) throw new Error('暗号の情報が読めません');
  const d = obj[1];
  const V = Number((/\/V\s+(\d+)/.exec(d) || [])[1]);
  const R = Number((/\/R\s+(\d+)/.exec(d) || [])[1]);
  const len = Number((/\/Length\s+(\d+)/.exec(d) || [])[1] || 40) / 8;
  if (!(V === 1 || V === 2) || !(R === 2 || R === 3)) throw new Error(`対応していない暗号です（V=${V} R=${R}）`);
  const O = pdfString(dictValue(d, 'O'));
  const U = pdfString(dictValue(d, 'U'));
  const P = Number((/\/P\s+(-?\d+)/.exec(d) || [])[1]);
  const idm = /\/ID\s*\[\s*(<[0-9A-Fa-f\s]*>|\((?:\\.|[^\\)])*\))/.exec(s);
  const id0 = idm ? pdfString(idm[1]) : new Uint8Array(0);
  // アルゴリズム 3.2: 鍵を作る
  const pw = new TextEncoder().encode(password).slice(0, 32);
  const padded = new Uint8Array(32);
  padded.set(pw);
  padded.set(PAD.subarray(0, 32 - pw.length), pw.length);
  const pBytes = Uint8Array.of(P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >>> 24) & 255);
  let key = md5(concat(padded, O.subarray(0, 32), pBytes, id0));
  if (R >= 3) for (let i = 0; i < 50; i++) key = md5(key.subarray(0, len));
  key = key.slice(0, len);
  // アルゴリズム 3.4 / 3.5: パスワードが合っているか（/U と比べる）
  let ok;
  if (R === 2) {
    ok = eqBytes(rc4(key, PAD), U);
  } else {
    let x = rc4(key, md5(concat(PAD, id0)));
    for (let i = 1; i <= 19; i++) x = rc4(key.map((b) => b ^ i), x);
    ok = eqBytes(x.subarray(0, 16), U.subarray(0, 16));
  }
  if (!ok) throw new PasswordError(password ? 'パスワードが違います' : 'パスワードが必要です');
  return { key, R };
}

function objectKey(key, num, gen) {
  const k = md5(concat(key, Uint8Array.of(num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255)));
  return k.slice(0, Math.min(key.length + 5, 16));
}

function concat(...arrs) {
  const out = new Uint8Array(arrs.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
const eqBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export function rc4(key, data) {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 255;
    [S[i], S[j]] = [S[j], S[i]];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + S[i]) & 255;
    [S[i], S[j]] = [S[j], S[i]];
    out[n] = data[n] ^ S[(S[i] + S[j]) & 255];
  }
  return out;
}

// MD5（RFC 1321）。ブラウザの WebCrypto に MD5 がないため
export function md5(bytes) {
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32);
  const R = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const n = bytes.length;
  const total = ((n + 8) >> 6) + 1;
  const buf = new Uint8Array(total * 64);
  buf.set(bytes);
  buf[n] = 0x80;
  const bits = n * 8;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total * 64 - 8, bits >>> 0, true);
  dv.setUint32(total * 64 - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let blk = 0; blk < total; blk++) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(blk * 64 + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      const s = R[(i >> 4) * 4 + (i & 3)];
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true));
  return out;
}

// 暗号を外した明細PDFを作る（画像1枚のPDF。もとのPDFにある「開くと印刷」の動きは入れない）
export function plainPdf(img) {
  const enc = new TextEncoder();
  const filter = img.jpeg ? '/DCTDecode' : '/FlateDecode';
  const pageW = 595, pageH = Math.round((595 * img.H) / img.W);
  const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`,
    { dict: `<< /Length ${content.length} >>`, data: enc.encode(content) },
    { dict: `<< /Type /XObject /Subtype /Image /Width ${img.W} /Height ${img.H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter ${filter} /Length ${img.raw.length} >>`, data: img.raw },
  ];
  const parts = [enc.encode('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
  const offsets = [];
  let pos = parts[0].length;
  objs.forEach((o, i) => {
    offsets.push(pos);
    const head = enc.encode(`${i + 1} 0 obj\n${typeof o === 'string' ? o : o.dict}\n${typeof o === 'string' ? '' : 'stream\n'}`);
    const tail = enc.encode(`${typeof o === 'string' ? '' : '\nendstream'}\nendobj\n`);
    const segs = typeof o === 'string' ? [head, tail] : [head, o.data, tail];
    for (const sg of segs) { parts.push(sg); pos += sg.length; }
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(enc.encode(xref));
  return concat(...parts);
}

// =====================================================================
// 画像 → 黒い文字・罫線
// =====================================================================
// JPEG はブラウザで画素にする
export async function imagePixels(img) {
  if (img.rgb) return { W: img.W, H: img.H, rgb: img.rgb };
  const bmp = await createImageBitmap(new Blob([img.jpeg], { type: 'image/jpeg' }));
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const rgba = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  const rgb = new Uint8Array(bmp.width * bmp.height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; }
  return { W: bmp.width, H: bmp.height, rgb };
}

// 画素の種類: 1=文字（黒）、2=罫線（紺）、3=項目名の背景（水色）、0=そのほか
export function classify({ W, H, rgb }) {
  const k = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    if (r < 90 && g < 90 && b < 90) k[i] = 1;
    else if (r < 120 && g < 150 && b > 110 && b - r > 50) k[i] = 2;
    else if (r > 160 && r < 225 && g > 195 && b > 230) k[i] = 3;
  }
  return { W, H, k };
}

// 罫線で区切られた表のマス。{ x1, y1, x2, y2, label(水色か) }
export function cells(px) {
  const { W, H, k } = px;
  const isLine = (x, y) => k[y * W + x] === 2;
  // 横の罫線: 紺が200画素以上続く行
  const hl = [];
  for (let y = 0; y < H; y++) {
    let run = 0, best = 0;
    for (let x = 0; x < W; x++) { run = isLine(x, y) ? run + 1 : 0; if (run > best) best = run; }
    if (best >= 200) hl.push(y);
  }
  // 太い線（連続する行）はまとめる
  const hs = [];
  for (const y of hl) { const last = hs[hs.length - 1]; if (last && y - last.y2 <= 1) last.y2 = y; else hs.push({ y1: y, y2: y }); }
  const out = [];
  for (let i = 0; i + 1 < hs.length; i++) {
    const top = hs[i].y2 + 1, bot = hs[i + 1].y1 - 1;
    if (bot - top < 8) continue;
    // この帯で上から下まで紺の列が縦の罫線
    const vx = [];
    for (let x = 0; x < W; x++) {
      let all = true;
      for (let y = top; y <= bot && all; y++) if (!isLine(x, y)) all = false;
      if (all) vx.push(x);
    }
    const vs = [];
    for (const x of vx) { const last = vs[vs.length - 1]; if (last && x - last.x2 <= 1) last.x2 = x; else vs.push({ x1: x, x2: x }); }
    for (let j = 0; j + 1 < vs.length; j++) {
      const x1 = vs[j].x2 + 1, x2 = vs[j + 1].x1 - 1;
      if (x2 - x1 < 8) continue;
      let blue = 0, n = 0;
      for (let y = top; y <= bot; y += 2) for (let x = x1; x <= x2; x += 3) { n++; if (k[y * W + x] === 3) blue++; }
      out.push({ x1, y1: top, x2, y2: bot, label: blue / n > 0.4 });
    }
  }
  return out;
}

// マスの中の黒い文字を、空白の列で区切って1文字ずつにする
export function glyphs(px, c) {
  const { W, k } = px;
  const ink = (x, y) => k[y * W + x] === 1;
  const colHas = (x) => { for (let y = c.y1; y <= c.y2; y++) if (ink(x, y)) return true; return false; };
  const out = [];
  let x = c.x1;
  while (x <= c.x2) {
    while (x <= c.x2 && !colHas(x)) x++;
    if (x > c.x2) break;
    const gx1 = x;
    while (x <= c.x2 && colHas(x)) x++;
    const gx2 = x - 1;
    let gy1 = c.y2, gy2 = c.y1;
    for (let yy = c.y1; yy <= c.y2; yy++) for (let xx = gx1; xx <= gx2; xx++) if (ink(xx, yy)) { if (yy < gy1) gy1 = yy; if (yy > gy2) gy2 = yy; }
    let bits = '';
    for (let yy = gy1; yy <= gy2; yy++) for (let xx = gx1; xx <= gx2; xx++) bits += ink(xx, yy) ? '1' : '0';
    out.push({ x1: gx1, x2: gx2, y1: gy1, y2: gy2, w: gx2 - gx1 + 1, h: gy2 - gy1 + 1, bits });
  }
  return out;
}

// マスの文字の形を1つの文字列にする（項目名の見分けに使う）。文字と文字の間の空白の幅も含める
export function cellShape(px, c) {
  const gs = glyphs(px, c);
  if (!gs.length) return '';
  return gs.map((g, i) => `${i ? g.x1 - gs[i - 1].x2 : 0}.${g.w}.${g.h}.${g.y1 - c.y1}.${hex(g.bits)}`).join('|');
}
function hex(bits) {
  let s = '';
  for (let i = 0; i < bits.length; i += 4) s += parseInt(bits.substr(i, 4).padEnd(4, '0'), 2).toString(16);
  return s;
}

// =====================================================================
// 表 → 明細の項目
// =====================================================================

const digitOf = (g) => SHAPES.D[`${g.w}x${g.h}:${hex(g.bits)}`];

// マスの数字を読む。数字とカンマ以外があれば text に入れて number は null
function readNumber(px, c) {
  const gs = glyphs(px, c);
  if (!gs.length) return { number: null, text: '' };
  const chars = gs.map((g) => digitOf(g) ?? (g.h <= 2 && g.w >= 3 ? '-' : '?'));
  const text = chars.join('');
  if (/^-?[0-9][0-9,]*$/.test(text)) return { number: Number(text.replace(/,/g, '')), text };
  return { number: null, text };
}

// 表（罫線で続いている帯のまとまり）に分ける
function tables(cs) {
  const bands = [...new Set(cs.map((c) => `${c.y1}-${c.y2}`))].map((k) => k.split('-').map(Number)).sort((a, b) => a[0] - b[0]);
  const groups = [];
  for (const b of bands) {
    const last = groups[groups.length - 1];
    if (last && b[0] - last[last.length - 1][1] <= 4) last.push(b);
    else groups.push([b]);
  }
  return groups.map((g) => cs.filter((c) => g.some((b) => b[0] === c.y1)));
}

const SECTION_OF = { 総支給額: 'pay', 控除計: 'deduct', 差引支給額: 'net', 出勤日数: 'work' };

// 明細の画像（classify の結果）を読む
export function readPayslip(px) {
  const cs = cells(px);
  if (!cs.length) throw new Error('明細の表が見つかりません（この形式のPDFは読めません）');
  const sorted = [...cs].sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
  const title = sorted[0];
  const kind = SHAPES.T[cellShape(px, title)];
  if (!kind) throw new Error('給料明細書・賞与明細書の表題が読めません');
  // 2行目「（令和 8年 10月分）」「（令和 7年 12月支給分）」
  const sub = sorted.find((c) => c.x1 === title.x1 && c.y1 > title.y2);
  const gs = glyphs(px, sub);
  const chars = gs.map((g) => digitOf(g) ?? '?').join('');
  const nums = chars.match(/[0-9]+/g) || [];
  if (nums.length < 2) throw new Error('明細の年月が読めません');
  const year = 2018 + Number(nums[0]); // 令和1年 = 2019年
  const mon = Number(nums[1]);
  const after = chars.slice(chars.lastIndexOf(nums[1]) + nums[1].length);
  const paidLabel = after.length > 3; // 「月支給分）」は5文字、「月分）」は3文字
  const ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
  const titleMonth = ym(year, mon);
  // 給料は「○月分」＝働いた月。支給は翌月15日。賞与は「○月支給分」＝支給の月
  const payMonth = kind === 'salary' && !paidLabel ? ym(mon === 12 ? year + 1 : year, mon === 12 ? 1 : mon + 1) : titleMonth;

  const out = { kind, titleMonth, workMonth: kind === 'salary' ? titleMonth : null, payMonth, pay: [], deduct: [], gross: null, deductTotal: null, net: null, bank: null, work: {}, warnings: [] };
  for (const tbl of tables(cs)) {
    const labels = tbl.filter((c) => c.label);
    const names = labels.map((c) => ({ c, shape: cellShape(px, c) })).map((o) => ({ ...o, name: SHAPES.L[o.shape] || (o.shape ? null : '') }));
    const section = names.map((o) => SECTION_OF[o.name]).find(Boolean);
    if (!section) continue;
    for (const o of names) {
      // 項目名の真下のマスが値
      const below = tbl.filter((c) => !c.label && c.x1 === o.c.x1 && c.x2 === o.c.x2 && c.y1 > o.c.y2).sort((a, b) => a.y1 - b.y1)[0];
      if (!below) continue;
      const v = readNumber(px, below);
      if (o.name === '' && !v.text) continue;
      if (o.name == null) {
        if (v.text) out.warnings.push(`読めない項目名があります（値 ${v.text}）`);
        continue;
      }
      if (section === 'work') { if (v.text) out.work[o.name] = v.text; continue; }
      if (!v.text) continue;
      if (v.number == null) { out.warnings.push(`${o.name} の金額が読めません（${v.text}）`); continue; }
      if (o.name === '総支給額') out.gross = v.number;
      else if (o.name === '控除計') out.deductTotal = v.number;
      else if (o.name === '差引支給額') out.net = v.number;
      else if (o.name === '銀行振込1') out.bank = v.number;
      else if (o.name === '現金') out.cash = v.number; // 受け取り方（振込・現金）は控除ではない
      else if (section === 'pay') out.pay.push({ name: o.name, amount: v.number });
      else if (section === 'deduct') out.deduct.push({ name: o.name, amount: v.number });
      else if (section === 'net') out.deduct.push({ name: o.name, amount: v.number }); // 源泉調整など
    }
  }
  // 確かめ算: 項目の合計 = 総支給額、控除の合計 = 控除計、総支給額 − 控除計 ± 調整 = 差引支給額
  const sum = (a) => a.reduce((s, x) => s + x.amount, 0);
  const payItems = out.pay;
  const ded = out.deduct.filter((d) => d.name !== '源泉調整');
  const adj = out.deduct.filter((d) => d.name === '源泉調整');
  if (out.gross == null && payItems.length) out.gross = sum(payItems);
  out.checks = {
    gross: out.gross != null && sum(payItems) === out.gross,
    deduct: out.deductTotal == null ? ded.length === 0 : sum(ded) === out.deductTotal,
    net: out.net != null && out.gross != null && out.gross - (out.deductTotal || 0) - sum(adj) === out.net,
  };
  if (out.net == null) out.warnings.push('差引支給額が読めません');
  return out;
}

// PDF → 明細（パスワードは暗号つきのときだけ使う）
export async function readPayslipPdf(bytes, password = '') {
  const img = await pdfImage(bytes, password);
  if (img.jpeg) throw new Error('印刷して保存したPDF（JPEG）は読めません。メールで届いたPDFを使ってください');
  const px = classify(await imagePixels(img));
  return { slip: readPayslip(px), img };
}
