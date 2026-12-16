import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter none
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function encodeIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(frames.length, 4);

  let offset = 6 + frames.length * 16;
  const entries = [];
  for (const frame of frames) {
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size;
    entry[1] = frame.size >= 256 ? 0 : frame.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(frame.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += frame.png.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...frames.map((f) => f.png)]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function sdfRoundedRect(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - halfW + radius;
  const dy = Math.abs(py - cy) - halfH + radius;
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - radius;
}

function distSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const wx = px - x1;
  const wy = py - y1;
  const lenSq = vx * vx + vy * vy || 1;
  const t = clamp01((wx * vx + wy * vy) / lenSq);
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function shieldSignedDist(nx, ny) {
  // Normalized coordinates around center (0, 0), size ~ [-0.5, 0.5]
  // CyberTrace faceted shield silhouette
  const ax = Math.abs(nx);
  if (ny < -0.34) {
    // Top edge angled slightly from (0, -0.37) to (0.31, -0.29)
    const topY = -0.37 + (ax / 0.31) * 0.08;
    const dTop = topY - ny;
    const dSide = ax - 0.31;
    return Math.max(dTop, dSide);
  }
  if (ny <= 0.04) {
    const topY = -0.37 + (ax / 0.31) * 0.08;
    const dTop = topY - ny;
    const dSide = ax - 0.31;
    return Math.max(dTop, dSide);
  }
  // Taper bottom from (0.31, 0.04) -> (0, 0.39)
  const xMaxAtY = 0.31 * Math.max(0, 1 - (ny - 0.04) / 0.35);
  const dBottom = ny - 0.39;
  // Perpendicular distance to edge (0.31, 0.04)-(0, 0.39)
  const ex = -0.31;
  const ey = 0.35;
  const len = Math.hypot(ex, ey);
  const cross = ((ax - 0.31) * ey - (ny - 0.04) * ex) / len;
  return Math.max(cross, dBottom, -(xMaxAtY + 1));
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.35 / size;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const nx = u - 0.5;
      const ny = v - 0.5;

      // Outer rounded square tile
      const tileDist = sdfRoundedRect(u, v, 0.5, 0.5, 0.45, 0.45, 0.19);
      const tileAlpha = clamp01(0.5 - tileDist / aa);
      if (tileAlpha <= 0) continue;

      // Deep forensic slate-navy gradient background
      const grad = clamp01(u * 0.4 + v * 0.6);
      let r = mix(10, 17, grad);
      let g = mix(18, 30, grad);
      let b = mix(34, 52, grad);

      // Subtle inner tile highlight border
      if (tileDist > -0.025) {
        const rim = clamp01(1 - Math.abs(tileDist + 0.012) / 0.014);
        r = mix(r, 56, rim * 0.5);
        g = mix(g, 189, rim * 0.5);
        b = mix(b, 248, rim * 0.5);
      }

      // Shield outline + inner fill
      const sd = shieldSignedDist(nx, ny);
      const shieldFill = clamp01(0.5 - sd / (aa * 1.4));
      if (shieldFill > 0) {
        const innerGlow = clamp01(1 - Math.hypot(nx, ny + 0.04) / 0.38);
        r = mix(r, mix(14, 22, innerGlow), shieldFill * 0.92);
        g = mix(g, mix(36, 62, innerGlow), shieldFill * 0.92);
        b = mix(b, mix(68, 108, innerGlow), shieldFill * 0.92);
      }

      // Crisp cyan shield stroke
      const strokeMask = clamp01(1 - Math.abs(sd) / (0.018 + aa));
      if (strokeMask > 0) {
        r = mix(r, 56, strokeMask);
        g = mix(g, 189, strokeMask);
        b = mix(b, 248, strokeMask);
      }

      // Trace pulse / forensic waveform line inside the shield
      const d1 = distSegment(nx, ny, -0.17, 0.01, -0.08, 0.01);
      const d2 = distSegment(nx, ny, -0.08, 0.01, -0.03, -0.11);
      const d3 = distSegment(nx, ny, -0.03, -0.11, 0.04, 0.12);
      const d4 = distSegment(nx, ny, 0.04, 0.12, 0.1, -0.03);
      const d5 = distSegment(nx, ny, 0.1, -0.03, 0.17, -0.03);
      const waveDist = Math.min(d1, d2, d3, d4, d5);
      const waveMask = clamp01(1 - (waveDist - 0.016) / aa);
      if (waveMask > 0) {
        r = mix(r, 125, waveMask);
        g = mix(g, 249, waveMask);
        b = mix(b, 255, waveMask);
      }

      // Glowing trace node on right end
      const dotDist = Math.hypot(nx - 0.17, ny + 0.03);
      const dotMask = clamp01(1 - (dotDist - 0.028) / aa);
      if (dotMask > 0) {
        r = mix(r, 52, dotMask);
        g = mix(g, 211, dotMask);
        b = mix(b, 153, dotMask);
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(clamp01(r / 255) * 255);
      rgba[idx + 1] = Math.round(clamp01(g / 255) * 255);
      rgba[idx + 2] = Math.round(clamp01(b / 255) * 255);
      rgba[idx + 3] = Math.round(tileAlpha * 255);
    }
  }
  return encodePng(size, size, rgba);
}

const assetsDir = path.resolve(process.cwd(), "desktop", "assets");
const linuxIconsDir = path.join(assetsDir, "icons");
fs.mkdirSync(linuxIconsDir, { recursive: true });

const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
const pngBySize = new Map();
for (const size of sizes) {
  const png = renderIcon(size);
  pngBySize.set(size, png);
  fs.writeFileSync(path.join(linuxIconsDir, `${size}x${size}.png`), png);
}

fs.writeFileSync(path.join(assetsDir, "icon.png"), pngBySize.get(512));

const icoFrames = [16, 24, 32, 48, 64, 128, 256].map((size) => ({
  size,
  png: pngBySize.get(size),
}));
fs.writeFileSync(path.join(assetsDir, "icon.ico"), encodeIco(icoFrames));

console.log(`Generated CyberTrace desktop icons in ${assetsDir}`);
