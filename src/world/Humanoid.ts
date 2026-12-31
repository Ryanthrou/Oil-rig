import * as THREE from 'three';

export interface HumanoidLook {
  skin: number;
  cloth: number;
  accent: number;
  helmet?: number | null;
  vest?: boolean;
  blood?: number;
  bulk?: number;
  height?: number;
}

const V = new THREE.Vector3();

function capsule(radius: number, length: number, mat: THREE.Material) {
  const g = new THREE.CapsuleGeometry(radius, length, 6, 12);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function box(w: number, h: number, d: number, mat: THREE.Material) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export class Humanoid {
  root = new THREE.Group();
  hips = new THREE.Group();
  torso = new THREE.Group();
  head = new THREE.Group();
  armL = new THREE.Group();
  armR = new THREE.Group();
  forearmL = new THREE.Group();
  forearmR = new THREE.Group();
  legL = new THREE.Group();
  legR = new THREE.Group();
  shinL = new THREE.Group();
  shinR = new THREE.Group();
  handR: THREE.Object3D = new THREE.Group();
  look: HumanoidLook;
  height: number;
  private phase = 0;
  private breathe = Math.random() * 10;
  private body: THREE.Object3D[] = [];

  constructor(look: HumanoidLook, clothTex?: THREE.Texture, grime?: THREE.Texture) {
    this.look = look;
    this.height = look.height ?? 1.78;
    const bulk = look.bulk ?? 1;
    const skinMat = new THREE.MeshStandardMaterial({
      color: look.skin,
      roughness: 0.78,
      metalness: 0,
      envMapIntensity: 0.4,
    });
    const clothMat = new THREE.MeshStandardMaterial({
      color: look.cloth,
      roughness: 0.94,
      metalness: 0,
      map: clothTex ?? null,
      envMapIntensity: 0.35,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: look.accent,
      roughness: 0.7,
      metalness: 0.05,
      envMapIntensity: 0.5,
    });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.62, metalness: 0.2 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.8 });
    if (grime) {
      clothMat.roughnessMap = grime;
      clothMat.bumpMap = grime;
      clothMat.bumpScale = 0.004;
    }

    const scale = this.height / 1.78;

    // pelvis + torso
    this.hips.position.y = 0.92 * scale;
    this.root.add(this.hips);
    const pelvis = box(0.3 * bulk, 0.18, 0.2, clothMat);
    this.hips.add(pelvis);

    this.torso.position.y = 0.1;
    this.hips.add(this.torso);
    const chest = capsule(0.19 * bulk, 0.3, clothMat);
    chest.scale.set(1.05, 1, 0.72);
    chest.position.y = 0.26;
    this.torso.add(chest);
    const shoulders = capsule(0.2 * bulk, 0.16, clothMat);
    shoulders.scale.set(1, 0.7, 0.8);
    shoulders.rotation.z = Math.PI / 2;
    shoulders.position.y = 0.45;
    this.torso.add(shoulders);

    if (look.vest) {
      const vestMat = new THREE.MeshStandardMaterial({
        color: 0xc8621c,
        roughness: 0.72,
        metalness: 0.02,
        emissive: 0x140700,
        envMapIntensity: 0.5,
      });
      const vest = box(0.42 * bulk, 0.34, 0.3, vestMat);
      vest.position.y = 0.3;
      this.torso.add(vest);
      const stripeMat = new THREE.MeshStandardMaterial({
        color: 0xdfe6e8,
        roughness: 0.35,
        metalness: 0.1,
        emissive: 0x0a0c0e,
      });
      for (const y of [0.22, 0.38]) {
        const s = box(0.43 * bulk, 0.035, 0.305, stripeMat);
        s.position.y = y;
        this.torso.add(s);
      }
    }

    // head
    this.head.position.y = 0.56;
    this.torso.add(this.head);
    const neck = capsule(0.055, 0.06, skinMat);
    neck.position.y = 0.0;
    this.head.add(neck);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 16), skinMat);
    skull.scale.set(0.92, 1.05, 0.98);
    skull.position.y = 0.1;
    skull.castShadow = true;
    this.head.add(skull);
    const jaw = box(0.12, 0.06, 0.1, skinMat);
    jaw.position.set(0, 0.045, 0.02);
    this.head.add(jaw);
    if (look.helmet !== null && look.helmet !== undefined) {
      const helmetMat = new THREE.MeshPhysicalMaterial({
        color: look.helmet,
        roughness: 0.34,
        metalness: 0.1,
        clearcoat: 0.9,
        clearcoatRoughness: 0.12,
        envMapIntensity: 0.7,
      });
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.128, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), helmetMat);
      dome.position.y = 0.135;
      dome.castShadow = true;
      this.head.add(dome);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.15, 0.02, 20), helmetMat);
      brim.position.y = 0.13;
      brim.castShadow = true;
      this.head.add(brim);
      const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff0c0, emissive: 0xffcf80, emissiveIntensity: 2.2 });
      const lamp = box(0.06, 0.04, 0.03, lampMat);
      lamp.position.set(0, 0.16, 0.13);
      this.head.add(lamp);
    }

    // arms
    const mkArm = (side: number) => {
      const upper = new THREE.Group();
      upper.position.set(side * 0.235 * bulk, 0.42, 0);
      this.torso.add(upper);
      const u = capsule(0.062, 0.2, clothMat);
      u.position.y = -0.14;
      upper.add(u);
      const fore = new THREE.Group();
      fore.position.y = -0.28;
      upper.add(fore);
      const f = capsule(0.055, 0.18, clothMat);
      f.position.y = -0.12;
      fore.add(f);
      const hand = capsule(0.05, 0.05, gloveMat);
      hand.position.y = -0.24;
      fore.add(hand);
      return { upper, fore, hand };
    };
    const aL = mkArm(-1);
    const aR = mkArm(1);
    this.armL = aL.upper;
    this.armR = aR.upper;
    this.forearmL = aL.fore;
    this.forearmR = aR.fore;
    this.handR = aR.hand;

    // legs
    const mkLeg = (side: number) => {
      const upper = new THREE.Group();
      upper.position.set(side * 0.105 * bulk, 0.0, 0);
      this.hips.add(upper);
      const u = capsule(0.075, 0.26, clothMat);
      u.position.y = -0.19;
      upper.add(u);
      const shin = new THREE.Group();
      shin.position.y = -0.4;
      upper.add(shin);
      const s = capsule(0.065, 0.24, clothMat);
      s.position.y = -0.17;
      shin.add(s);
      const boot = box(0.13, 0.1, 0.26, bootMat);
      boot.position.set(0, -0.33, 0.04);
      shin.add(boot);
      return { upper, shin };
    };
    const lL = mkLeg(-1);
    const lR = mkLeg(1);
    this.legL = lL.upper;
    this.legR = lR.upper;
    this.shinL = lL.shin;
    this.shinR = lR.shin;

    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.body = [this.hips, this.torso, this.head];
  }

  /** speed in m/s, used to blend idle / walk / run. */
  animate(dt: number, speed: number, mode: 'idle' | 'walk' | 'zombie' | 'dead' | 'attack' = 'idle') {
    this.phase += dt * (2.2 + speed * 1.35);
    this.breathe += dt;
    const s = Math.min(1, speed / 3.4);
    const swing = Math.sin(this.phase);
    const swing2 = Math.cos(this.phase * 2);

    if (mode === 'dead') {
      this.root.rotation.x = THREE.MathUtils.lerp(this.root.rotation.x, -Math.PI * 0.46, dt * 4);
      this.root.position.y = THREE.MathUtils.lerp(this.root.position.y, 0.16, dt * 4);
      this.armL.rotation.z = THREE.MathUtils.lerp(this.armL.rotation.z, -0.5, dt * 3);
      this.armR.rotation.z = THREE.MathUtils.lerp(this.armR.rotation.z, 0.5, dt * 3);
      return;
    }
    this.root.rotation.x = THREE.MathUtils.lerp(this.root.rotation.x, 0, dt * 6);
    this.root.position.y = THREE.MathUtils.lerp(this.root.position.y, 0, dt * 6);

    if (mode === 'zombie') {
      const limp = Math.sin(this.phase * 0.86);
      this.legL.rotation.x = limp * 0.55;
      this.legR.rotation.x = -limp * 0.4;
      this.shinL.rotation.x = Math.max(0, -limp) * 0.7;
      this.shinR.rotation.x = Math.max(0, limp) * 0.35;
      this.armL.rotation.x = -1.15 + Math.sin(this.phase * 0.5) * 0.1;
      this.armR.rotation.x = -1.05 + Math.cos(this.phase * 0.42) * 0.12;
      this.armL.rotation.z = -0.18;
      this.armR.rotation.z = 0.22;
      this.forearmL.rotation.x = -0.35;
      this.forearmR.rotation.x = -0.3;
      this.torso.rotation.x = 0.24 + Math.sin(this.phase * 0.7) * 0.03;
      this.torso.rotation.z = Math.sin(this.phase * 0.43) * 0.09;
      this.head.rotation.z = Math.sin(this.breathe * 1.7) * 0.16;
      this.head.rotation.x = -0.12 + Math.sin(this.breathe * 2.3) * 0.05;
      this.hips.position.y = 0.92 + Math.abs(limp) * 0.03;
      return;
    }

    this.legL.rotation.x = swing * 0.62 * s;
    this.legR.rotation.x = -swing * 0.62 * s;
    this.shinL.rotation.x = Math.max(0, -swing) * 0.85 * s;
    this.shinR.rotation.x = Math.max(0, swing) * 0.85 * s;
    this.armL.rotation.x = -swing * 0.52 * s;
    this.armR.rotation.x = swing * 0.52 * s;
    this.armL.rotation.z = -0.08;
    this.armR.rotation.z = 0.08;
    this.forearmL.rotation.x = -0.25 - Math.max(0, swing) * 0.35 * s;
    this.forearmR.rotation.x = -0.25 - Math.max(0, -swing) * 0.35 * s;
    this.torso.rotation.x = 0.06 * s + Math.sin(this.breathe * 1.6) * 0.012;
    this.torso.rotation.y = -swing * 0.1 * s;
    this.head.rotation.y = swing * 0.05 * s;
    this.head.rotation.x = -0.02;
    this.hips.position.y = 0.92 + Math.abs(swing2) * 0.022 * s;
  }

  attackPose(progress: number) {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    const wind = Math.min(1, p / 0.28);
    const strike = THREE.MathUtils.clamp((p - 0.28) / 0.22, 0, 1);
    const recover = THREE.MathUtils.clamp((p - 0.5) / 0.5, 0, 1);
    const armX = THREE.MathUtils.lerp(-2.5 * wind, 0.55, strike);
    this.armR.rotation.x = THREE.MathUtils.lerp(armX, 0, recover);
    this.armR.rotation.z = THREE.MathUtils.lerp(-0.5 * wind, 0.35, strike);
    this.forearmR.rotation.x = THREE.MathUtils.lerp(-1.1 * wind, -0.15, strike);
    this.torso.rotation.y = THREE.MathUtils.lerp(0.5 * wind, -0.45, strike) * (1 - recover);
    this.armL.rotation.x = THREE.MathUtils.lerp(0.2, -0.6, strike);
  }

  /** Approximate eye/hand anchors in world space. */
  getWorldPosition(target = V) {
    return this.root.getWorldPosition(target);
  }
}
