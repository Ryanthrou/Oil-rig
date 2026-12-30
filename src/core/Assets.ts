import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface TextureSet {
  map: THREE.Texture;
  normal: THREE.Texture;
  arm: THREE.Texture;
  disp: THREE.Texture;
}

interface Manifest {
  [key: string]: { maps?: Record<string, string>; sky?: string };
}

const BASE = new URL(import.meta.env.BASE_URL + 'assets/', window.location.href);

function resolve(rel: string) {
  return new URL(rel, BASE).href;
}

async function loadImage(url: string, size: number): Promise<HTMLImageElement | ImageBitmap> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  if (img.naturalWidth <= size) return img;
  try {
    return await createImageBitmap(img, {
      resizeWidth: size,
      resizeHeight: size,
      resizeQuality: 'high',
    });
  } catch {
    return img;
  }
}

export class Assets {
  private manifest: Manifest = {};
  private sets = new Map<string, TextureSet>();
  private pending: Promise<void>[] = [];
  private loaded = 0;
  private total = 0;
  private onProgress?: (t: number, label: string) => void;
  env: THREE.Texture | null = null;
  envPMREM: THREE.Texture | null = null;
  maxAnisotropy = 4;
  textureSize = 1024;

  async load(
    renderer: THREE.WebGLRenderer,
    textureSize: number,
    onProgress: (t: number, label: string) => void,
  ) {
    this.onProgress = onProgress;
    this.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.textureSize = textureSize;
    const res = await fetch(resolve('manifest.json'));
    this.manifest = (await res.json()) as Manifest;
    this.total = Object.keys(this.manifest).filter((k) => this.manifest[k].maps).length + 1;

    for (const [id, entry] of Object.entries(this.manifest)) {
      if (!entry.maps) continue;
      this.pending.push(this.loadSet(id, entry.maps));
    }
    this.pending.push(this.loadEnv(renderer));

    await Promise.all(this.pending);
    onProgress(1, 'Ready');
  }

  private async loadSet(id: string, maps: Record<string, string>) {
    const make = async (key: string, srgb: boolean) => {
      const url = maps[key];
      if (!url) return null;
      const image = await loadImage(resolve(url), this.textureSize);
      const tex = new THREE.Texture(image as HTMLImageElement);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.anisotropy = this.maxAnisotropy;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    };
    const [map, normal, arm, disp] = await Promise.all([
      make('diff', true),
      make('nor', false),
      make('arm', false),
      make('disp', false),
    ]);
    if (!map || !normal || !arm || !disp) throw new Error(`incomplete texture set ${id}`);
    this.sets.set(id, { map, normal, arm, disp });
    this.loaded++;
    this.onProgress?.(this.loaded / this.total, id.replace(/_/g, ' '));
  }

  private async loadEnv(renderer: THREE.WebGLRenderer) {
    const sky = this.manifest.hdri?.sky;
    if (!sky) return;
    const hdr = await new RGBELoader().loadAsync(resolve(sky));
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    hdr.colorSpace = THREE.LinearSRGBColorSpace;
    this.env = hdr;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const target = pmrem.fromEquirectangular(hdr);
    this.envPMREM = target.texture;
    pmrem.dispose();
    this.loaded++;
    this.onProgress?.(this.loaded / this.total, 'Lighting rig');
  }

  get(id: string): TextureSet {
    const set = this.sets.get(id);
    if (!set) throw new Error(`missing texture set ${id}`);
    return set;
  }

  /** Cloned maps with independent tiling (GPU source is shared). */
  tiled(id: string, repeat: number, repeatY = repeat): TextureSet {
    const set = this.get(id);
    const clone = (t: THREE.Texture) => {
      const c = t.clone();
      c.wrapS = c.wrapT = THREE.RepeatWrapping;
      c.repeat.set(repeat, repeatY);
      c.anisotropy = this.maxAnisotropy;
      c.needsUpdate = true;
      return c;
    };
    return {
      map: clone(set.map),
      normal: clone(set.normal),
      arm: clone(set.arm),
      disp: clone(set.disp),
    };
  }
}
