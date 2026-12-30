import * as THREE from 'three';
import { Engine } from '../core/Engine';
import { Assets } from '../core/Assets';
import { Input } from '../core/Input';
import { GameAudio } from '../core/Audio';
import { RippleSim } from '../core/RippleSim';
import { ReflectionProbe } from '../core/ReflectionProbe';
import { Ocean } from '../core/Ocean';
import { Sky } from '../core/Sky';
import { Rain } from '../core/Rain';
import { Level, type Interactable } from './Level';
import { Player } from './Player';
import { Zombie } from './Zombie';
import { Cutscene, easeIn, easeInOut, easeOut, type Beat } from './Cutscene';
import { detectQuality, type QualityName } from '../core/Quality';
import {
  foamTexture,
  grungeTexture,
  puffTexture,
  stormSkyTexture,
  volumeNoise3D,
} from '../core/Textures';

type State = 'boot' | 'menu' | 'intro' | 'play' | 'blast' | 'end' | 'dead' | 'paused' | 'complete';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;

export class Game {
  engine: Engine;
  assets = new Assets();
  input: Input;
  audio = new GameAudio();
  ripple: RippleSim;
  waterProbe: ReflectionProbe;
  deckProbe: ReflectionProbe;
  ocean: Ocean;
  sky: Sky;
  rain: Rain;
  level!: Level;
  player: Player;
  zombies: Zombie[] = [];
  cutscene = new Cutscene();
  state: State = 'boot';
  time = 0;
  quality: QualityName = detectQuality();
  private canvas: HTMLCanvasElement;
  private moonDir = new THREE.Vector3(-0.38, 0.32, -0.86).normalize();
  private menuAngle = 0;
  private objective = '';
  private checkpoint: 'start' | 'afterBlast' = 'start';
  private spawnedAfterBlast = false;
  private spawnTimer = 0;
  private labTriggered = false;
  private damageFlash = 0;
  private subtitleTimer = 0;
  private interactTarget: Interactable | null = null;
  private interactHold = 0;
  private blastLight: THREE.PointLight;
  private smokeSprites: THREE.Sprite[] = [];
  private lastFrame = performance.now();
  private raf = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.engine = new Engine(canvas, this.quality);
    this.input = new Input(canvas);

    this.ripple = new RippleSim(this.engine.preset.rippleRes);
    this.ripple.reset(this.engine.renderer);

    const scene = this.engine.scene;
    this.sky = new Sky(stormSkyTexture(), this.moonDir);
    scene.add(this.sky.mesh);

    this.waterProbe = new ReflectionProbe(this.engine.preset.reflectionRes, -14);
    this.deckProbe = new ReflectionProbe(256, 0);

    this.ocean = new Ocean({
      level: -14,
      reflection: this.waterProbe,
      foam: foamTexture(),
      ripple: this.ripple.texture,
      sunDir: this.moonDir.clone().negate(),
      sunColor: new THREE.Color(0.42, 0.52, 0.75),
      fogColor: new THREE.Color(0x080e15),
    });
    scene.add(this.ocean.mesh);
    this.waterProbe.addHidden(this.ocean.mesh);

    this.rain = new Rain(this.engine.preset.rainCount, 70);
    scene.add(this.rain.mesh);

    this.player = new Player({
      onAttack: () => this.audio.play('swing', { volume: 0.7, rate: 0.95 + Math.random() * 0.1 }),
      onHitZombie: (z, dmg) => this.hitZombie(z, dmg),
      onDamage: (amount, from) => this.onPlayerDamage(amount, from),
      onFootstep: (pos) => this.onFootstep(pos),
      onDeath: () => this.onDeath(),
      onSplash: (pos) => {
        this.ripple.splash(pos.x, pos.z, 0.16, 0.5, 0.09);
      },
    });
    scene.add(this.player.root);

    this.blastLight = new THREE.PointLight(0xffb070, 0, 160, 2);
    this.blastLight.position.set(30, -4, -50);
    scene.add(this.blastLight);

    const hemi = new THREE.HemisphereLight(0x16283a, 0x05070a, 0.16);
    scene.add(hemi);
    scene.environment = null;

