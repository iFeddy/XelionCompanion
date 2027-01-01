// Browser-native DDS (DXT1/DXT3/DXT5/BGRA/RGB) & Gamebryo NiPixelData decoder -> THREE.DataTexture
// Zero server-side PNG conversion needed.
import * as THREE from 'three';

function unpack565(c) {
  return [
    Math.round(((c >> 11) & 31) * 255 / 31),
    Math.round(((c >> 5) & 63) * 255 / 63),
    Math.round((c & 31) * 255 / 31),
  ];
}

function decodeDXTColorBlock(bytes, dv, off, isDXT1) {
  const c0 = dv.getUint16(off, true);
  const c1 = dv.getUint16(off + 2, true);
  const rgb0 = unpack565(c0);
  const rgb1 = unpack565(c1);
  const pal = [
    [rgb0[0], rgb0[1], rgb0[2], 255],
    [rgb1[0], rgb1[1], rgb1[2], 255],
    [0, 0, 0, 255],
    [0, 0, 0, 255],
  ];
  if (!isDXT1 || c0 > c1) {
    pal[2] = [
      Math.round((2 * rgb0[0] + rgb1[0]) / 3),
      Math.round((2 * rgb0[1] + rgb1[1]) / 3),
      Math.round((2 * rgb0[2] + rgb1[2]) / 3),
      255,
    ];
    pal[3] = [
      Math.round((rgb0[0] + 2 * rgb1[0]) / 3),
      Math.round((rgb0[1] + 2 * rgb1[1]) / 3),
      Math.round((rgb0[2] + 2 * rgb1[2]) / 3),
      255,
    ];
  } else {
    pal[2] = [
      (rgb0[0] + rgb1[0]) >> 1,
      (rgb0[1] + rgb1[1]) >> 1,
      (rgb0[2] + rgb1[2]) >> 1,
      255,
    ];
    pal[3] = [0, 0, 0, 0];
  }
  const bits = dv.getUint32(off + 4, true);
  const out = new Array(16);
  for (let i = 0; i < 16; i++) out[i] = pal[(bits >>> (i * 2)) & 3];
  void bytes;
  return out;
}

export function decodeDXTBytes(bytes, width, height, fourCC) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rgba = new Uint8Array(width * height * 4);
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  let off = 0;

  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (off + 8 > bytes.byteLength) break;
      let alphas = null;
      if (fourCC === 'DXT3') {
        alphas = new Uint8Array(16);
        for (let i = 0; i < 8; i++) {
          const byte = bytes[off + i];
          alphas[i * 2] = (byte & 0x0f) * 17;
          alphas[i * 2 + 1] = ((byte >> 4) & 0x0f) * 17;
        }
        off += 8;
      } else if (fourCC === 'DXT5') {
        const a0 = bytes[off];
        const a1 = bytes[off + 1];
        const ap = [a0, a1, 0, 0, 0, 0, 0, 0];
        if (a0 > a1) {
          for (let k = 1; k <= 6; k++) ap[k + 1] = Math.round(((7 - k) * a0 + k * a1) / 7);
        } else {
          for (let k = 1; k <= 4; k++) ap[k + 1] = Math.round(((5 - k) * a0 + k * a1) / 5);
          ap[6] = 0;
          ap[7] = 255;
        }
        let lo = bytes[off + 2] | (bytes[off + 3] << 8) | (bytes[off + 4] << 16);
        let hi = bytes[off + 5] | (bytes[off + 6] << 8) | (bytes[off + 7] << 16);
        alphas = new Uint8Array(16);
        for (let i = 0; i < 8; i++) alphas[i] = ap[(lo >>> (i * 3)) & 7];
        for (let i = 0; i < 8; i++) alphas[i + 8] = ap[(hi >>> (i * 3)) & 7];
        off += 8;
      }

      if (off + 8 > bytes.byteLength) break;
      const colors = decodeDXTColorBlock(bytes, dv, off, fourCC === 'DXT1');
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
  return rgba;
}

