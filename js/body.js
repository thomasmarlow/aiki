// Cuerpos visuales y telas (hakama y mangas del keikogi) con física propia.
// Solo es cosmético: cada grupo sigue a su cuerpo rígido de Rapier (index.html lo sincroniza) y la tela
// choca contra esos mismos cuerpos, pero nunca les devuelve fuerza.
import * as THREE from 'three';
import { mergeGeometries } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createRig, updateRigs } from './rig.js';

// rama de prueba: cuerpo con esqueleto (js/rig.js) en lugar de las piezas armadas a mano
const USE_RIG = true;

const V3 = THREE.Vector3;
const PART_NAMES = ['L', 'C', 'UA0', 'UA1', 'FA0', 'FA1', 'TH0', 'TH1', 'SH0', 'SH1'];
// cápsulas de colisión en el espacio local de cada cuerpo (mismas medidas que los colliders de index.html)
const CAPS = {
  L: { h: .06, r: .17 }, C: { h: .14, r: .17 },
  UA0: { h: .1, r: .055 }, UA1: { h: .1, r: .055 }, FA0: { h: .13, r: .045 }, FA1: { h: .13, r: .045 },
  TH0: { h: .17, r: .075 }, TH1: { h: .17, r: .075 }, SH0: { h: .15, r: .06 }, SH1: { h: .15, r: .06 },
};

// ---------- materiales compartidos ----------
const tl = new THREE.TextureLoader();
const tex = (p, rep) => { const t = tl.load(p); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; if (rep) t.repeat.set(rep, rep); return t; };
const fabric = (id, color, o = {}) => {
  const arm = tex(`assets/tex/${id}/arm.jpg`);
  const m = new THREE.MeshPhysicalMaterial({
    color, normalMap: tex(`assets/tex/${id}/nor.jpg`), roughnessMap: arm, roughness: o.rough ?? 1, metalness: 0,
    sheen: o.sheen ?? .6, sheenRoughness: .7, sheenColor: new THREE.Color(o.sheenColor ?? 0xffffff), side: o.side ?? THREE.FrontSide,
  });
  m.normalScale.setScalar(o.nScale ?? .7);
  m.userData = { env: o.env ?? .45 };
  return m;
};
const skin = Object.assign(new THREE.MeshStandardMaterial({ color: 0xd2a28c, roughness: .58, metalness: 0 }), { userData: { env: .35 } });
// el algodón del gi: textura de piqué (0.28 m) — los UV de las piezas están en metros
const GI_TS = .28, HK_TS = .1;
const gi = fabric('waffle_pique_cotton', 0xf3f0e8, { rough: .95, sheen: .5 });
const giCloth = fabric('waffle_pique_cotton', 0xf3f0e8, { rough: .95, sheen: .5, side: THREE.DoubleSide });
// adentro de la manga casi no entra luz: la cara interna se ve en sombra (si no, la boca de la manga parece un plato blanco)
giCloth.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'if (gl_FrontFacing) outgoingLight *= .45; // el tubo se arma con las caras mirando hacia adentro\n#include <opaque_fragment>'); };
// manga con física sobre el cuerpo con esqueleto: el mismo blanco y la misma rugosidad que el gi pintado (rig.js)
const giSleeve = Object.assign(new THREE.MeshStandardMaterial({ color: 0xf1eee7, roughness: .92, metalness: 0, side: THREE.DoubleSide }), { userData: { env: .4 } });

// ---------- registro de telas (una lista para todos los personajes) ----------
const cloths = [];
let acc = 0;
const SIM_H = 1 / 120, ITERS = 4;
// dt es el tiempo de juego (incluye la cámara lenta de las caídas; 0 en pausa)
export function stepCloth(dt) {
  updateRigs(); // los huesos siguen a los grupos recién sincronizados
  updateFlutter(dt);
  acc += dt;
  let n = Math.min(4, Math.floor(acc / SIM_H));
  if (n === 4) acc = 0; else acc -= n * SIM_H;
  for (const c of cloths) if (c.active !== false) c.step(n, SIM_H);
}

export const clothWrongSide = () => cloths.map(c => c.wrongSide());
export const clothJitter = () => cloths.map(c => c.jitter());
// debug: mostrar u ocultar las mangas simuladas del personaje con esqueleto (para ver qué hay debajo)
export const rigSleevesVisible = v => { for (const r of registry) for (const c of r.rig) if (studioOwner == null || c.mesh.userData.owner === studioOwner) c.mesh.visible = v; };
export const clothSag = () => cloths.map(c => c.sag && c.sag());

