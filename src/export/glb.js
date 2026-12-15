import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { rgbaToCanvas } from './helpers.js';

/**
 * Exports the active terrain as a binary .glb mesh ready for Blender, Unreal Engine, or Unity.
 */
export async function exportTerrainGLB({ heightField, maps, width, height, heightScale = 0.42, exportRes = 256 }) {
  const segs = Math.min(256, Math.max(64, exportRes));
  const worldSize = 10;
  const hScale = heightScale * 5.2;

  const geo = new THREE.PlaneGeometry(worldSize, worldSize, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const posAttr = geo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const u = Math.max(0, Math.min(1, x / worldSize + 0.5));
    const v = Math.max(0, Math.min(1, z / worldSize + 0.5));
    const px = Math.min(width - 1, Math.round(u * (width - 1)));
    const py = Math.min(height - 1, Math.round(v * (height - 1)));
    posAttr.setY(i, heightField[py * width + px] * hScale);
  }
  geo.computeVertexNormals();

  const satCanvas = rgbaToCanvas(maps.satelliteRGBA, width, height);
  const satTex = new THREE.CanvasTexture(satCanvas);
  satTex.colorSpace = THREE.SRGBColorSpace;
  satTex.flipY = true;

  const normCanvas = rgbaToCanvas(maps.finalNormalRGBA, width, height);
  const normTex = new THREE.CanvasTexture(normCanvas);
  normTex.flipY = true;

  const mat = new THREE.MeshStandardMaterial({
    map: satTex,
    normalMap: normTex,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.88,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'TerraBanana_Terrain';

  const exporter = new GLTFExporter();
  const glbBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      mesh,
      (res) => resolve(res),
      (err) => reject(err),
      { binary: true }
    );
  });

  geo.dispose();
  satTex.dispose();
  normTex.dispose();
  mat.dispose();

  return new Blob([glbBuffer], { type: 'model/gltf-binary' });
}