function makeDataTexture(rgba, width, height) {
  const tex = new THREE.DataTexture(rgba, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = false;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function decodeDdsBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  if (bytes.length < 128 || dv.getUint32(0, true) !== 0x20534444) {
    throw new Error('Invalid DDS magic');
  }
  const height = dv.getUint32(12, true);
  const width = dv.getUint32(16, true);
  const pfFlags = dv.getUint32(80, true);
  const fourCC = String.fromCharCode(bytes[84], bytes[85], bytes[86], bytes[87]);
  const rgbBits = dv.getUint32(88, true);

  let rgba;
  if ((pfFlags & 0x4) !== 0) {
    rgba = decodeDXTBytes(bytes.subarray(128), width, height, fourCC);
  } else {
    rgba = new Uint8Array(width * height * 4);
    const bpp = Math.max(1, rgbBits / 8);
    let off = 128;
    for (let i = 0; i < width * height && off + bpp <= bytes.length; i++) {
      rgba[i * 4] = bytes[off + 2] ?? 0;
      rgba[i * 4 + 1] = bytes[off + 1] ?? 0;
      rgba[i * 4 + 2] = bytes[off] ?? 0;
      rgba[i * 4 + 3] = bpp >= 4 ? (bytes[off + 3] ?? 255) : 255;
      off += bpp;
    }
  }
  return makeDataTexture(rgba, width, height);
}

export function decodeNiPixelData(pd) {
  if (!pd || !pd.mips?.length || !pd.raw) return null;
  const { w, h } = pd.mips[0];
  if (pd.pixelFormat === 4 || pd.pixelFormat === 5 || pd.pixelFormat === 6) {
    const fourCC = pd.pixelFormat === 4 ? 'DXT1' : pd.pixelFormat === 5 ? 'DXT3' : 'DXT5';
    return makeDataTexture(decodeDXTBytes(pd.raw, w, h, fourCC), w, h);
  }
  if (pd.pixelFormat === 1 && pd.raw.length >= w * h * 4) {
    return makeDataTexture(new Uint8Array(pd.raw.subarray(0, w * h * 4)), w, h);
  }
  if (pd.pixelFormat === 0 && pd.raw.length >= w * h * 3) {
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = pd.raw[i * 3];
      rgba[i * 4 + 1] = pd.raw[i * 3 + 1];
      rgba[i * 4 + 2] = pd.raw[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
    return makeDataTexture(rgba, w, h);
  }
  return null;
}

const texCache = new Map();
const mod2xCache = new Map();

/**
 * Exact DirectX 9 D3DTOP_MODULATE2X hair detail color blend (Fiesta.bin FxSkinningHairDetailMap):
 *   out_sRGB = clamp(base_sRGB * detail_sRGB * 2.0, 0, 255)
 * Uses sRGB byte math directly (identical to D3D9 fixed-function / HLSL Texture2D * DetailTex * 2).
 */
export function createModulate2xTexture(srcTex, hexColor) {
  if (!srcTex || !hexColor || !srcTex.image?.data) return srcTex;
  const clean = hexColor.replace(/^#/, '');
  if (clean.length !== 6) return srcTex;
  const key = `${srcTex.uuid}:${clean}`;
  if (mod2xCache.has(key)) return mod2xCache.get(key);

  const dr = (parseInt(clean.slice(0, 2), 16) / 255) * 2.0;
  const dg = (parseInt(clean.slice(2, 4), 16) / 255) * 2.0;
  const db = (parseInt(clean.slice(4, 6), 16) / 255) * 2.0;

  const { data: src, width, height } = srcTex.image;
  const dst = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i += 4) {
    dst[i] = Math.min(255, Math.round(src[i] * dr));
    dst[i + 1] = Math.min(255, Math.round(src[i + 1] * dg));
    dst[i + 2] = Math.min(255, Math.round(src[i + 2] * db));
    dst[i + 3] = src[i + 3];
  }

  const out = makeDataTexture(dst, width, height);
  mod2xCache.set(key, out);
  return out;
}

export function decodeBmpRgba(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    throw new Error('Invalid BMP magic');
  }
  const pixelOffset = dv.getUint32(10, true);
  const dibHeaderSize = dv.getUint32(14, true);
  const width = dv.getInt32(18, true);
  const rawHeight = dv.getInt32(22, true);
  const height = Math.abs(rawHeight);
  const topDown = rawHeight < 0;
  const bpp = dv.getUint16(28, true);

  const rgba = new Uint8Array(width * height * 4);
  if (bpp === 24 || bpp === 32) {
    const bytesPerPx = bpp >> 3;
    const stride = Math.ceil((width * bytesPerPx) / 4) * 4;
    for (let fileRow = 0; fileRow < height; fileRow++) {
      // Keep bottom-up fileRow 0 at y=0 so Fiesta terrain vertex (ix, iy) maps 1:1 to texel (ix, iy)
      const dstY = topDown ? (height - 1 - fileRow) : fileRow;
      const srcRowOff = pixelOffset + fileRow * stride;
      for (let x = 0; x < width; x++) {
        const s = srcRowOff + x * bytesPerPx;
        const d = (dstY * width + x) * 4;
        rgba[d] = bytes[s + 2] ?? 0;
        rgba[d + 1] = bytes[s + 1] ?? 0;
        rgba[d + 2] = bytes[s] ?? 0;
        rgba[d + 3] = bytesPerPx === 4 ? (bytes[s + 3] ?? 255) : 255;
      }
    }
  } else if (bpp === 8) {
    const palOff = 14 + dibHeaderSize;
    const stride = Math.ceil(width / 4) * 4;
    for (let fileRow = 0; fileRow < height; fileRow++) {
      const dstY = topDown ? (height - 1 - fileRow) : fileRow;
      const srcRowOff = pixelOffset + fileRow * stride;
      for (let x = 0; x < width; x++) {
        const idx = bytes[srcRowOff + x] ?? 0;
        const p = palOff + idx * 4;
        const d = (dstY * width + x) * 4;
        rgba[d] = bytes[p + 2] ?? idx;
        rgba[d + 1] = bytes[p + 1] ?? idx;
        rgba[d + 2] = bytes[p] ?? idx;
        rgba[d + 3] = 255;
      }
    }
  } else {
    throw new Error(`Unsupported BMP bpp: ${bpp}`);
  }

  return { rgba, width, height };
}

export function decodeBmpBuffer(arrayBuffer) {
  const { rgba, width, height } = decodeBmpRgba(arrayBuffer);
  return makeDataTexture(rgba, width, height);
}

export function loadDdsTexture(url) {
  if (!url) return Promise.resolve(null);
  if (texCache.has(url)) return texCache.get(url);
  const p = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`Tex HTTP ${res.status}: ${url}`);
      return res.arrayBuffer();
    })
    .then((buf) => {
      const u8 = new Uint8Array(buf);
      if (u8.length >= 2 && u8[0] === 0x42 && u8[1] === 0x4d) {
        return decodeBmpBuffer(buf);
      }
      return decodeDdsBuffer(buf);
    })
    .catch((err) => {
      console.warn('[DdsDecoder]', err.message);
      texCache.delete(url);
      return null;
    });
  texCache.set(url, p);
  return p;
}