// ---------- torso: perfil del torno y puntos sobre su superficie ----------
const TORSO_PROFILE = [[0, -.31], [.16, -.31], [.168, -.2], [.178, -.06], [.19, .04], [.188, .11], [.165, .155], [.11, .19], [.055, .205], [0, .205]];
const TORSO_Z = .64; // el torso es elíptico: profundidad = 64 % del ancho
function torsoR(y) {
  const P = TORSO_PROFILE.slice(1, -1);
  if (y <= P[0][1]) return P[0][0];
  for (let i = 1; i < P.length; i++) if (y <= P[i][1]) { const t = (y - P[i - 1][1]) / (P[i][1] - P[i - 1][1]); return P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t; }
  return P[P.length - 1][0];
}
// punto del frente del torso en (x, y), despegado `off` sobre la superficie
function torsoPoint(x, y, off = 0) {
  const r = torsoR(y), z = TORSO_Z * Math.sqrt(Math.max(r * r - x * x, 0));
  return new V3(x, y, z).addScaledVector(new V3(x, 0, z / (TORSO_Z * TORSO_Z)).normalize(), off);
}
// normal "hacia afuera": del cuello arriba, radial al cuello; abajo, la normal del torso
function outward(p) {
  const neck = new V3(p.x, 0, p.z + .012).normalize().multiplyScalar(.55).add(new V3(0, 1, 0)).normalize(); // casi plano, apenas inclinado hacia afuera
  const body = new V3(p.x, 0, p.z / (TORSO_Z * TORSO_Z)).normalize();
  return body.lerp(neck, THREE.MathUtils.smoothstep(p.y, .17, .2)).normalize();
}
// cinta con espesor a lo largo de un camino (el eri del gi)
function ribbon(pts, width, thick, lift) {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), M = 60, P = curve.getSpacedPoints(M);
  const pos = [], uv = [], idx = [];
  let len = 0;
  for (let i = 0; i <= M; i++) {
    const t = P[Math.min(i + 1, M)].clone().sub(P[Math.max(i - 1, 0)]).normalize();
    const n = outward(P[i]), b = new V3().crossVectors(n, t).normalize(); n.crossVectors(t, b).normalize();
    if (i) len += P[i].distanceTo(P[i - 1]);
    const base = P[i].clone().addScaledVector(n, lift), top = base.clone().addScaledVector(n, thick);
    for (const [c, side] of [[base, -1], [base, 1], [top, -1], [top, 1]]) { const q = c.clone().addScaledVector(b, side * width / 2); pos.push(q.x, q.y, q.z); uv.push(len, side); }
    if (i < M) { const a = i * 4, c = a + 4; idx.push(a + 2, c + 2, a + 3, a + 3, c + 2, c + 3, a, c, a + 2, a + 2, c, c + 2, a + 1, a + 3, c + 1, c + 1, a + 3, c + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
// hombro en reposo (brazo colgando), en el marco del torso: arranca en un aro ovalado escondido dentro del torso
// (la sisa), gira 90° sobre la articulación y baja justo sobre el eje del brazo (x = ±.24, el hombro de Rapier)
const ARM_X = .24, ARMHOLE = { x: .165, y: .07, r: .075 }, ARM_R = .064;
// largo del tramo recto (de la curva del hombro a la muñeca: FA en -.345, muñeca 13 cm más abajo) y ancho de la manga
const SLEEVE_LEN = .46, SLEEVE_R = .084, SLEEVE_ELBOW = .22 + .78 * (.16 / .46); // el codo (y = -.165) en u
function sleeveRing(s, u, a) {
  const BEND = .22, phi = Math.min(1, u / BEND) * Math.PI / 2, t = Math.min(1, u / BEND);
  const e1 = new V3(Math.sin(phi), s * Math.cos(phi), 0), e2 = new V3(0, 0, 1);
  const bend = ARM_X - ARMHOLE.x; // radio de la curva: de la sisa al eje del brazo
  const c = new V3(s * ARMHOLE.x, ARMHOLE.y - bend, 0).add(new V3(s * Math.sin(phi), Math.cos(phi), 0).multiplyScalar(bend));
  const st = Math.max(0, (u - BEND) / (1 - BEND));               // 0 al salir de la curva → 1 en la muñeca
  if (u > BEND) c.y -= st * SLEEVE_LEN;
  // manga de gi: se abre enseguida después del hombro y cuelga ancha hasta la muñeca
  const r = u < BEND ? ARMHOLE.r + (ARM_R - ARMHOLE.r) * t : ARM_R + (SLEEVE_R - ARM_R) * Math.min(1, st / .25) + .004 * st;
  const zs = .7 + .3 * t; // la sisa es ovalada como el torso; el brazo, redondo
  return c.addScaledVector(e1, Math.cos(a) * r).addScaledVector(e2, Math.sin(a) * r * zs);
}
// piel del escote: la franja entre las dos bandas, desde el cruce hasta el cuello
function neckline() {
  const rows = 10, cols = 6, pos = [], idx = [];
  for (let r = 0; r <= rows; r++) {
    const y = .035 + (.2 - .035) * r / rows, half = Math.max(0, .062 * (y - .035) / .17 - .012);
    for (let c = 0; c <= cols; c++) { const p = y > .19 ? new V3(-half + 2 * half * c / cols, y, .045) : torsoPoint(-half + 2 * half * c / cols, y, .0045); pos.push(p.x, p.y, Math.max(p.z, .045)); }
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = r * (cols + 1) + c; idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ---------- cabeza: escaneo real (Lee Perry-Smith, Infinite Realities) ----------
// se recorta a la altura del cuello, se escala a la cabeza del personaje y se le pintan ojos abiertos y pelo al ras
const HEAD = { top: 3.97, chin: -.9, cut: -1.75, size: .235, topY: .462 }; // medidas del escaneo (unidades del modelo) y destino (m)
const EYES = [{ x: -.7, y: 1.62 }, { x: .46, y: 1.62 }];  // centros de los párpados en el escaneo
const FACE_X = -.12;                                       // eje de la cara (entre los ojos)
let bodyCount = 0;
const headAsset = (async () => {
  const [{ GLTFLoader }, img, nor] = await Promise.all([
    import('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js'),
    new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'assets/head/Map-COL.jpg'; }),
    new THREE.TextureLoader().loadAsync('assets/head/Infinite-Level_02_Tangent_SmoothUV.jpg'),
  ]);
  const gltf = await new GLTFLoader().loadAsync('assets/head/LeePerrySmith.glb');
  const src = gltf.scene.getObjectByProperty('type', 'Mesh').geometry;
  const p = src.attributes.position, uv = src.attributes.uv, ix = src.index.array;
  // recorte del busto: solo triángulos por encima del corte del cuello
  const keep = [];
  for (let t = 0; t < ix.length; t += 3) if (p.getY(ix[t]) > HEAD.cut && p.getY(ix[t + 1]) > HEAD.cut && p.getY(ix[t + 2]) > HEAD.cut) keep.push(ix[t], ix[t + 1], ix[t + 2]);
  // centro del cuello en el escaneo, para alinearlo con el cuello del personaje
  let cx = 0, cz = 0, n = 0;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y > -1.9 && y < -1.4) { cx += p.getX(i); cz += p.getZ(i); n++; } }
  cx /= n; cz /= n;
  const geo = src.clone(); geo.setIndex(keep);
  const k = HEAD.size / (HEAD.top - HEAD.chin);
  geo.translate(-FACE_X, 0, -cz); geo.scale(k, k, k); geo.translate(0, HEAD.topY - HEAD.top * k, -.004);
  geo.computeBoundingSphere();
  nor.colorSpace = THREE.NoColorSpace;
  return { geometry: geo, src: { p, uv, index: keep, cz }, img, nor, painted: new Map() };
})();

function headMaterial(h, hairColor) {
  if (!h.painted.has(hairColor)) {
    const c = document.createElement('canvas'); c.width = h.img.width; c.height = h.img.height;
    const g = c.getContext('2d'); g.drawImage(h.img, 0, 0);
    const im = g.getImageData(0, 0, c.width, c.height);
    paintFace(im, h.src, new THREE.Color(hairColor));
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    const m = new THREE.MeshStandardMaterial({ map: t, normalMap: h.nor, roughness: .55, metalness: 0 });
    m.userData = { env: .35 };
    h.painted.set(hairColor, m);
  }
  return h.painted.get(hairColor);
}

// pinta sobre la textura (rasterizando cada triángulo en espacio UV) con una función del punto 3D del escaneo
function paintFace(im, src, hair) {
  const W = im.width, H = im.height, d = im.data, { p, uv, index, cz } = src;
  const hr = Math.round(Math.pow(hair.r, 1 / 2.2) * 255), hg = Math.round(Math.pow(hair.g, 1 / 2.2) * 255), hb = Math.round(Math.pow(hair.b, 1 / 2.2) * 255);
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // línea del pelo según el ángulo alrededor de la cabeza (0 = frente): frente, entradas, patillas, sobre la oreja, nuca
  const HL = [[0, 3.05], [35, 2.95], [55, 2.55], [66, 1.75], [76, 0.95], [82, 1.1], [88, 1.95], [104, 1.95], [118, 1.25], [140, 0.05], [180, -0.55]];
  const hairY = th => { for (let i = 1; i < HL.length; i++) if (th <= HL[i][0]) { const t = (th - HL[i - 1][0]) / (HL[i][0] - HL[i - 1][0]); return HL[i - 1][1] + (HL[i][1] - HL[i - 1][1]) * t; } return HL[HL.length - 1][1]; };
  const blend = (o, r, g, b, a) => { d[o] += (r - d[o]) * a; d[o + 1] += (g - d[o + 1]) * a; d[o + 2] += (b - d[o + 2]) * a; };
  const shade = (x, y, z, o) => {
    const th = Math.abs(Math.atan2(x - FACE_X, z - cz)) * 180 / Math.PI;
    // pelo al ras: tono del pelo con grano por píxel y borde suave
    const ha = sm(hairY(th) - .1, hairY(th) + .14, y);
    if (ha > 0) { const v = .7 + Math.random() * .55; blend(o, hr * v, hg * v, hb * v, ha * .94); }
    if (z < 1.6) return;
    for (const e of EYES) {
      const u = (x - e.x) / .27; if (Math.abs(u) >= 1.15) continue;
      const w = Math.max(0, 1 - u * u), top = e.y + .095 * Math.pow(w, .7) + .012 * u, bot = e.y - .042 * Math.pow(w, .8);
      if (y > top + .045 || y < bot - .03) continue;
      if (Math.abs(u) < 1 && y < top && y > bot) {
        // esclerótica con la sombra del párpado, iris oscuro, pupila y brillo
        const s = 1 - .45 * sm(top - .06, top, y) - .35 * Math.pow(Math.abs(u), 3);
        let r = 226 * s, g = 216 * s, b = 206 * s;
        const ix = x - (e.x + .01), iy = y - (e.y + .022), ir = Math.hypot(ix, iy * 1.05);
        if (ir < .1) { const f = .55 + .45 * (ir / .1); r = 52 * f; g = 34 * f; b = 22 * f; if (ir < .042) { r = g = b = 8; } }
        if (Math.hypot(ix + .03, iy - .032) < .016) { r = g = b = 235; }
        blend(o, r, g, b, sm(0, .012, top - y) * sm(0, .01, y - bot));
      }
      // pestañas arriba (gruesas, hacia afuera) y línea de abajo
      const lash = Math.max(0, 1 - Math.abs(y - (top + .006)) / (.016 + .01 * w)) * sm(1.12, .9, Math.abs(u));
      if (lash > 0) blend(o, 22, 15, 12, Math.min(1, lash * 1.3));
      const low = Math.max(0, 1 - Math.abs(y - bot) / .012) * sm(1.05, .7, Math.abs(u));
      if (low > 0) blend(o, d[o] * .7, d[o + 1] * .62, d[o + 2] * .6, low * .5);
    }
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    const ya = p.getY(a), yb = p.getY(b), yc = p.getY(c);
    if (Math.max(ya, yb, yc) < -.8) continue;  // nada que pintar por debajo de la nuca
    const P = [[uv.getX(a) * W, (1 - uv.getY(a)) * H], [uv.getX(b) * W, (1 - uv.getY(b)) * H], [uv.getX(c) * W, (1 - uv.getY(c)) * H]];
    const x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
    const den = (P[1][1] - P[2][1]) * (P[0][0] - P[2][0]) + (P[2][0] - P[1][0]) * (P[0][1] - P[2][1]);
    if (Math.abs(den) < 1e-9) continue;
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const X = px + .5, Y = py + .5;
      const l0 = ((P[1][1] - P[2][1]) * (X - P[2][0]) + (P[2][0] - P[1][0]) * (Y - P[2][1])) / den;
      const l1 = ((P[2][1] - P[0][1]) * (X - P[2][0]) + (P[0][0] - P[2][0]) * (Y - P[2][1])) / den, l2 = 1 - l0 - l1;
      if (l0 < -.02 || l1 < -.02 || l2 < -.02) continue;
      shade(l0 * p.getX(a) + l1 * p.getX(b) + l2 * p.getX(c), l0 * ya + l1 * yb + l2 * yc, l0 * p.getZ(a) + l1 * p.getZ(b) + l2 * p.getZ(c), (py * W + px) * 4);
    }
  }
}

