import * as THREE from 'three';

type AnyMat = THREE.Material & {
  onBeforeCompile: (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void;
  customProgramCacheKey?: () => string;
};

export function patchMaterial(
  mat: THREE.Material,
  patch: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
  key: string,
) {
  const m = mat as AnyMat;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = function (shader, renderer) {
    if (prev) prev.call(this, shader, renderer);
    patch(shader);
  };
  m.customProgramCacheKey = () => key;
  return mat;
}

const POM_PARS = /* glsl */ `
uniform sampler2D uAlbedo;
uniform sampler2D uNormalMap;
uniform sampler2D uArmMap;
uniform sampler2D uDispMap;
uniform sampler2D uRipple;
uniform sampler2D uGrime;
uniform sampler2D uReflection;
uniform vec2 uResolution;
uniform float uPomScale;
uniform float uPomSteps;
uniform float uWet;
uniform float uReflStrength;
uniform float uTime;
uniform float uRippleStrength;
uniform vec2 uRippleTexel;
uniform vec2 uUvScale;
uniform float uRoughness;
uniform float uMetalness;
uniform float uAOStrength;
uniform float uNormalScale;
varying vec2 vPomUv;
varying vec3 vWorldPos;

mat3 pomCotangent(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
  mat3 m;
  m[0] = T * invmax;
  m[1] = B * invmax;
  m[2] = N;
  return m;
}
`;

const POM_MARCH = /* glsl */ `
vec2 baseUv = vPomUv * uUvScale;
vec2 pomUv = baseUv;
float pomSurface = 1.0;
float pomAO = 1.0;
vec2 pomDdx = dFdx(baseUv);
vec2 pomDdy = dFdy(baseUv);
{
  vec3 Vv = normalize(vViewPosition);
  mat3 TBN = pomCotangent(normalize(vNormal), -Vv, baseUv);
  vec3 vTS = transpose(TBN) * Vv;
  float steps = max(uPomSteps, 4.0);
  float layerDepth = 1.0 / steps;
  vec2 delta = (vTS.xy / max(vTS.z, 0.42)) * uPomScale * layerDepth;
  vec2 uv = baseUv;
  float curr = 0.0;
  float mapDepth = 1.0;
  for (int i = 0; i < 48; i++) {
    if (float(i) >= steps) break;
    curr += layerDepth;
    uv -= delta;
    mapDepth = textureGrad(uDispMap, uv, pomDdx, pomDdy).r;
    if (mapDepth < curr) break;
  }
  vec2 prevUv = uv + delta;
  float prevDepth = textureGrad(uDispMap, prevUv, pomDdx, pomDdy).r;
  float after = mapDepth - curr;
  float before = prevDepth - (curr - layerDepth);
  float w = clamp(after / (after - before + 1e-5), 0.0, 1.0);
  pomUv = mix(uv, prevUv, w);
  pomSurface = 1.0 - (curr - layerDepth + w * layerDepth);
  pomAO = textureGrad(uArmMap, pomUv, pomDdx, pomDdy).r;
}
`;

const RIPPLE_NORMAL = /* glsl */ `
vec2 ripUv = vWorldPos.xz * 0.34 + vec2(uTime * 0.004, uTime * 0.0027);
float hL = texture2D(uRipple, ripUv - vec2(uRippleTexel.x, 0.0)).r;
float hR = texture2D(uRipple, ripUv + vec2(uRippleTexel.x, 0.0)).r;
float hD = texture2D(uRipple, ripUv - vec2(0.0, uRippleTexel.y)).r;
float hU = texture2D(uRipple, ripUv + vec2(0.0, uRippleTexel.y)).r;
float grime = texture2D(uGrime, vWorldPos.xz * 0.11).r;
float wetMask = clamp(uWet * smoothstep(0.25, 0.72, grime + 0.35), 0.0, 1.0);
vec2 rippleGrad = vec2(hR - hL, hU - hD) * uRippleStrength * wetMask;
`;

export interface PomOptions {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  arm: THREE.Texture;
  disp: THREE.Texture;
  color?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  pomScale?: number;
  pomSteps?: number;
  uvScale?: [number, number];
  wet?: number;
  reflection?: THREE.Texture | null;
  reflStrength?: number;
  grime: THREE.Texture;
  ripple: THREE.Texture;
  rippleStrength?: number;
  aoStrength?: number;
  envMapIntensity?: number;
  side?: THREE.Side;
  clearcoat?: number;
  clearcoatRoughness?: number;
}

/** Physically lit surface with parallax occlusion mapping, wet ripples and planar reflections. */
export function createPomMaterial(o: PomOptions) {
  const mat = new THREE.MeshStandardMaterial({
    color: o.color ?? 0xffffff,
    roughness: o.roughness ?? 0.85,
    metalness: o.metalness ?? 0.2,
    side: o.side ?? THREE.FrontSide,
    envMapIntensity: o.envMapIntensity ?? 0.9,
  });
  const uniforms = {
    uAlbedo: { value: o.albedo },
    uNormalMap: { value: o.normal },
    uArmMap: { value: o.arm },
    uDispMap: { value: o.disp },
    uGrime: { value: o.grime },
    uRipple: { value: o.ripple },
    uReflection: { value: o.reflection ?? null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uPomScale: { value: o.pomScale ?? 0.035 },
    uPomSteps: { value: o.pomSteps ?? 16 },
    uWet: { value: o.wet ?? 0.6 },
    uReflStrength: { value: o.reflStrength ?? 0.0 },
    uTime: { value: 0 },
    uRippleStrength: { value: o.rippleStrength ?? 0.55 },
    uRippleTexel: { value: new THREE.Vector2(1 / 256, 1 / 256) },
    uUvScale: { value: new THREE.Vector2(...(o.uvScale ?? [1, 1])) },
  };
  mat.userData.uniforms = uniforms;
  if (o.reflection) mat.defines = { USE_REFLECTION: '' };

  patchMaterial(
    mat,
    (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vPomUv;\nvarying vec3 vWorldPos;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvPomUv = uv;\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
        );

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${POM_PARS}`)
        .replace(
          '#include <map_fragment>',
          `${POM_MARCH}
           vec3 albedoDetail = textureGrad(uAlbedo, pomUv, pomDdx, pomDdy).rgb;
           float macro = texture2D(uGrime, vWorldPos.xz * 0.035).r;
           float macro2 = texture2D(uGrime, vWorldPos.xz * 0.11 + 0.37).r;
           albedoDetail *= mix(0.55, 1.35, macro) * mix(0.82, 1.12, macro2);
           diffuseColor.rgb *= albedoDetail;\n${RIPPLE_NORMAL}
          diffuseColor.rgb *= mix(1.0, 0.52, wetMask * 0.9);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = mix(uRoughness, uRoughness * 0.28, wetMask);
           roughnessFactor = clamp(roughnessFactor * mix(0.75, 1.12, textureGrad(uArmMap, pomUv, pomDdx, pomDdy).g), 0.03, 1.0);`,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          'float metalnessFactor = clamp(uMetalness * textureGrad(uArmMap, pomUv, pomDdx, pomDdy).b, 0.0, 1.0);',
        )
        .replace(
          '#include <normal_fragment_maps>',
          `mat3 pomTbn = pomCotangent(normalize(vNormal), -normalize(vViewPosition), pomUv);
           vec3 mapN = textureGrad(uNormalMap, pomUv, pomDdx, pomDdy).xyz * 2.0 - 1.0;
           mapN.xy += rippleGrad;
           mapN.xy *= uNormalScale;
           normal = normalize(pomTbn * mapN);`,
        )
        .replace(
          '#include <aomap_fragment>',
          `float ambientOcclusion = mix(1.0, pomAO, uAOStrength);
           reflectedLight.indirectDiffuse *= ambientOcclusion;
           reflectedLight.indirectSpecular *= ambientOcclusion;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `#ifdef USE_REFLECTION
           {
             vec2 suv = gl_FragCoord.xy / uResolution;
             vec2 dist = rippleGrad * 0.035 + vec2(0.0, 0.0);
             vec3 refl = texture2D(uReflection, clamp(suv + dist, 0.001, 0.999)).rgb;
             float f = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 4.0);
             outgoingLight = mix(outgoingLight, outgoingLight * 0.35 + refl * 0.9, f * uReflStrength * wetMask);
           }
           #endif
           #include <opaque_fragment>`,
        );

      shader.uniforms.uRoughness = { value: mat.roughness };
      shader.uniforms.uMetalness = { value: mat.metalness };
      shader.uniforms.uAOStrength = { value: o.aoStrength ?? 0.85 };
    },
    'pom-' + (o.reflection ? 'refl' : 'plain') + (o.side ?? 0),
  );
  return mat;
}

