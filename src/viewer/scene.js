import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createTerrainMaterialLibrary } from './materials.js';
import {
  TERRAIN_VERTEX_SHADER,
  TERRAIN_FRAGMENT_SHADER,
  WATER_VERTEX_SHADER,
  WATER_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
  SKY_FRAGMENT_SHADER,
} from './shaders.js';

const WORLD_SIZE = 10;

function computeAtmosphere(sunAzimuthDeg, sunElevationDeg, haze) {
  const az = THREE.MathUtils.degToRad(sunAzimuthDeg);
  const el = THREE.MathUtils.degToRad(Math.max(4, Math.min(88, sunElevationDeg)));
  const sunDir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();

  const lowSun = 1 - Math.min(1, Math.max(0, (sunElevationDeg - 8) / 30));

  const sunColor = new THREE.Color().setRGB(1.0, 0.94 - lowSun * 0.36, 0.85 - lowSun * 0.56);
  const zenithColor = new THREE.Color().setRGB(
    0.16 + lowSun * 0.08 + haze * 0.2,
    0.31 + lowSun * 0.02 + haze * 0.24,
    0.58 - lowSun * 0.14 + haze * 0.16
  );
  const horizonColor = new THREE.Color().setRGB(
    0.56 + lowSun * 0.34 + haze * 0.1,
    0.66 + lowSun * 0.02 + haze * 0.08,
    0.78 - lowSun * 0.22 + haze * 0.05
  );

  const skyAmbient = new THREE.Color().lerpColors(zenithColor, horizonColor, 0.5);
  const groundColor = new THREE.Color(0.16, 0.15, 0.14);
  const fogDensity = 0.008 + haze * 0.026;

  return { sunDir, sunColor, zenithColor, horizonColor, skyAmbient, groundColor, fogDensity };
}

function packErosionRGBA(maps, w, h) {
  const N = w * h;
  const rgba = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    rgba[o] = maps.wearRGBA[o];
    rgba[o + 1] = maps.depositRGBA[o];
    rgba[o + 2] = maps.flowRGBA[o];
    rgba[o + 3] = maps.aoRGBA[o];
  }
  return rgba;
}

export class TerrainViewer {
  constructor(container, { onProbe } = {}) {
    this.container = container;
    this.onProbe = onProbe;
    this.disposed = false;
    this.paused = false;
    this.wireframe = false;
    this.currentData = null;
    this.currentTerrainSettings = null;
    this.currentLookSettings = null;
    this.meshRes = 256;
    this.textures = {};

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
    this.camera.position.set(11.5, 7.6, 11.5);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 42;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0, 0.5, 0);
    this.controls.update();

    this.materials = createTerrainMaterialLibrary(256);

