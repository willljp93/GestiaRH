import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// Generador reproducible de iconos PNG y Windows ICO multirresolución (16, 32, 48, 128, 256 px)
// Basado en el mismo símbolo vectorial que public/gestiarh-icon.svg:
// equipo de trabajo + base de datos + expediente con sello de verificación, sin texto.

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function encodeMultiIco(entries) {
  // entries: Array<{ size: number, png: Buffer }>
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(entries.length, 4);
  const dirs = [];
  let offset = 6 + entries.length * 16;
  for (const e of entries) {
    const d = Buffer.alloc(16);
    d[0] = e.size >= 256 ? 0 : e.size;
    d[1] = e.size >= 256 ? 0 : e.size;
    d[2] = 0;
    d[3] = 0;
    d.writeUInt16LE(1, 4);
    d.writeUInt16LE(32, 6);
    d.writeUInt32LE(e.png.length, 8);
    d.writeUInt32LE(offset, 12);
    dirs.push(d);
    offset += e.png.length;
  }
  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.png)]);
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function mix(a, b, t) { return a + (b - a) * t; }
function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}
function sdCircle(x, y, cx, cy, r) { return Math.hypot(x - cx, y - cy) - r; }
function sdEllipse(x, y, cx, cy, rx, ry) {
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  return (Math.hypot(nx, ny) - 1) * Math.min(rx, ry);
}
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay;
  const bax = bx - ax, bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function blend(dst, r, g, b, a) {
  const sa = clamp(a, 0, 1);
  if (sa <= 0) return;
  const da = dst[3];
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  dst[0] = (r * sa + dst[0] * da * (1 - sa)) / oa;
  dst[1] = (g * sa + dst[1] * da * (1 - sa)) / oa;
  dst[2] = (b * sa + dst[2] * da * (1 - sa)) / oa;
  dst[3] = oa;
}

function cov(d, aa) { return clamp(0.5 - d / aa, 0, 1); }

function sampleIcon(x, y, aa) {
  // Coordenadas normalizadas en lienzo 256×256
  const out = [0, 0, 0, 0];

  // Fondo redondeado con margen seguro
  const bgD = sdRoundRect(x, y, 128, 128, 114, 114, 52);
  if (bgD < aa) {
    const t = clamp(((x - 14) + (y - 14)) / 456, 0, 1);
    let r, g, b;
    if (t < 0.55) {
      const k = t / 0.55;
      r = mix(14, 11, k); g = mix(124, 79, k); b = mix(148, 108, k);
    } else {
      const k = (t - 0.55) / 0.45;
      r = mix(11, 7, k); g = mix(79, 45, k); b = mix(108, 66, k);
    }
    blend(out, r, g, b, cov(bgD, aa));
  } else {
    return out;
  }

  // Borde sutil luminoso
  const rimD = Math.abs(sdRoundRect(x, y, 128, 128, 110, 110, 48)) - 2.5;
  if (rimD < aa) {
    const rt = clamp((y - 18) / 220, 0, 1);
    blend(out, mix(125, 15, rt), mix(226, 107, rt), mix(240, 136, rt), cov(rimD, aa) * mix(0.65, 0.25, rt));
  }

  // Equipo de trabajo: laterales
  for (const cx of [80, 176]) {
    const headD = sdCircle(x, y, cx, 86, 17);
    const bodyD = Math.max(sdEllipse(x, y, cx, 134, 32, 30), y - 138);
    blend(out, 186, 230, 253, cov(Math.min(headD, bodyD), aa));
  }
  // Integrante central
  {
    const headD = sdCircle(x, y, 128, 70, 21);
    const bodyD = Math.max(sdEllipse(x, y, 128, 136, 40, 38), y - 142);
    blend(out, 240, 249, 255, cov(Math.min(headD, bodyD), aa));
  }

  // Base de datos (cilindro de 3 discos)
  {
    const cx = 88, rx = 42, ry = 16;
    const bodyRect = sdRoundRect(x, y, cx, 174, rx, 20, 0);
    const botCap = sdEllipse(x, y, cx, 194, rx, ry);
    const cylD = Math.min(bodyRect, botCap);
    const dbT = clamp((x - (cx - rx)) / (rx * 2), 0, 1);
    const dr = dbT < 0.5 ? mix(8, 56, dbT * 2) : mix(56, 2, (dbT - 0.5) * 2);
    const dg = dbT < 0.5 ? mix(145, 189, dbT * 2) : mix(189, 132, (dbT - 0.5) * 2);
    const db = dbT < 0.5 ? mix(178, 248, dbT * 2) : mix(248, 199, (dbT - 0.5) * 2);
    blend(out, dr, dg, db, cov(cylD, aa));

    // Aros de discos recortados exactamente al interior del cilindro
    const inCyl = cov(cylD, aa);
    for (const [ryPos, alpha] of [[170, 0.95], [186, 0.85]]) {
      const arc = Math.abs(sdEllipse(x, y, cx, ryPos, rx - 0.5, ry)) - 2.3;
      if (y >= ryPos && Math.abs(x - cx) <= rx) {
        blend(out, 224, 242, 254, cov(arc, aa) * alpha * inCyl);
      }
    }

    // Tapa superior
    const topD = sdEllipse(x, y, cx, 154, rx, ry);
    blend(out, 125, 211, 252, cov(topD, aa));
    const topStroke = Math.abs(topD + 1.5) - 1.8;
    blend(out, 240, 249, 255, cov(topStroke, aa) * cov(topD, aa));
  }

  // Expediente con borde de contraste y líneas
  {
    const baseFolder = sdRoundRect(x, y, 175, 182, 47, 32, 10);
    const tab = sdRoundRect(x, y, 153, 148, 24, 10, 8);
    const fD = Math.min(baseFolder, tab);
    // Borde oscuro
    blend(out, 11, 79, 108, cov(fD - 3.2, aa));
    // Relleno blanco
    blend(out, 248, 250, 252, cov(fD, aa));
    // Líneas del expediente
    blend(out, 148, 163, 184, cov(sdRoundRect(x, y, 165, 168, 21, 4, 4), aa));
    blend(out, 203, 213, 225, cov(sdRoundRect(x, y, 160, 184, 16, 4, 4), aa));
    blend(out, 203, 213, 225, cov(sdRoundRect(x, y, 156, 200, 12, 3.5, 3.5), aa));
  }

  // Sello verde con check blanco
  {
    const cx = 198, cy = 196;
    const outerD = sdCircle(x, y, cx, cy, 27);
    blend(out, 248, 250, 252, cov(outerD, aa));
    const badgeD = sdCircle(x, y, cx, cy, 23);
    const ct = clamp(((x - (cx - 23)) + (y - (cy - 23))) / 92, 0, 1);
    blend(out, mix(52, 5, ct), mix(211, 150, ct), mix(153, 105, ct), cov(badgeD, aa));

    const seg1 = sdSegment(x, y, 187, 196.5, 195, 204.5);
    const seg2 = sdSegment(x, y, 195, 204.5, 210, 188.5);
    const tickD = Math.min(seg1, seg2) - 3.6;
    blend(out, 255, 255, 255, cov(tickD, aa));
  }

  return out;
}

