import * as THREE from 'three';

const SIM_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tPrev;
uniform vec2 uTexel;
uniform float uDamping;
uniform float uSpeed;
uniform vec4 uDrops[10];
uniform float uDropCount;
void main() {
  vec4 c = texture2D(tPrev, vUv);
  float h = c.r;
  float hp = c.g;
  float l = texture2D(tPrev, vUv - vec2(uTexel.x, 0.0)).r;
  float r = texture2D(tPrev, vUv + vec2(uTexel.x, 0.0)).r;
  float d = texture2D(tPrev, vUv - vec2(0.0, uTexel.y)).r;
  float u = texture2D(tPrev, vUv + vec2(0.0, uTexel.y)).r;
  float lap = (l + r + d + u) - 4.0 * h;
  float nh = (2.0 * h - hp) + lap * uSpeed;
  nh *= uDamping;
  for (int i = 0; i < 10; i++) {
    if (float(i) >= uDropCount) break;
    vec2 duv = vUv - uDrops[i].xy;
    duv.x -= floor(duv.x + 0.5);
    duv.y -= floor(duv.y + 0.5);
    float dist = length(duv);
    nh -= smoothstep(uDrops[i].w, 0.0, dist) * uDrops[i].z;
  }
  gl_FragColor = vec4(clamp(nh, -0.5, 0.5), h, 0.0, 1.0);
}
`;

/** GPU height-field wave simulation, used for rain ripples on wet surfaces. */
export class RippleSim {
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private mat: THREE.ShaderMaterial;
  private quad: THREE.Mesh;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private drops = Array.from({ length: 10 }, () => new THREE.Vector4());
  private dropCount = 0;
  private acc = 0;
  texture: THREE.Texture;
  readonly resolution: number;

  constructor(resolution: number) {
    this.resolution = resolution;
    const opts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
    };
    this.a = new THREE.WebGLRenderTarget(resolution, resolution, opts);
    this.b = new THREE.WebGLRenderTarget(resolution, resolution, opts);
    this.texture = this.a.texture;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tPrev: { value: null },
        uTexel: { value: new THREE.Vector2(1 / resolution, 1 / resolution) },
        uDamping: { value: 0.986 },
        uSpeed: { value: 0.34 },
        uDrops: { value: this.drops },
        uDropCount: { value: 0 },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: SIM_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  reset(renderer: THREE.WebGLRenderer) {
    for (const rt of [this.a, this.b]) {
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 1);
  }

  private push(uvX: number, uvY: number, strength: number, radius: number) {
    if (this.dropCount >= 10) return;
    this.drops[this.dropCount++].set(
      uvX - Math.floor(uvX),
      uvY - Math.floor(uvY),
      strength,
      radius,
    );
  }

  /** World-space splash; the ripple field tiles every 1/scale units. */
  splash(worldX: number, worldZ: number, strength = 0.12, scale = 0.5, radius = 0.06) {
    this.push(worldX * scale, worldZ * scale, strength, radius);
  }

  update(renderer: THREE.WebGLRenderer, dt: number, rainRate = 0) {
    this.acc += dt;
    if (rainRate > 0) {
      const n = Math.min(4, Math.floor(this.acc * 60 * rainRate));
      for (let i = 0; i < n; i++) {
        this.push(Math.random(), Math.random(), 0.035 + Math.random() * 0.05, 0.035);
      }
      if (n > 0) this.acc = 0;
    }
    this.mat.uniforms.uDropCount.value = this.dropCount;
    this.mat.uniforms.tPrev.value = this.a.texture;
    this.quad.material = this.mat;
    renderer.setRenderTarget(this.b);
    renderer.render(this.scene, this.cam);
    const t = this.a;
    this.a = this.b;
    this.b = t;
    this.texture = this.a.texture;
    this.dropCount = 0;
    renderer.setRenderTarget(null);
  }
}
