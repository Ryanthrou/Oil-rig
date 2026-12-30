import * as THREE from 'three';

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number, seed: number) {
  let h = x * 374761393 + y * 668265263 + seed * 1442695040;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number) {
  return t * t * (3 - 2 * t);
}

export function valueNoise(x: number, y: number, seed = 1) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return (a * (1 - xf) + b * xf) * (1 - yf) + (c * (1 - xf) + d * xf) * yf;
}

export function fbm(x: number, y: number, octaves = 5, seed = 1) {
  let v = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    v += valueNoise(x * f, y * f, seed + i * 17) * amp;
    f *= 2.02;
    amp *= 0.5;
  }
  return v;
}

function canvas2d(size: number, height?: number) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = height ?? size;
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx };
}

function toTexture(canvas: HTMLCanvasElement, srgb = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Worn yellow/black hazard paint, used for deck edges and machine guards. */
export function hazardTexture() {
  const { canvas, ctx } = canvas2d(512);
  const r = rng(7);
  ctx.fillStyle = '#c9a227';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#191919';
  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate(-Math.PI / 4);
  for (let i = -512; i < 512; i += 96) ctx.fillRect(i, -512, 48, 1024);
  ctx.restore();
  const img = ctx.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const px = (i / 4) % 512;
    const py = Math.floor(i / 4 / 512);
    const n = fbm(px / 26, py / 26, 4, 11);
    const wear = n > 0.62 ? 1 : 0;
    if (wear) {
      const g = 60 + r() * 40;
      img.data[i] = g;
      img.data[i + 1] = g * 0.95;
      img.data[i + 2] = g * 0.9;
    } else {
      const f = 0.82 + n * 0.4;
      img.data[i] *= f;
      img.data[i + 1] *= f;
      img.data[i + 2] *= f;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas);
}

/** Stencilled deck paint / signage, transparent background. */
export function stencilTexture(text: string, opts: { size?: number; color?: string; font?: string; wide?: boolean } = {}) {
  const size = opts.size ?? 512;
  const W = size;
  const H = opts.wide ? Math.round(size * 0.28) : size;
  const { canvas, ctx } = canvas2d(W, H);
  const r = rng(text.length * 31 + 5);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = opts.color ?? 'rgba(226,220,203,0.82)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fs = opts.wide ? H * 0.52 : size * 0.24;
  ctx.font = `600 ${fs}px ${opts.font ?? "'Barlow Condensed', sans-serif"}`;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const y = H / 2 + (i - (lines.length - 1) / 2) * fs * 0.94;
    ctx.save();
    ctx.translate(W / 2, y);
    ctx.scale(1, 1.08);
    ctx.fillText(line, 0, 0);
    ctx.restore();
  });
  const img = ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < 8) continue;
    const px = (i / 4) % W;
    const py = Math.floor(i / 4 / W);
    const wear = fbm(px / 18, py / 18, 4, 3);
    if (wear > 0.6) img.data[i + 3] *= 0.15;
    else img.data[i + 3] *= 0.55 + wear * 0.9;
  }
  ctx.putImageData(img, 0, 0);
  const tex = toTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Blood splatter decal with alpha. */