const FLAKE_PARS = /* glsl */ `
uniform sampler2D uFlakeAlbedo;
uniform sampler2D uFlakeArm;
uniform sampler2D uWearMask;
uniform vec3 uFlakeColor;
uniform vec3 uPaint;
uniform float uFlakeStrength;
uniform float uFlakeScale;
uniform float uWear;
uniform vec2 uFlakeUvScale;
varying vec2 vFlakeUv;
varying vec3 vFlakeWorld;

float flakeHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
`;

export interface FlakeOptions {
  albedo: THREE.Texture;
  arm: THREE.Texture;
  wear: THREE.Texture;
  color?: THREE.ColorRepresentation;
  flakeColor?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  flakeStrength?: number;
  flakeScale?: number;
  wearAmount?: number;
  uvScale?: [number, number];
  normalMap?: THREE.Texture | null;
}

/**
 * Car-paint style surface: clearcoat over a metallic base with procedural flake
 * and a wear mask that exposes the primer and rust underneath.
 */
export function createFlakeMaterial(o: FlakeOptions) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: o.roughness ?? 0.42,
    metalness: o.metalness ?? 0.35,
    clearcoat: o.clearcoat ?? 0.85,
    clearcoatRoughness: o.clearcoatRoughness ?? 0.08,
    envMapIntensity: 0.55,
  });
  const uniforms = {
    uFlakeAlbedo: { value: o.albedo },
    uFlakeArm: { value: o.arm },
    uWearMask: { value: o.wear },
    uFlakeColor: { value: new THREE.Color(o.flakeColor ?? 0xffffff) },
    uPaint: { value: new THREE.Color(o.color ?? 0x3f4a52) },
    uFlakeStrength: { value: o.flakeStrength ?? 0.16 },
    uFlakeScale: { value: o.flakeScale ?? 340 },
    uWear: { value: o.wearAmount ?? 0.45 },
    uFlakeUvScale: { value: new THREE.Vector2(...(o.uvScale ?? [1, 1])) },
  };
  mat.userData.uniforms = uniforms;
  mat.userData.baseColor = new THREE.Color(o.color ?? 0x3f4a52);

  patchMaterial(
    mat,
    (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFlakeUv;\nvarying vec3 vFlakeWorld;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvFlakeUv = uv;\nvFlakeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FLAKE_PARS}`)
        .replace(
          '#include <map_fragment>',
          `vec2 fUv = vFlakeUv * uFlakeUvScale;
           vec3 paint = uPaint * texture2D(uFlakeAlbedo, fUv).rgb;
           float wear = smoothstep(1.0 - uWear, 1.0 - uWear + 0.18, texture2D(uWearMask, fUv * 2.0).r);
           vec3 primer = vec3(0.16, 0.15, 0.14);
           diffuseColor.rgb *= mix(paint, primer, wear * 0.85);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = mix(roughness, 0.82, wear * 0.85);
           roughnessFactor *= mix(0.7, 1.25, texture2D(uFlakeArm, fUv).g);`,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `float metalnessFactor = mix(metalness, 0.05, wear);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `vec3 wp = vFlakeWorld * uFlakeScale;
           vec3 cell = floor(wp);
           vec3 jitter = vec3(flakeHash(cell), flakeHash(cell + 13.0), flakeHash(cell + 37.0)) - 0.5;
           float flakeMask = step(0.4, flakeHash(cell + 7.0)) * (1.0 - wear);
           normal = normalize(normal + vec3(jitter.xy, 0.0) * uFlakeStrength * flakeMask);`,
        )
        .replace(
          '#include <clearcoat_normal_fragment_begin>',
          `#include <clearcoat_normal_fragment_begin>
           clearcoatNormal = normalize(clearcoatNormal + vec3(jitter.xy, 0.0) * uFlakeStrength * 0.35 * flakeMask);`,
        );
    },
    'flake',
  );
  return mat;
}

