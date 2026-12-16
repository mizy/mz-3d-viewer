import * as THREE from "three/webgpu";

type BakeLight = Readonly<{
  x: number; y: number; height: number; irradiance: number; color: number;
}>;

export type BackdropBake = Readonly<{ ambient: number; lights: readonly BakeLight[] }>;

/** @entry Bake static irradiance into the backdrop's second UV channel in linear color. */
export function createBakedBackdrop({ ambient, lights }: BackdropBake) {
  const resolution = 64;
  const pixels = new Uint16Array(resolution * resolution * 4);
  const sources = lights.map(light => ({ ...light, rgb: new THREE.Color(light.color) }));
  const irradiance = new THREE.Color();
  for (let row = 0; row < resolution; row++) {
    for (let column = 0; column < resolution; column++) {
      const x = (column + 0.5) / resolution - 0.5;
      const y = (row + 0.5) / resolution - 0.5;
      irradiance.setScalar(ambient);
      for (const light of sources) {
        const distanceSquared = (x - light.x) ** 2 + (y - light.y) ** 2 + light.height ** 2;
        const amount = light.irradiance * light.height / distanceSquared ** 1.5;
        irradiance.r += amount * light.rgb.r;
        irradiance.g += amount * light.rgb.g;
        irradiance.b += amount * light.rgb.b;
      }
      const index = (row * resolution + column) * 4;
      pixels[index] = THREE.DataUtils.toHalfFloat(irradiance.r);
      pixels[index + 1] = THREE.DataUtils.toHalfFloat(irradiance.g);
      pixels[index + 2] = THREE.DataUtils.toHalfFloat(irradiance.b);
      pixels[index + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const lightMap = new THREE.DataTexture(pixels, resolution, resolution, THREE.RGBAFormat, THREE.HalfFloatType);
  lightMap.channel = 1;
  lightMap.minFilter = lightMap.magFilter = THREE.LinearFilter;
  lightMap.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute("uv1", geometry.getAttribute("uv").clone());
  geometry.rotateX(-Math.PI / 2);
  geometry.computeBoundingBox();
  const material = new THREE.MeshBasicMaterial({ lightMap });
  const mesh = new THREE.Mesh(geometry, material);
  return { mesh, dispose() { geometry.dispose(); material.dispose(); lightMap.dispose(); } };
}
