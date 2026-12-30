import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { PostFX } from './PostFX';
import { PRESETS, type QualityName, type QualityPreset } from './Quality';

export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  csm: CSM;
  postfx: PostFX;
  quality: QualityName;
  preset: QualityPreset;
  userScale = 1;
  private canvas: HTMLCanvasElement;
  private resizeQueued = false;

  constructor(canvas: HTMLCanvasElement, quality: QualityName) {
    this.canvas = canvas;
    this.quality = quality;
    this.preset = PRESETS[quality];

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x05070a, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = true;

    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.08, 420);
    this.camera.position.set(0, 3, 12);

    this.scene.fog = new THREE.FogExp2(0x070c12, 0.0155);

    this.csm = new CSM({
      maxFar: this.preset.shadowFar,
      cascades: this.preset.cascades,
      mode: 'practical',
      parent: this.scene,
      shadowMapSize: this.preset.shadowMapSize,
      lightDirection: new THREE.Vector3(-0.35, -0.78, -0.52).normalize(),
      camera: this.camera,
      lightIntensity: 0.2,
      lightMargin: 40,
    });
    this.csm.fade = true;

    this.postfx = new PostFX({ renderer: this.renderer, preset: this.preset });

    window.addEventListener('resize', () => this.queueResize());
    window.addEventListener('orientationchange', () => this.queueResize());
    this.resize();
  }

  private queueResize() {
    if (this.resizeQueued) return;
    this.resizeQueued = true;
    requestAnimationFrame(() => {
      this.resizeQueued = false;
      this.resize();
    });
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.preset.pixelRatioCap);
    const scale = this.preset.renderScale * this.userScale;
    const rw = Math.max(320, Math.floor(w * dpr * scale));
    const rh = Math.max(240, Math.floor(h * dpr * scale));
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(rw, rh, false);
    this.camera.aspect = w / h;
    // portrait phones need a wider vertical FOV to keep the horizontal framing usable
    this.camera.fov = this.camera.aspect < 1.1 ? 74 : 58;
    this.camera.updateProjectionMatrix();
    this.postfx.setSize(rw, rh);
  }

  setRenderScale(scale: number) {
    this.userScale = scale;
    this.resize();
  }

  setQuality(q: QualityName) {
    this.quality = q;
    this.preset = PRESETS[q];
    this.postfx.preset = this.preset;
    this.csm.cascades = this.preset.cascades;
    this.csm.shadowMapSize = this.preset.shadowMapSize;
    this.csm.maxFar = this.preset.shadowFar;
    this.csm.updateFrustums();
    this.resize();
  }

  render(dt: number) {
    this.csm.update();
    this.csm.updateUniforms();
    this.postfx.render(this.scene, this.camera, dt);
  }
}
