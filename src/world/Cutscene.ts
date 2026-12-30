import * as THREE from 'three';

export interface Line {
  at: number;
  who?: string;
  text: string;
  hold?: number;
}

export interface Beat {
  dur: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  lookFrom: THREE.Vector3;
  lookTo: THREE.Vector3;
  fov?: [number, number];
  ease?: (t: number) => number;
  lines?: Line[];
  events?: { at: number; fn: () => void }[];
  shake?: number;
}

export const easeInOut = (t: number) => t * t * (3 - 2 * t);
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeIn = (t: number) => t * t;

export class Cutscene {
  beats: Beat[] = [];
  index = 0;
  time = 0;
  total = 0;
  done = true;
  onLine?: (line: Line | null) => void;
  onFinish?: () => void;
  private fired = new Set<string>();
  private shake = 0;

  play(beats: Beat[]) {
    this.beats = beats;
    this.index = 0;
    this.time = 0;
    this.done = beats.length === 0;
    this.fired.clear();
    this.total = beats.reduce((a, b) => a + b.dur, 0);
  }

  get beat() {
    return this.beats[this.index];
  }

  update(dt: number, camera: THREE.PerspectiveCamera) {
    if (this.done) return;
    const beat = this.beats[this.index];
    if (!beat) {
      this.finish();
      return;
    }
    this.time += dt;
    const t = THREE.MathUtils.clamp(this.time / beat.dur, 0, 1);
    const e = (beat.ease ?? easeInOut)(t);
    camera.position.lerpVectors(beat.from, beat.to, e);
    const look = new THREE.Vector3().lerpVectors(beat.lookFrom, beat.lookTo, e);
    if (beat.shake) {
      this.shake = beat.shake * (0.4 + 0.6 * Math.sin(this.time * 27));
      camera.position.x += (Math.random() - 0.5) * this.shake;
      camera.position.y += (Math.random() - 0.5) * this.shake;
      camera.position.z += (Math.random() - 0.5) * this.shake;
    }
    camera.lookAt(look);
    if (beat.fov) {
      camera.fov = THREE.MathUtils.lerp(beat.fov[0], beat.fov[1], e);
      camera.updateProjectionMatrix();
    }

    if (beat.lines) {
      for (let i = 0; i < beat.lines.length; i++) {
        const line = beat.lines[i];
        const key = `${this.index}:${i}`;
        if (!this.fired.has(key) && this.time >= line.at) {
          this.fired.add(key);
          this.onLine?.(line);
        }
        const end = line.at + (line.hold ?? 3.2);
        if (this.fired.has(key) && this.time > end) {
          const nextKey = `${this.index}:${i}:off`;
          if (!this.fired.has(nextKey)) {
            this.fired.add(nextKey);
            this.onLine?.(null);
          }
        }
      }
    }
    if (beat.events) {
      for (let i = 0; i < beat.events.length; i++) {
        const ev = beat.events[i];
        const key = `${this.index}:ev${i}`;
        if (!this.fired.has(key) && this.time >= ev.at) {
          this.fired.add(key);
          ev.fn();
        }
      }
    }

    if (this.time >= beat.dur) {
      this.index++;
      this.time = 0;
      this.onLine?.(null);
      if (this.index >= this.beats.length) this.finish();
    }
  }

  private finish() {
    this.done = true;
    this.onFinish?.();
  }

  skip() {
    if (this.done) return;
    this.onLine?.(null);
    this.index = this.beats.length;
    this.done = true;
    this.onFinish?.();
  }
}
