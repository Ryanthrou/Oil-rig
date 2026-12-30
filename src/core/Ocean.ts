import * as THREE from 'three';
import type { ReflectionProbe } from './ReflectionProbe';
import { REFLECT_VERT } from './ReflectionProbe';

const OCEAN_VERT = /* glsl */ `
uniform float uTime;
uniform mat4 uReflUv;
varying vec4 vReflUv;
uniform vec4 uWaves[6];
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vCrest;

void main() {
  vec3 p = vec3(position.x, 0.0, position.z);
  vec3 tangent = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);
  float height = 0.0;
  float crest = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 w = uWaves[i];
    vec2 dir = normalize(w.xy);
    float wl = w.z;
    float steep = w.w;
    float k = 6.28318 / wl;
    float c = sqrt(9.81 / k);
    float f = k * (dot(dir, p.xz) - c * uTime);
    float a = steep / k;
    p.x += dir.x * a * cos(f);
    p.z += dir.y * a * cos(f);
    p.y += a * sin(f);
    height += a * sin(f);
    crest = max(crest, sin(f));
    tangent += vec3(-dir.x * dir.x * steep * sin(f), dir.x * steep * cos(f), -dir.x * dir.y * steep * sin(f));
    binormal += vec3(-dir.x * dir.y * steep * sin(f), dir.y * steep * cos(f), -dir.y * dir.y * steep * sin(f));
  }
  vec3 n = normalize(cross(binormal, tangent));
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorld = world.xyz;
  vNormalW = n;
  vCrest = height;
  vReflUv = uReflUv * world;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const OCEAN_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
varying vec4 vReflUv;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform sampler2D tReflection;
uniform sampler2D tFoam;
uniform sampler2D tRipple;
uniform vec4 uPillars[5];
uniform float uReflectionStrength;
uniform float uFoamAmount;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vCrest;

float ggx(vec3 n, vec3 v, vec3 l, float rough) {
  vec3 h = normalize(v + l);
  float a = rough * rough;
  float ndh = max(dot(n, h), 0.0);
  float d = a / (3.14159 * pow(ndh * ndh * (a - 1.0) + 1.0, 2.0));
  float ndl = max(dot(n, l), 0.0);
  float ndv = max(dot(n, v), 0.0);
  float k = a * 0.5;
  float g = (ndl / (ndl * (1.0 - k) + k)) * (ndv / (ndv * (1.0 - k) + k));
  return d * g / max(4.0 * ndv * ndl, 1e-3) * ndl;
}

void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 N = normalize(vNormalW);

  vec2 d1 = vWorld.xz * 0.09 + vec2(uTime * 0.013, uTime * 0.021);
  vec2 d2 = vWorld.xz * 0.31 - vec2(uTime * 0.031, uTime * 0.017);
  float n1 = texture2D(tRipple, d1).r;
  float n2 = texture2D(tRipple, d2).r;
  N = normalize(N + vec3(n1, 0.0, n2) * 0.22);

  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);

  vec3 refl = vec3(0.0);
  #ifdef USE_REFLECTION
    vec4 ruv = vReflUv;
    vec2 suv = ruv.xy / max(ruv.w, 1e-4);
    suv += N.xz * 0.055;
    refl = texture2D(tReflection, clamp(suv, 0.002, 0.998)).rgb;
  #endif

  float crest = clamp(vCrest * 0.55 + 0.45, 0.0, 1.4);
  vec3 body = mix(uDeepColor, uShallowColor, smoothstep(0.2, 1.2, crest));

  vec3 L = -uSunDir;
  float spec = ggx(N, V, L, 0.1) * 1.2;
  vec3 sunSpec = uSunColor * spec;

  float foamTex = texture2D(tFoam, vWorld.xz * 0.09 + vec2(uTime * 0.012, -uTime * 0.009)).a;
  float foam = smoothstep(1.05, 1.55, vCrest * 1.15) * uFoamAmount;
  for (int i = 0; i < 5; i++) {
    float r = uPillars[i].w;
    if (r <= 0.0) continue;
    float d = distance(vWorld.xz, uPillars[i].xz);
    foam += smoothstep(r * 2.4, r * 0.6, d) * (0.5 + foamTex * 0.8) * uFoamAmount * 1.4;
  }
  foam = clamp(foam, 0.0, 1.0);

  vec3 col = mix(body, refl, clamp(fres * uReflectionStrength, 0.0, 1.0));
  col += sunSpec;
  col = mix(col, vec3(0.82, 0.86, 0.9) * (0.35 + 0.65 * fres), foam * 0.85);

  float dist = length(cameraPosition - vWorld);
  float fog = 1.0 - exp(-dist * 0.0075);
  col = mix(col, uFogColor, clamp(fog, 0.0, 0.96));

  gl_FragColor = vec4(col, 1.0);
}
`;

export interface OceanOptions {
  level: number;
  reflection: ReflectionProbe;
  foam: THREE.Texture;
  ripple: THREE.Texture;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  fogColor: THREE.Color;
}

export class Ocean {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  level: number;

  constructor(o: OceanOptions) {
    this.level = o.level;
    const geo = new THREE.PlaneGeometry(900, 900, 300, 300);
    geo.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uWaves: {
          value: [
            new THREE.Vector4(0.9, 0.42, 64, 0.16),
            new THREE.Vector4(-0.35, 0.94, 38, 0.14),
            new THREE.Vector4(0.62, -0.78, 23.0, 0.12),
            new THREE.Vector4(-0.94, 0.32, 14.0, 0.09),
            new THREE.Vector4(0.2, 0.98, 14.0, 0.0),
            new THREE.Vector4(-0.55, -0.83, 14.0, 0.0),
          ],
        },
        uDeepColor: { value: new THREE.Color(0x02060a) },
        uShallowColor: { value: new THREE.Color(0x0a1c24) },
        uFogColor: { value: o.fogColor.clone() },
        uSunDir: { value: o.sunDir.clone() },
        uSunColor: { value: o.sunColor.clone() },
        tReflection: { value: o.reflection.target.texture },
        tFoam: { value: o.foam },
        tRipple: { value: o.ripple },
        uReflUv: { value: new THREE.Matrix4() },
        uReflectionStrength: { value: 0.8 },
        uFoamAmount: { value: 0.1 },
        uPillars: {
          value: [
            new THREE.Vector4(-14, 0, -6, 2.2),
            new THREE.Vector4(13, 0, 8, 2.0),
            new THREE.Vector4(2, 0, -13, 1.8),
            new THREE.Vector4(-6, 0, 12, 1.6),
            new THREE.Vector4(0, 0, 0, 0),
          ],
        },
      },
      vertexShader: OCEAN_VERT,
      fragmentShader: OCEAN_FRAG,
      defines: { USE_REFLECTION: '' },
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.y = o.level;
    this.mesh.frustumCulled = false;
    this.mesh.userData.noVelocity = true;
    this.mesh.renderOrder = -5;
  }

  update(time: number, reflMatrix: THREE.Matrix4) {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uReflUv.value.copy(reflMatrix);
  }
}
