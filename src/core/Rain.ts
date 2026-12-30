import * as THREE from 'three';

const RAIN_VERT = /* glsl */ `
uniform float uTime;
uniform vec3 uCamPos;
uniform float uHeight;
uniform float uArea;
uniform float uWind;
attribute float aSpeed;
attribute float aLength;
attribute float aPhase;
varying float vAlpha;

void main() {
  vec3 base = position;
  float fall = mod(base.y - uTime * aSpeed, uHeight);
  vec3 world;
  world.x = mod(base.x + uCamPos.x, uArea) - uArea * 0.5 + uCamPos.x;
  world.z = mod(base.z + uCamPos.z, uArea) - uArea * 0.5 + uCamPos.z;
  world.y = uCamPos.y + fall - uHeight * 0.45;
  world += vec3(uWind * fall * 0.05, 0.0, uWind * fall * 0.02);
  float streak = aLength;
  vec3 dir = normalize(vec3(uWind * 0.16, -1.0, uWind * 0.07));
  world += dir * streak * aPhase;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  vAlpha = smoothstep(90.0, 8.0, length(mv.xyz));
  gl_Position = projectionMatrix * mv;
}
`;

const RAIN_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
varying float vAlpha;
void main() {
  gl_FragColor = vec4(uColor, vAlpha * 0.11);
}
`;

export class Rain {
  mesh: THREE.LineSegments;
  material: THREE.ShaderMaterial;

  constructor(count: number, area = 70) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 2 * 3);
    const speed = new Float32Array(count * 2);
    const length = new Float32Array(count * 2);
    const phase = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = Math.random() * area;
      const y = Math.random() * 40;
      const z = Math.random() * area;
      const sp = 26 + Math.random() * 22;
      const len = 0.22 + Math.random() * 0.3;
      for (let k = 0; k < 2; k++) {
        const idx = (i * 2 + k) * 3;
        pos[idx] = x;
        pos[idx + 1] = y;
        pos[idx + 2] = z;
        speed[i * 2 + k] = sp;
        length[i * 2 + k] = len;
        phase[i * 2 + k] = k;
      }
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    geo.setAttribute('aLength', new THREE.BufferAttribute(length, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uHeight: { value: 40 },
        uArea: { value: area },
        uWind: { value: 0.6 },
        uColor: { value: new THREE.Color(0.62, 0.7, 0.8) },
      },
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.LineSegments(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.userData.noVelocity = true;
    this.mesh.renderOrder = 20;
  }

  update(time: number, camera: THREE.Camera) {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uCamPos.value.copy(camera.position);
  }
}
