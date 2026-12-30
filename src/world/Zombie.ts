import * as THREE from 'three';
import type { Level } from './Level';
import { Humanoid } from './Humanoid';
import type { Player } from './Player';

export type ZombieEvents = {
  onBite?: (damage: number, from: THREE.Vector3) => void;
  onGroan?: (pos: THREE.Vector3) => void;
};

const SKINS = [0x8d7462, 0x7c6b5c, 0x9a8a76, 0x6f6255];
const CLOTHES = [0x2f3a3f, 0x3d3226, 0x2a2f38, 0x453a34, 0x30342c];

export class Zombie {
  root = new THREE.Group();
  body: Humanoid;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  health = 100;
  dead = false;
  deadT = 0;
  speed = 0;
  state: 'idle' | 'chase' | 'attack' | 'stagger' = 'idle';
  attackT = 0;
  cooldown = 0;
  staggerT = 0;
  path: THREE.Vector3[] = [];
  repath = 0;
  groanT = Math.random() * 4;
  speedMul: number;
  private events: ZombieEvents;
  private level: Level;
  private biteApplied = false;

  constructor(level: Level, pos: THREE.Vector3, events: ZombieEvents, elite = false) {
    this.level = level;
    this.events = events;
    const i = Math.floor(Math.random() * SKINS.length);
    this.body = new Humanoid({
      skin: SKINS[i],
      cloth: CLOTHES[Math.floor(Math.random() * CLOTHES.length)],
      accent: 0x201d1a,
      helmet: null,
      vest: Math.random() > 0.6,
      bulk: 0.94 + Math.random() * 0.16,
      height: elite ? 1.92 : 1.72 + Math.random() * 0.1,
    });
    this.root.add(this.body.root);
    this.pos.copy(pos);
    this.speedMul = elite ? 1.25 : 0.82 + Math.random() * 0.3;
    this.health = elite ? 150 : 100;
    this.root.position.copy(pos);
    this.yaw = Math.random() * Math.PI * 2;
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }

  hit(damage: number, fromDir: THREE.Vector3) {
    if (this.dead) return;
    this.health -= damage;
    this.state = 'stagger';
    this.staggerT = 0.32;
    this.vel.addScaledVector(fromDir, 3.2);
    if (this.health <= 0) {
      this.dead = true;
      this.deadT = 0;
      this.state = 'idle';
      this.root.rotation.set(0, 0, 0);
    }
  }

  private groundAt(level: Level) {
    let best = -Infinity;
    for (const s of level.solids) {
      if (s.max.y > this.pos.y + 0.7) continue;
      if (this.pos.x < s.min.x - 0.2 || this.pos.x > s.max.x + 0.2) continue;
      if (this.pos.z < s.min.z - 0.2 || this.pos.z > s.max.z + 0.2) continue;
      if (s.max.y > best) best = s.max.y;
    }
    return best;
  }

  private pushOut(level: Level) {
    const r = 0.34;
    for (const s of level.solids) {
      if (this.pos.y + 1.6 < s.min.y || this.pos.y + 0.5 > s.max.y) continue;
      const cx = THREE.MathUtils.clamp(this.pos.x, s.min.x, s.max.x);
      const cz = THREE.MathUtils.clamp(this.pos.z, s.min.z, s.max.z);
      const dx = this.pos.x - cx;
      const dz = this.pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > r * r || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const push = (r - d) / d;
      this.pos.x += dx * push;
      this.pos.z += dz * push;
    }
  }

  update(dt: number, player: Player, time: number) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.staggerT = Math.max(0, this.staggerT - dt);
    this.groanT -= dt;

    if (this.dead) {
      this.deadT += dt;
      this.body.animate(dt, 0, 'dead');
      this.root.position.copy(this.pos);
      this.root.rotation.y = this.yaw;
      if (this.deadT > 1.2) this.root.position.y -= (this.deadT - 1.2) * 0.22;
      return;
    }

    const toPlayer = player.pos.clone().sub(this.pos);
    const dist = toPlayer.length();
    const canSee = dist < 17 && !player.dead;

    if (this.groanT <= 0) {
      this.groanT = 3.5 + Math.random() * 5;
      if (dist < 22) this.events.onGroan?.(this.pos.clone());
    }

    if (this.staggerT > 0) {
      this.state = 'stagger';
      this.pos.addScaledVector(this.vel, dt);
      this.vel.multiplyScalar(1 - dt * 5);
    } else if (this.state === 'attack' && this.attackT > 0) {
      this.attackT -= dt;
      if (!this.biteApplied && this.attackT < 0.28) {
        this.biteApplied = true;
        if (dist < 2.1 && !player.dead) this.events.onBite?.(16, this.pos.clone());
      }
      if (this.attackT <= 0) {
        this.state = 'chase';
        this.cooldown = 1.15;
      }
    } else if (canSee) {
      this.state = 'chase';
      if (dist < 1.95 && this.cooldown <= 0) {
        this.state = 'attack';
        this.attackT = 0.62;
        this.biteApplied = false;
      } else {
        this.repath -= dt;
        if (this.repath <= 0) {
          this.repath = 0.9 + Math.random() * 0.4;
          this.path = this.level.nav.path(this.pos, player.pos);
        }
        let target = this.path[0] ?? player.pos;
        while (this.path.length > 1 && this.pos.distanceTo(this.path[0]) < 1.2) {
          this.path.shift();
          target = this.path[0];
        }
        const dir = target.clone().sub(this.pos);
        dir.y = 0;
        if (dir.lengthSq() > 0.01) {
          dir.normalize();
          const spd = (dist > 9 ? 1.65 : 1.35) * this.speedMul;
          this.pos.addScaledVector(dir, spd * dt);
          this.yaw = Math.atan2(dir.x, dir.z);
          this.speed = spd;
        }
      }
    } else {
      this.state = 'idle';
      this.speed = 0;
      this.yaw += Math.sin(time * 0.4 + this.pos.x) * dt * 0.25;
    }

    this.pushOut(this.level);
    const gh = this.groundAt(this.level);
    if (gh > -Infinity) this.pos.y = THREE.MathUtils.damp(this.pos.y, gh, 18, dt);

    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
    if (this.state === 'attack') {
      const p = 1 - this.attackT / 0.62;
      this.body.attackPose(Math.min(1, p * 1.3));
      this.body.torso.rotation.x = 0.35;
    } else {
      this.body.animate(dt, this.speed, this.speed > 0.1 ? 'zombie' : 'idle');
      if (this.speed <= 0.1) {
        this.body.torso.rotation.x = 0.2;
        this.body.armL.rotation.x = -0.5 + Math.sin(time * 1.7 + this.pos.z) * 0.08;
        this.body.armR.rotation.x = -0.45 + Math.cos(time * 1.4 + this.pos.x) * 0.08;
      }
    }
  }
}