function renderPng(size) {
  const ss = size <= 32 ? 4 : size <= 64 ? 3 : 2;
  const rgba = new Uint8Array(size * size * 4);
  const aa = (256 / size) * 0.62;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = ((px + (sx + 0.5) / ss) / size) * 256;
          const v = ((py + (sy + 0.5) / ss) / size) * 256;
          const c = sampleIcon(u, v, aa);
          r += c[0] * c[3];
          g += c[1] * c[3];
          b += c[2] * c[3];
          a += c[3];
        }
      }
      const n = ss * ss;
      const fa = a / n;
      const idx = (py * size + px) * 4;
      if (fa > 0) {
        rgba[idx] = Math.round(clamp((r / n) / fa, 0, 255));
        rgba[idx + 1] = Math.round(clamp((g / n) / fa, 0, 255));
        rgba[idx + 2] = Math.round(clamp((b / n) / fa, 0, 255));
        rgba[idx + 3] = Math.round(clamp(fa * 255, 0, 255));
      }
    }
  }
  return encodePng(size, size, rgba);
}

const outDir = new URL('../src-tauri/icons/', import.meta.url);
mkdirSync(outDir, { recursive: true });

const png16 = renderPng(16);
const png32 = renderPng(32);
const png48 = renderPng(48);
const png128 = renderPng(128);
const png256 = renderPng(256);

writeFileSync(new URL('32x32.png', outDir), png32);
writeFileSync(new URL('128x128.png', outDir), png128);
writeFileSync(new URL('128x128@2x.png', outDir), png256);
writeFileSync(new URL('icon.png', outDir), png256);
writeFileSync(
  new URL('icon.ico', outDir),
  encodeMultiIco([
    { size: 16, png: png16 },
    { size: 32, png: png32 },
    { size: 48, png: png48 },
    { size: 256, png: png256 },
  ])
);

console.log('Iconos GestiaRH generados: 32x32.png, 128x128.png, 128x128@2x.png, icon.png, icon.ico (16/32/48/256 px).');
