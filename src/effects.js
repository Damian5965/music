// Частицы: пыль из-под лап, звёздочки от укусов, брызги воды, сердечки/дым.
import * as THREE from 'three';
import { makeSoftCircleTexture, makeStarTexture } from './textures.js';
import { rand, TAU } from './utils.js';

const VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  uniform float uScale;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(0.1, -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor * t.rgb, a);
  }
`;

class ParticlePool {
  constructor(scene, { capacity = 256, texture, sizeScale = 1, additive = false } = {}) {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.color = new Float32Array(capacity * 3);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.sStart = new Float32Array(capacity);
    this.sEnd = new Float32Array(capacity);
    this.aStart = new Float32Array(capacity);
    this.cursor = 0;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: texture }, uScale: { value: 600 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.sizeScale = sizeScale;
  }

  spawn({ x, y, z, vx = 0, vy = 0, vz = 0, life = 1, size0 = 0.3, size1 = 0.9, color = [1, 1, 1], alpha = 1, gravity = 0, drag = 0 }) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.sStart[i] = size0;
    this.sEnd[i] = size1;
    this.aStart[i] = alpha;
    this.grav[i] = gravity;
    this.drag[i] = drag;
    this.color[i * 3] = color[0];
    this.color[i * 3 + 1] = color[1];
    this.color[i * 3 + 2] = color[2];
    this.size[i] = size0 * this.sizeScale;
    this.alpha[i] = alpha;
  }

  update(dt, viewportHeight, fov = 55) {
    // масштаб для gl_PointSize (как в three PointsMaterial с sizeAttenuation)
    this.mat.uniforms.uScale.value = (viewportHeight * 0.5) / Math.tan(THREE.MathUtils.degToRad(fov * 0.5));
    let any = false;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) {
        if (this.alpha[i] !== 0) {
          this.alpha[i] = 0;
          any = true;
        }
        continue;
      }
      any = true;
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]); // 1 → 0
      const age = 1 - k;
      // скорость
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= dr;
      this.vel[i * 3 + 1] *= dr;
      this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = (this.sStart[i] + (this.sEnd[i] - this.sStart[i]) * age) * this.sizeScale;
      // плавное появление и затухание
      const fadeIn = Math.min(1, age * 8);
      this.alpha[i] = this.aStart[i] * k * fadeIn;
    }
    if (any) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.aSize.needsUpdate = true;
      this.geo.attributes.aAlpha.needsUpdate = true;
      this.geo.attributes.aColor.needsUpdate = true;
    }
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    const soft = makeSoftCircleTexture();
    const star = makeStarTexture();
    this.soft = new ParticlePool(scene, { capacity: 420, texture: soft, sizeScale: 1 });
    this.star = new ParticlePool(scene, { capacity: 220, texture: star, sizeScale: 1, additive: false });
    this._fov = 55;
    this._h = 800;
  }

  setViewport(h, fov) {
    this._h = h;
    this._fov = fov;
  }

  dust(x, y, z, power = 1, color = [0.85, 0.82, 0.76]) {
    this.soft.spawn({
      x: x + rand(-0.18, 0.18),
      y: y + 0.08,
      z: z + rand(-0.18, 0.18),
      vx: rand(-0.5, 0.5) * power,
      vy: rand(0.25, 0.8) * power,
      vz: rand(-0.5, 0.5) * power,
      life: rand(0.45, 0.85),
      size0: 0.22 * power,
      size1: 0.85 * power,
      color,
      alpha: 0.45,
      gravity: 0.2,
      drag: 2.2,
    });
  }

  splash(x, y, z, power = 1) {
    for (let k = 0; k < 3; k++) {
      this.soft.spawn({
        x: x + rand(-0.2, 0.2),
        y: y + 0.05,
        z: z + rand(-0.2, 0.2),
        vx: rand(-1.4, 1.4) * power,
        vy: rand(1.6, 3.4) * power,
        vz: rand(-1.4, 1.4) * power,
        life: rand(0.4, 0.75),
        size0: 0.16,
        size1: 0.32,
        color: [0.78, 0.92, 1.0],
        alpha: 0.85,
        gravity: 9.5,
        drag: 0.4,
      });
    }
  }

  stars(x, y, z, count = 8, power = 1) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * TAU;
      const sp = rand(1.2, 3.6) * power;
      const col = Math.random() < 0.5 ? [1.0, 0.85, 0.2] : Math.random() < 0.5 ? [1.0, 0.4, 0.45] : [0.5, 0.9, 1.0];
      this.star.spawn({
        x,
        y,
        z,
        vx: Math.cos(a) * sp,
        vy: rand(1.8, 4.6) * power,
        vz: Math.sin(a) * sp,
        life: rand(0.55, 1.0),
        size0: rand(0.36, 0.66),
        size1: 0.1,
        color: col,
        alpha: 1,
        gravity: 9,
        drag: 0.9,
      });
    }
  }

  hearts(x, y, z, count = 3) {
    for (let k = 0; k < count; k++) {
      this.soft.spawn({
        x: x + rand(-0.3, 0.3),
        y,
        z: z + rand(-0.3, 0.3),
        vx: rand(-0.3, 0.3),
        vy: rand(1.0, 1.8),
        vz: rand(-0.3, 0.3),
        life: rand(0.6, 1.1),
        size0: 0.3,
        size1: 0.5,
        color: [1.0, 0.35, 0.45],
        alpha: 0.9,
        gravity: -0.4,
        drag: 1.5,
      });
    }
  }

  smoke(x, y, z, count = 5, color = [0.95, 0.9, 0.8]) {
    for (let k = 0; k < count; k++) {
      this.soft.spawn({
        x: x + rand(-0.3, 0.3),
        y: y + rand(0, 0.3),
        z: z + rand(-0.3, 0.3),
        vx: rand(-0.5, 0.5),
        vy: rand(0.6, 1.5),
        vz: rand(-0.5, 0.5),
        life: rand(0.7, 1.4),
        size0: 0.3,
        size1: 1.1,
        color,
        alpha: 0.42,
        gravity: -0.2,
        drag: 1.6,
      });
    }
  }

  update(dt) {
    this.soft.update(dt, this._h, this._fov);
    this.star.update(dt, this._h, this._fov);
  }
}
