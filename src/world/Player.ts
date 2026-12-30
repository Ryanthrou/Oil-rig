import * as THREE from 'three';
import type { Level } from './Level';
import { Humanoid } from './Humanoid';
import type { Input } from '../core/Input';
import type { Zombie } from './Zombie';

export interface PlayerEvents {
  onAttack?: () => void;
  onHitZombie?: (z: Zombie, damage: number) => void;
  onDamage?: (amount: number, source: THREE.Vector3) => void;
  onFootstep?: (pos: THREE.Vector3) => void;
  onDeath?: () => void;
  onSplash?: (pos: THREE.Vector3) => void;
}

const UP = new THREE.Vector3(0, 1, 0);

export class Player {
  root = new THREE.Group();
  body: Humanoid;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = -0.06;
  health = 100;
  maxHealth = 100;
  infection = 0;
  stamina = 100;
  grounded = true;
  speed = 0;
  moving = false;
  attacking = false;
  attackT = 0;
  hitApplied = false;
  dodgeT = 0;
  invuln = 0;
  dead = false;
  enabled = true;
  cameraShake = 0;
  private stepAcc = 0;
  private headLight: THREE.SpotLight;
  private camTarget = new THREE.Vector3();
  private camPos = new THREE.Vector3();
  private events: PlayerEvents;
  private lastSafe = new THREE.Vector3();
  private swingCooldown = 0;

