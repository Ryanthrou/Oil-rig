import * as THREE from 'three';
import type { QualityPreset } from './Quality';

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMMON = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float linearizeDepth(float d, float near, float far) {
  float z = d * 2.0 - 1.0;
  return (2.0 * near * far) / (far + near - z * (far - near));
}
vec3 acesFilm(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 linearToSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;

const VOLUME_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
varying vec2 vUv;
uniform sampler2D tDepth;
uniform sampler3D tNoise;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec4 uFirePos[4];
uniform vec4 uFireColor[4];
uniform float uTime;
uniform float uSteps;
uniform float uDensity;
uniform float uHeight;
uniform float uFrame;
uniform float uNear;
uniform float uFar;

${COMMON}

float hg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

float smokeDensity(vec3 p) {
  vec3 q = p * 0.055;
  q.y -= uTime * 0.035;
  q.x += uTime * 0.02;
  float n1 = texture(tNoise, q).r;
  float n2 = texture(tNoise, q * 2.4 + vec3(0.31, 0.17, 0.73)).b;
  float base = smoothstep(0.34, 0.86, n1 * 0.62 + n2 * 0.52);
  float heightFade = smoothstep(uHeight, uHeight * 0.25, p.y);
  float d = base * heightFade;
  for (int i = 0; i < 4; i++) {
    vec3 fp = uFirePos[i].xyz;
    float r = uFirePos[i].w;
    if (r <= 0.001) continue;
    float dist = distance(p, fp);
    float blob = smoothstep(r, r * 0.12, dist);
    float swirl = 0.55 + 0.9 * texture(tNoise, q * 3.0 + vec3(uTime * 0.05, -uTime * 0.11, 0.0) + float(i)).g;
    d += blob * swirl * 0.9;
  }
  return clamp(d, 0.0, 1.6) * uDensity;
}

void main() {
  float depth = texture2D(tDepth, vUv).x;
  vec4 clip = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 view = uInvProj * clip;
  view /= view.w;
  vec3 world = (uCamWorld * view).xyz;
  vec3 ray = world - uCamPos;
  float rayLen = length(ray);
  vec3 dir = ray / max(rayLen, 1e-4);
  if (depth >= 0.99999) rayLen = 140.0;

  float jitter = hash12(gl_FragCoord.xy + uFrame * 13.7);
  float stepLen = rayLen / uSteps;
  float t = stepLen * jitter;
  float transmittance = 1.0;
  vec3 scatter = vec3(0.0);
  float phase = hg(dot(dir, -uSunDir), 0.62);

  for (int i = 0; i < 64; i++) {
    if (float(i) >= uSteps || t > rayLen) break;
    vec3 p = uCamPos + dir * t;
    float dens = smokeDensity(p);
    if (dens > 0.001) {
      vec3 light = uSunColor * phase * 0.55 + uAmbient;
      for (int k = 0; k < 4; k++) {
        vec3 fp = uFirePos[k].xyz;
        float r = uFirePos[k].w;
        if (r <= 0.001) continue;
        float d2 = distance(p, fp);
        light += uFireColor[k].rgb * (r * r) / (d2 * d2 + 0.6) * 0.55;
      }
      float extinction = dens * 0.4;
      float stepTrans = exp(-extinction * stepLen);
      scatter += light * dens * (1.0 - stepTrans) * transmittance;
      transmittance *= stepTrans;
    }
    t += stepLen * (1.0 + float(i) * 0.012);
  }
  scatter += uAmbient * 0.02 * (1.0 - transmittance);
  gl_FragColor = vec4(scatter, transmittance);
}
`;

const GODRAY_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDepth;
uniform vec2 uSunScreen;
uniform float uSunVisible;
uniform float uTime;
uniform float uNear;
uniform float uFar;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float d = texture2D(tDepth, vUv).x;
  float sky = step(0.9995, d);
  vec2 delta = (uSunScreen - vUv) / 26.0;
  vec2 uv = vUv;
  float illum = 0.0;
  float decay = 1.0;
  for (int i = 0; i < 26; i++) {
    uv += delta;
    float dd = texture2D(tDepth, clamp(uv, 0.0, 1.0)).x;
    float open = step(0.9995, dd);
    illum += open * decay;
    decay *= 0.955;
  }
  illum /= 26.0;
  vec2 sd = (vUv - uSunScreen) * vec2(1.0, 0.62);
  float dist = length(sd);
  float falloff = pow(max(0.0, 1.0 - dist / 0.34), 3.5);
  float ang = atan(sd.y, sd.x);
  float rays = 0.3 + 0.7 * hash12(vec2(floor(ang * 14.0), 1.0));
  vec3 col = mix(vec3(0.5, 0.66, 1.0), vec3(1.0, 0.8, 0.55), 0.3) * illum * falloff * rays * uSunVisible * sky * 0.22;
  gl_FragColor = vec4(col, 1.0);
}
`;

const BRIGHT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor;
uniform float uThreshold;
uniform float uKnee;
void main() {
  vec3 c = texture2D(tColor, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float contrib = max(soft, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * contrib, 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor;
uniform vec2 uDirection;
void main() {
  vec3 sum = texture2D(tColor, vUv).rgb * 0.2270270270;
  sum += texture2D(tColor, vUv + uDirection * 1.3846153846).rgb * 0.3162162162;
  sum += texture2D(tColor, vUv - uDirection * 1.3846153846).rgb * 0.3162162162;
  sum += texture2D(tColor, vUv + uDirection * 3.2307692308).rgb * 0.0702702703;
  sum += texture2D(tColor, vUv - uDirection * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const FINAL_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tVelocity;
uniform sampler2D tVol;
uniform sampler2D tGod;
uniform sampler2D tBloom;
uniform vec2 uResolution;
uniform float uNear;
uniform float uFar;
uniform float uExposure;
uniform float uMotionBlur;
uniform float uHeatHaze;
uniform float uGrain;
uniform float uVignette;
uniform float uChroma;
uniform float uTime;
uniform float uDamage;
uniform float uDesat;
uniform float uFade;
uniform float uInfection;
uniform vec3 uFlashColor;
uniform float uFlash;

${COMMON}

void main() {
  vec2 uv = vUv;
  vec2 center = uv - 0.5;
  float r2 = dot(center, center);

  float volDensity = 1.0 - texture2D(tVol, uv).a;
  vec2 heatUv = uv;
  if (uHeatHaze > 0.001) {
    float n = hash12(floor(uv * uResolution * 0.35) + floor(uTime * 24.0));
    float n2 = hash12(floor(uv * uResolution * 0.12) + floor(uTime * 12.0));
    vec2 off = vec2(n - 0.5, n2 - 0.5) * 0.0022 * uHeatHaze * smoothstep(0.02, 0.5, volDensity);
    heatUv += off;
  }
  vec2 chromaOff = center * uChroma * (0.35 + r2 * 2.2);

  vec2 vel = texture2D(tVelocity, uv).xy * uMotionBlur;
  float centerDepth = linearizeDepth(texture2D(tDepth, uv).x, uNear, uFar);

  vec3 color;
  if (uMotionBlur > 0.0001 && dot(vel, vel) > 1e-9) {
    vec3 acc = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 9; i++) {
      float t = (float(i) / 8.0 - 0.5) * 1.35;
      vec2 suv = uv + vel * t;
      float d = linearizeDepth(texture2D(tDepth, clamp(suv, 0.001, 0.999)).x, uNear, uFar);
      float w = exp(-abs(d - centerDepth) * 2.2);
      vec3 sc = vec3(
        texture2D(tScene, clamp(suv + chromaOff, 0.001, 0.999)).r,
        texture2D(tScene, clamp(suv, 0.001, 0.999)).g,
        texture2D(tScene, clamp(suv - chromaOff, 0.001, 0.999)).b
      );
      acc += sc * w;
      wsum += w;
    }
    color = acc / max(wsum, 1e-3);
  } else {
    color = vec3(
      texture2D(tScene, clamp(heatUv + chromaOff, 0.001, 0.999)).r,
      texture2D(tScene, clamp(heatUv, 0.001, 0.999)).g,
      texture2D(tScene, clamp(heatUv - chromaOff, 0.001, 0.999)).b
    );
  }

  vec4 vol = texture2D(tVol, uv);
  color = color * mix(1.0, vol.a, 0.25) + vol.rgb * 0.8;
  color += texture2D(tGod, uv).rgb * 1.15;
  color += texture2D(tBloom, uv).rgb * 0.16;

  color *= uExposure;
  color += uFlashColor * uFlash;

  // grade: cool shadows, warm highlights, slight desaturation
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = mix(vec3(luma), color, 1.0 - uDesat);
  color *= mix(vec3(0.84, 0.94, 1.09), vec3(1.03, 1.0, 0.95), smoothstep(0.1, 0.9, luma));
  color = acesFilm(color * 1.05);
  color = pow(color, vec3(1.0 / 2.2));
  color = mix(color, color * color * (3.0 - 2.0 * color), 0.32);
  color = max(color - 0.008, 0.0) * 1.012;
  color = mix(color, vec3(dot(color, vec3(0.299, 0.587, 0.114))), uDamage * 0.45);
  color = mix(color, vec3(0.55, 0.08, 0.06), uDamage * 0.28);

  float vig = smoothstep(0.95, 0.25, length(center) * 1.25);
  color *= mix(1.0, vig, uVignette);

  float grain = hash12(uv * uResolution + fract(uTime) * 517.0) - 0.5;
  color += grain * uGrain;

  // infection creeps in from the edges
  float edge = smoothstep(0.35, 0.85, length(center) * 1.4);
  color = mix(color, color * vec3(0.75, 0.42, 0.38), edge * uInfection * 0.55);

  color = linearToSRGB(clamp(color, 0.0, 1.0));
  color *= 1.0 - uFade;
  gl_FragColor = vec4(color, 1.0);
}
`;

const FXAA_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor;
uniform vec2 uResolution;
void main() {
  vec2 texel = 1.0 / uResolution;
  vec3 rgbNW = texture2D(tColor, vUv + vec2(-1.0, -1.0) * texel).rgb;
  vec3 rgbNE = texture2D(tColor, vUv + vec2(1.0, -1.0) * texel).rgb;
  vec3 rgbSW = texture2D(tColor, vUv + vec2(-1.0, 1.0) * texel).rgb;
  vec3 rgbSE = texture2D(tColor, vUv + vec2(1.0, 1.0) * texel).rgb;
  vec3 rgbM = texture2D(tColor, vUv).rgb;
  vec3 luma = vec3(0.299, 0.587, 0.114);
  float lNW = dot(rgbNW, luma), lNE = dot(rgbNE, luma);
  float lSW = dot(rgbSW, luma), lSE = dot(rgbSE, luma), lM = dot(rgbM, luma);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(0.0312, lMax * 0.125)) {
    gl_FragColor = vec4(rgbM, 1.0);
    return;
  }
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
  float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, -8.0, 8.0) * texel;
  vec3 rgbA = 0.5 * (
    texture2D(tColor, vUv + dir * (1.0 / 3.0 - 0.5)).rgb +
    texture2D(tColor, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (
    texture2D(tColor, vUv + dir * -0.5).rgb +
    texture2D(tColor, vUv + dir * 0.5).rgb);
  float lB = dot(rgbB, luma);
  gl_FragColor = vec4((lB < lMin || lB > lMax) ? rgbA : rgbB, 1.0);
}
`;

interface PostOptions {
  renderer: THREE.WebGLRenderer;
  preset: QualityPreset;
}

export class PostFX {
  renderer: THREE.WebGLRenderer;
  preset: QualityPreset;
  sceneRT: THREE.WebGLRenderTarget;
  velocityRT: THREE.WebGLRenderTarget;
  volRT: THREE.WebGLRenderTarget;
  godRT: THREE.WebGLRenderTarget;
  bloomA: THREE.WebGLRenderTarget;
  bloomB: THREE.WebGLRenderTarget;
  ldrRT: THREE.WebGLRenderTarget;

  private quad: THREE.Mesh;
  private quadScene: THREE.Scene;
  private quadCam: THREE.OrthographicCamera;

  private velMat: THREE.ShaderMaterial;
  volMat: THREE.ShaderMaterial;
  private godMat: THREE.ShaderMaterial;
  private brightMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private finalMat: THREE.ShaderMaterial;
  private fxaaMat: THREE.ShaderMaterial;

  private prevViewProj = new THREE.Matrix4();
  private hasPrev = false;
  private velocityTargets: THREE.Object3D[] = [];
  private frame = 0;
  private width = 1;
  private height = 1;

  sunScreen = new THREE.Vector2(0.5, 0.7);
  sunVisible = 0;
  time = 0;
  exposure = 1.0;
  motionBlurAmount = 0.55;
  heatHaze = 0.6;
  grain = 0.045;
  vignette = 0.75;
  chroma = 0.0025;
  desat = 0.22;
  damage = 0;
  fade = 0;
  infection = 0;
  flash = 0;
  flashColor = new THREE.Color(1.0, 0.55, 0.2);
  showVolumetrics = true;
  showMotionBlur = true;
  showGodRays = true;
  showBloom = true;

  constructor(opts: PostOptions) {
    this.renderer = opts.renderer;
    this.preset = opts.preset;
    const hf: THREE.TextureDataType = THREE.HalfFloatType;

    const depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, {
      type: hf,
      depthTexture,
      depthBuffer: true,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.velocityRT = new THREE.WebGLRenderTarget(1, 1, {
      type: hf,
      depthBuffer: true,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    this.volRT = new THREE.WebGLRenderTarget(1, 1, {
      type: hf,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.godRT = new THREE.WebGLRenderTarget(1, 1, {
      type: hf,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.bloomA = new THREE.WebGLRenderTarget(1, 1, {
      type: hf,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.bloomB = new THREE.WebGLRenderTarget(1, 1, {
      type: hf,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.ldrRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this.velMat = new THREE.ShaderMaterial({
      uniforms: {
        uPrevViewProj: { value: new THREE.Matrix4() },
        uPrevModel: { value: new THREE.Matrix4() },
      },
      vertexShader: /* glsl */ `
        uniform mat4 uPrevViewProj;
        uniform mat4 uPrevModel;
        varying vec4 vCur;
        varying vec4 vPrev;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vCur = projectionMatrix * viewMatrix * world;
          vPrev = uPrevViewProj * uPrevModel * vec4(position, 1.0);
          gl_Position = vCur;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vCur;
        varying vec4 vPrev;
        void main() {
          vec2 a = vCur.xy / max(vCur.w, 1e-5);
          vec2 b = vPrev.xy / max(vPrev.w, 1e-5);
          gl_FragColor = vec4((b - a) * 0.5, 0.0, 1.0);
        }`,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
    });
    this.velMat.onBeforeRender = (_r, _s, _c, _g, obj) => {
      const prev = obj.userData.prevWorld as THREE.Matrix4 | undefined;
      this.velMat.uniforms.uPrevModel.value.copy(prev ?? obj.matrixWorld);
    };

    this.volMat = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: this.sceneRT.depthTexture },
        tNoise: { value: null },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0, -1, 0) },
        uSunColor: { value: new THREE.Color(0.22, 0.28, 0.42) },
        uAmbient: { value: new THREE.Color(0.008, 0.011, 0.017) },
        uFirePos: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
        uFireColor: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
        uTime: { value: 0 },
        uSteps: { value: 32 },
        uDensity: { value: 0.055 },
        uHeight: { value: 15 },
        uFrame: { value: 0 },
        uNear: { value: 0.1 },
        uFar: { value: 500 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: VOLUME_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.godMat = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: this.sceneRT.depthTexture },
        uSunScreen: { value: new THREE.Vector2(0.5, 0.5) },
        uSunVisible: { value: 0 },
        uTime: { value: 0 },
        uNear: { value: 0.1 },
        uFar: { value: 500 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: GODRAY_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.sceneRT.texture },
        uThreshold: { value: 1.35 },
        uKnee: { value: 0.55 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null },
        uDirection: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.finalMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tDepth: { value: this.sceneRT.depthTexture },
        tVelocity: { value: this.velocityRT.texture },
        tVol: { value: this.volRT.texture },
        tGod: { value: this.godRT.texture },
        tBloom: { value: this.bloomA.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uNear: { value: 0.1 },
        uFar: { value: 500 },
        uExposure: { value: 1 },
        uMotionBlur: { value: 0 },
        uHeatHaze: { value: 0.6 },
        uGrain: { value: 0.045 },
        uVignette: { value: 0.75 },
        uChroma: { value: 0.0025 },
        uTime: { value: 0 },
        uDamage: { value: 0 },
        uDesat: { value: 0.22 },
        uFade: { value: 0 },
        uInfection: { value: 0 },
        uFlashColor: { value: new THREE.Color(1, 0.55, 0.2) },
        uFlash: { value: 0 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: FINAL_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.fxaaMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.ldrRT.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: FXAA_FRAG,
      depthTest: false,
      depthWrite: false,
    });
  }

  setNoise(tex: THREE.Texture) {
    this.volMat.uniforms.tNoise.value = tex;
  }

  track(obj: THREE.Object3D) {
    if (!this.velocityTargets.includes(obj)) this.velocityTargets.push(obj);
  }

  untrack(obj: THREE.Object3D) {
    const i = this.velocityTargets.indexOf(obj);
    if (i >= 0) this.velocityTargets.splice(i, 1);
  }

  setSize(w: number, h: number) {
    this.width = Math.max(2, Math.floor(w));
    this.height = Math.max(2, Math.floor(h));
    const p = this.preset;
    this.sceneRT.setSize(this.width, this.height);
    this.velocityRT.setSize(this.width, this.height);
    this.volRT.setSize(
      Math.max(2, Math.floor(this.width * p.volScale)),
      Math.max(2, Math.floor(this.height * p.volScale)),
    );
    this.godRT.setSize(
      Math.max(2, Math.floor(this.width * p.godrayScale)),
      Math.max(2, Math.floor(this.height * p.godrayScale)),
    );
    this.bloomA.setSize(Math.max(2, this.width >> 1), Math.max(2, this.height >> 1));
    this.bloomB.setSize(Math.max(2, this.width >> 1), Math.max(2, this.height >> 1));
    this.ldrRT.setSize(this.width, this.height);
    (this.finalMat.uniforms.uResolution.value as THREE.Vector2).set(this.width, this.height);
    (this.fxaaMat.uniforms.uResolution.value as THREE.Vector2).set(this.width, this.height);
  }

  private draw(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null, clearDepth = false) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.clear(true, clearDepth, clearDepth);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number) {
    const r = this.renderer;
    this.time += dt;
    this.frame++;

    r.setRenderTarget(this.sceneRT);
    r.clear(true, true, true);
    r.render(scene, camera);

    // previous-frame transforms for per-object motion blur
    for (const obj of this.velocityTargets) {
      obj.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const m = (child.userData.prevWorld as THREE.Matrix4) ?? new THREE.Matrix4();
        m.copy(child.matrixWorld);
        child.userData.prevWorld = m;
      });
    }

    if (this.showMotionBlur) {
      this.velMat.uniforms.uPrevViewProj.value.copy(this.hasPrev ? this.prevViewProj : camera.projectionMatrix);
      scene.overrideMaterial = this.velMat;
      r.setRenderTarget(this.velocityRT);
      r.clear(true, true, true);
      r.render(scene, camera);
      scene.overrideMaterial = null;
    }

    const projView = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.prevViewProj.copy(projView);
    this.hasPrev = true;

    const vu = this.volMat.uniforms;
    vu.uInvProj.value.copy(camera.projectionMatrixInverse);
    vu.uCamWorld.value.copy(camera.matrixWorld);
    vu.uCamPos.value.copy(camera.position);
    vu.uNear.value = camera.near;
    vu.uFar.value = camera.far;
    vu.uTime.value = this.time;
    vu.uFrame.value = this.frame % 64;
    vu.uSteps.value = this.preset.volSteps;

    if (this.showVolumetrics) {
      this.draw(this.volMat, this.volRT);
    } else {
      r.setRenderTarget(this.volRT);
      r.setClearColor(0x000000, 1);
      r.clear(true, false, false);
      r.setClearColor(0x000000, 1);
    }

    this.godMat.uniforms.uSunScreen.value.copy(this.sunScreen);
    this.godMat.uniforms.uSunVisible.value = this.showGodRays ? this.sunVisible : 0;
    this.godMat.uniforms.uTime.value = this.time;
    this.godMat.uniforms.uNear.value = camera.near;
    this.godMat.uniforms.uFar.value = camera.far;
    this.draw(this.godMat, this.godRT);

    // bloom: threshold + two separable passes
    this.brightMat.uniforms.uThreshold.value = this.showBloom ? 2.2 : 99.0;
    this.brightMat.uniforms.tColor.value = this.sceneRT.texture;
    this.draw(this.brightMat, this.bloomA);
    this.blurMat.uniforms.tColor.value = this.bloomA.texture;
    this.blurMat.uniforms.uDirection.value.set(1 / this.bloomA.width, 0);
    this.draw(this.blurMat, this.bloomB);
    this.blurMat.uniforms.tColor.value = this.bloomB.texture;
    this.blurMat.uniforms.uDirection.value.set(0, 1 / this.bloomA.height);
    this.draw(this.blurMat, this.bloomA);

    const fu = this.finalMat.uniforms;
    fu.uExposure.value = this.exposure;
    fu.uMotionBlur.value = this.showMotionBlur ? this.motionBlurAmount : 0;
    fu.uHeatHaze.value = this.heatHaze;
    fu.uGrain.value = this.grain;
    fu.uVignette.value = this.vignette;
    fu.uChroma.value = this.chroma;
    fu.uTime.value = this.time;
    fu.uDamage.value = this.damage;
    fu.uDesat.value = this.desat;
    fu.uFade.value = this.fade;
    fu.uInfection.value = this.infection;
    fu.uFlash.value = this.flash;
    (fu.uFlashColor.value as THREE.Color).copy(this.flashColor);
    fu.uNear.value = camera.near;
    fu.uFar.value = camera.far;
    this.draw(this.finalMat, this.ldrRT);

    this.draw(this.fxaaMat, null);
  }
}