export function bloodTexture(seed = 3) {
  const { canvas, ctx } = canvas2d(512);
  const r = rng(seed);
  ctx.clearRect(0, 0, 512, 512);
  const splat = (x: number, y: number, radius: number, alpha: number) => {
    const g = ctx.createRadialGradient(x, y, radius * 0.1, x, y, radius);
    g.addColorStop(0, `rgba(72,6,5,${alpha})`);
    g.addColorStop(0.62, `rgba(52,4,4,${alpha * 0.86})`);
    g.addColorStop(1, 'rgba(34,2,2,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  splat(256, 256, 120, 0.95);
  for (let i = 0; i < 46; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.pow(r(), 0.6) * 220;
    splat(256 + Math.cos(a) * d, 256 + Math.sin(a) * d, 6 + r() * 34, 0.5 + r() * 0.5);
  }
  for (let i = 0; i < 9; i++) {
    const x = 256 + (r() - 0.5) * 240;
    const w = 3 + r() * 7;
    const h = 40 + r() * 130;
    const g = ctx.createLinearGradient(x, 256, x, 256 + h);
    g.addColorStop(0, 'rgba(64,5,4,0.9)');
    g.addColorStop(1, 'rgba(40,3,3,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 256, w, h);
  }
  const tex = toTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Tiling grunge used for wear masks and roughness break-up. */
export function grungeTexture() {
  const { canvas, ctx } = canvas2d(256);
  const img = ctx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const n = fbm(x / 22, y / 22, 5, 21) * 0.7 + fbm(x / 5, y / 5, 3, 41) * 0.3;
      const v = Math.max(0, Math.min(255, (0.55 + n * 0.6) * 255));
      const i = (y * 256 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas, false);
}

/** Alpha map for storm-torn canvas. */
export function tornAlphaTexture(seed = 5) {
  const { canvas, ctx } = canvas2d(256);
  const r = rng(seed);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 256, 256);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 26; i++) {
    const x = r() * 256;
    const y = r() * 256;
    ctx.beginPath();
    const steps = 9;
    ctx.moveTo(x, y);
    for (let s = 0; s < steps; s++) {
      ctx.lineTo(x + (r() - 0.5) * 60, y + (r() - 0.5) * 60);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(0,0,0,${0.5 + r() * 0.5})`;
    ctx.fill();
  }
  for (let i = 0; i < 7; i++) {
    ctx.beginPath();
    ctx.ellipse(r() * 256, r() * 256, 8 + r() * 22, 5 + r() * 18, r() * 3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.9)';
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  const tex = toTexture(canvas, false);
  return tex;
}

/** Soft round smoke/flare sprite. */
export function puffTexture(seed = 9, hard = 0) {
  const { canvas, ctx } = canvas2d(128);
  const img = ctx.createImageData(128, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const dx = (x - 64) / 64;
      const dy = (y - 64) / 64;
      const d = Math.sqrt(dx * dx + dy * dy);
      let a = Math.max(0, 1 - d);
      a = Math.pow(a, 1.6 + hard * 2.4);
      const n = fbm(x / 16, y / 16, 4, seed);
      a *= 0.55 + n * 0.8;
      const i = (y * 128 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.min(255, a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas, false);
}

/** Animated-looking foam/sea streak mask. */
export function foamTexture() {
  const { canvas, ctx } = canvas2d(512);
  const img = ctx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const n =
        fbm(x / 30, y / 12, 5, 71) * 0.6 + fbm(x / 7, y / 4, 4, 91) * 0.4;
      const v = Math.pow(Math.max(0, n - 0.42) / 0.58, 1.6);
      const i = (y * 512 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.min(255, v * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas, false);
}

/** 3D fbm volume used by the volumetric smoke march. */
export function volumeNoise3D(size = 64) {
  const data = new Uint8Array(size * size * size * 4);
  const octave = (x: number, y: number, z: number, seed: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const xf = smooth(x - xi);
    const yf = smooth(y - yi);
    const zf = smooth(z - zi);
    const h = (a: number, b: number, c: number) => hash2(a + c * 57, b + c * 131, seed);
    const c000 = h(xi, yi, zi);
    const c100 = h(xi + 1, yi, zi);
    const c010 = h(xi, yi + 1, zi);
    const c110 = h(xi + 1, yi + 1, zi);
    const c001 = h(xi, yi, zi + 1);
    const c101 = h(xi + 1, yi, zi + 1);
    const c011 = h(xi, yi + 1, zi + 1);
    const c111 = h(xi + 1, yi + 1, zi + 1);
    const x00 = c000 + (c100 - c000) * xf;
    const x10 = c010 + (c110 - c010) * xf;
    const x01 = c001 + (c101 - c001) * xf;
    const x11 = c011 + (c111 - c011) * xf;
    const y0 = x00 + (x10 - x00) * yf;
    const y1 = x01 + (x11 - x01) * yf;
    return y0 + (y1 - y0) * zf;
  };
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * 4;
        const v = (y / size) * 4;
        const w = (z / size) * 4;
        let f = 0;
        let amp = 0.5;
        let freq = 1;
        for (let o = 0; o < 4; o++) {
          f += octave(u * freq, v * freq, w * freq, 13 + o * 7) * amp;
          amp *= 0.5;
          freq *= 2;
        }
        let t = 0;
        amp = 0.5;
        freq = 1;
        for (let o = 0; o < 3; o++) {
          t += Math.abs(octave(u * freq + 9, v * freq + 3, w * freq + 5, 51 + o * 5) - 0.5) * 2 * amp;
          amp *= 0.55;
          freq *= 2.1;
        }
        const i = (z * size * size + y * size + x) * 4;
        data[i] = Math.min(255, f * 255);
        data[i + 1] = Math.min(255, t * 255);
        data[i + 2] = Math.min(255, (f * t * 1.6) * 255);
        data[i + 3] = 255;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/** Equirectangular storm clouds: R macro, G mid, B detail. Continuous across the seam. */
export function stormSkyTexture() {
  const W = 1024;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const theta = (y / H) * Math.PI;
    const sy = Math.cos(theta);
    const sr = Math.sin(theta);
    for (let x = 0; x < W; x++) {
      const phi = (x / W) * Math.PI * 2;
      const dx = Math.cos(phi) * sr;
      const dz = Math.sin(phi) * sr;
      const macro = fbm(dx * 1.9 + 4.0, dz * 1.9 + sy * 2.4 + 2.0, 5, 3);
      const mid = fbm(dx * 4.6 + 9.0, dz * 4.6 + sy * 5.0 + 7.0, 5, 17);
      const detail = fbm(dx * 11.0 + 21.0, dz * 11.0 + sy * 12.0, 4, 29);
      const i = (y * W + x) * 4;
      const norm = (v: number) => Math.max(0, Math.min(1, (v - 0.18) / 0.62)) * 255;
      img.data[i] = norm(macro);
      img.data[i + 1] = norm(mid);
      img.data[i + 2] = norm(detail);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}
