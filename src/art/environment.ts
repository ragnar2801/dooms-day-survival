import * as THREE from 'three';

/**
 * Generates a bespoke HDR-like dusk-urban PMREM environment map for physically based IBL.
 * Features cool twilight zenith fill, moon rim highlight, amber burning-city horizon glow,
 * warm tungsten shop strips, and a cyan blueprint bounce accent for rich cool/warm separation.
 */
export function createDuskEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b121c);

  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends { dispose(): void }>(obj: T): T => {
    disposables.push(obj);
    return obj;
  };

  // Gradient sky dome: deep twilight zenith -> slate blue -> amber burning-city horizon -> dark ground
  const skyGeo = track(new THREE.SphereGeometry(40, 32, 20));
  const skyMat = track(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          float y = vDir.y;
          vec3 zenith = vec3(0.08, 0.14, 0.28);
          vec3 midSky = vec3(0.18, 0.27, 0.42);
          vec3 horizonWarm = vec3(1.15, 0.46, 0.16);
          vec3 horizonCool = vec3(0.32, 0.42, 0.56);
          vec3 groundDark = vec3(0.04, 0.05, 0.06);

          // Directional burning-city warmth stronger on the east/south horizon
          float fireBias = 0.45 + 0.55 * smoothstep(-0.6, 0.8, vDir.x * 0.7 + vDir.z * 0.45);
          vec3 horizonCol = mix(horizonCool, horizonWarm, fireBias);

          vec3 col;
          if (y >= 0.0) {
            float skyT = pow(clamp(y, 0.0, 1.0), 0.55);
            vec3 baseSky = mix(midSky, zenith, skyT);
            float band = exp(-pow(y * 7.5, 2.0));
            col = mix(baseSky, horizonCol, band * 0.92);
          } else {
            float gT = smoothstep(0.0, -0.35, y);
            col = mix(horizonCol * 0.42, groundDark, gT);
          }

          // Soft hazy moon halo in the NW sky
          vec3 moonDir = normalize(vec3(-0.48, 0.62, -0.62));
          float moonGlow = pow(max(dot(vDir, moonDir), 0.0), 24.0);
          col += vec3(1.4, 1.75, 2.35) * moonGlow * 1.1;

          // Subtle low distant fire glow patches
          float firePatch = pow(max(dot(normalize(vec3(vDir.x, max(vDir.y, 0.0), vDir.z)), normalize(vec3(0.82, 0.08, 0.56))), 0.0), 10.0);
          col += vec3(1.6, 0.52, 0.12) * firePatch * smoothstep(0.35, 0.0, abs(y));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  // Helper to place oriented HDR light cards for sharp specular streaks on metals & wet asphalt
  const addLightCard = (
    w: number,
    h: number,
    pos: [number, number, number],
    r: number,
    g: number,
    b: number
  ): void => {
    const geo = track(new THREE.PlaneGeometry(w, h));
    const color = new THREE.Color().setRGB(r, g, b);
    const mat = track(
      new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  // Overhead warm tungsten workshop tube strips (elongated specular reflections on guns & turrets)
  addLightCard(16, 1.4, [0, 14, -4], 2.2, 1.45, 0.72);
  addLightCard(12, 1.1, [8, 12, 6], 1.5, 1.0, 0.55);

  // Cyan 3D-printer / blueprint hologram bounce panel (cool contrast accent)
  addLightCard(8, 5, [-14, 3.5, -10], 0.38, 1.45, 1.85);

  // Cool moonlight rim card
  addLightCard(10, 10, [-14, 18, -14], 1.65, 2.05, 2.6);

  // Warm street-level sodium fire bounce cards
  addLightCard(14, 3.5, [16, 1.8, 14], 1.9, 0.72, 0.2);
  addLightCard(10, 2.6, [-6, 1.2, 18], 1.35, 0.55, 0.18);

  // Dark wet floor bounce plane so downward normals stay grounded
  const floorGeo = track(new THREE.CircleGeometry(36, 32));
  const floorMat = track(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x090c11),
      side: THREE.DoubleSide,
    })
  );
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -6;
  envScene.add(floor);

  const envRT = pmrem.fromScene(envScene, 0.032);

  for (const item of disposables) {
    item.dispose();
  }
  pmrem.dispose();

  return envRT.texture;
}