    this.engine.postfx.setNoise(volumeNoise3D(64));
    const dq = new URLSearchParams(location.search);
    if (dq.get('vol') === '0') this.engine.postfx.showVolumetrics = false;
    if (dq.get('god') === '0') this.engine.postfx.showGodRays = false;
    if (dq.get('bloom') === '0') this.engine.postfx.showBloom = false;
    if (dq.get('ssr') === '0') this.deckProbe.enabled = false;

    this.setupUI();
    this.bindGlobal();
  }

  async boot() {
    const loadFill = $('load-fill');
    const loadPct = $('load-pct');
    const loadStatus = $('load-status');
    const setProgress = (t: number, label?: string) => {
      if (loadFill) loadFill.style.width = `${Math.round(t * 100)}%`;
      if (loadPct) loadPct.textContent = `${Math.round(t * 100)}%`;
      if (label && loadStatus) loadStatus.textContent = label;
    };

    await this.assets.load(this.engine.renderer, this.engine.preset.textureSize, (t, label) =>
      setProgress(t * 0.75, label),
    );
    this.engine.scene.environment = this.assets.envPMREM;
    (this.engine.scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.32;

    await this.audio.load((t) => setProgress(0.75 + t * 0.2, 'Mixing sound'));

    setProgress(0.9, 'Raising the platform');
    this.level = new Level(this.assets, this.ripple.texture, this.deckProbe.target.texture);
    this.level.onValve = () => this.playBlast();
    this.level.onDavit = () => this.playEnd();
    this.engine.scene.add(this.level.group);
    this.deckProbe.addHidden(...this.level.deckSurfaces);
    this.waterProbe.addHidden(...this.level.deckSurfaces);
    this.level.renderSize.set(this.engine.postfx.sceneRT.width, this.engine.postfx.sceneRT.height);
    this.player.reset(this.level.spawn);
    this.state = 'menu';
    this.engine.camera.position.set(34, 2, 34);
    this.engine.camera.lookAt(0, 6, 0);

    const build = $('build-info');
    if (build) build.textContent = `three.js r171 · ${this.engine.quality} preset · webgl2`;

    setProgress(1, 'Ready');
    setTimeout(() => {
      $('loading')?.classList.add('fade');
      setTimeout(() => $('loading')?.classList.add('hidden'), 900);
      $('menu')?.classList.remove('hidden');
      const q = new URLSearchParams(location.search);
      if (q.get('skipintro') === '1') {
        this.audio.unlock().then(() => this.audio.startBeds());
        this.startChapter();
        setTimeout(() => this.cutscene.skip(), 120);
      }
    }, 300);
  }

  private bindGlobal() {
    window.addEventListener('resize', () => {
      this.engine.resize();
      if (this.level) {
        this.level.renderSize.set(this.engine.postfx.sceneRT.width, this.engine.postfx.sceneRT.height);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.state === 'play') this.pause();
        else if (this.state === 'paused') this.resume();
      }
      if ((e.code === 'Enter' || e.code === 'Space') && (this.state === 'intro' || this.state === 'blast' || this.state === 'end')) {
        this.cutscene.skip();
      }
    });

    this.canvas.addEventListener('click', () => {
      if (this.state === 'play' && !this.input.isTouch) this.input.requestLock();
    });

    this.input.onPointerLockChange = (locked) => {
      if (!locked && this.state === 'play' && !this.input.isTouch) this.pause();
    };
  }

  private setupUI() {
    const menu = $('menu');
    menu?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (!btn) return;
      const act = btn.dataset.act;
      if (act) this.menuAction(act);
      const q = btn.dataset.q as QualityName | undefined;
      if (q) {
        this.quality = q;
        this.engine.setQuality(q);
        document.querySelectorAll('#opt-quality button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.audio.play('ui', { volume: 0.4 });
      }
    });

    const scale = $<HTMLInputElement>('opt-scale');
    scale?.addEventListener('input', () => {
      const v = Number(scale.value);
      this.engine.setRenderScale(v);
      const out = $('opt-scale-out');
      if (out) out.textContent = `${Math.round(v * 100)}%`;
    });
    $<HTMLInputElement>('opt-grain')?.addEventListener('change', (e) => {
      this.engine.postfx.grain = (e.target as HTMLInputElement).checked ? 0.045 : 0;
    });
    $<HTMLInputElement>('opt-mblur')?.addEventListener('change', (e) => {
      this.engine.postfx.showMotionBlur = (e.target as HTMLInputElement).checked;
    });
    $<HTMLInputElement>('opt-vol')?.addEventListener('change', (e) => {
      this.engine.postfx.showVolumetrics = (e.target as HTMLInputElement).checked;
    });
    $<HTMLInputElement>('opt-rain')?.addEventListener('change', (e) => {
      this.rain.mesh.visible = (e.target as HTMLInputElement).checked;
    });

    $('pause')?.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest('button')?.dataset.act;
      if (act === 'resume') this.resume();
      if (act === 'restart') this.restart();
      if (act === 'quit') this.quitToMenu();
    });
    $('death')?.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest('button')?.dataset.act;
      if (act === 'retry') this.retry();
      if (act === 'quit') this.quitToMenu();
    });
    $('chapter-end')?.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest('button')?.dataset.act;
      if (act === 'replay') this.restart();
    });

    document.querySelectorAll('#opt-quality button').forEach((b) => {
      if ((b as HTMLElement).dataset.q === this.quality) b.classList.add('active');
    });
    const gpu = $('gpu-note');
    if (gpu) {
      gpu.textContent = `Detected: ${this.engine.renderer.capabilities.isWebGL2 ? 'WebGL 2' : 'WebGL'} · ${navigator.hardwareConcurrency ?? 4} threads · preset ${this.quality}`;
    }
    if (this.input.isTouch) $('touch')?.classList.remove('hidden');
  }

  private menuAction(act: string) {
    this.audio.unlock().then(() => this.audio.startBeds());
    this.audio.play('ui', { volume: 0.5 });
    if (act === 'begin') this.startChapter();
    if (act === 'controls' || act === 'settings' || act === 'credits') {
      document.querySelectorAll('.menu-right .panel').forEach((p) => p.classList.add('hidden'));
      $(`panel-${act}`)?.classList.remove('hidden');
    }
  }

  startChapter() {
    $('menu')?.classList.add('hidden');
    $('hud')?.classList.remove('hidden');
    $('letterbox')?.classList.add('on');
    this.state = 'intro';
    document.body.classList.add('cine');
    this.audio.startBeds();
    this.audio.setMusicLevel(0.34);
    this.audio.setAmbientLevel(0.55);
    if (!this.input.isTouch) this.input.requestLock();
    this.player.reset(this.level.spawn);
    this.player.enabled = false;
    this.playIntro();
  }

  private playIntro() {
    const rig = new THREE.Vector3(0, 5, 0);
    const beats: Beat[] = [
      {
        dur: 8,
        from: new THREE.Vector3(46, -8, 38),
        to: new THREE.Vector3(24, 1, 22),
        lookFrom: new THREE.Vector3(0, 4, 0),
        lookTo: new THREE.Vector3(0, 7, -2),
        fov: [40, 46],
        ease: easeOut,
        lines: [
          { at: 0.8, who: 'Narration', text: 'Platform Seven. Two hours past midnight.', hold: 3.4 },
          { at: 4.6, who: 'Narration', text: 'The storm came in from the north-east and stayed.', hold: 3.2 },
        ],
        events: [
          { at: 0.1, fn: () => this.audio.play('whoosh', { volume: 0.3 }) },
          { at: 3.2, fn: () => (this.sky.flash = 0.5) },
        ],
      },
      {
        dur: 7,
        from: new THREE.Vector3(8.2, 9.6, 3.0),
        to: new THREE.Vector3(5.4, 8.8, -0.4),
        lookFrom: new THREE.Vector3(0.6, 7.3, -5.6),
        lookTo: new THREE.Vector3(0.4, 7.2, -5.8),
        fov: [46, 40],
        lines: [
          { at: 0.6, who: 'Narration', text: 'Lucian had four hours left on his shift.', hold: 3.6 },
          { at: 4.4, who: 'Lucian', text: 'Come on, you stubborn thing.', hold: 2.4 },
        ],
      },
      {
        dur: 5,
        from: new THREE.Vector3(3.0, 8.2, -1.4),
        to: new THREE.Vector3(2.4, 7.9, -2.4),
        lookFrom: new THREE.Vector3(0.1, 7.1, -6),
        lookTo: new THREE.Vector3(0.1, 7.05, -6.05),
        fov: [42, 38],
        lines: [{ at: 0.4, who: 'Narration', text: 'One more valve. Then the boat home.', hold: 3 }],
      },
    ];
    this.cutscene.onLine = (l) => this.showLine(l);
    this.cutscene.onFinish = () => {
      this.state = 'play';
      document.body.classList.remove('cine');
      this.player.enabled = true;
      $('letterbox')?.classList.remove('on');
      this.engine.camera.fov = 58;
      this.engine.camera.updateProjectionMatrix();
      this.setObjective('Seat the wellhead valve');
      this.showHint('Hold E to turn the wheel', 4);
    };
    this.cutscene.play(beats);
  }

  private playBlast() {
    this.state = 'blast';
    document.body.classList.add('cine');
    this.player.enabled = false;
    $('letterbox')?.classList.add('on');
    const blastPos = new THREE.Vector3(26, -12, -44);
    const beats: Beat[] = [
      {
        dur: 4.2,
        from: new THREE.Vector3(2.9, 8.2, -1.5),
        to: new THREE.Vector3(2.5, 8.0, -2.3),
        lookFrom: new THREE.Vector3(0.1, 7.05, -6),
        lookTo: new THREE.Vector3(0.1, 7.0, -6.05),
        fov: [40, 44],
        lines: [{ at: 0.3, who: 'Lucian', text: 'Pressure’s climbing. That’s not right.', hold: 2.4 }],
        events: [{ at: 2.6, fn: () => this.audio.play('siren', { volume: 0.25 }) }],
      },
      {
        dur: 3.4,
        from: new THREE.Vector3(31, 5, -18),
        to: new THREE.Vector3(27, 2.5, -26),
        lookFrom: blastPos.clone().add(new THREE.Vector3(0, 4, 0)),
        lookTo: blastPos.clone().add(new THREE.Vector3(0, 10, 0)),
        fov: [52, 60],
        shake: 0.4,
        lines: [{ at: 0.1, who: 'Narration', text: 'Something tore open under the water.', hold: 2.6 }],
        events: [
          {
            at: 0.1,
            fn: () => {
              this.audio.play('blast', { volume: 1 });
              this.blastLight.intensity = 900;
              this.blastLight.position.copy(blastPos);
              this.sky.flash = 1.6;
              this.engine.postfx.flash = 0.85;
              this.spawnBlastPlume(blastPos);
              this.player.cameraShake = 1.4;
            },
          },
        ],
      },
      {
        dur: 6.4,
        from: new THREE.Vector3(5.2, 8.8, -0.4),
        to: new THREE.Vector3(3.4, 8.3, -1.8),
        lookFrom: new THREE.Vector3(-1.2, 6.9, -7),
        lookTo: new THREE.Vector3(-2.6, 6.8, -7.4),
        fov: [46, 40],
        shake: 0.12,
        lines: [
          { at: 0.2, who: 'Radio', text: 'Seven, come in. Seven — we have a breach in the lab deck.', hold: 3.2 },
          { at: 3.4, who: 'Lucian', text: 'Say again? Say again!', hold: 2 },
        ],
        events: [{ at: 1.2, fn: () => this.audio.play('siren', { volume: 0.6 }) }],
      },
      {
        dur: 5.2,
        from: new THREE.Vector3(-3.0, 8.4, -0.9),
        to: new THREE.Vector3(-4.2, 8.0, -2.2),
        lookFrom: new THREE.Vector3(-6.2, 6.9, -5.2),
        lookTo: new THREE.Vector3(-6.8, 6.8, -5.6),
        fov: [44, 42],
        lines: [
          { at: 0.2, who: 'Narration', text: 'The screams started on the deck below.', hold: 2.8 },
          { at: 3.2, who: 'Lucian', text: 'No. No, no, no —', hold: 2 },
        ],
        events: [{ at: 0.6, fn: () => this.audio.play('growl1', { volume: 0.55 }) }],
      },
    ];
    this.cutscene.onLine = (l) => this.showLine(l);
    this.cutscene.onFinish = () => {
      this.state = 'play';
      document.body.classList.remove('cine');
      this.player.enabled = true;
      $('letterbox')?.classList.remove('on');
      this.engine.camera.fov = 58;
      this.engine.camera.updateProjectionMatrix();
      this.checkpoint = 'afterBlast';
      this.setObjective('Reach the lifeboat on the lower deck');
      this.showHint('Follow the deck aft — the stairs are by the containers', 6);
      this.audio.setMusicLevel(0.5);
      this.spawnAftermath();
    };
    this.cutscene.play(beats);
  }

  private playEnd() {
    this.state = 'end';
    document.body.classList.add('cine');
    this.player.enabled = false;
    $('letterbox')?.classList.add('on');
    this.level.releaseLifeboat();
    const boat = this.level.lifeboatMesh?.position.clone() ?? new THREE.Vector3(-16, -6, 14);
    const beats: Beat[] = [
      {
        dur: 6,
        from: new THREE.Vector3(-38.5, -5.4, 36.0),
        to: new THREE.Vector3(-35.5, -6.6, 31.5),
        lookFrom: new THREE.Vector3(-30, -12.4, 26),
        lookTo: new THREE.Vector3(-30, -12.9, 26),
        fov: [50, 46],
        lines: [{ at: 0.4, who: 'Narration', text: 'The boat dropped into a black sea.', hold: 3 }],
        events: [{ at: 0.2, fn: () => this.audio.play('splash', { volume: 0.8 }) }],
      },
      {
        dur: 9,
        from: new THREE.Vector3(-40, -8.5, 46),
        to: new THREE.Vector3(-33, -3.0, 54),
        lookFrom: new THREE.Vector3(-8, 2, 4),
        lookTo: new THREE.Vector3(-2, 9, -2),
        fov: [50, 44],
        ease: easeOut,
        lines: [
          { at: 0.6, who: 'Narration', text: 'Platform Seven burned behind him.', hold: 3.4 },
          { at: 4.6, who: 'Narration', text: 'And the water was not finished with him.', hold: 3.4 },
        ],
        events: [{ at: 2, fn: () => (this.engine.postfx.fade = 0.0) }],
      },
    ];
    this.cutscene.onLine = (l) => this.showLine(l);
    this.cutscene.onFinish = () => {
      this.state = 'complete';
      $('letterbox')?.classList.remove('on');
      $('hud')?.classList.add('hidden');
      $('chapter-end')?.classList.remove('hidden');
      this.input.exitLock();
      this.audio.setMusicLevel(0.18);
    };
    this.cutscene.play(beats);
  }

  private spawnBlastPlume(pos: THREE.Vector3) {
    const tex = puffTexture(21, 0.1);
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        color: i % 3 === 0 ? 0xffb070 : 0x30363c,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: i % 3 === 0 ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const s = new THREE.Sprite(mat);
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 8;
      s.position.set(pos.x + Math.cos(a) * r, pos.y + Math.random() * 22, pos.z + Math.sin(a) * r);
      const sc = 6 + Math.random() * 12;
      s.scale.set(sc, sc * 1.3, 1);
      s.userData.vy = 3 + Math.random() * 7;
      s.userData.life = 0;
      s.userData.max = 6 + Math.random() * 5;
      s.userData.base = sc;
      this.engine.scene.add(s);
      this.smokeSprites.push(s);
    }
  }

  private spawnAftermath() {
    if (this.spawnedAfterBlast) return;
    this.spawnedAfterBlast = true;
    const spawns = [
      new THREE.Vector3(9, 0, 9),
      new THREE.Vector3(-8, 0, 2),
      new THREE.Vector3(2, 0, -9),
      new THREE.Vector3(-6, 6, -3),
      new THREE.Vector3(-12, 0, 8),
    ];
    spawns.forEach((p, i) => this.addZombie(p, i === 2));
  }

  addZombie(pos: THREE.Vector3, elite = false) {
    const z = new Zombie(
      this.level,
      pos,
      {
        onBite: (dmg, from) => this.onPlayerDamage(dmg, from),
        onGroan: (p) => {
          const s = this.audio.spatial(p, this.player.pos, this.player.yaw, 26);
          if (s.volume < 0.03) return;
          const n = 1 + Math.floor(Math.random() * 3);
          this.audio.play(`growl${n}` as 'growl1', {
            volume: 0.55 * s.volume,
            pan: s.pan,
            rate: 0.85 + Math.random() * 0.3,
          });
        },
      },
      elite,
    );
    this.engine.scene.add(z.root);
    this.engine.postfx.track(z.root);
    this.zombies.push(z);
    return z;
  }

  private hitZombie(z: Zombie, dmg: number) {
    const dir = z.pos.clone().sub(this.player.pos).setY(0).normalize();
    z.hit(dmg, dir);
    this.audio.play('hit', { volume: 0.75, rate: 0.9 + Math.random() * 0.25 });
    this.player.cameraShake = Math.min(1.2, this.player.cameraShake + 0.25);
    this.engine.postfx.flash = 0.06;
    this.engine.postfx.flashColor.setRGB(0.6, 0.5, 0.35);
    if (z.dead) {
      this.setObjective(this.objective);
      this.audio.play('bite', { volume: 0.4, rate: 0.7 });
    }
  }

  private onPlayerDamage(amount: number, from: THREE.Vector3) {
    this.damageFlash = Math.min(1, this.damageFlash + amount / 26);
    this.player.cameraShake = Math.min(1.6, this.player.cameraShake + 0.5);
    this.audio.play('bite', { volume: 0.85, rate: 0.95 + Math.random() * 0.1 });
    this.engine.postfx.flash = 0.12;
    this.engine.postfx.flashColor.setRGB(0.55, 0.06, 0.04);
    const dir = from.clone().sub(this.player.pos).setY(0).normalize();
    this.player.vel.addScaledVector(dir, 2.4);
    void amount;
  }

  private onFootstep(pos: THREE.Vector3) {
    this.audio.play('step', {
      volume: 0.32 + Math.random() * 0.08,
      rate: 0.92 + Math.random() * 0.18,
      pan: (Math.random() - 0.5) * 0.2,
    });
    this.ripple.splash(pos.x, pos.z, 0.1, 0.5, 0.07);
  }

  private onDeath() {
    if (this.state === 'dead') return;
    this.state = 'dead';
    this.input.exitLock();
    setTimeout(() => {
      $('death')?.classList.remove('hidden');
    }, 900);
    this.audio.setMusicLevel(0.1);
  }

  private retry() {
    $('death')?.classList.add('hidden');
    this.state = 'play';
    const spawn = this.checkpoint === 'afterBlast' ? new THREE.Vector3(9, 0.2, 10) : this.level.spawn;
    this.player.reset(spawn);
    this.player.enabled = true;
    this.zombies.forEach((z) => this.engine.scene.remove(z.root));
    this.zombies = [];
    this.audio.setMusicLevel(0.5);
    if (this.checkpoint === 'afterBlast') {
      this.spawnedAfterBlast = false;
      this.spawnAftermath();
      this.setObjective('Reach the lifeboat on the lower deck');
    } else {
      this.setObjective('Seat the wellhead valve');
    }
    if (!this.input.isTouch) this.input.requestLock();
  }

  private restart() {
    $('death')?.classList.add('hidden');
    $('chapter-end')?.classList.add('hidden');
    this.zombies.forEach((z) => this.engine.scene.remove(z.root));
    this.zombies = [];
    this.checkpoint = 'start';
    this.spawnedAfterBlast = false;
    this.labTriggered = false;
    this.level.resetLifeboat();
    this.startChapter();
  }

  private quitToMenu() {
    this.state = 'menu';
    $('pause')?.classList.add('hidden');
    $('death')?.classList.add('hidden');
    $('chapter-end')?.classList.add('hidden');
    $('hud')?.classList.add('hidden');
    $('letterbox')?.classList.remove('on');
    $('menu')?.classList.remove('hidden');
    this.input.exitLock();
    this.audio.setMusicLevel(0.3);
  }

  private pause() {
    if (this.state !== 'play') return;
    this.state = 'paused';
    $('pause')?.classList.remove('hidden');
    this.input.exitLock();
    this.audio.setMusicLevel(0.12);
  }

  private resume() {
    if (this.state !== 'paused') return;
    $('pause')?.classList.add('hidden');
    this.state = 'play';
    this.audio.setMusicLevel(0.5);
    if (!this.input.isTouch) this.input.requestLock();
  }

  private setObjective(text: string) {
    this.objective = text;
    const el = $('objective-text');
    if (el) el.textContent = text;
    const obj = $('objective');
    if (obj) {
      obj.style.opacity = '0';
      setTimeout(() => (obj.style.opacity = '1'), 260);
    }
  }

  private showHint(text: string, dur = 4) {
    const el = $('hint');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout((el as HTMLElement & { _t?: number })._t);
    (el as HTMLElement & { _t?: number })._t = window.setTimeout(() => el.classList.add('hidden'), dur * 1000);
  }

  private showLine(line: { who?: string; text: string } | null) {
    const box = $('subtitle');
    const who = $('sub-speaker');
    const txt = $('sub-text');
    if (!box || !who || !txt) return;
    if (!line) {
      box.classList.add('hidden');
      return;
    }
    who.textContent = line.who ?? '';
    txt.innerHTML = line.text.replace(/\*(.*?)\*/g, '<em>$1</em>');
    box.classList.remove('hidden');
  }

  private updateUI(dt: number) {
    if (!this.level) return;
    const hp = $('hp-fill');
    if (hp) hp.style.width = `${Math.max(0, (this.player.health / this.player.maxHealth) * 100)}%`;
    const inf = $('inf-fill');
    if (inf) inf.style.width = `${this.player.infection}%`;
    $('meter-inf')?.classList.toggle('critical', this.player.infection > 55);
    const lh = $('low-health');
    if (lh) lh.style.opacity = this.player.health < 35 ? '1' : '0';
    const dmg = $('damage-flash');
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.8);
    if (dmg) dmg.style.opacity = String(this.damageFlash * 0.9);

    // interaction prompt
    const prompt = $('prompt');
    const ring = $('prompt-ring') as unknown as SVGCircleElement | null;
    if (this.state === 'play') {
      let best: Interactable | null = null;
      let bestD = Infinity;
      for (const it of this.level.interactables) {
        if (!it.enabled) continue;
        const d = it.position.distanceTo(this.player.pos);
        if (d < it.radius && d < bestD) {
          bestD = d;
          best = it;
        }
      }
      if (best !== this.interactTarget) {
        this.interactTarget = best;
        this.interactHold = 0;
        if (best) {
          const pt = $('prompt-text');
          if (pt) pt.textContent = best.prompt;
          prompt?.classList.remove('hidden');
          const key = $('prompt-key');
          if (key) key.textContent = this.input.isTouch ? 'USE' : 'E';
        } else prompt?.classList.add('hidden');
      }
      if (best) {
        if (this.input.isDown('interact')) {
          this.interactHold += dt;
          if (ring) ring.style.strokeDashoffset = String(119.4 * (1 - this.interactHold / best.hold));
          if (this.interactHold >= best.hold) {
            best.onComplete();
            this.interactHold = 0;
            this.interactTarget = null;
            prompt?.classList.add('hidden');
            this.audio.play('ui', { volume: 0.5, rate: 0.7 });
            if (ring) ring.style.strokeDashoffset = '119.4';
          }
        } else {
          this.interactHold = Math.max(0, this.interactHold - dt * 2);
          if (ring) ring.style.strokeDashoffset = String(119.4 * (1 - this.interactHold / best.hold));
        }
      }
    } else if (prompt) {
      prompt.classList.add('hidden');
    }
    void dt;
  }

  update(dt: number) {
    this.time += dt;
    const cam = this.engine.camera;

    if (this.state === 'menu' || this.state === 'boot') {
      this.menuAngle += dt * 0.045;
      const r = 40;
      cam.position.set(Math.cos(this.menuAngle) * r, 2.5 + Math.sin(this.menuAngle * 0.7) * 2, Math.sin(this.menuAngle) * r);
      cam.lookAt(0, 7, 0);
    }

    if (this.state === 'intro' || this.state === 'blast' || this.state === 'end') {
      this.cutscene.update(dt, cam);
    }

    if (this.state === 'play') {
      this.player.update(dt, this.input, this.level, this.zombies, cam, this.player.enabled);
      for (const z of this.zombies) z.update(dt, this.player, this.time);
      this.spawnTimer -= dt;
      if (this.spawnedAfterBlast && this.spawnTimer <= 0) {
        this.spawnTimer = 7;
        const alive = this.zombies.filter((z) => !z.dead).length;
        if (alive < 6) {
          const near = this.level.zombieSpawns.filter((s) => {
            const d = s.pos.distanceTo(this.player.pos);
            return d > 12 && d < 34;
          });
          if (near.length) {
            const pick = near[Math.floor(Math.random() * near.length)];
            this.addZombie(pick.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2)));
          }
        }
      }
      // lab discovery line
      if (!this.labTriggered && this.player.pos.distanceTo(this.level.labDoorPos) < 6) {
        this.labTriggered = true;
        this.showLine({ who: 'Voice log — Dr. Aris', text: 'The sample is active. It is in the water. God forgive me.' });
        this.subtitleTimer = 5;
        this.audio.play('growl2', { volume: 0.35, pan: 0.2 });
      }
      // reached the boat deck
      if (this.player.pos.y < -4 && this.player.pos.distanceTo(this.level.davitPos) < 5) {
        this.setObjective('Release the lifeboat');
      }
    }

    if (this.subtitleTimer > 0) {
      this.subtitleTimer -= dt;
      if (this.subtitleTimer <= 0) this.showLine(null);
    }

    // world update
    this.ripple.update(this.engine.renderer, dt, 0.55);
    this.ocean.material.uniforms.tRipple.value = this.ripple.texture;
    const decksNeedReflection = this.engine.quality === 'high' || this.engine.quality === 'ultra';
    if (decksNeedReflection) {
      this.deckProbe.update(this.engine.renderer, this.engine.scene, cam);
      const du = (this.level.matDeck as THREE.Material & {
        userData: { uniforms?: Record<string, { value: unknown }> };
      }).userData?.uniforms;
      if (du?.uReflection) (du.uReflection.value as THREE.Texture) = this.deckProbe.target.texture;
    }
    this.waterProbe.update(this.engine.renderer, this.engine.scene, cam);
    this.ocean.update(this.time, this.waterProbe.textureMatrix);
    this.sky.update(this.time, cam);
    this.rain.update(this.time, cam);
    if (this.level) {
      this.level.update(dt, this.time, cam);
      this.level.renderSize.set(this.engine.postfx.sceneRT.width, this.engine.postfx.sceneRT.height);
    }

    // smoke plumes
    for (let i = this.smokeSprites.length - 1; i >= 0; i--) {
      const s = this.smokeSprites[i];
      s.userData.life += dt;
      const t = s.userData.life;
      s.position.y += s.userData.vy * dt;
      s.position.x += dt * 1.2;
      const grow = 1 + t * 0.35;
      s.scale.set(s.userData.base * grow, s.userData.base * 1.2 * grow, 1);
      (s.material as THREE.SpriteMaterial).opacity = Math.max(0, 0.55 * (1 - t / s.userData.max));
      if (t > s.userData.max) {
        this.engine.scene.remove(s);
        s.material.dispose();
        this.smokeSprites.splice(i, 1);
      }
    }

    // blast light decay
    if (this.blastLight.intensity > 1) this.blastLight.intensity *= 1 - dt * 1.6;

    // post fx state
    const p = this.engine.postfx;
    p.damage = Math.max(0, p.damage - dt * 1.6) + this.damageFlash * 0.35;
    p.flash = Math.max(0, p.flash - dt * 3.2);
    p.infection = this.player.infection / 100;
    p.exposure = 0.95 + (this.player.health < 35 ? -0.08 : 0);
    p.fade = this.state === 'complete' ? Math.min(1, p.fade + dt * 0.5) : p.fade;

    // fire lights for the volumetric pass
    const fires = this.level ? this.level.fires.slice(0, 4) : [];
    fires.forEach((f, i) => {
      const pos = p.volMat.uniforms.uFirePos.value[i] as THREE.Vector4;
      pos.set(f.pos.x, f.pos.y, f.pos.z, 3.2);
      const col = p.volMat.uniforms.uFireColor.value[i] as THREE.Vector4;
      col.set(1.0, 0.45, 0.16, 1);
    });
    for (let i = fires.length; i < 4; i++) {
      (p.volMat.uniforms.uFirePos.value[i] as THREE.Vector4).set(0, 0, 0, 0);
    }

    // moon projection for god rays
    const moonWorld = cam.position.clone().addScaledVector(this.moonDir, 200);
    const ndc = moonWorld.project(cam);
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    const facing = this.moonDir.dot(fwd);
    p.sunScreen.set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5);
    p.sunVisible = Math.max(0, Math.min(1, (facing - 0.15) * 1.4)) * 0.32;

    this.updateUI(dt);
    this.input.endFrame();
  }

  frame = () => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.update(dt);
    this.engine.render(dt);
    this.raf = requestAnimationFrame(this.frame);
  };

  start() {
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }
}
