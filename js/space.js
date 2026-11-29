// Plano final del modo gracioso: la Tierra vista desde el espacio con el rayo de tori saliendo desde Iwama (Japón).
// Escena propia (la Tierra con nubes y atmósfera, estrellas, sol) que js/gag.js dibuja en lugar del dojo.
import * as THREE from 'three';
import { createBeam } from './energy.js';

const V3 = THREE.Vector3;
const R = 10;                                  // radio de la Tierra en esta escena
const IWAMA = { lat: 36.36, lon: 140.24 };     // Aiki Jinja, Iwama (Ibaraki)

// punto sobre la esfera para la proyección equirectangular de SphereGeometry
function surface(lat, lon, r) {
  const pa = (lon + 180) / 360 * Math.PI * 2, th = (90 - lat) * Math.PI / 180;
  return new V3(-Math.cos(pa) * Math.sin(th), Math.cos(th), Math.sin(pa) * Math.sin(th)).multiplyScalar(r);
}

export function createSpace(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(40, 1, .1, 3000);
  const tl = new THREE.TextureLoader();
  const tex = (f, srgb = true) => tl.load(`assets/space/${f}`, t => renderer.initTexture(t), undefined, () => {});
  const day = tex('2k_earth_daymap.jpg'), night = tex('2k_earth_nightmap.jpg'), clouds = tex('2k_earth_clouds.jpg');
  for (const t of [day, night, clouds]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; }

  // sol: Japón de día, con el terminador cerca (le da volumen al planeta)
  const N = surface(IWAMA.lat, IWAMA.lon, 1);
  const east = new V3().crossVectors(new V3(0, 1, 0), N).normalize(), north = new V3().crossVectors(N, east).normalize();
  const sunDir = N.clone().multiplyScalar(.55).addScaledVector(east, -.8).addScaledVector(north, .15).normalize();

  // Tierra: día con luz del sol; del lado de noche, las luces de las ciudades
  const earthMat = new THREE.MeshStandardMaterial({ map: day, roughness: .85, metalness: 0, emissiveMap: night, emissive: new THREE.Color(0xffd9a0), emissiveIntensity: 1 });
  earthMat.onBeforeCompile = sh => {
    sh.uniforms.uSun = { value: sunDir };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWN; uniform vec3 uSun;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= smoothstep(0.1, -0.15, dot(normalize(vWN), uSun)) * 1.4;');
  };
  const earth = new THREE.Mesh(new THREE.SphereGeometry(R, 128, 64), earthMat);
  scene.add(earth);
  const cloudMat = new THREE.MeshStandardMaterial({ map: clouds, alphaMap: clouds, transparent: true, depthWrite: false, roughness: 1, metalness: 0, opacity: .9 });
  const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(R * 1.008, 128, 64), cloudMat);
  scene.add(cloudMesh);

  // atmósfera: halo azul en el borde del planeta (más fuerte del lado del sol)
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(R * 1.06, 96, 48), new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sunDir } },
    vertexShader: `varying vec3 vN, vV, vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = normalize(w.xyz); vN = normalize(normalMatrix * normal); vec4 mv = viewMatrix * w; vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vN, vV, vW; uniform vec3 uSun;
      void main() { float rim = pow(1.0 - abs(dot(vN, vV)), 3.0); float lit = 0.25 + 0.75 * smoothstep(-0.3, 0.4, dot(vW, uSun));
        gl_FragColor = vec4(vec3(0.35, 0.62, 1.0) * rim * lit * 1.6, rim * lit); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.FrontSide,
  }));
  scene.add(atmo);

  // estrellas
  {
    const n = 4000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const v = new V3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize().multiplyScalar(1500);
      pos.set([v.x, v.y, v.z], i * 3);
      c.setHSL(.55 + Math.random() * .12, .3, .55 + Math.random() * .45); col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, toneMapped: false })));
  }

  const sun = new THREE.DirectionalLight(0xfff4e6, 3.2); sun.position.copy(sunDir).multiplyScalar(100); scene.add(sun);
  scene.add(new THREE.AmbientLight(0x223044, .25));

  // el rayo, a escala del planeta: sale de Iwama hacia afuera
  const beam = createBeam(scene, { speed: 5, maxLen: 900, light: 0 }); // lento: se lo ve salir de la Tierra y alejarse
  const origin = surface(IWAMA.lat, IWAMA.lon, R * .995), outward = N.clone();

  // cámara: de costado al rayo, con el planeta abajo y el rayo subiendo en diagonal
  const camDir = N.clone().multiplyScalar(.55).addScaledVector(east, .62).addScaledVector(north, -.56).normalize();
  // etiqueta que sigue a la punta del rayo (ahí va uke) y se pierde con ella fuera del cuadro
  const label = document.createElement('div');
  label.textContent = '← uke';
  Object.assign(label.style, {
    position: 'fixed', left: 0, top: 0, display: 'none', zIndex: 48, /* debajo de las franjas de cine: se corta en el borde como el rayo */ pointerEvents: 'none', whiteSpace: 'nowrap',
    font: '700 26px system-ui, sans-serif', color: '#fff', textShadow: '0 0 6px #000, 0 0 2px #000', transform: 'translate(8px, -50%)',
  });
  document.body.appendChild(label);
  const tipScreen = new V3();

  let t = 0;
  return {
    scene, camera,
    start() {
      t = 0;
      beam.fire(origin, origin.clone().add(outward), .32, 0); // sale desde la superficie
      label.style.display = 'block';
    },
    update(dt, aspect) {
      t += dt;
      camera.aspect = aspect; camera.updateProjectionMatrix();
      const k = 1 - Math.exp(-t * .35);
      camera.position.copy(camDir).multiplyScalar(R * (3.4 - .5 * k)).addScaledVector(N, R * .25);
      camera.up.copy(N);
      camera.lookAt(N.clone().multiplyScalar(R * (1.35 + .15 * k)));
      cloudMesh.rotation.y += dt * .01;
      beam.update(dt);
      camera.updateMatrixWorld();
      tipScreen.copy(beam.tip).project(camera);
      label.style.left = `${(tipScreen.x * .5 + .5) * innerWidth}px`;
      label.style.top = `${(-tipScreen.y * .5 + .5) * innerHeight}px`;
      label.style.visibility = tipScreen.z < 1 ? 'visible' : 'hidden';
    },
    hide() { beam.hide(); label.style.display = 'none'; },
  };
}