// pieza torneada (perfil [radio, y]) con los extremos cerrados y redondeados; zs aplana adelante-atrás
function lathe(prof, zs = 1) {
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 18);
  g.scale(1, 1, zs);
  return g;
}

// ---------- flameo del gi del ragdoll mejorado ----------
// Ondas que viajan por la parte baja de la chaqueta y el cuello, más fuertes cuanto más rápido se mueve el personaje
// (velocidad real de pecho, pelvis y antebrazos). Quieto, casi nada.
function flutterCloth(mat) {
  const u = { uTime: { value: 0 }, uMotion: { value: 0 } };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'uniform float uTime, uMotion;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        float hem = smoothstep(0.02, -0.28, position.y);            // más abajo, más flamea (la chaqueta cuelga del pecho)
        float wave = sin(uTime * 7.0 + position.y * 22.0 + position.x * 9.0) * 0.6 + sin(uTime * 11.3 + position.z * 31.0 + position.y * 13.0) * 0.4;
        transformed += normalize(objectNormal) * wave * (0.0015 + 0.012 * uMotion) * hem;
      }`);
  };
  mat.customProgramCacheKey = () => 'gi-flutter';
  return u;
}
function updateFlutter(dt) {
  if (!(dt > 0)) return;
  for (const r of registry) {
    if (!r.lastPos) { r.lastPos = ['C', 'L', 'FA0', 'FA1'].map(n => r.meshes[n].position.clone()); continue; }
    let v = 0;
    ['C', 'L', 'FA0', 'FA1'].forEach((n, i) => { v = Math.max(v, r.meshes[n].position.distanceTo(r.lastPos[i]) / dt * (n[0] === 'F' ? .5 : 1)); r.lastPos[i].copy(r.meshes[n].position); });
    const target = Math.min(1, v / 2.2);
    r.motion += (target - r.motion) * (1 - Math.exp(-dt * (target > r.motion ? 8 : 2)));
    r.flutter.uMotion.value = r.motion; r.flutter.uTime.value += dt;
  }
}

// ---------- dos looks: el ragdoll armado a mano ("clásico") o el cuerpo con esqueleto ("rig"). Tecla M para alternar ----------
// Los dos siguen a los mismos cuerpos de Rapier; cambiar es solo mostrar uno y pausar la tela del otro.
const registry = [];
let look = USE_RIG ? 'rig' : 'classic';
// 'classic' = el ragdoll mejorado (piezas armadas a mano, cabeza escaneada, mangas con física);
// 'rig' = el cuerpo con esqueleto. Los dos comparten la hakama con física y su banda.
function applyLook(reg) {
  const rig = look === 'rig' && !!reg.root; // mientras carga el esqueleto, se ve el ragdoll mejorado
  for (const n of PART_NAMES) for (const c of reg.meshes[n].children) if (!c.userData.keep) c.visible = !rig;
  if (reg.root) reg.root.visible = rig;
  for (const [list, on] of [[reg.classic, !rig], [reg.rig, rig]]) for (const c of list) {
    if (on && c.active === false) c.reshow();
    c.active = on; c.mesh.visible = on;
  }
}
export function setLook(l) {
  const st = studioOwner; if (st !== null) studio(false); // el estudio se reaplica sobre el look nuevo
  look = l; for (const r of registry) applyLook(r);
  if (st !== null) studio(true, st);
}
addEventListener('keydown', e => { if (e.code === 'KeyM' && !e.repeat && USE_RIG) setLook(look === 'rig' ? 'classic' : 'rig'); });

// ---------- modo estudio (debug): solo un personaje sobre fondo negro, para auditar la ropa sin distracciones ----------
let owners = 0, studioScene = null, studioOwner = null;
export function studio(on, owner = 1) {
  const sc = studioScene; if (!sc) return;
  studioOwner = on ? owner : null;
  if (on) {
    sc.userData.studioBg = sc.userData.studioBg ?? sc.background;
    sc.background = new THREE.Color(0x000000);
    sc.traverse(o => {
      if (o === sc || o.isLight) return;
      let x = o, mine = false; while (x) { if (x.userData.owner === owner) { mine = true; break; } x = x.parent; }
      if (o.userData.studioVis === undefined) o.userData.studioVis = o.visible;
      if (!mine && (o.isMesh || o.isPoints || o.isLine)) o.visible = false;
    });
  } else {
    sc.background = sc.userData.studioBg ?? sc.background;
    sc.traverse(o => { if (o.userData.studioVis !== undefined) { o.visible = o.userData.studioVis; delete o.userData.studioVis; } });
  }
}

// Manga del gi sobre el cuerpo con esqueleto: nace del hombro de la chaqueta (aro de la sisa metido en el costado del
// torso), se curva sobre el hombro y baja ancha hasta la muñeca, en una sola pieza. El tramo del hombro gira sobre la
// articulación VISUAL del modelo (interpolando pecho y brazo) y el resto es tela simulada que cuelga del brazo visual.
// Los marcos son "proxies" que copian en cada frame el pecho (grupo de Rapier) y el brazo/antebrazo del esqueleto.
function rigSleeve(scene, rig, i, owner, chest) {
  const s = i === 0 ? -1 : 1, A = rig.arm(i);
  const Cv = new THREE.Group(), UAv = new THREE.Group(), FAv = new THREE.Group();
  for (const g of [Cv, UAv, FAv]) { g.userData.owner = owner; scene.add(g); }
  const hU = new V3(), hL = new V3(), hH = new V3(), qb = new THREE.Quaternion();
  const flip = new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), Math.PI); // el -y del proxy apunta a lo largo del hueso
  const sync = () => {
    Cv.position.copy(chest.position); Cv.quaternion.copy(chest.quaternion);
    A.upper.getWorldPosition(hU); A.lower.getWorldPosition(hL); A.hand.getWorldPosition(hH);
    UAv.position.addVectors(hU, hL).multiplyScalar(.5); UAv.quaternion.copy(A.upper.getWorldQuaternion(qb)).multiply(flip);
    FAv.position.addVectors(hL, hH).multiplyScalar(.5); FAv.quaternion.copy(A.lower.getWorldQuaternion(qb)).multiply(flip);
    Cv.updateMatrixWorld(); UAv.updateMatrixWorld(); FAv.updateMatrixWorld();
  };
  rig.update(); sync();
  const lenU = hU.distanceTo(hL), lenF = hL.distanceTo(hH);
  const JS = Cv.worldToLocal(hU.clone());                     // hombro visual en el marco del pecho (fijo: lo mueve la jerarquía)
  const kU = `UAv${owner}${i}`, kF = `FAv${owner}${i}`;
  CAPS[kU] = { h: Math.max(.01, lenU / 2 - .05), r: .05 }; CAPS[kF] = { h: Math.max(.01, lenF / 2 - .042), r: .042 };

  // forma en reposo (brazo colgando), en el marco del pecho: sisa → curva sobre el hombro → recto hasta la muñeca
  const B = .075, IN = .075, DROP = .03;                       // radio de la curva, cuánto entra la sisa en el torso, cuánto baja
  const Ah = new V3(JS.x - s * IN, JS.y - DROP, JS.z);
  const arc = B * Math.PI / 2, straight = lenU + lenF - DROP - B - .01, total = arc + straight, uBend = arc / total;
  const ring = (u, k, a) => {
    const d = u * total, phi = Math.min(1, d / arc) * Math.PI / 2, t = Math.min(1, d / arc);
    const c = new V3(Ah.x, Ah.y - B, Ah.z).add(new V3(s * Math.sin(phi), Math.cos(phi), 0).multiplyScalar(B));
    if (d > arc) c.y -= d - arc;
    const e1 = new V3(Math.sin(phi), s * Math.cos(phi), 0);
    // angosta en la sisa y el bíceps (si no, parece un brazo gigante) y se abre hacia el puño, donde cuelga
    const sd = Math.max(0, (d - arc) / straight);
    const r = d < arc ? .09 - .006 * t : .084 + .02 * THREE.MathUtils.smoothstep(sd, .25, .8);
    return c.addScaledVector(e1, Math.cos(a) * r).addScaledVector(new V3(0, 0, 1), Math.sin(a) * r * (.8 + .2 * t));
  };
  const ROWS = 14, pinRows = Math.ceil(uBend * ROWS) + 1;
  const elbowU = (arc + (lenU - DROP - B)) / total;
  // el tramo del hombro gira sobre la articulación visual: cada punto conserva su distancia al hombro
  const JA = new V3(0, lenU / 2, 0), jt = new V3(), ja = new V3(), q = new THREE.Quaternion(), qa = new THREE.Quaternion();
  let qBind = null;
  const skin = {
    prepare() { if (!qBind) qBind = Cv.quaternion.clone().invert().multiply(UAv.quaternion).invert();
      jt.copy(JS).applyMatrix4(Cv.matrixWorld); ja.copy(JA).applyMatrix4(UAv.matrixWorld); qa.copy(UAv.quaternion).multiply(qBind); },
    at(p, u, out) {
      const w = THREE.MathUtils.smoothstep(u, .02, uBend * 1.05);
      q.copy(Cv.quaternion).slerp(qa, w);
      return out.copy(p).sub(JS).applyQuaternion(q).add(jt).addScaledVector(ja.clone().sub(jt), w);
    },
  };
  // calibración en una pose controlada: pecho sin rotar, brazo colgando bajo el hombro visual
  Cv.position.set(0, 20, 0); Cv.quaternion.identity();
  UAv.position.copy(JS).add(new V3(0, 20 - lenU / 2, 0)); UAv.quaternion.identity();
  FAv.position.copy(JS).add(new V3(0, 20 - lenU - lenF / 2, 0)); FAv.quaternion.identity();
  for (const g of [Cv, UAv, FAv]) g.updateMatrixWorld();
  // la manga se crea después de que cargó la iluminación del HDRI: le asignamos el ambiente a mano
  if (scene.userData.envMap && !giSleeve.envMap) { giSleeve.envMap = scene.userData.envMap; giSleeve.envMapIntensity = .4; giSleeve.needsUpdate = true; }
  const tube = makeTube(scene, giSleeve, {
    anchor: Cv, radial: 16, rows: ROWS, ts: GI_TS, pinRows, ring, pinTarget: skin,
    // como en el ragdoll mejorado: márgenes chicos para que la manga se apoye en el brazo, tela pesada que cuelga,
    // se junta en pliegues y se desliza hacia el codo cuando el antebrazo sube
    colliders: [[UAv, kU, .03], [FAv, kF, .028], [chest, 'C', .012]], // el brazo del modelo es algo más grueso que su cápsula
    boneOf: u => u < elbowU ? UAv : FAv,
    dev: .8, stiff: 1, bend: .06, damping: .86, weight: 2.2, slack: .5,
    slide: u => .11 * Math.max(0, (u - uBend) / (1 - uBend)),
  });
  tube.step(0, SIM_H); // calibra (qBind queda en la relación pecho↔brazo colgando)
  sync(); rig.after.push(sync);
  return tube;
}

export function buildBody(scene, colors) {
  const owner = owners++; studioScene = scene;
  const meshes = {};
  const reg = { meshes, classic: [], rig: [], hakama: [], root: null }; registry.push(reg);
  // gi del torso propio de este personaje: flamea según cómo se mueve él
  const giBody = gi.clone(); reg.flutter = flutterCloth(giBody); reg.motion = 0;

  for (const n of PART_NAMES) { const g = new THREE.Group(); g.userData.owner = owner; scene.add(g); meshes[n] = g; }
  const hk = fabric('denim_fabric', colors.hakama, { rough: .9, sheen: .8, sheenColor: 0x8090b0, nScale: .5, side: THREE.DoubleSide });
  const hkSolid = fabric('denim_fabric', colors.hakama, { rough: .9, sheen: .8, sheenColor: 0x8090b0, nScale: .5 });
  const add = (n, geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; meshes[n].add(m); return m; };
  const at = (geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => geo.applyMatrix4(new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz)));
  const metricUV = (geo, ts) => { const uv = geo.attributes.uv, p = geo.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + p.getZ(i)) / ts, p.getY(i) / ts); return geo; };

  // --- torso (C): chaqueta del keikogi con su cuello cruzado, cuello y cabeza ---
  {
    const torso = new THREE.LatheGeometry(TORSO_PROFILE.map(([r, y]) => new THREE.Vector2(r, y)), 32);
    torso.scale(1, 1, TORSO_Z);
    add('C', metricUV(torso, GI_TS), giBody);
    // eri: la banda gruesa del cuello rodea la nuca, se para alrededor del cuello y baja pegada al pecho;
    // el panel izquierdo cruza por encima del derecho hasta la cadera opuesta (se pierde bajo la hakama)
    const band = (s, over, cut) => {
      const pts = [new V3(-s * .03, .199, -.078), new V3(s * .055, .2, -.064), new V3(s * .078, .199, -.008), new V3(s * .062, .193, .05)];
      const chest = [[.046, .165], [.026, .1], [0, .035], [-.042, -.06], [-.088, -.16], [-.122, -.27], [-.135, -.33]];
      for (const [x, y] of chest) { if (cut && y < -.01) break; pts.push(torsoPoint(s * x, y, over ? .009 : .005)); }
      if (cut) pts.push(torsoPoint(-s * .022, -.01, .004));
      return ribbon(pts, .042, over ? .011 : .009, over ? .004 : 0);
    };
    add('C', metricUV(band(1, true, false), GI_TS), giBody);   // izquierda (del que lo viste) por encima
    add('C', metricUV(band(-1, false, true), GI_TS), giBody);  // derecha, por debajo
    add('C', neckline(), skin);                            // escote entre las dos bandas
    // los hombros los cubre la manga: sus primeras filas giran sobre la articulación (shoulderSkin)
    // cabeza escaneada (se carga aparte); mientras tanto, una cabeza simple
    const tmpHead = add('C', at(new THREE.SphereGeometry(.104, 24, 18), 0, .347, -.006, 0, 0, 0, .86, 1.0, .98), skin);
    const mirror = (bodyCount++ % 2) === 1;
    headAsset.then(h => {
      const mesh = new THREE.Mesh(h.geometry, headMaterial(h, colors.hair));
      if (mirror) mesh.scale.x = -1;      // el segundo personaje lleva la cara espejada: no son mellizos
      mesh.castShadow = mesh.receiveShadow = true;
      meshes.C.add(mesh); meshes.C.remove(tmpHead);
      applyLook(reg); // llega tarde: que respete el look actual
    });
  }

  // --- pelvis (L): banda de la hakama y koshi-ita ---
  {
    const band = new THREE.CylinderGeometry(.19, .19, .075, 28, 1, true); band.scale(1, 1, .74);
    const bandMesh = add('L', metricUV(band, HK_TS), hk); bandMesh.position.y = .085; bandMesh.userData.keep = true;
    const ki = new RoundedBoxGeometry(.25, .14, .022, 2, .01);
    add('L', at(metricUV(ki, HK_TS), 0, .075, -.145, .12), hkSolid).userData.keep = true;
    for (const s of [-1, 1]) add('L', at(new THREE.BoxGeometry(.03, .022, .16), s * .02, .1, .16, 0, s * .2, 0), hkSolid).userData.keep = true; // nudo de los himo
  }

  // --- brazos ---
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1, inward = -s; // la palma mira hacia el cuerpo
    add('UA' + i, metricUV(lathe([[0, .05], [.03, .045], [.047, .02], [.048, -.04], [.044, -.12], [.04, -.165], [.024, -.19], [0, -.195]], .9), GI_TS), gi); // brazo vestido: arranca debajo de la articulación
    const fa = 'FA' + i;
    add(fa, lathe([[0, .2], [.028, .195], [.042, .165], [.044, .11], [.039, .02], [.032, -.08], [.026, -.14], [.024, -.17], [0, -.18]], .82), skin); // antebrazo: ancho en el codo, fino en la muñeca
    add(fa, at(new RoundedBoxGeometry(.03, .09, .08, 2, .012), 0, -.2, 0), skin);                      // palma
    add(fa, at(new RoundedBoxGeometry(.025, .08, .072, 2, .011), inward * .006, -.276, .003, 0, 0, inward * .22), skin); // dedos
    add(fa, at(new RoundedBoxGeometry(.024, .056, .026, 2, .01), inward * .018, -.205, .046, -.45, 0, inward * .45), skin); // pulgar
  }
  // --- piernas: pantalón blanco del gi bajo la hakama y pies descalzos ---
  for (let i = 0; i < 2; i++) {
    add('TH' + i, metricUV(new THREE.CylinderGeometry(.1, .085, .46, 14), GI_TS), gi);
    const sh = 'SH' + i;
    add(sh, metricUV(at(new THREE.CylinderGeometry(.078, .066, .3, 14), 0, .02, 0), GI_TS), gi);
    add(sh, at(new THREE.CylinderGeometry(.037, .042, .08, 12), 0, -.16, 0), skin);
    add(sh, at(new RoundedBoxGeometry(.088, .05, .2, 3, .022), 0, -.198, .045), skin);
    add(sh, at(new RoundedBoxGeometry(.084, .032, .05, 3, .014), 0, -.207, .155), skin);
  }

  // --- telas ---
  const C = { L: meshes.L, C: meshes.C };
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1;
    // pierna de la hakama: tubo plisado colgado de la pelvis, se abre hacia el tobillo
    reg.hakama.push(makeTube(scene, hk, {
      anchor: meshes.L, radial: 20, rows: 12, ts: HK_TS,
      ring: (u, k, a) => {
        const r = .14 + .12 * u, pleat = 1 + .07 * (k % 2 ? 1 : -1) * Math.min(1, u * 4);
        return new V3(s * (.088 + .04 * u) + Math.cos(a) * r * pleat * .92, .085 - .99 * u, Math.sin(a) * r * pleat * 1.08);
      },
      colliders: [[meshes['TH' + i], 'TH' + i, .05], [meshes['SH' + i], 'SH' + i, .05], [meshes['TH' + (1 - i)], 'TH' + (1 - i), .045], [meshes['SH' + (1 - i)], 'SH' + (1 - i), .045], [C.L, 'L', .02]],
      // hueso de cada fila: pelvis hasta la cadera, muslo hasta la rodilla, canilla abajo
      boneOf: u => u < .13 ? meshes.L : u < .58 ? meshes['TH' + i] : meshes['SH' + i],
      dev: .85, stiff: 1, bend: .5, damping: .93,
    }));
    cloths.push(reg.hakama[reg.hakama.length - 1]);
    // manga (look clásico): un solo tubo desde la sisa hasta medio antebrazo. Las primeras filas (sisa y hombro) giran sobre la
    // articulación (sin bordes intermedios que asomen) y el resto es tela simulada pegada al brazo.
    reg.classic.push(makeTube(scene, giCloth, {
      anchor: meshes.C, radial: 20, rows: 14, ts: GI_TS, pinRows: 4,
      ring: (u, k, a) => sleeveRing(s, u, a),
      pinTarget: shoulderSkin(meshes.C, meshes['UA' + i], s),
      // márgenes chicos: la manga se apoya sobre el brazo y el resto cuelga (con márgenes del ancho de la manga, flotaba inflada)
      colliders: [[meshes['UA' + i], 'UA' + i, .012], [meshes['FA' + i], 'FA' + i, .012], [C.C, 'C', .012]],
      boneOf: u => u < SLEEVE_ELBOW ? meshes['UA' + i] : meshes['FA' + i],
      // algodón grueso: pesa (cae enseguida), se dobla fácil y no rebota
      dev: .8, stiff: 1, bend: .06, damping: .86, weight: 2.2, slack: .5,
      slide: u => .11 * Math.max(0, (u - .3) / .7), // el antebrazo se desliza hasta 11 cm hacia el codo; el hombro, nada
    }));
    cloths.push(reg.classic[reg.classic.length - 1]);
  }
  applyLook(reg);
  if (USE_RIG) {
    createRig(scene, meshes).then(rig => {
      rig.root.userData.owner = owner;
      reg.root = rig.root;
      for (let i = 0; i < 2; i++) { const t = rigSleeve(scene, rig, i, owner, meshes.C); reg.rig.push(t); cloths.push(t); }
      applyLook(reg);
    });
  }
  return meshes;
}

// ---------- hombro: rotación sobre la articulación ----------
// Las filas de la sisa y el hombro giran alrededor de la articulación (la misma ancla del joint de Rapier en
// index.html: torso (±.24, .14, 0) ↔ brazo (0, .155, 0)) con la rotación interpolada entre torso y brazo.
// Cada punto conserva su distancia a la articulación, así el hombro no colapsa cuando el brazo sube.
function shoulderSkin(torso, arm, s) {
  const JT = new V3(s * .24, .14, 0), JA = new V3(0, .155, 0);
  const jt = new V3(), ja = new V3(), q = new THREE.Quaternion(), qa = new THREE.Quaternion();
  let qBind = null;
  return {
    prepare() {
      torso.updateMatrixWorld(); arm.updateMatrixWorld();
      if (!qBind) qBind = torso.quaternion.clone().invert().multiply(arm.quaternion).invert();
      jt.copy(JT).applyMatrix4(torso.matrixWorld); ja.copy(JA).applyMatrix4(arm.matrixWorld);
      qa.copy(arm.quaternion).multiply(qBind);
    },
    // p: punto en reposo (marco del torso) · u: posición a lo largo de la manga
    at(p, u, out) {
      const w = THREE.MathUtils.smoothstep(u, .05, .25);
      q.copy(torso.quaternion).slerp(qa, w);
      return out.copy(p).sub(JT).applyQuaternion(q).add(jt).addScaledVector(ja.clone().sub(jt), w);
    },
  };
}

// ---------- tela tubular (verlet + restricciones de distancia) ----------
// pinRows filas de arriba son cinemáticas (cosidas al anchor o movidas por pinTarget); el resto se simula.
function makeTube(scene, mat, o) {
  const R = o.radial, ROWS = o.rows, N = R * (ROWS + 1), PR = o.pinRows ?? 1, P0 = PR * R;
  const rest = [], pos = new Float32Array(N * 3), prev = new Float32Array(N * 3), w = new Float32Array(N);
  for (let r = 0; r <= ROWS; r++) for (let k = 0; k < R; k++) {
    rest.push(o.ring(r / ROWS, k, k / R * Math.PI * 2));
    w[r * R + k] = r < PR ? 0 : 1;
  }
  // restricciones: anillo, vertical, diagonales (corte) y salteadas (flexión)
  const cons = [];
  // o.slack: las uniones entre filas se dejan acortar hasta esa fracción (la tela no resiste compresión: se junta y hace pliegues)
  const link = (i, j, k, slack = 1) => cons.push(i, j, rest[i].distanceTo(rest[j]), k, slack);
  for (let r = 0; r <= ROWS; r++) for (let k = 0; k < R; k++) {
    const i = r * R + k, kn = r * R + (k + 1) % R;
    link(i, kn, o.stiff);
    link(i, r * R + (k + 2) % R, o.bend);
    if (r < ROWS) {
      link(i, i + R, o.stiff, o.slack);
      link(i, (r + 1) * R + (k + 1) % R, o.stiff * .8, o.slack);
      link(kn, i + R, o.stiff * .8, o.slack);
      if (r < ROWS - 1) link(i, i + 2 * R, o.bend);
    }
  }
  const C = new Float32Array(cons);

  // malla: una columna extra para cerrar la costura con UVs continuos (en metros, a lo largo de la tela)
  const VN = (R + 1) * (ROWS + 1);
  const gpos = new Float32Array(VN * 3), uv = new Float32Array(VN * 2), idx = [];
  const circ = rest[R >> 1].distanceTo(rest[0]) * Math.PI;
  let along = 0;
  for (let r = 0; r <= ROWS; r++) {
    if (r) { const a = new V3(), b = new V3(); for (let k = 0; k < R; k++) { a.add(rest[(r - 1) * R + k]); b.add(rest[r * R + k]); } along += a.distanceTo(b) / R; }
    for (let k = 0; k <= R; k++) {
      const vi = r * (R + 1) + k; uv[vi * 2] = k / R * circ / o.ts; uv[vi * 2 + 1] = -along / o.ts;
      if (r < ROWS && k < R) { const a = vi, b = vi + 1, c = vi + R + 1, d = vi + R + 2; idx.push(a, c, b, b, c, d); }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(gpos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.owner = o.anchor.userData.owner;
  mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  scene.add(mesh);

  const tmp = new V3(), pinPrev = new Float32Array(P0 * 3), pinCur = new Float32Array(P0 * 3);
  const caps = o.colliders.map(([g, name, pad]) => ({ g, h: CAPS[name].h, r: CAPS[name].r + pad, a: new V3(), b: new V3() }));
  // "casa" de cada partícula: un punto pegado al hueso de su fila (pelvis, muslo, canilla, brazo, antebrazo).
  // La partícula puede alejarse de su casa menos que su distancia al eje, así que nunca cruza al otro lado
  // del miembro: la tela no puede quedar afuera de la pierna o del brazo por más vueltas que dé el cuerpo.
  const rowBone = [], rowLocal = [], rowCenter = [], rowAxis = [], axisSign = new Float32Array(ROWS + 1), slide = new Float32Array(ROWS + 1);
  for (let r = 0; r <= ROWS; r++) { rowBone.push(o.boneOf(r / ROWS)); rowLocal.push(new V3()); rowCenter.push(new V3()); rowAxis.push(new V3()); slide[r] = o.slide ? o.slide(r / ROWS) : 0; }
  const home = new Float32Array(N * 3), homeOff = new Float32Array(N * 3), maxDev = new Float32Array(N), q = new THREE.Quaternion(), inv = new THREE.Matrix4();
  // o.slide(u): cuánto puede deslizarse cada fila a lo largo del hueso hacia el hombro (la manga cae hacia el codo al levantar el brazo)
  const updateCenters = () => {
    for (let r = PR; r <= ROWS; r++) {
      rowCenter[r].copy(rowLocal[r]).applyMatrix4(rowBone[r].matrixWorld);
      if (slide[r]) rowAxis[r].set(0, axisSign[r], 0).applyQuaternion(rowBone[r].quaternion);
    }
  };
  const computeHomes = () => {
    for (let i = P0; i < N; i++) { const r = (i / R) | 0; tmp.fromArray(homeOff, i * 3).applyQuaternion(rowBone[r].quaternion).add(rowCenter[r]).toArray(home, i * 3); }
  };
  const captureHomes = () => { // con la tela en reposo: centro de cada fila y offsets en el marco de su hueso
    for (let r = PR; r <= ROWS; r++) {
      const c = new V3(); for (let k = 0; k < R; k++) c.add(tmp.fromArray(pos, (r * R + k) * 3)); c.divideScalar(R);
      rowCenter[r].copy(c); rowLocal[r].copy(c).applyMatrix4(inv.copy(rowBone[r].matrixWorld).invert());
    }
    // sentido "hacia el hombro" del eje Y de cada hueso: hacia la primera fila libre
    for (let r = PR + 1; r <= ROWS; r++) {
      tmp.set(0, 1, 0).applyQuaternion(rowBone[r].quaternion);
      axisSign[r] = tmp.dot(new V3().subVectors(rowCenter[PR], rowCenter[r])) >= 0 ? 1 : -1;
    }
    for (let i = P0; i < N; i++) {
      const r = (i / R) | 0;
      q.copy(rowBone[r].quaternion).invert();
      tmp.fromArray(pos, i * 3).sub(rowCenter[r]).applyQuaternion(q).toArray(homeOff, i * 3);
      maxDev[i] = tmp.length() * o.dev; // menos que su distancia al eje: nunca lo cruza
    }
  };
  const pinTarget = (i, out) => o.pinTarget ? o.pinTarget.at(rest[i], ((i / R) | 0) / ROWS, out) : out.copy(rest[i]).applyMatrix4(o.anchor.matrixWorld);
  let ready = false, replace = false;

  const placeRest = () => {
    for (let i = 0; i < N; i++) { tmp.copy(rest[i]).applyMatrix4(o.anchor.matrixWorld); pos[i * 3] = prev[i * 3] = tmp.x; pos[i * 3 + 1] = prev[i * 3 + 1] = tmp.y; pos[i * 3 + 2] = prev[i * 3 + 2] = tmp.z; }
  };
  const writeMesh = () => {
    for (let r = 0; r <= ROWS; r++) for (let k = 0; k <= R; k++) {
      const pi = (r * R + (k % R)) * 3, vi = (r * (R + 1) + k) * 3;
      gpos[vi] = pos[pi]; gpos[vi + 1] = pos[pi + 1]; gpos[vi + 2] = pos[pi + 2];
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
  };
  // diagnóstico de temblor: cuánto se mueve cada partícula respecto de su casa entre frames
  const lastPos = new Float32Array(N * 3), lastHome = new Float32Array(N * 3);
  let jitSum = 0, jitFrames = 0;

  return {
    // diagnóstico: partículas del lado opuesto del hueso respecto de su casa (tela "salida" del miembro)
    wrongSide() {
      let bad = 0;
      for (let i = P0; i < N; i++) {
        const r = (i / R) | 0, c = rowCenter[r], j = i * 3;
        if ((pos[j] - c.x) * (home[j] - c.x) + (pos[j + 1] - c.y) * (home[j + 1] - c.y) + (pos[j + 2] - c.z) * (home[j + 2] - c.z) < 0) bad++;
      }
      return bad;
    },
    jitter() { const v = jitFrames ? jitSum / jitFrames : 0; jitSum = jitFrames = 0; return v; },
    // diagnóstico de caída: por fila, cuánto bajó el centro de la tela respecto del eje del hueso (m, en vertical)
    sag() { const out = []; for (let r = PR; r <= ROWS; r++) { let y = 0; for (let k = 0; k < R; k++) y += pos[(r * R + k) * 3 + 1]; out.push(+(rowCenter[r].y - y / R).toFixed(3)); } return out; },
    mesh,
    // al volver a mostrarse: se reubica sobre el cuerpo en su pose actual (conserva la calibración del arranque)
    reshow() { replace = true; },
    step(n, h) {
      o.anchor.updateMatrixWorld();
      for (const c of caps) { c.g.updateMatrixWorld(); c.a.set(0, c.h, 0).applyMatrix4(c.g.matrixWorld); c.b.set(0, -c.h, 0).applyMatrix4(c.g.matrixWorld); }
      for (const b of rowBone) b.updateMatrixWorld();
      if (o.pinTarget) o.pinTarget.prepare();
      // costura en este frame; si saltó (reset del ragdoll), la tela se reubica entera
      let jump = 0;
      for (let i = 0; i < P0; i++) {
        pinTarget(i, tmp);
        if (ready) jump = Math.max(jump, Math.hypot(tmp.x - pinCur[i * 3], tmp.y - pinCur[i * 3 + 1], tmp.z - pinCur[i * 3 + 2]));
        pinPrev[i * 3] = pinCur[i * 3]; pinPrev[i * 3 + 1] = pinCur[i * 3 + 1]; pinPrev[i * 3 + 2] = pinCur[i * 3 + 2];
        pinCur[i * 3] = tmp.x; pinCur[i * 3 + 1] = tmp.y; pinCur[i * 3 + 2] = tmp.z;
      }
      if (!ready) { placeRest(); captureHomes(); }
      else if (jump > .5 || replace) placeRest();
      if (!ready || jump > .5 || replace) { replace = false; pinPrev.set(pinCur); for (let i = 0; i < P0 * 3; i++) pos[i] = prev[i] = pinCur[i]; }
      updateCenters(); computeHomes();
      const h2 = h * h;
      for (let s = 0; s < n; s++) {
        const f = (s + 1) / n;
        for (let i = 0; i < N; i++) {
          const j = i * 3;
          if (w[i] === 0) { for (let d = 0; d < 3; d++) { prev[j + d] = pos[j + d]; pos[j + d] = pinPrev[j + d] + (pinCur[j + d] - pinPrev[j + d]) * f; } continue; }
          // arrastre relativo: la tela acompaña la velocidad de su hueso y solo se amortigua la diferencia
          // (si se amortigua la velocidad absoluta, cuando el cuerpo se mueve rápido la tela flamea como con viento)
          for (let d = 0; d < 3; d++) {
            const x = pos[j + d], vh = ready ? (home[j + d] - lastHome[j + d]) / n : 0, v = vh + (x - prev[j + d] - vh) * o.damping;
            prev[j + d] = x; pos[j + d] = x + v + (d === 1 ? -9.81 * (o.weight ?? 1) * h2 : 0);
          }
        }
        for (let it = 0; it < ITERS; it++) {
          for (let c = 0; c < C.length; c += 5) {
            const i = C[c] * 3, j = C[c + 1] * 3, wi = w[C[c]], wj = w[C[c + 1]], ws = wi + wj;
            if (ws === 0) continue;
            const dx = pos[j] - pos[i], dy = pos[j + 1] - pos[i + 1], dz = pos[j + 2] - pos[i + 2];
            const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, L = C[c + 2];
            if (l < L && l > L * C[c + 4]) continue; // floja: se deja juntar
            const k = (l - (l < L ? L * C[c + 4] : L)) / l * C[c + 3] / ws;
            pos[i] += dx * k * wi; pos[i + 1] += dy * k * wi; pos[i + 2] += dz * k * wi;
            pos[j] -= dx * k * wj; pos[j + 1] -= dy * k * wj; pos[j + 2] -= dz * k * wj;
          }
          if (it % 2 === 1 || it === ITERS - 1) collide();
        }
      }
      if (n === 0) { for (let i = 0; i < P0 * 3; i++) pos[i] = pinCur[i]; collide(); }
      if (ready) {
        let sum = 0;
        for (let i = P0 * 3; i < N * 3; i += 3) {
          const dx = (pos[i] - lastPos[i]) - (home[i] - lastHome[i]), dy = (pos[i + 1] - lastPos[i + 1]) - (home[i + 1] - lastHome[i + 1]), dz = (pos[i + 2] - lastPos[i + 2]) - (home[i + 2] - lastHome[i + 2]);
          sum += Math.sqrt(dx * dx + dy * dy + dz * dz);
        }
        jitSum += sum / (N - P0); jitFrames++;
      }
      lastPos.set(pos); lastHome.set(home); ready = true;
      writeMesh();
    },
  };

  function collide() {
    for (let i = P0; i < N; i++) {
      const j = i * 3, mx = maxDev[i];
      for (let ci = 0; ci < caps.length; ci++) {
        const c = caps[ci], ax = c.a.x, ay = c.a.y, az = c.a.z, bx = c.b.x - ax, by = c.b.y - ay, bz = c.b.z - az;
        const px = pos[j] - ax, py = pos[j + 1] - ay, pz = pos[j + 2] - az;
        const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
        const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < c.r * c.r && d2 > 1e-10) { const d = Math.sqrt(d2), k = (c.r - d) / d; pos[j] += dx * k; pos[j + 1] += dy * k; pos[j + 2] += dz * k; }
      }
      if (pos[j + 1] < .008) { pos[j + 1] = .008; prev[j] = pos[j] - (pos[j] - prev[j]) * .6; prev[j + 2] = pos[j + 2] - (pos[j + 2] - prev[j + 2]) * .6; } // tatami con fricción
      // la casa tiene la última palabra: ningún empujón puede dejar la partícula del otro lado del miembro
      let tx = pos[j] - home[j], ty = pos[j + 1] - home[j + 1], tz = pos[j + 2] - home[j + 2];
      const sl = slide[(i / R) | 0];
      if (sl) {
        // a lo largo del hueso, libre dentro de [-1 cm, sl]; el tope radial (el que impide cruzar el miembro) no cambia
        const A = rowAxis[(i / R) | 0], a = tx * A.x + ty * A.y + tz * A.z, ac = Math.max(-.01, Math.min(sl, a));
        tx -= a * A.x; ty -= a * A.y; tz -= a * A.z;
        const td = Math.sqrt(tx * tx + ty * ty + tz * tz), k = td > mx ? mx / td : 1;
        pos[j] = home[j] + tx * k + ac * A.x; pos[j + 1] = home[j + 1] + ty * k + ac * A.y; pos[j + 2] = home[j + 2] + tz * k + ac * A.z;
      } else {
        const td = Math.sqrt(tx * tx + ty * ty + tz * tz);
        if (td > mx) { const k = mx / td; pos[j] = home[j] + tx * k; pos[j + 1] = home[j + 1] + ty * k; pos[j + 2] = home[j + 2] + tz * k; }
      }
    }
  }
}