    // Sky dome
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uZenithColor: { value: new THREE.Color(0.18, 0.34, 0.62) },
        uHorizonColor: { value: new THREE.Color(0.62, 0.72, 0.82) },
        uGroundColor: { value: new THREE.Color(0.12, 0.13, 0.15) },
        uSunColor: { value: new THREE.Color(1.0, 0.94, 0.84) },
        uExposure: { value: 1.08 },
      },
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 20), this.skyMat);
    this.scene.add(this.skyMesh);

    this.fallbackGray = this._makeSolidDataTex(128, 128, 128, 255);
    this.fallbackNorm = this._makeSolidDataTex(128, 128, 255, 255);
    this.fallbackBlack = this._makeSolidDataTex(0, 0, 0, 255);
    this.fallbackErosion = this._makeSolidDataTex(0, 0, 0, 255);
    this.fallbackFloat = new THREE.DataTexture(new Float32Array([0]), 1, 1, THREE.RedFormat, THREE.FloatType);
    this.fallbackFloat.magFilter = THREE.NearestFilter;
    this.fallbackFloat.minFilter = THREE.NearestFilter;
    this.fallbackFloat.needsUpdate = true;

    // Terrain ShaderMaterial (7 texture units total!)
    this.terrainMat = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERTEX_SHADER,
      fragmentShader: TERRAIN_FRAGMENT_SHADER,
      uniforms: {
        uHeightMap: { value: this.fallbackFloat },
        uNormalMap: { value: this.fallbackNorm },
        uSatelliteMap: { value: this.fallbackGray },
        uWaterMaskMap: { value: this.fallbackBlack },
        uErosionMap: { value: this.fallbackErosion },
        uMatAlbedoAtlas: { value: this.materials.albedoAtlas },
        uMatNormalAtlas: { value: this.materials.normalAtlas },

        uHeightTexSize: { value: 1 },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uSunColor: { value: new THREE.Color(1, 0.94, 0.86) },
        uSkyColor: { value: new THREE.Color(0.55, 0.68, 0.85) },
        uGroundColor: { value: new THREE.Color(0.16, 0.15, 0.14) },
        uFogColor: { value: new THREE.Color(0.62, 0.72, 0.82) },
        uFogDensity: { value: 0.015 },
        uExposure: { value: 1.08 },

        uHeightScale: { value: 2.2 },
        uWaterLevel: { value: 0.02 },
        uNormalStrength: { value: 1.15 },
        uSatelliteTint: { value: 0.74 },
        uRockSlope: { value: 0.56 },
        uSnowLevel: { value: 0.72 },
        uSnowSoftness: { value: 0.14 },
        uSize: { value: WORLD_SIZE },
        uTime: { value: 0 },
      },
    });

    this.terrainGeo = null;
    this.terrainMesh = null;
    this.skirtGroup = new THREE.Group();
    this.scene.add(this.skirtGroup);
    this._buildTerrainGeometry(this.meshRes);

    // Water ShaderMaterial
    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uHeightMap: { value: this.fallbackFloat },
        uHeightTexSize: { value: 1 },
        uHeightScale: { value: 2.2 },
        uWaterLevel: { value: 0.02 },
        uTime: { value: 0 },
        uWaveHeight: { value: 0.45 },
        uClarity: { value: 0.68 },
        uFoamAmount: { value: 0.58 },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uSunColor: { value: new THREE.Color(1, 0.94, 0.86) },
        uSkyColor: { value: new THREE.Color(0.55, 0.68, 0.85) },
        uFogColor: { value: new THREE.Color(0.62, 0.72, 0.82) },
        uFogDensity: { value: 0.015 },
        uExposure: { value: 1.08 },
        uSize: { value: WORLD_SIZE },
        uInfinite: { value: 0 },
      },
    });

    this.waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 96, 96), this.waterMat);
    this.waterMesh.rotation.x = -Math.PI / 2;
    this.waterMesh.position.y = 0.08;
    this.waterMesh.renderOrder = 2;
    this.scene.add(this.waterMesh);

    this.basePlateMat = new THREE.MeshStandardMaterial({
      color: 0x16181d,
      roughness: 0.92,
      metalness: 0.06,
    });
    this.basePlate = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_SIZE + 0.01, WORLD_SIZE + 0.01), this.basePlateMat);
    this.basePlate.rotation.x = Math.PI / 2;
    this.basePlate.position.y = -1.6;
    this.skirtGroup.add(this.basePlate);

    this.skirtLight = new THREE.HemisphereLight(0x8aa0be, 0x22201e, 1.1);
    this.scene.add(this.skirtLight);
    this.skirtDirLight = new THREE.DirectionalLight(0xfff1dd, 1.4);
    this.skirtDirLight.position.set(10, 14, 10);
    this.scene.add(this.skirtDirLight);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.boundPointerMove = this._handlePointerMove.bind(this);
    this.renderer.domElement.addEventListener('pointermove', this.boundPointerMove);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this._raf = requestAnimationFrame(() => this._tick());
  }

  _makeSolidDataTex(r, g, b, a = 255) {
    const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }

  _buildTerrainGeometry(res) {
    if (this.terrainMesh) {
      this.scene.remove(this.terrainMesh);
      this.terrainGeo.dispose();
    }
    this.meshRes = res;
    this.terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, res, res);
    this.terrainGeo.rotateX(-Math.PI / 2);
    this.terrainMesh = new THREE.Mesh(this.terrainGeo, this.terrainMat);
    this.scene.add(this.terrainMesh);
  }

  _rebuildSkirt() {
    while (this.skirtGroup.children.length > 1) {
      const child = this.skirtGroup.children.pop();
      child.geometry?.dispose();
    }
    if (this._wallMat) {
      this._wallMat.dispose();
      this._wallMat = null;
    }
    if (this._wWallMat) {
      this._wWallMat.dispose();
      this._wWallMat = null;
    }

    if (!this.currentData || !this.currentTerrainSettings?.skirtEnabled || this.currentTerrainSettings?.infiniteWater) {
      this.skirtGroup.visible = false;
      return;
    }

    this.skirtGroup.visible = true;
    const { heightField, width: w, height: h } = this.currentData;
    const hScale = (this.currentTerrainSettings.heightScale ?? 0.42) * 5.2;
    const waterY = (this.currentTerrainSettings.waterLevel ?? 0.02) * hScale;

    let minH = 0;
    for (let i = 0; i < heightField.length; i += 8) {
      if (heightField[i] < minH) minH = heightField[i];
    }
    const bottomY = Math.min(waterY - 0.35, minH * hScale - 0.55);
    this.basePlate.position.y = bottomY;

    const segs = 128;
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x202229,
      roughness: 0.9,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const wWallMat = new THREE.MeshStandardMaterial({
      color: 0x0f566e,
      roughness: 0.2,
      metalness: 0.05,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this._wallMat = wallMat;
    this._wWallMat = wWallMat;

    const sampleH = (u, v) => {
      const x = Math.min(w - 1, Math.max(0, Math.round(u * (w - 1))));
      const y = Math.min(h - 1, Math.max(0, Math.round((1 - v) * (h - 1))));
      return heightField[y * w + x] * hScale;
    };

    const half = WORLD_SIZE * 0.5;
    const sides = [
      (t) => ({ x: -half + t * WORLD_SIZE, z: -half, y: sampleH(t, 1) }),
      (t) => ({ x: -half + t * WORLD_SIZE, z: half, y: sampleH(t, 0) }),
      (t) => ({ x: -half, z: -half + t * WORLD_SIZE, y: sampleH(0, 1 - t) }),
      (t) => ({ x: half, z: -half + t * WORLD_SIZE, y: sampleH(1, 1 - t) }),
    ];

    for (const fn of sides) {
      const positions = [];
      const indices = [];
      const wPos = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const p = fn(t);
        positions.push(p.x, p.y, p.z, p.x, bottomY, p.z);
        wPos.push(p.x, Math.max(p.y, waterY), p.z, p.x, p.y, p.z);
      }
      for (let i = 0; i < segs; i++) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      this.skirtGroup.add(new THREE.Mesh(geo, wallMat));

      const wGeo = new THREE.BufferGeometry();
      wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wGeo.setIndex(indices);
      const wWall = new THREE.Mesh(wGeo, wWallMat);
      wWall.renderOrder = 3;
      this.skirtGroup.add(wWall);
    }
  }

  _disposeDataTextures() {
    for (const k of Object.keys(this.textures)) {
      this.textures[k]?.dispose();
    }
    this.textures = {};
  }

  _makeFloatHeightTexture(field, w, h) {
    const flipped = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      flipped.set(field.subarray((h - 1 - y) * w, (h - y) * w), y * w);
    }
    // NearestFilter + manual bilinear in GLSL = zero float-linear extension requirement!
    const tex = new THREE.DataTexture(flipped, w, h, THREE.RedFormat, THREE.FloatType);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  _makeRGBATexture(rgba, w, h, isSRGB = false) {
    const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
    tex.flipY = true;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  setTerrainData(data, terrainSettings, lookSettings) {
    this.currentData = data;
    this.currentTerrainSettings = terrainSettings;
    this.currentLookSettings = lookSettings;

    this._disposeDataTextures();

    const { width: w, height: h, heightField, maps } = data;
    this.textures.height = this._makeFloatHeightTexture(heightField, w, h);
    this.textures.normal = this._makeRGBATexture(maps.finalNormalRGBA, w, h, false);
    this.textures.satellite = this._makeRGBATexture(maps.satelliteRGBA, w, h, true);
    this.textures.waterMask = this._makeRGBATexture(maps.waterMaskRGBA, w, h, false);
    this.textures.erosion = this._makeRGBATexture(packErosionRGBA(maps, w, h), w, h, false);

    const tu = this.terrainMat.uniforms;
    tu.uHeightMap.value = this.textures.height;
    tu.uHeightTexSize.value = w;
    tu.uNormalMap.value = this.textures.normal;
    tu.uSatelliteMap.value = this.textures.satellite;
    tu.uWaterMaskMap.value = this.textures.waterMask;
    tu.uErosionMap.value = this.textures.erosion;

    this.waterMat.uniforms.uHeightMap.value = this.textures.height;
    this.waterMat.uniforms.uHeightTexSize.value = w;

    this.updateSettings(terrainSettings, lookSettings);
  }

  updateErosionMaps(data, terrainSettings, lookSettings) {
    if (!this.currentData) return;
    this.currentData = {
      ...this.currentData,
      heightField: data.heightField,
      wear: data.wear,
      deposit: data.deposit,
      flow: data.flow,
      ao: data.ao,
      maps: {
        ...this.currentData.maps,
        ...data.maps,
      },
    };
    const { width: w, height: h } = this.currentData;
    this.textures.height?.dispose();
    this.textures.normal?.dispose();
    this.textures.erosion?.dispose();

    this.textures.height = this._makeFloatHeightTexture(data.heightField, w, h);
    this.textures.normal = this._makeRGBATexture(data.maps.finalNormalRGBA, w, h, false);
    this.textures.erosion = this._makeRGBATexture(packErosionRGBA(this.currentData.maps, w, h), w, h, false);

    const tu = this.terrainMat.uniforms;
    tu.uHeightMap.value = this.textures.height;
    tu.uHeightTexSize.value = w;
    tu.uNormalMap.value = this.textures.normal;
    tu.uErosionMap.value = this.textures.erosion;
    this.waterMat.uniforms.uHeightMap.value = this.textures.height;
    this.waterMat.uniforms.uHeightTexSize.value = w;

    this.updateSettings(terrainSettings, lookSettings);
  }

  updateSettings(terrain, look) {
    this.currentTerrainSettings = terrain;
    this.currentLookSettings = look;

    const desiredRes = terrain.meshRes || 256;
    if (desiredRes !== this.meshRes) {
      this._buildTerrainGeometry(desiredRes);
    }

    const hScale = (terrain.heightScale ?? 0.42) * 5.2;
    const waterLevel = terrain.waterLevel ?? 0.02;
    const atm = computeAtmosphere(look.sunAzimuth ?? 132, look.sunElevation ?? 28, look.haze ?? 0.32);

    const tu = this.terrainMat.uniforms;
    tu.uHeightScale.value = hScale;
    tu.uWaterLevel.value = waterLevel;
    tu.uNormalStrength.value = terrain.normalStrength ?? 1.15;
    tu.uSatelliteTint.value = look.satelliteTint ?? 0.74;
    tu.uRockSlope.value = look.rockSlope ?? 0.56;
    tu.uSnowLevel.value = look.snowLevel ?? 0.72;
    tu.uSnowSoftness.value = look.snowSoftness ?? 0.14;
    tu.uSunDir.value.copy(atm.sunDir);
    tu.uSunColor.value.copy(atm.sunColor);
    tu.uSkyColor.value.copy(atm.skyAmbient);
    tu.uGroundColor.value.copy(atm.groundColor);
    tu.uFogColor.value.copy(atm.horizonColor);
    tu.uFogDensity.value = atm.fogDensity;
    tu.uExposure.value = look.exposure ?? 1.08;

    const wu = this.waterMat.uniforms;
    wu.uHeightScale.value = hScale;
    wu.uWaterLevel.value = waterLevel;
    wu.uWaveHeight.value = look.waveHeight ?? 0.45;
    wu.uClarity.value = look.waterClarity ?? 0.68;
    wu.uFoamAmount.value = look.foamAmount ?? 0.58;
    wu.uSunDir.value.copy(atm.sunDir);
    wu.uSunColor.value.copy(atm.sunColor);
    wu.uSkyColor.value.copy(atm.skyAmbient);
    wu.uFogColor.value.copy(atm.horizonColor);
    wu.uFogDensity.value = atm.fogDensity;
    wu.uExposure.value = look.exposure ?? 1.08;
    wu.uInfinite.value = terrain.infiniteWater ? 1.0 : 0.0;

    const targetScale = terrain.infiniteWater ? 18 : 1;
    this.waterMesh.scale.set(targetScale, 1, targetScale);
    this.waterMesh.position.y = waterLevel * hScale;

    const su = this.skyMat.uniforms;
    su.uSunDir.value.copy(atm.sunDir);
    su.uZenithColor.value.copy(atm.zenithColor);
    su.uHorizonColor.value.copy(atm.horizonColor);
    su.uGroundColor.value.copy(atm.groundColor);
    su.uSunColor.value.copy(atm.sunColor);
    su.uExposure.value = look.exposure ?? 1.08;

    this.skirtDirLight.position.copy(atm.sunDir).multiplyScalar(18);
    this.skirtDirLight.color.copy(atm.sunColor);

    this._rebuildSkirt();
  }

  setCameraPreset(preset) {
    const h = (this.currentTerrainSettings?.heightScale ?? 0.42) * 5.2 * 0.4;
    if (preset === 'iso') {
      this.camera.position.set(11.4, 7.2 + h * 0.4, 11.4);
      this.controls.target.set(0, h * 0.35, 0);
    } else if (preset === 'top') {
      this.camera.position.set(0, 15.8, 0.8);
      this.controls.target.set(0, 0, 0);
    } else if (preset === 'closeup') {
      this.camera.position.set(5.4, 2.8 + h * 0.6, 5.8);
      this.controls.target.set(0, h * 0.6, 0);
    } else if (preset === 'horizon') {
      this.camera.position.set(8.6, 2.1 + h * 0.25, 8.6);
      this.controls.target.set(-1.5, h * 0.75, -1.5);
    }
    this.controls.update();
  }

  setWireframe(enabled) {
    this.wireframe = enabled;
    this.terrainMat.wireframe = enabled;
  }

  setPaused(paused) {
    this.paused = paused;
  }

  captureScreenshotDataURL() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  _handlePointerMove(event) {
    if (!this.onProbe || !this.currentData) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.4);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, hit)) {
      this.onProbe(null);
      return;
    }
    const u = hit.x / WORLD_SIZE + 0.5;
    const v = hit.z / WORLD_SIZE + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) {
      this.onProbe(null);
      return;
    }
    const { heightField, width: w, height: h } = this.currentData;
    const px = Math.min(w - 1, Math.max(0, Math.round(u * (w - 1))));
    const py = Math.min(h - 1, Math.max(0, Math.round(v * (h - 1))));
    const elev = heightField[py * w + px];
    const hScale = this.currentTerrainSettings?.heightScale ?? 0.42;
    const meters = Math.round(elev * hScale * 6200);
    this.onProbe({ u, v, meters, underwater: elev < (this.currentTerrainSettings?.waterLevel ?? 0.02) });
  }

  resize() {
    if (this.disposed) return;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _tick() {
    if (this.disposed) return;
    const dt = Math.min(0.05, this.clock.getDelta());
    if (!this.paused) {
      this.elapsed += dt;
      this.terrainMat.uniforms.uTime.value = this.elapsed;
      this.waterMat.uniforms.uTime.value = this.elapsed;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._raf = requestAnimationFrame(() => this._tick());
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.ro.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.boundPointerMove);
    this.controls.dispose();
    this._disposeDataTextures();
    this.materials.dispose();
    this.fallbackGray.dispose();
    this.fallbackNorm.dispose();
    this.fallbackBlack.dispose();
    this.fallbackWhite?.dispose();
    this.fallbackErosion.dispose();
    this.fallbackFloat.dispose();
    this.terrainGeo?.dispose();
    this.terrainMat.dispose();
    this.waterMesh.geometry.dispose();
    this.waterMat.dispose();
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.basePlate.geometry.dispose();
    this.basePlateMat.dispose();
    this._wallMat?.dispose();
    this._wWallMat?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
