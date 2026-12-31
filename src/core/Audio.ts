type PlayOpts = {
  volume?: number;
  rate?: number;
  pan?: number;
  loop?: boolean;
};

const NAMES = [
  'ambience',
  'music',
  'blast',
  'growl1',
  'growl2',
  'growl3',
  'bite',
  'swing',
  'hit',
  'step',
  'siren',
  'heartbeat',
  'ui',
  'whoosh',
  'splash',
  'flare',
] as const;

export type SoundName = (typeof NAMES)[number];

export class GameAudio {
  ctx: AudioContext | null = null;
  buffers = new Map<string, AudioBuffer>();
  master: GainNode | null = null;
  musicBus: GainNode | null = null;
  sfxBus: GainNode | null = null;
  ambientBus: GainNode | null = null;
  private ambientSrc: AudioBufferSourceNode | null = null;
  private musicSrc: AudioBufferSourceNode | null = null;
  private loaded = 0;
  ready = false;
  muted = false;

  async load(onProgress: (t: number) => void) {
    const base = import.meta.env.BASE_URL + 'audio/';
    const ctx = this.ensureContext();
    await Promise.all(
      NAMES.map(async (name) => {
        try {
          const res = await fetch(`${base}${name}.ogg`);
          const buf = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(buf);
          this.buffers.set(name, decoded);
        } catch (e) {
          console.warn('audio load failed', name, e);
        }
        this.loaded++;
        onProgress(this.loaded / NAMES.length);
      }),
    );
    this.ready = true;
  }

  ensureContext() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.42;
      this.musicBus.connect(this.master);
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 0.95;
      this.sfxBus.connect(this.master);
      this.ambientBus = this.ctx.createGain();
      this.ambientBus.gain.value = 0.5;
      this.ambientBus.connect(this.master);
    }
    return this.ctx;
  }

  async unlock() {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') await ctx.resume();
  }

  startBeds() {
    if (!this.ctx || !this.buffers.size) return;
    if (!this.ambientSrc && this.buffers.has('ambience')) {
      this.ambientSrc = this.ctx.createBufferSource();
      this.ambientSrc.buffer = this.buffers.get('ambience')!;
      this.ambientSrc.loop = true;
      this.ambientSrc.connect(this.ambientBus!);
      this.ambientSrc.start();
    }
    if (!this.musicSrc && this.buffers.has('music')) {
      this.musicSrc = this.ctx.createBufferSource();
      this.musicSrc.buffer = this.buffers.get('music')!;
      this.musicSrc.loop = true;
      this.musicSrc.connect(this.musicBus!);
      this.musicSrc.start();
    }
  }

  setMusicLevel(v: number) {
    if (this.musicBus && this.ctx) {
      this.musicBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.6);
    }
  }

  setAmbientLevel(v: number) {
    if (this.ambientBus && this.ctx) {
      this.ambientBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.6);
    }
  }

  play(name: SoundName, opts: PlayOpts = {}) {
    if (!this.ctx || !this.buffers.has(name)) return null;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers.get(name)!;
    src.loop = opts.loop ?? false;
    src.playbackRate.value = opts.rate ?? 1;
    const gain = ctx.createGain();
    gain.gain.value = opts.volume ?? 1;
    let node: AudioNode = gain;
    if (opts.pan !== undefined && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, opts.pan));
      gain.connect(panner);
      node = panner;
    }
    src.connect(gain);
    node.connect(this.sfxBus!);
    src.start();
    return src;
  }

  /** Volume + pan derived from a world position relative to the listener. */
  spatial(pos: { x: number; y: number; z: number }, listener: { x: number; y: number; z: number }, yaw: number, range = 24) {
    const dx = pos.x - listener.x;
    const dz = pos.z - listener.z;
    const dist = Math.hypot(dx, dz);
    const volume = Math.max(0, 1 - dist / range) ** 1.6;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const pan = dist > 0.01 ? (dx * rx + dz * rz) / dist : 0;
    return { volume, pan };
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
  }
}
