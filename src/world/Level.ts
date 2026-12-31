import * as THREE from 'three';
import type { Assets } from '../core/Assets';
import { createFlakeMaterial, createPomMaterial, createTranslucentMaterial } from '../core/Materials';
import { bloodTexture, hazardTexture, stencilTexture, tornAlphaTexture, grungeTexture, puffTexture } from '../core/Textures';

export interface NavNode {
  id: number;
  pos: THREE.Vector3;
  links: number[];
}

export class NavGraph {
  nodes: NavNode[] = [];

  add(pos: THREE.Vector3) {
    const node: NavNode = { id: this.nodes.length, pos: pos.clone(), links: [] };
    this.nodes.push(node);
    return node;
  }

  link(a: number, b: number) {
    if (!this.nodes[a].links.includes(b)) this.nodes[a].links.push(b);
    if (!this.nodes[b].links.includes(a)) this.nodes[b].links.push(a);
  }

  nearest(pos: THREE.Vector3, maxDist = 6) {
    let best = -1;
    let bestD = maxDist * maxDist;
    for (const n of this.nodes) {
      const d = n.pos.distanceToSquared(pos);
      if (d < bestD) {
        bestD = d;
        best = n.id;
      }
    }
    return best;
  }

  path(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const start = this.nearest(from, 14);
    const goal = this.nearest(to, 14);
    if (start < 0 || goal < 0) return [to.clone()];
    if (start === goal) return [this.nodes[goal].pos.clone()];
    const open = [start];
    const came = new Map<number, number>();
    const g = new Map<number, number>([[start, 0]]);
    const closed = new Set<number>();
    while (open.length) {
      let bi = 0;
      let bestF = Infinity;
      for (let i = 0; i < open.length; i++) {
        const n = this.nodes[open[i]];
        const f = (g.get(n.id) ?? 0) + n.pos.distanceTo(this.nodes[goal].pos);
        if (f < bestF) {
          bestF = f;
          bi = i;
        }
      }
      const cur = open.splice(bi, 1)[0];
      if (cur === goal) {
        const out: THREE.Vector3[] = [];
        let c = goal;
        while (c !== start) {
          out.push(this.nodes[c].pos.clone());
          const p = came.get(c);
          if (p === undefined) break;
          c = p;
        }
        out.reverse();
        return out;
      }
      closed.add(cur);
      for (const nb of this.nodes[cur].links) {
        if (closed.has(nb)) continue;
        const cost = (g.get(cur) ?? 0) + this.nodes[cur].pos.distanceTo(this.nodes[nb].pos);
        if (cost < (g.get(nb) ?? Infinity)) {
          g.set(nb, cost);
          came.set(nb, cur);
          if (!open.includes(nb)) open.push(nb);
        }
      }
    }
    return [to.clone()];
  }
}

export interface Interactable {
  id: string;
  position: THREE.Vector3;
  radius: number;
  prompt: string;
  hold: number;
  enabled: boolean;
  onComplete: () => void;
  onProgress?: (t: number) => void;
}

export interface LevelHooks {
  onValveDone?: () => void;
}

const MAT_METAL = () =>
  new THREE.MeshStandardMaterial({ color: 0x2b3037, roughness: 0.48, metalness: 0.85, envMapIntensity: 0.7 });

export class Level {
  group = new THREE.Group();
  solids: THREE.Box3[] = [];
  interactables: Interactable[] = [];
  nav = new NavGraph();
  materials: THREE.Material[] = [];
  fires: { light: THREE.PointLight; pos: THREE.Vector3; strength: number; sprite?: THREE.Sprite }[] = [];
  zombieSpawns: { pos: THREE.Vector3; elite?: boolean }[] = [];
  deckSurfaces: THREE.Object3D[] = [];
  seaLevel = -14;
  valvePos = new THREE.Vector3(0, 6, -6);
  davitPos = new THREE.Vector3(-16, -5.2, 14.4);
  labDoorPos = new THREE.Vector3(-8.6, 0, -6);
  spawn = new THREE.Vector3(0, 6.2, -2.5);
  boatDeckPos = new THREE.Vector3(-14, -6, 12);
  renderSize = new THREE.Vector2(1280, 720);
  private assets: Assets;
  private grime: THREE.Texture;
  private hazard: THREE.Texture;
  private blood: THREE.Texture;
  private tarpAlpha: THREE.Texture;
  matDeck: THREE.Material;
  private matGrate: THREE.Material;
  private matWall: THREE.Material;
  private matContainer: THREE.Material;
  private matBoat: THREE.Material;
  private matTarp: THREE.Material;
  private matRust: THREE.Material;
  private matMetal = MAT_METAL();
  private matPaint: THREE.Material;
  private matSteel: THREE.Material;
  private portholeLights: THREE.Mesh[] = [];
  private flickerLights: { light: THREE.Light; base: number; seed: number }[] = [];
  private puff: THREE.Texture;
  private time = 0;

