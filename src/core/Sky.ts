import * as THREE from 'three';

const SKY_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tClouds;
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform float uTime;
uniform float uFlash;
uniform float uLightningDir;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float phi = atan(d.z, d.x) / 6.2831853 + 0.5;
  float theta = acos(clamp(d.y, -1.0, 1.0)) / 3.14159265;
  vec2 uv = vec2(phi, theta);

  float c1 = texture2D(tClouds, uv * vec2(0.9, 1.6) + vec2(uTime * 0.0016, 0.0)).r;
  float c2 = texture2D(tClouds, uv * vec2(2.1, 3.1) + vec2(uTime * 0.0034, 0.07)).g;
  float c3 = texture2D(tClouds, uv * vec2(5.3, 6.7) - vec2(uTime * 0.005, 0.0)).b;
  float c4 = texture2D(tClouds, uv * vec2(11.0, 13.0) + vec2(0.0, uTime * 0.006)).r;

  float up = smoothstep(-0.05, 0.55, d.y);
  vec3 col = mix(uHorizon, uZenith, up);

  float cloud = c1 * 0.5 + c2 * 0.28 + c3 * 0.15 + c4 * 0.07;
  float cloudMask = smoothstep(0.42, 0.72, cloud);
  float wisp = smoothstep(0.52, 0.74, c3 * 0.6 + c4 * 0.4);
  float poleFade = smoothstep(1.0, 0.72, abs(d.y));
  float horizonFade = smoothstep(-0.02, 0.16, d.y);
  cloudMask *= poleFade * mix(0.45, 1.0, horizonFade);
  vec3 cloudCol = mix(vec3(0.0028, 0.0036, 0.0052), vec3(0.0135, 0.0165, 0.022), cloud * 1.1);
  cloudCol += vec3(0.006, 0.0075, 0.010) * wisp * horizonFade;
  col = mix(col, cloudCol, cloudMask * 0.94);

  float md = max(dot(d, uMoonDir), 0.0);
  float glow = pow(md, 420.0) * 0.75 + pow(md, 26.0) * 0.022 + pow(md, 6.0) * 0.003;
  col += uMoonColor * glow * (1.0 - cloudMask * 0.6);

  float lightning = pow(max(dot(d, normalize(vec3(cos(uLightningDir), 0.35, sin(uLightningDir)))), 0.0), 3.0);
  col += vec3(0.55, 0.62, 0.8) * uFlash * (0.25 + cloudMask * 1.6) * (0.35 + lightning);

  float horizonHaze = 1.0 - smoothstep(0.0, 0.18, abs(d.y));
  col = mix(col, uHorizon * 1.1, horizonHaze * 0.5);

  gl_FragColor = vec4(col, 1.0);
}
`;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export class Sky {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  flash = 0;
  lightningDir = 0;

  constructor(clouds: THREE.Texture, moonDir: THREE.Vector3) {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tClouds: { value: clouds },
        uMoonDir: { value: moonDir.clone().normalize() },
        uMoonColor: { value: new THREE.Color(0.72, 0.8, 1.0) },
        uHorizon: { value: new THREE.Color(0x060b10) },
        uZenith: { value: new THREE.Color(0x03050a) },
        uTime: { value: 0 },
        uFlash: { value: 0 },
        uLightningDir: { value: 0 },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(420, 48, 32), this.material);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
    this.mesh.userData.noVelocity = true;
  }

  update(time: number, camera: THREE.Camera) {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uFlash.value = this.flash;
    this.material.uniforms.uLightningDir.value = this.lightningDir;
    this.mesh.position.copy(camera.position);
    this.flash *= 0.9;
  }
}
