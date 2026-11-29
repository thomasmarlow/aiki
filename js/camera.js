// Cámara en tercera persona: varias vistas (V las alterna) y nunca sale del dojo.
// Si la vista deseada quedaría detrás de una pared o del techo, la cámara se acerca
// al personaje sobre la misma línea y, si queda muy pegada, sube para mirar por encima.
import * as THREE from 'three';
import { IN, CEIL_CLEAR } from './dojo.js';

const V3 = THREE.Vector3;
const WALL = IN - .35;           // margen a la cara interna de la pared (las columnas sobresalen ~6 cm)
const TOP = CEIL_CLEAR - .25;    // por debajo de las vigas del techo
const MIN_DIST = 1.4;            // más cerca que esto, la cámara sube en vez de meterse en el cuerpo

// back: metros detrás · side: a la derecha · up: altura · ahead/lookY: punto al que mira
const VIEWS = [
  { back: 2.6, side: .45, up: 2.0, ahead: 2.2, lookY: 1.15 },  // cerca, sobre el hombro (la de siempre)
  { back: 4.2, side: .9, up: 2.6, ahead: 1.5, lookY: 1.0 },    // abierta: tori y uke enteros
  { back: -1.0, side: -3.6, up: 1.6, ahead: 1.1, lookY: 1.05 }, // lateral, como desde el borde del tatami
  { back: 2.4, side: 0, up: 3.2, ahead: 1.6, lookY: .45 },     // alta, mirando hacia abajo
];

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

// recorta el segmento pivot→cam contra la caja del cuarto
function clipToRoom(pivot, cam) {
  let t = 1;
  for (const k of ['x', 'z']) {
    const d = cam[k] - pivot[k];
    if (cam[k] > WALL && d > 1e-6) t = Math.min(t, (WALL - pivot[k]) / d);
    if (cam[k] < -WALL && d < -1e-6) t = Math.min(t, (-WALL - pivot[k]) / d);
  }
  if (cam.y > TOP && cam.y - pivot.y > 1e-6) t = Math.min(t, (TOP - pivot.y) / (cam.y - pivot.y));
  return cam.sub(pivot).multiplyScalar(Math.max(0, t)).add(pivot);
}
function liftIfClose(pivot, cam) {
  const d = Math.hypot(cam.x - pivot.x, cam.z - pivot.z);
  if (d < MIN_DIST) cam.y = Math.min(TOP, cam.y + (MIN_DIST - d) * 1.1);
  return cam;
}

export function createCamRig() {
  let i = 0;
  const pos = new V3(0, 2, -4.5), look = new V3(0, 1.1, 0), pivot = new V3(), want = new V3(), wantLook = new V3();
  return {
    next() { i = (i + 1) % VIEWS.length; },
    get index() { return i; },
    // body: posición del cuerpo de tori en el piso · f/rt: frente y derecha · drop: cuánto está agachado
    update(camera, body, f, rt, drop, dt) {
      const v = VIEWS[i];
      pivot.set(body.x, 1.5 - drop * .5, body.z);
      pivot.x = THREE.MathUtils.clamp(pivot.x, -WALL, WALL); pivot.z = THREE.MathUtils.clamp(pivot.z, -WALL, WALL);
      want.copy(body).addScaledVector(f, -v.back).addScaledVector(rt, v.side).setY(v.up - drop * .6);
      liftIfClose(pivot, clipToRoom(pivot, want));
      wantLook.set(body.x + f.x * v.ahead, v.lookY - drop * .5, body.z + f.z * v.ahead);
      pos.lerp(want, damp(14, dt));
      liftIfClose(pivot, clipToRoom(pivot, pos)); // también durante la transición
      look.lerp(wantLook, damp(14, dt));
      camera.position.copy(pos);
      camera.lookAt(look);
    },
  };
}