const TRANS_PARS = /* glsl */ `
uniform sampler2D uTransAlbedo;
uniform sampler2D uTransArm;
uniform vec3 uTransTint;
uniform vec2 uTransUvScale;
uniform vec3 uTransColor;
uniform float uThickness;
uniform float uSheen;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vTransWorld;
varying vec3 vTransNormal;
varying vec2 vTransUv;
`;

export interface TranslucentOptions {
  albedo: THREE.Texture;
  arm: THREE.Texture;
  alphaMap?: THREE.Texture | null;
  color?: THREE.ColorRepresentation;
  transmissionColor?: THREE.ColorRepresentation;
  thickness?: number;
  roughness?: number;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  sheen?: number;
  uvScale?: [number, number];
}

/** Cloth and foliage: wrapped diffuse plus back-lit transmission. */
export function createTranslucentMaterial(o: TranslucentOptions) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: o.roughness ?? 0.92,
    metalness: 0,
    side: o.side ?? THREE.DoubleSide,
    transparent: o.transparent ?? false,
    alphaMap: o.alphaMap ?? null,
    alphaTest: o.alphaMap ? 0.42 : 0,
    envMapIntensity: 0.55,
  });
  const uniforms = {
    uTransAlbedo: { value: o.albedo },
    uTransArm: { value: o.arm },
    uTransColor: { value: new THREE.Color(o.transmissionColor ?? 0xffb066) },
    uThickness: { value: o.thickness ?? 0.6 },
    uSheen: { value: o.sheen ?? 0.4 },
    uTransTint: { value: new THREE.Color(o.color ?? 0xb0a48c) },
    uTransUvScale: { value: new THREE.Vector2(...(o.uvScale ?? [1, 1])) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(0xffffff) },
  };
  mat.userData.uniforms = uniforms;
  mat.userData.baseColor = new THREE.Color(o.color ?? 0xb0a48c);

  patchMaterial(
    mat,
    (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTransWorld;\nvarying vec3 vTransNormal;\nvarying vec2 vTransUv;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vTransWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vTransNormal = normalize(mat3(modelMatrix) * objectNormal);
           vTransUv = uv;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${TRANS_PARS}`)
        .replace(
          '#include <map_fragment>',
          `vec2 tUv = vTransUv * uTransUvScale;
           diffuseColor.rgb *= texture2D(uTransAlbedo, tUv).rgb * uTransTint;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          'float roughnessFactor = clamp(roughness * texture2D(uTransArm, tUv).g, 0.15, 1.0);',
        )
        .replace(
          '#include <opaque_fragment>',
          `vec3 transV = normalize(cameraPosition - vTransWorld);
           float back = pow(saturate(dot(-uSunDir, transV)), 2.2);
           float thin = 0.35 + 0.65 * (1.0 - abs(dot(normalize(vTransNormal), transV)));
           outgoingLight += uTransColor * uSunColor * diffuseColor.rgb * back * thin * uThickness;
           float fres = pow(1.0 - saturate(dot(normalize(vTransNormal), transV)), 3.0);
           outgoingLight += uTransColor * fres * uSheen * 0.12;
           #include <opaque_fragment>`,
        );
      shader.uniforms.uTransTint = { value: mat.userData.baseColor };
    },
    'trans',
  );
  return mat;
}