  constructor(assets: Assets, ripple: THREE.Texture, reflection: THREE.Texture | null) {
    this.assets = assets;
    this.grime = grungeTexture();
    this.hazard = hazardTexture();
    this.blood = bloodTexture();
    this.tarpAlpha = tornAlphaTexture();
    this.puff = puffTexture(9, 0.2);

    const plate = assets.tiled('metal_plate', 1);
    this.matDeck = createPomMaterial({
      albedo: plate.map,
      normal: plate.normal,
      arm: plate.arm,
      disp: plate.disp,
      grime: this.grime,
      ripple,
      color: 0x9aa0a2,
      roughness: 0.66,
      metalness: 0.42,
      pomScale: 0.035,
      pomSteps: 18,
      uvScale: [22, 22],
      wet: 0.9,
      rippleStrength: 0.8,
      reflection,
      reflStrength: 0.42,
      envMapIntensity: 0.85,
    });

    const grate = assets.tiled('metal_grate_rusty', 1);
    this.matGrate = createPomMaterial({
      albedo: grate.map,
      normal: grate.normal,
      arm: grate.arm,
      disp: grate.disp,
      grime: this.grime,
      ripple,
      color: 0x8d8f8a,
      roughness: 0.72,
      metalness: 0.55,
      pomScale: 0.055,
      pomSteps: 22,
      uvScale: [7, 7],
      wet: 0.8,
      rippleStrength: 1.0,
      envMapIntensity: 0.8,
    });

    const wall = assets.tiled('blue_metal_plate', 1);
    this.matWall = createPomMaterial({
      albedo: wall.map,
      normal: wall.normal,
      arm: wall.arm,
      disp: wall.disp,
      grime: this.grime,
      ripple,
      color: 0x3f4a50,
      roughness: 0.72,
      metalness: 0.35,
      pomScale: 0.02,
      pomSteps: 12,
      uvScale: [3, 2],
      wet: 0.55,
      rippleStrength: 0.35,
      envMapIntensity: 0.6,
    });

    const cont = assets.tiled('container_side', 1);
    this.matContainer = createFlakeMaterial({
      albedo: cont.map,
      arm: cont.arm,
      wear: this.grime,
      color: 0x7a3b28,
      flakeColor: 0x9a9a92,
      roughness: 0.55,
      metalness: 0.3,
      clearcoat: 0.4,
      wearAmount: 0.55,
      uvScale: [2, 1],
    });

    const boat = assets.tiled('blue_metal_plate', 1);
    this.matBoat = createFlakeMaterial({
      albedo: boat.map,
      arm: boat.arm,
      wear: this.grime,
      color: 0xc9531a,
      flakeColor: 0xffc08a,
      roughness: 0.4,
      metalness: 0.18,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      wearAmount: 0.3,
      uvScale: [2, 2],
    });

    const tarp = assets.tiled('hessian_230', 1);
    this.matTarp = createTranslucentMaterial({
      albedo: tarp.map,
      arm: tarp.arm,
      alphaMap: this.tarpAlpha,
      color: 0x8f7f63,
      transmissionColor: 0xffb070,
      thickness: 0.9,
      uvScale: [3, 3],
    });

    const rust = assets.tiled('rusty_metal_02', 1);
    this.matRust = createPomMaterial({
      albedo: rust.map,
      normal: rust.normal,
      arm: rust.arm,
      disp: rust.disp,
      grime: this.grime,
      ripple,
      color: 0x9c8b7d,
      roughness: 0.8,
      metalness: 0.6,
      pomScale: 0.04,
      pomSteps: 10,
      uvScale: [4, 4],
      wet: 0.7,
      rippleStrength: 0.4,
      envMapIntensity: 0.7,
    });

    this.matPaint = new THREE.MeshStandardMaterial({
      color: 0x4a4f42,
      roughness: 0.82,
      metalness: 0.2,
      map: this.grime,
      envMapIntensity: 0.35,
    });

    this.matSteel = new THREE.MeshStandardMaterial({
      color: 0x767c82,
      roughness: 0.58,
      metalness: 0.9,
      envMapIntensity: 1.1,
    });
    this.materials.push(this.matDeck, this.matGrate, this.matWall, this.matContainer, this.matBoat, this.matTarp, this.matRust, this.matMetal, this.matPaint, this.matSteel);
    this.matDeck.userData.reflEnabled = true;
    this.build();
  }

  private solid(x: number, y: number, z: number, w: number, h: number, d: number) {
    const b = new THREE.Box3(
      new THREE.Vector3(x - w / 2, y, z - d / 2),
      new THREE.Vector3(x + w / 2, y + h, z + d / 2),
    );
    this.solids.push(b);
    return b;
  }