  constructor(events: PlayerEvents) {
    this.events = events;
    this.body = new Humanoid(
      {
        skin: 0xa87a5e,
        cloth: 0x26323c,
        accent: 0x2f3b45,
        helmet: 0xd8a227,
        vest: true,
        height: 1.8,
      },
      undefined,
      undefined,
    );
    this.root.add(this.body.root);
    // wrench in the right hand
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.32, metalness: 0.95 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.62, 8), metal);
    handle.position.y = -0.2;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.05), metal);
    head.position.y = -0.52;
    head.rotation.z = 0.2;
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.22, 8),
      new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 }),
    );
    grip.position.y = 0.05;
    const wrench = new THREE.Group();
    wrench.add(handle, head, grip);
    wrench.position.set(0, -0.22, 0.03);
    wrench.rotation.x = 1.1;
    wrench.castShadow = true;
    this.body.handR.add(wrench);

    this.headLight = new THREE.SpotLight(0xffe2b0, 9, 22, 0.52, 0.5, 1.4);
    this.headLight.castShadow = false;
    this.headLight.position.set(0, 1.65, 0.1);
    const t = new THREE.Object3D();
    t.position.set(0, 1.5, 5);
    this.root.add(t, this.headLight);
    this.headLight.target = t;
  }

  reset(spawn: THREE.Vector3) {
    this.pos.copy(spawn);
    this.vel.set(0, 0, 0);
    this.health = this.maxHealth;
    this.infection = 0;
    this.stamina = 100;
    this.dead = false;
    this.attacking = false;
    this.attackT = 0;
    this.yaw = 0;
    this.pitch = -0.06;
    this.lastSafe.copy(spawn);
    this.body.root.rotation.set(0, 0, 0);
    this.root.position.copy(spawn);
  }

  get eye() {
    return new THREE.Vector3(this.pos.x, this.pos.y + 1.6, this.pos.z);
  }

  private collideXZ(level: Level, r = 0.36) {
    const p = this.pos;
    for (const s of level.solids) {
      if (p.y + 1.72 < s.min.y || p.y + 0.45 > s.max.y) continue;
      const cx = THREE.MathUtils.clamp(p.x, s.min.x, s.max.x);
      const cz = THREE.MathUtils.clamp(p.z, s.min.z, s.max.z);
      const dx = p.x - cx;
      const dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > r * r) continue;
      if (d2 < 1e-6) {
        const left = p.x - s.min.x;
        const right = s.max.x - p.x;
        const back = p.z - s.min.z;
        const front = s.max.z - p.z;
        const m = Math.min(left, right, back, front);
        if (m === left) p.x = s.min.x - r;
        else if (m === right) p.x = s.max.x + r;
        else if (m === back) p.z = s.min.z - r;
        else p.z = s.max.z + r;
        continue;
      }
      const d = Math.sqrt(d2);
      const push = (r - d) / d;
      p.x += dx * push;
      p.z += dz * push;
    }
  }

  private groundHeight(level: Level) {
    let best = -Infinity;
    const r = 0.3;
    for (const s of level.solids) {
      if (s.max.y > this.pos.y + 0.62) continue;
      if (this.pos.x + r < s.min.x || this.pos.x - r > s.max.x) continue;
      if (this.pos.z + r < s.min.z || this.pos.z - r > s.max.z) continue;
      if (s.max.y > best) best = s.max.y;
    }
    return best;
  }

  update(dt: number, input: Input, level: Level, zombies: Zombie[], camera: THREE.PerspectiveCamera, canControl: boolean) {
    this.swingCooldown = Math.max(0, this.swingCooldown - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    this.cameraShake = Math.max(0, this.cameraShake - dt * 2.4);
    if (this.dead) {
      this.body.animate(dt, 0, 'dead');
      this.root.position.copy(this.pos);
      this.body.root.rotation.y = this.yaw;
      return;
    }

    if (canControl && (input.pointerLocked || input.isTouch)) {
      this.yaw -= input.lookX;
      this.pitch = THREE.MathUtils.clamp(this.pitch - input.lookY, -0.95, 0.75);
    }

    const axis = canControl ? input.axis() : { x: 0, y: 0 };
    const mag = Math.hypot(axis.x, axis.y);
    this.moving = mag > 0.08;

    const sprinting = canControl && input.isDown('sprint') && this.stamina > 2 && this.moving;
    const maxSpeed = (sprinting ? 6.1 : 3.5) * (this.attacking ? 0.55 : 1);
    if (sprinting) this.stamina = Math.max(0, this.stamina - dt * 17);
    else this.stamina = Math.min(100, this.stamina + dt * 11);

    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const wish = new THREE.Vector3()
      .addScaledVector(forward, -axis.y)
      .addScaledVector(right, axis.x);
    if (wish.lengthSq() > 1) wish.normalize();

    const accel = this.grounded ? 26 : 8;
    this.vel.x = THREE.MathUtils.damp(this.vel.x, wish.x * maxSpeed, accel * 0.35, dt);
    this.vel.z = THREE.MathUtils.damp(this.vel.z, wish.z * maxSpeed, accel * 0.35, dt);

    if (canControl && input.wasPressed('dodge') && this.dodgeT <= 0 && this.stamina > 22 && this.grounded) {
      this.dodgeT = 0.3;
      this.invuln = 0.42;
      this.stamina -= 22;
      const dir = wish.lengthSq() > 0.01 ? wish.clone() : forward;
      this.vel.addScaledVector(dir, 9.5);
    }
    this.dodgeT = Math.max(0, this.dodgeT - dt);

    // attack
    if (canControl && input.wasPressed('swing') && !this.attacking && this.swingCooldown <= 0) {
      this.attacking = true;
      this.attackT = 0;
      this.hitApplied = false;
      this.swingCooldown = 0.62;
      this.events.onAttack?.();
    }
    if (this.attacking) {
      this.attackT += dt;
      this.body.attackPose(this.attackT / 0.62);
      if (!this.hitApplied && this.attackT > 0.16) {
        this.hitApplied = true;
        for (const z of zombies) {
          if (z.dead) continue;
          const to = z.pos.clone().sub(this.pos);
          const dist = to.length();
          if (dist > 2.5) continue;
          to.y = 0;
          to.normalize();
          if (to.dot(forward) < 0.28) continue;
          this.events.onHitZombie?.(z, 62);
        }
      }
      if (this.attackT >= 0.62) this.attacking = false;
    }

    // gravity + integration
    this.vel.y -= 22 * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.collideXZ(level);
    this.pos.y += this.vel.y * dt;

    const gh = this.groundHeight(level);
    if (this.pos.y <= gh + 0.02) {
      if (!this.grounded && this.vel.y < -4) {
        this.events.onFootstep?.(this.pos.clone());
      }
      this.pos.y = gh;
      this.vel.y = 0;
      this.grounded = true;
      if (this.pos.y > -20) this.lastSafe.copy(this.pos);
    } else {
      this.grounded = false;
    }

    // footstep splashes + sound
    const planar = Math.hypot(this.vel.x, this.vel.z);
    this.speed = planar;
    if (this.grounded && planar > 0.6) {
      this.stepAcc += dt * planar;
      if (this.stepAcc > 1.55) {
        this.stepAcc = 0;
        this.events.onFootstep?.(this.pos.clone());
        this.events.onSplash?.(this.pos.clone());
      }
    }

    if (this.pos.y < level.seaLevel + 0.6) {
      this.damage(999, this.pos);
      return;
    }

    // animation
    this.root.position.copy(this.pos);
    this.body.root.rotation.y = this.yaw;
    if (!this.attacking) this.body.animate(dt, planar, planar > 0.2 ? 'walk' : 'idle');

    // camera rig
    const pivot = new THREE.Vector3(this.pos.x, this.pos.y + 1.62, this.pos.z);
    const dir = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    const shoulder = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(0.52);
    const desired = pivot.clone().add(dir.multiplyScalar(3.4)).add(shoulder);
    const probe = pivot.clone();
    const toCam = desired.clone().sub(probe);
    const len = toCam.length();
    toCam.normalize();
    let dist = len;
    for (let i = 0.4; i < len; i += 0.25) {
      const p = probe.clone().addScaledVector(toCam, i);
      if (this.pointBlocked(level, p)) {
        dist = Math.max(0.7, i - 0.3);
        break;
      }
    }
    this.camPos.copy(probe).addScaledVector(toCam, dist);
    this.camTarget.lerp(pivot, Math.min(1, dt * 18));
    if (this.camTarget.lengthSq() === 0) this.camTarget.copy(pivot);
    const shake = this.cameraShake * this.cameraShake;
    camera.position.copy(this.camPos).add(
      new THREE.Vector3(
        (Math.random() - 0.5) * shake * 0.35,
        (Math.random() - 0.5) * shake * 0.35,
        (Math.random() - 0.5) * shake * 0.35,
      ),
    );
    camera.lookAt(this.camTarget.clone().add(new THREE.Vector3(0, 0.08, 0)));

    this.headLight.position.set(0, 1.62, 0.05);
    this.headLight.target.position.set(forward.x * 6, 1.3, forward.z * 6);
    this.headLight.target.updateMatrixWorld();
    this.headLight.intensity = 7.5;

    // infection creeps
    if (this.infection > 0) this.infection = Math.min(100, this.infection + dt * 0.35);
    if (this.infection >= 100) this.damage(dt * 9, this.pos, true);
  }

  private pointBlocked(level: Level, p: THREE.Vector3) {
    for (const s of level.solids) {
      if (
        p.x > s.min.x - 0.2 &&
        p.x < s.max.x + 0.2 &&
        p.y > s.min.y - 0.2 &&
        p.y < s.max.y + 0.2 &&
        p.z > s.min.z - 0.2 &&
        p.z < s.max.z + 0.2
      ) {
        return true;
      }
    }
    return false;
  }

  damage(amount: number, from: THREE.Vector3, silent = false) {
    if (this.dead) return;
    if (this.invuln > 0 && !silent) return;
    this.health -= amount;
    this.cameraShake = Math.min(1.6, this.cameraShake + Math.min(0.9, amount / 24));
    if (amount > 4 && !silent) {
      this.infection = Math.min(100, this.infection + amount * 0.55);
      this.events.onDamage?.(amount, from);
    }
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.events.onDeath?.();
    }
  }

  heal(amount: number) {
    this.health = Math.min(this.maxHealth, this.health + amount);
  }
}
