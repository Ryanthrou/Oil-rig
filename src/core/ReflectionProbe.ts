import * as THREE from 'three';

const REFLECT_VERT = /* glsl */ `
uniform mat4 uTextureMatrix;
varying vec4 vReflUv;
varying vec3 vWorldPos;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vReflUv = uTextureMatrix * world;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/** Renders the scene mirrored through a horizontal plane for dynamic reflections. */
export class ReflectionProbe {
  target: THREE.WebGLRenderTarget;
  camera = new THREE.PerspectiveCamera();
  textureMatrix = new THREE.Matrix4();
  clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private bias = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1,
  );
  private normal = new THREE.Vector3(0, 1, 0);
  private hidden: THREE.Object3D[] = [];
  enabled = true;

  constructor(resolution: number, private planeY: number) {
    this.target = new THREE.WebGLRenderTarget(resolution, resolution, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
  }

  addHidden(...objs: THREE.Object3D[]) {
    this.hidden.push(...objs);
  }

  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    if (!this.enabled) return;
    const mirror = new THREE.Vector3(0, this.planeY, 0);
    const camPos = camera.getWorldPosition(new THREE.Vector3());
    const rotation = new THREE.Matrix4().extractRotation(camera.matrixWorld);

    const view = mirror.clone().sub(camPos);
    view.reflect(this.normal).negate();
    view.add(mirror);

    const lookAtPosition = new THREE.Vector3(0, 0, -1).applyMatrix4(rotation).add(camPos);
    const lookAt = mirror.clone().sub(lookAtPosition);
    lookAt.reflect(this.normal).negate();
    lookAt.add(mirror);

    this.camera.position.copy(view);
    this.camera.up.set(0, 1, 0).applyMatrix4(rotation);
    this.camera.up.reflect(this.normal);
    this.camera.lookAt(lookAt);
    this.camera.far = camera.far;
    this.camera.near = camera.near;
    this.camera.fov = camera.fov;
    this.camera.aspect = camera.aspect;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();

    this.textureMatrix.copy(this.bias);
    this.textureMatrix.multiply(this.camera.projectionMatrix);
    this.textureMatrix.multiply(this.camera.matrixWorldInverse);

    const prevPlanes = renderer.clippingPlanes;
    this.clipPlane.set(this.normal, -this.planeY + 0.02);
    renderer.clippingPlanes = [this.clipPlane];
    for (const o of this.hidden) o.visible = false;
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, true);
    renderer.render(scene, this.camera);
    for (const o of this.hidden) o.visible = true;
    renderer.clippingPlanes = prevPlanes;
    renderer.setRenderTarget(null);
  }
}

export { REFLECT_VERT };