  private box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    collide = true,
  ) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    this.group.add(m);
    if (collide) this.solid(x, y, z, w, h, d);
    return m;
  }

  private cylinder(x: number, y: number, z: number, r: number, h: number, mat: THREE.Material, axis: 'y' | 'x' | 'z' = 'y') {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 14, 1), mat);
    m.position.set(x, y, z);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true;
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private rail(x1: number, z1: number, x2: number, z2: number, y: number, collide = true) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const posts = Math.max(2, Math.round(len / 2));
    for (let i = 0; i <= posts; i++) {
      const t = i / posts;
      const px = x1 + dx * t;
      const pz = z1 + dz * t;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.05, 8), this.matMetal);
      post.position.set(px, y + 0.52, pz);
      post.castShadow = true;
      this.group.add(post);
    }
    for (const h of [0.55, 1.0]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 8), this.matMetal);
      bar.rotation.z = Math.PI / 2;
      bar.rotation.y = -angle + Math.PI / 2;
      bar.position.set((x1 + x2) / 2, y + h, (z1 + z2) / 2);
      bar.castShadow = true;
      this.group.add(bar);
    }
    if (collide) {
      const pad = 0.12;
      this.solid((x1 + x2) / 2, y, (z1 + z2) / 2, Math.abs(dx) + pad * 2 || pad * 2, 1.15, Math.abs(dz) + pad * 2 || pad * 2);
    }
  }

  private stairs(x: number, z: number, yBottom: number, yTop: number, dir: 1 | -1, width = 1.6) {
    const steps = Math.round((yTop - yBottom) / 0.26);
    const run = 0.3;
    for (let i = 0; i < steps; i++) {
      const y = yBottom + i * 0.26;
      const zz = z + dir * i * run;
      this.box(x, y, zz, width, 0.26, run + 0.02, this.matGrate, false);
      this.solid(x, y, zz, width, 0.26, run + 0.02);
    }
    return z + dir * steps * run;
  }

  private sign(text: string, x: number, y: number, z: number, rotY = 0, scale = 2.4, color = 'rgba(226,220,203,0.72)') {
    const tex = stencilTexture(text, { color, wide: true });
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      transparent: true,
      roughness: 0.9,
      metalness: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(scale, scale * 0.28), mat);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private hazardStrip(x: number, y: number, z: number, w: number, d: number) {
    const mat = new THREE.MeshStandardMaterial({ map: this.hazard, roughness: 0.85, metalness: 0.1 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y + 0.012, z);
    m.receiveShadow = true;
    this.group.add(m);
  }

  private bloodDecal(x: number, y: number, z: number, size = 2.2, rot = 0) {
    const mat = new THREE.MeshStandardMaterial({
      map: this.blood,
      transparent: true,
      roughness: 0.55,
      metalness: 0.05,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = rot;
    m.position.set(x, y + 0.02, z);
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private floodlight(x: number, y: number, z: number, yaw: number, intensity = 26) {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 6.4, 10), this.matMetal);
    mast.position.set(x, y + 3.2, z);
    mast.castShadow = true;
    this.group.add(mast);
    const head = new THREE.Group();
    head.position.set(x, y + 6.4, z);
    head.rotation.y = yaw;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.42, 0.36), this.matMetal);
    housing.castShadow = true;
    head.add(housing);
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d0,
      emissive: 0xffd89a,
      emissiveIntensity: 6,
      roughness: 0.2,
    });
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.32), lensMat);
    lens.position.z = 0.19;
    head.add(lens);
    this.group.add(head);

    const spot = new THREE.SpotLight(0xffd9a0, intensity, 46, Math.PI * 0.19, 0.55, 1.6);
    spot.position.set(x, y + 6.3, z);
    const target = new THREE.Object3D();
    target.position.set(x + Math.sin(yaw) * 12, y - 2, z + Math.cos(yaw) * 12);
    this.group.add(target);
    spot.target = target;
    this.group.add(spot);
    this.flickerLights.push({ light: spot, base: intensity, seed: Math.random() * 100 });

    // beams are handled by the volumetric pass
    return spot;
  }

  private fire(x: number, y: number, z: number, scale = 1) {
    const barrelMat = new THREE.MeshStandardMaterial({
      color: 0x4a2a1c,
      roughness: 0.85,
      metalness: 0.5,
      map: this.grime,
    });
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.95, 14), barrelMat);
    barrel.position.set(x, y + 0.48, z);
    barrel.castShadow = true;
    barrel.receiveShadow = true;
    this.group.add(barrel);
    this.solid(x, y, z, 0.9, 0.95, 0.9);

    const light = new THREE.PointLight(0xff7a2e, 22 * scale, 20, 2);
    light.position.set(x, y + 1.4, z);
    this.group.add(light);

    const mat = new THREE.SpriteMaterial({
      map: this.puff,
      color: 0xffa050,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.85,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y + 1.3, z);
    sprite.scale.set(1.6 * scale, 2.4 * scale, 1);
    this.group.add(sprite);

    this.fires.push({ light, pos: new THREE.Vector3(x, y + 1.1, z), strength: 22 * scale, sprite });
    this.flickerLights.push({ light, base: 22 * scale, seed: Math.random() * 100 });
  }

  private container(x: number, y: number, z: number, rotY = 0, color = 0x7a3b28) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    const mat = this.matContainer;
    const body = new THREE.Mesh(new THREE.BoxGeometry(6, 2.6, 2.44), mat);
    body.position.y = 1.3;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    const ribMat = this.matMetal;
    for (let i = -2.6; i <= 2.6; i += 0.62) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.5, 2.5), ribMat);
      rib.position.set(i, 1.3, 0);
      rib.castShadow = true;
      g.add(rib);
    }
    const doorLine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.3, 2.3), ribMat);
    doorLine.position.set(3.01, 1.3, 0);
    g.add(doorLine);
    this.group.add(g);
    const half = rotY % Math.PI === 0 ? [3.1, 1.3] : [1.3, 3.1];
    this.solid(x, y, z, half[0] * 2, 2.6, half[1] * 2);
    void color;
    return g;
  }

  private pipeRun(x: number, y: number, z: number, length: number, r: number, axis: 'x' | 'z' = 'x') {
    const p = this.cylinder(x, y, z, r, length, this.matRust, axis === 'x' ? 'x' : 'z');
    for (let i = -length / 2 + 1; i < length / 2; i += 3) {
      const collar = new THREE.Mesh(new THREE.TorusGeometry(r * 1.06, 0.05, 6, 16), this.matMetal);
      if (axis === 'x') collar.rotation.y = Math.PI / 2;
      collar.position.set(axis === 'x' ? x + i : x, y, axis === 'x' ? z : z + i);
      collar.castShadow = true;
      this.group.add(collar);
    }
    this.solid(x, y - r, z, axis === 'x' ? length : r * 2, r * 2, axis === 'x' ? r * 2 : length);
    return p;
  }

  private buildHullDetail() {
    const g = this.group;
    const boot = new THREE.MeshStandardMaterial({
      color: 0x3a1a14,
      roughness: 0.86,
      metalness: 0.18,
      map: this.grime,
      envMapIntensity: 0.25,
    });
    this.materials.push(boot);
    const antiFoul = new THREE.Mesh(new THREE.BoxGeometry(44.4, 2.6, 32.4), boot);
    antiFoul.position.set(0, -4.9, 0);
    g.add(antiFoul);
    const band = new THREE.Mesh(new THREE.BoxGeometry(44.45, 0.34, 32.45), this.matPaint);
    band.position.set(0, -3.45, 0);
    g.add(band);

    const winMat = new THREE.MeshStandardMaterial({
      color: 0x140d07,
      emissive: new THREE.Color(0xffa851),
      emissiveIntensity: 1.7,
      roughness: 0.4,
      metalness: 0,
    });
    this.materials.push(winMat);

    const sides = [
      { nx: 0, nz: -1, len: 44, off: 16.15 },
      { nx: 0, nz: 1, len: 44, off: 16.15 },
      { nx: 1, nz: 0, len: 32, off: 22.15 },
      { nx: -1, nz: 0, len: 32, off: 22.15 },
    ];
    for (const side of sides) {
      const count = Math.round(side.len / 4.2);
      const alongZ = side.nz !== 0;
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count - 0.5;
        const along = t * (side.len - 2);
        const px = alongZ ? along : side.nx * side.off;
        const pz = alongZ ? side.nz * side.off : along;
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(alongZ ? 0.22 : 0.3, 4.6, alongZ ? 0.3 : 0.22),
          this.matSteel,
        );
        rib.position.set(px, -2.5, pz);
        rib.castShadow = true;
        g.add(rib);
        if (i % 2 === 0 && i > 0 && i < count - 1) {
          const win = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.58), winMat);
          win.position.set(px + side.nx * 0.06, -1.35, pz + side.nz * 0.06);
          win.rotation.y = Math.atan2(side.nx, side.nz);
          g.add(win);
          this.portholeLights.push(win);
        }
      }
    }
  }

  private build() {
    const g = this.group;

    // ------------------------------------------------ main deck
    this.deckSurfaces.push(this.box(0, -0.5, 0, 44, 0.5, 32, this.matDeck, false));
    this.solid(0, -0.5, 0, 44, 0.5, 32);
    // hull fascia
    this.deckSurfaces.push(this.box(0, -6.2, 0, 44.2, 5.7, 32.2, this.matWall, false));
    this.solid(0, -6.2, 0, 44.2, 5.7, 32.2);
    this.buildHullDetail();

    // perimeter railings (gaps at stair landings)
    this.rail(-21.6, -15.6, 21.6, -15.6, 0);
    this.rail(-21.6, 15.6, -14.4, 15.6, 0);
    this.rail(-11.4, 15.6, 21.6, 15.6, 0);
    this.rail(-21.6, -15.6, -21.6, 15.6, 0);
    this.rail(21.6, -15.6, 21.6, 4.4, 0);
    this.rail(21.6, 7.6, 21.6, 15.6, 0);

    // upper deck
    this.deckSurfaces.push(this.box(2, 5.5, -4, 25, 0.5, 17, this.matGrate, false));
    this.solid(2, 5.5, -4, 25, 0.5, 17);
    this.rail(-10.4, -12.4, 14.4, -12.4, 6);
    this.rail(-10.4, 4.4, -10.4, -12.4, 6);
    this.rail(14.4, 4.4, 14.4, -12.4, 6);
    this.rail(-10.4, 4.4, 9.6, 4.4, 6);

    // support legs
    for (const [lx, lz] of [
      [-9, -11],
      [13, -11],
      [-9, 3],
      [13, 3],
    ]) {
      this.cylinder(lx, 2.8, lz, 0.34, 5.6, this.matWall);
    }

    // stairs: main -> upper
    const stairTop = this.stairs(11.6, 8.2, 0, 6, -1, 1.8);
    this.solid(11.6, 5.2, stairTop - 0.6, 1.8, 0.8, 1.2);

    // stairs: main -> boat deck
    this.stairs(-14.6, 9.4, -6, 0, -1, 1.7);

    // boat deck
    this.deckSurfaces.push(this.box(-15, -6.5, 12, 18, 0.5, 11, this.matGrate, false));
    this.solid(-15, -6.5, 12, 18, 0.5, 11);
    this.rail(-24, 6.6, -24, 17.4, -6);
    this.rail(-24, 17.4, -6, 17.4, -6);
    this.rail(-6, 17.4, -6, 12.4, -6);
    this.rail(-24, 6.6, -18, 6.6, -6);
    this.rail(-12, 6.6, -6, 6.6, -6);

    // ------------------------------------------------- derrick
    const derrick = new THREE.Group();
    derrick.position.set(3, 6, -8.5);
    const legMat = this.matSteel;
    const legs = [
      [-2.2, -2.2],
      [2.2, -2.2],
      [-2.2, 2.2],
      [2.2, 2.2],
    ];
    for (const [lx, lz] of legs) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 13, 0.22), legMat);
      leg.position.set(lx, 6.5, lz);
      leg.castShadow = true;
      derrick.add(leg);
    }
    const faces = [
      [0, 1],
      [1, 3],
      [3, 2],
      [2, 0],
    ];
    const bay = 2.1;
    let level = 0;
    for (let h = 1.1; h < 12.9; h += bay) {
      for (const [a, b] of faces) {
        const p1 = legs[a];
        const p2 = legs[b];
        const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        const ang = -Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
        const mx = (p1[0] + p2[0]) / 2;
        const mz = (p1[1] + p2[1]) / 2;
        if (level % 2 === 0) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.1, 0.1), legMat);
          bar.position.set(mx, h, mz);
          bar.rotation.y = ang;
          bar.castShadow = true;
          derrick.add(bar);
        }
        const diag = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(len, bay), 0.075, 0.075), legMat);
        diag.position.set(mx, h + bay / 2, mz);
        diag.rotation.y = ang;
        diag.rotation.z = Math.atan2(bay, len) * (level % 2 === 0 ? 1 : -1);
        diag.castShadow = true;
        derrick.add(diag);
      }
      level++;
    }
    const crown = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 1.6), this.matMetal);
    crown.position.y = 13.2;
    crown.castShadow = true;
    derrick.add(crown);
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff2a1a, emissiveIntensity: 5 }),
    );
    beacon.position.y = 13.6;
    derrick.add(beacon);
    g.add(derrick);
    this.solid(3, 6, -8.5, 4.6, 13, 4.6);

    // wellhead / valve assembly
    this.box(0, 6, -6, 3.2, 0.5, 3.2, this.matMetal);
    this.cylinder(0, 6.9, -6, 0.55, 1.4, this.matRust);
    const valveWheel = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 8, 20), this.matPaint);
    valveWheel.position.set(0, 7.7, -6);
    valveWheel.rotation.x = Math.PI / 2;
    valveWheel.castShadow = true;
    valveWheel.name = 'valve-wheel';
    g.add(valveWheel);
    this.interactables.push({
      id: 'valve',
      position: new THREE.Vector3(0, 6.2, -4.3),
      radius: 2.6,
      prompt: 'Hold to seat the wellhead valve',
      hold: 2.4,
      enabled: true,
      onComplete: () => {
        const i = this.interactables.findIndex((it) => it.id === 'valve');
        if (i >= 0) this.interactables[i].enabled = false;
        this.onValve?.();
      },
    });

    this.sign('WELLHEAD 4A', 2.6, 7.4, -5.6, 0, 1.8);
    this.hazardStrip(0, 6.01, -4.1, 5, 1.1);

    // tarp awning on upper deck
    const tarp = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 3, 8, 8), this.matTarp);
    tarp.position.set(12.4, 8.5, -1.2);
    tarp.rotation.set(-0.55, 0.35, 0.06);
    tarp.castShadow = true;
    tarp.name = 'tarp';
    g.add(tarp);
    for (const [px, pz] of [
      [10.9, 0.4],
      [14.2, 0.1],
      [10.9, -2.9],
      [14.2, -2.6],
    ]) {
      this.cylinder(px, 7.1, pz, 0.05, 2.3, this.matMetal);
    }

    // upper deck props
    this.box(-6.5, 6, 1.5, 2.2, 1.1, 1.1, this.matRust);
    this.box(-6.5, 7.1, 1.5, 1.6, 0.7, 0.8, this.matMetal);
    this.pipeRun(-8.5, 7.1, -9.5, 9, 0.28, 'z');
    this.pipeRun(6.5, 6.9, -10.8, 10, 0.22, 'x');
    this.floodlight(-7.5, 6, -1.5, 2.3, 30);
    this.fire(12.2, 6, 2.2, 0.7);

    // ------------------------------------------------ main deck props
    this.container(9.5, 0, -8.5, 0, 0x6d3a25);
    this.container(9.5, 2.6, -8.5, 0, 0x3f5b52);
    this.container(9.5, 0, -5.4, 0, 0x5a4a35);
    this.container(-17.5, 0, 2.5, Math.PI / 2, 0x4a3c5a);

    this.pipeRun(0, 1.1, -12.5, 22, 0.3, 'x');
    this.pipeRun(0, 2.1, -12.5, 22, 0.22, 'x');
    this.pipeRun(-12, 1.0, 4, 14, 0.24, 'z');
    this.cylinder(0, 0.9, 12.5, 1.6, 1.8, this.matWall);
    this.solid(0, 0, 12.5, 3.2, 1.8, 3.2);

    this.floodlight(-19.5, 0, 10.5, -0.9, 34);
    this.floodlight(19.5, 0, -13.5, 3.7, 30);
    this.fire(6.5, 0, 5.5, 1);
    this.fire(-5.5, 0, 9.5, 0.8);

    // crane
    const crane = new THREE.Group();
    crane.position.set(-18.5, 0, -12.5);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 8, 12), this.matBoat);
    mast.position.y = 4;
    mast.castShadow = true;
    crane.add(mast);
    const jib = new THREE.Mesh(new THREE.BoxGeometry(11, 0.45, 0.6), this.matBoat);
    jib.position.set(5, 8.1, 0);
    jib.rotation.z = 0.16;
    jib.castShadow = true;
    crane.add(jib);
    const hook = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 5, 6), this.matMetal);
    hook.position.set(9.6, 5.4, 0);
    crane.add(hook);
    g.add(crane);
    this.solid(-18.5, 0, -12.5, 1.4, 8, 1.4);

    // lab module
    this.labModule(-12.5, 0, -6);

    // deck signage
    this.sign('RIG SEVEN', 0, 0.03, 6.2, 0, 3.2, 'rgba(214,206,186,0.45)');
    this.sign('NO SMOKING', 6.4, 1.5, -12.2, 0, 1.6, 'rgba(226,220,203,0.6)');
    this.bloodDecal(-6.4, 0, -4.5, 2.6, 0.4);
    this.bloodDecal(-9.8, 0, 1.2, 2.0, 1.9);
    this.bloodDecal(-13.4, -5.99, 12.5, 2.2, 0.8);

    // boat deck lifeboat + davits
    this.lifeboat(-16.5, -6, 14.6);

    // ------------------------------- navigation graph
    const n = (x: number, y: number, z: number) => this.nav.add(new THREE.Vector3(x, y, z));
    const upper = [
      n(-4, 6, -8),
      n(0, 6, -3),
      n(6, 6, -4),
      n(9, 6, 1),
      n(2, 6, 2),
      n(-6, 6, -3),
      n(11.6, 6, 4.2),
    ];
    const stairA = [n(11.6, 4, 6.4), n(11.6, 2, 8.4), n(11.6, 0.2, 10)];
    const main = [
      n(9, 0, 10),
      n(4, 0, 6),
      n(-2, 0, 4),
      n(-8, 0, 2),
      n(-8, 0, -3),
      n(-4, 0, -8),
      n(2, 0, -9),
      n(8, 0, -2),
      n(0, 0, 10),
      n(-12, 0, 8),
      n(-16, 0, 6),
    ];
    const stairB = [n(-14.6, -2, 8), n(-14.6, -4, 6.6)];
    const boat = [n(-14.6, -6, 8.4), n(-16.5, -6, 11.5), n(-16.5, -6, 14)];
    const chain = [...upper, ...stairA, ...main, ...stairB, ...boat];
    for (let i = 0; i < chain.length - 1; i++) {
      this.nav.link(chain[i].id, chain[i + 1].id);
    }
    for (let i = 0; i < upper.length; i++) {
      for (let j = i + 1; j < upper.length; j++) {
        if (upper[i].pos.distanceTo(upper[j].pos) < 8.5) this.nav.link(upper[i].id, upper[j].id);
      }
    }
    for (let i = 0; i < main.length; i++) {
      for (let j = i + 1; j < main.length; j++) {
        if (main[i].pos.distanceTo(main[j].pos) < 11 && Math.abs(main[i].pos.y - main[j].pos.y) < 0.6) {
          this.nav.link(main[i].id, main[j].id);
        }
      }
    }
    this.nav.link(main[0].id, stairA[2].id);
    this.nav.link(main[10].id, stairB[0].id);
    this.nav.link(boat[0].id, stairB[1].id);

    // zombie spawn points
    for (const p of [
      [-4, 0, -8],
      [2, 0, -9],
      [8, 0, -2],
      [-8, 0, 2],
      [-12, 0, 8],
      [-16, 0, 6],
      [4, 0, 6],
      [-2, 0, 4],
      [9, 0, 10],
      [-6, 6, -3],
      [6, 6, -4],
      [-16.5, -6, 11.5],
      [-14.6, -6, 9],
      [-17, -6, 14],
    ]) {
      this.zombieSpawns.push({ pos: new THREE.Vector3(p[0], p[1], p[2]) });
    }

    // lifeboat interactable
    this.interactables.push({
      id: 'davit',
      position: new THREE.Vector3(-16.2, -5.2, 14.2),
      radius: 3.2,
      prompt: 'Hold to release the lifeboat',
      hold: 3.2,
      enabled: true,
      onComplete: () => {
        const i = this.interactables.findIndex((it) => it.id === 'davit');
        if (i >= 0) this.interactables[i].enabled = false;
        this.onDavit?.();
      },
    });
  }

  onValve?: () => void;
  onDavit?: () => void;

  private labModule(x: number, y: number, z: number) {
    const w = 9;
    const d = 6;
    const h = 3.2;
    const t = 0.16;
    // floor
    this.box(x, y, z, w, 0.18, d, this.matMetal, false);
    // walls with a door gap on +x face
    this.box(x, y, z - d / 2, w, h, t, this.matWall);
    this.box(x, y, z + d / 2, w, h, t, this.matWall);
    this.box(x - w / 2, y, z, t, h, d, this.matWall);
    this.box(x + w / 2, y, z - d / 2 + 1.2, t, h, 3.6, this.matWall);
    this.box(x + w / 2, y, z + d / 2 - 1.2, t, h, 3.6, this.matWall);
    // roof
    this.box(x, y + h, z, w + 0.4, 0.2, d + 0.4, this.matPaint, false);
    this.solid(x, y + h, z, w + 0.4, 0.2, d + 0.4);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.3, 1.5), this.matMetal);
    door.position.set(x + w / 2 + 0.06, y + 1.15, z - 1.9);
    door.rotation.y = 0.5;
    this.group.add(door);

    // interior
    const inner = new THREE.PointLight(0xbfe4ff, 4, 9, 2);
    inner.position.set(x, y + 2.6, z);
    this.group.add(inner);
    this.flickerLights.push({ light: inner, base: 4, seed: 12.3 });
    this.bloodDecal(x - 1, y + 0.1, z + 0.6, 3.2, 0.9);
    this.bloodDecal(x + 1.6, y + 0.1, z - 1.2, 2.4, 2.2);

    const gurney = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.1, 0.8), this.matMetal);
    gurney.position.set(x - 2, y + 0.85, z + 0.4);
    gurney.castShadow = true;
    this.group.add(gurney);
    for (const dz of [-0.8, 0.8]) {
      this.cylinder(x - 2 + dz, y + 0.42, z + 0.4, 0.04, 0.85, this.matMetal);
    }
    this.box(x + 2.6, y, z - 1.8, 1.4, 1.1, 0.8, this.matMetal);

    this.sign('LAB 2 — AUTHORISED ONLY', x + w / 2 + 0.12, y + 2.6, z + 0.8, Math.PI / 2, 2.2, 'rgba(226,220,203,0.7)');
  }

  private lifeboat(x: number, y: number, z: number) {
    const boat = new THREE.Group();
    boat.position.set(x, y + 2.4, z);
    // hull: lathe profile
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const r = Math.sin(t * Math.PI) * 1.25 + 0.1;
      pts.push(new THREE.Vector2(r, (t - 0.5) * 6.4));
    }
    const hullGeo = new THREE.LatheGeometry(pts, 24);
    hullGeo.rotateZ(Math.PI / 2);
    hullGeo.scale(1, 1, 0.62);
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xc85a1e,
      roughness: 0.52,
      metalness: 0.12,
      envMapIntensity: 0.7,
    });
    this.materials.push(hullMat);
    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.castShadow = true;
    hull.receiveShadow = true;
    boat.add(hull);

    const keel = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 0.16), this.matMetal);
    keel.position.y = -0.95;
    boat.add(keel);

    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xd6d2c4, roughness: 0.62, metalness: 0.05 });
    this.materials.push(canopyMat);
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.24, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), canopyMat);
    canopy.scale.set(2.9, 0.85, 0.68);
    canopy.position.y = 0.1;
    canopy.castShadow = true;
    boat.add(canopy);

    const windowMat = new THREE.MeshStandardMaterial({
      color: 0x0a1418,
      roughness: 0.12,
      metalness: 0.4,
      emissive: 0x223344,
      emissiveIntensity: 0.4,
    });
    for (let i = -2; i <= 2; i++) {
      const win = new THREE.Mesh(new THREE.CircleGeometry(0.19, 12), windowMat);
      win.position.set(i * 1.05, 0.28, 0.78);
      win.rotation.y = 0;
      boat.add(win);
    }
    const rub = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.1, 0.06), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8 }));
    rub.position.set(0, -0.12, 0.62);
    boat.add(rub);

    this.group.add(boat);
    this.lifeboatMesh = boat;

    // davits
    for (const dz of [-2.2, 2.2]) {
      const arm = new THREE.Group();
      arm.position.set(x, y + 0.2, z + dz);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5.4, 0.3), this.matBoat);
      post.position.y = 2.7;
      post.castShadow = true;
      arm.add(post);
      const boom = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.24, 0.24), this.matBoat);
      boom.position.set(1.5, 5.2, 0);
      boom.rotation.z = -0.12;
      boom.castShadow = true;
      arm.add(boom);
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 2.4, 5), this.matMetal);
      cable.position.set(3.0, 3.9, 0);
      arm.add(cable);
      this.group.add(arm);
      this.solid(x, y + 0.2, z + dz, 0.4, 5.4, 0.4);
    }
    const platform = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 4.8), this.matGrate);
    platform.position.set(x + 0.6, y + 0.05, z);
    platform.receiveShadow = true;
    this.group.add(platform);
    this.solid(x + 0.6, y, z, 3.4, 0.12, 4.8);
  }

  lifeboatMesh?: THREE.Group;

  private boatTarget?: THREE.Vector3;

  releaseLifeboat() {
    if (!this.lifeboatMesh) return;
    this.boatTarget = new THREE.Vector3(-30, -13.0, 26);
    const d = this.interactables.find((it) => it.id === 'davit');
    if (d) d.enabled = false;
  }

  resetLifeboat() {
    if (!this.lifeboatMesh) return;
    this.boatTarget = undefined;
    this.lifeboatMesh.rotation.z = 0;
    const d = this.interactables.find((it) => it.id === 'davit');
    if (d) d.enabled = true;
    const v = this.interactables.find((it) => it.id === 'valve');
    if (v) v.enabled = true;
  }

  update(dt: number, time: number, camera: THREE.Camera) {
    this.time = time;
    if (this.lifeboatMesh && this.boatTarget) {
      const b = this.lifeboatMesh;
      b.position.lerp(this.boatTarget, 1 - Math.exp(-3.2 * dt));
      b.rotation.z = THREE.MathUtils.damp(b.rotation.z, 0.03, 1.5, dt);
      b.position.y += Math.sin(time * 1.35) * 0.05;
    }
    for (const mat of this.materials) {
      const u = (mat as THREE.Material & { userData: { uniforms?: Record<string, { value: unknown }> } }).userData
        ?.uniforms;
      if (!u) continue;
      if (u.uTime) (u.uTime.value as number) = time;
      if (u.uResolution) (u.uResolution.value as THREE.Vector2).copy(this.renderSize);
    }
    for (const f of this.flickerLights) {
      const n =
        Math.sin(time * 13.7 + f.seed) * 0.5 +
        Math.sin(time * 31.3 + f.seed * 2.1) * 0.3 +
        Math.sin(time * 7.1 + f.seed * 0.7) * 0.2;
      const flick = 0.82 + n * 0.18;
      f.light.intensity = f.base * flick;
    }
    for (const fire of this.fires) {
      if (!fire.sprite) continue;
      const s = 1 + Math.sin(time * 9 + fire.pos.x) * 0.12;
      fire.sprite.scale.set(1.6 * s, 2.4 * s, 1);
      fire.sprite.material.rotation = Math.sin(time * 3) * 0.1;
    }
    // valve wheel idle rotation
    const wheel = this.group.getObjectByName('valve-wheel');
    if (wheel) wheel.rotation.z = Math.sin(time * 0.6) * 0.05;
    this.group.updateMatrixWorld();
    void camera;
  }
}
