// Pure Node.js DDS (DXT1 / DXT3 / DXT5 / BGRA8888 / RGB888) decoder + PNG encoder (zero dependencies)
import zlib from 'node:zlib';

function unpack565(c) {
  return [
    ((c >> 11) & 31) * 255 / 31,
    ((c >> 5) & 63) * 255 / 63,
    (c & 31) * 255 / 31,
  ];
}

function decodeDXTColorBlock(buf, off, isDXT1) {
  const c0 = buf.readUInt16LE(off);
  const c1 = buf.readUInt16LE(off + 2);
  const rgb0 = unpack565(c0);
  const rgb1 = unpack565(c1);
  const pal = [
    [rgb0[0], rgb0[1], rgb0[2], 255],
    [rgb1[0], rgb1[1], rgb1[2], 255],
    [0, 0, 0, 255],
    [0, 0, 0, 255],
  ];
  if (!isDXT1 || c0 > c1) {
    pal[2] = [(2 * rgb0[0] + rgb1[0]) / 3, (2 * rgb0[1] + rgb1[1]) / 3, (2 * rgb0[2] + rgb1[2]) / 3, 255];
    pal[3] = [(rgb0[0] + 2 * rgb1[0]) / 3, (rgb0[1] + 2 * rgb1[1]) / 3, (rgb0[2] + 2 * rgb1[2]) / 3, 255];
  } else {
    pal[2] = [(rgb0[0] + rgb1[0]) / 2, (rgb0[1] + rgb1[1]) / 2, (rgb0[2] + rgb1[2]) / 2, 255];
    pal[3] = [0, 0, 0, 0];
  }
  const bits = buf.readUInt32LE(off + 4);
  const out = new Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = pal[(bits >>> (i * 2)) & 3];
  }
  return out;
}

export function decodeDDS(buf) {
  if (buf.length < 128 || buf.toString('ascii', 0, 4) !== 'DDS ') {
    throw new Error('Invalid DDS header');
  }
  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const pfFlags = buf.readUInt32LE(80);
  const fourCC = buf.toString('ascii', 84, 88);
  const rgbBits = buf.readUInt32LE(88);

  const rgba = new Uint8Array(width * height * 4);
  let off = 128;

  if ((pfFlags & 0x4) !== 0) {
    // FourCC compressed (DXT1 / DXT3 / DXT5)
    const bw = Math.max(1, Math.ceil(width / 4));
    const bh = Math.max(1, Math.ceil(height / 4));
    for (let by = 0; by < bh; by++) {
      for (let bx = 0; bx < bw; bx++) {
        let alphas = null;
        if (fourCC === 'DXT3') {
          alphas = new Uint8Array(16);
          for (let i = 0; i < 8; i++) {
            const byte = buf[off + i];
            alphas[i * 2] = (byte & 0x0f) * 17;
            alphas[i * 2 + 1] = ((byte >> 4) & 0x0f) * 17;
          }
          off += 8;
        } else if (fourCC === 'DXT5') {
          const a0 = buf[off];
          const a1 = buf[off + 1];
          const ap = [a0, a1, 0, 0, 0, 0, 0, 0];
          if (a0 > a1) {
            for (let k = 1; k <= 6; k++) ap[k + 1] = Math.round(((7 - k) * a0 + k * a1) / 7);
          } else {
            for (let k = 1; k <= 4; k++) ap[k + 1] = Math.round(((5 - k) * a0 + k * a1) / 5);
            ap[6] = 0;
            ap[7] = 255;
          }
          // 48-bit index table (6 bytes, 3 bits per pixel)
          let acc = BigInt(0);
          for (let i = 0; i < 6; i++) acc |= BigInt(buf[off + 2 + i]) << BigInt(i * 8);
          alphas = new Uint8Array(16);
          for (let i = 0; i < 16; i++) alphas[i] = ap[Number((acc >> BigInt(i * 3)) & 7n)];
          off += 8;
        }

        const colors = decodeDXTColorBlock(buf, off, fourCC === 'DXT1');
        off += 8;

        for (let py = 0; py < 4; py++) {
          const y = by * 4 + py;
          if (y >= height) continue;
          for (let px = 0; px < 4; px++) {
            const x = bx * 4 + px;
            if (x >= width) continue;
            const idx = py * 4 + px;
            const dst = (y * width + x) * 4;
            const c = colors[idx];
            rgba[dst] = c[0];
            rgba[dst + 1] = c[1];
            rgba[dst + 2] = c[2];
            rgba[dst + 3] = alphas ? alphas[idx] : c[3];
          }
        }
      }
    }
  } else {
    // Uncompressed BGRA / BGR
    const bpp = rgbBits / 8;
    for (let i = 0; i < width * height; i++) {
      const p = off + i * bpp;
      rgba[i * 4] = buf[p + 2] ?? 0;
      rgba[i * 4 + 1] = buf[p + 1] ?? 0;
      rgba[i * 4 + 2] = buf[p] ?? 0;
      rgba[i * 4 + 3] = bpp >= 4 ? (buf[p + 3] ?? 255) : 255;
    }
  }

  return { width, height, rgba };
}

// Minimal CRC32 + PNG encoder for RGBA buffers
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function cropRGBA(src, srcW, x0, y0, w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sOff = ((y0 + y) * srcW + x0) * 4;
    out.set(src.subarray(sOff, sOff + w * 4), y * w * 4);
  }
  return out;
}
