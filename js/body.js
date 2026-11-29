// Ropa con física: keikogi (chaqueta con cuello cruzado, mangas con tela simulada, pantalón) y hakama con física.
// Basado en el trabajo de Seba (rama visual/aikijinja), sin el modelo humano: cabeza, manos y pies son las piezas simples de main.
// Solo es cosmético: cada grupo sigue a su cuerpo rígido de Rapier (index.html lo sincroniza) y la tela choca contra
// esos mismos cuerpos, pero nunca les devuelve fuerza.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/geometries/RoundedBoxGeometry.js';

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
// el algodón del gi: textura de piqué (0.28 m) — los UV de las piezas están en metros
const GI_TS = .28, HK_TS = .1;
const gi = fabric('waffle_pique_cotton', 0xf3f0e8, { rough: .95, sheen: .5 });
const giCloth = fabric('waffle_pique_cotton', 0xf3f0e8, { rough: .95, sheen: .5, side: THREE.DoubleSide });
// adentro de la manga casi no entra luz: la cara interna se ve en sombra (si no, la boca de la manga parece un plato blanco)
giCloth.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'if (gl_FrontFacing) outgoingLight *= .45; // el tubo se arma con las caras mirando hacia adentro\n#include <opaque_fragment>'); };
// piel: la de las piezas simples de main
const skin = Object.assign(new THREE.MeshStandardMaterial({ color: 0xd8a47c, roughness: .7, metalness: 0 }), { userData: { env: .35 } });

// ---------- registro de telas (una lista para todos los personajes) ----------
const registry = [], cloths = [];
let acc = 0;
const SIM_H = 1 / 120, ITERS = 4;
// dt es el tiempo de juego (incluye la cámara lenta de las caídas; 0 en pausa)
export function stepCloth(dt) {
  updateFlutter(dt);
  acc += dt;
  let n = Math.min(4, Math.floor(acc / SIM_H));
  if (n === 4) acc = 0; else acc -= n * SIM_H;
  for (const c of cloths) c.step(n, SIM_H);
}
export const clothWrongSide = () => cloths.map(c => c.wrongSide());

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

// ---------- un personaje: ropa con física sobre las piezas simples de main ----------
export function buildBody(scene, colors) {
  const meshes = {};
  const reg = { meshes, tubes: [] }; registry.push(reg);
  // gi del torso propio de este personaje: flamea según cómo se mueve él
  const giBody = gi.clone(); reg.flutter = flutterCloth(giBody); reg.motion = 0;

  for (const n of PART_NAMES) { const g = new THREE.Group(); scene.add(g); meshes[n] = g; }
  const hk = fabric('denim_fabric', colors.hakama, { rough: .9, sheen: .8, sheenColor: 0x8090b0, nScale: .5, side: THREE.DoubleSide });
  const hkSolid = fabric('denim_fabric', colors.hakama, { rough: .9, sheen: .8, sheenColor: 0x8090b0, nScale: .5 });
  const hairM = Object.assign(new THREE.MeshStandardMaterial({ color: colors.hair, roughness: .9 }), { userData: { env: .3 } });
  const add = (n, geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; meshes[n].add(m); return m; };
  const at = (geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => geo.applyMatrix4(new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz)));
  const metricUV = (geo, ts) => { const uv = geo.attributes.uv, p = geo.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + p.getZ(i)) / ts, p.getY(i) / ts); return geo; };

  // --- torso (C): chaqueta del keikogi con su cuello cruzado ---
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
    add('C', neckline(), skin);                                // escote entre las dos bandas
    // cuello, cabeza, pelo y nariz: las piezas simples de main
    add('C', at(new THREE.CylinderGeometry(.05, .06, .12, 8), 0, .22, 0), skin);
    add('C', at(new THREE.SphereGeometry(.115, 18, 14), 0, .33, 0, 0, 0, 0, .9, 1.05, 1), skin);
    add('C', at(new THREE.SphereGeometry(.122, 18, 10, 0, Math.PI * 2, 0, Math.PI * .55), 0, .35, -.015, -.3), hairM);
    add('C', at(new THREE.BoxGeometry(.025, .04, .03), 0, .32, .105), skin);
  }

  // --- pelvis (L): banda de la hakama, koshi-ita y nudo de los himo ---
  {
    const band = new THREE.CylinderGeometry(.19, .19, .075, 28, 1, true); band.scale(1, 1, .74);
    add('L', metricUV(band, HK_TS), hk).position.y = .085;
    const ki = new RoundedBoxGeometry(.25, .14, .022, 2, .01);
    add('L', at(metricUV(ki, HK_TS), 0, .075, -.145, .12), hkSolid);
    for (const s of [-1, 1]) add('L', at(new THREE.BoxGeometry(.03, .022, .16), s * .02, .1, .16, 0, s * .2, 0), hkSolid);
  }

  // --- brazos: brazo vestido bajo la manga; antebrazo y mano, las piezas simples de main ---
  for (let i = 0; i < 2; i++) {
    add('UA' + i, metricUV(lathe([[0, .05], [.03, .045], [.047, .02], [.048, -.04], [.044, -.12], [.04, -.165], [.024, -.19], [0, -.195]], .9), GI_TS), gi);
    add('FA' + i, at(new THREE.CylinderGeometry(.042, .032, .3, 10), 0, .03, 0), skin);
    add('FA' + i, at(new THREE.BoxGeometry(.075, .12, .035), 0, -.17, 0), skin);
  }
  // --- piernas: pantalón blanco del gi bajo la hakama y los pies de main ---
  for (let i = 0; i < 2; i++) {
    add('TH' + i, metricUV(new THREE.CylinderGeometry(.1, .085, .46, 14), GI_TS), gi);
    add('SH' + i, metricUV(at(new THREE.CylinderGeometry(.078, .066, .3, 14), 0, .02, 0), GI_TS), gi);
    // pie articulado en el tobillo (para poder pararse en puntas de pie)
    const foot = add('SH' + i, at(new THREE.BoxGeometry(.09, .05, .22), 0, -.02, .05), skin);
    foot.position.set(0, -.17, 0); meshes['SH' + i].userData.foot = foot;
  }

  // --- telas con física ---
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1;
    // pierna de la hakama: tubo plisado colgado de la pelvis, se abre hacia el tobillo
    reg.tubes.push(makeTube(scene, hk, {
      anchor: meshes.L, radial: 20, rows: 12, ts: HK_TS,
      ring: (u, k, a) => {
        const r = .14 + .12 * u, pleat = 1 + .07 * (k % 2 ? 1 : -1) * Math.min(1, u * 4);
        return new V3(s * (.088 + .04 * u) + Math.cos(a) * r * pleat * .92, .085 - .99 * u, Math.sin(a) * r * pleat * 1.08);
      },
      colliders: [[meshes['TH' + i], 'TH' + i, .05], [meshes['SH' + i], 'SH' + i, .05], [meshes['TH' + (1 - i)], 'TH' + (1 - i), .045], [meshes['SH' + (1 - i)], 'SH' + (1 - i), .045], [meshes.L, 'L', .02]],
      // hueso de cada fila: pelvis hasta la cadera, muslo hasta la rodilla, canilla abajo
      boneOf: u => u < .13 ? meshes.L : u < .58 ? meshes['TH' + i] : meshes['SH' + i],
      dev: .85, stiff: 1, bend: .5, damping: .93,
    }));
    // manga: un solo tubo desde la sisa hasta medio antebrazo. Las primeras filas (sisa y hombro) giran sobre la
    // articulación y el resto es tela simulada pegada al brazo.
    reg.tubes.push(makeTube(scene, giCloth, {
      anchor: meshes.C, radial: 20, rows: 14, ts: GI_TS, pinRows: 4,
      ring: (u, k, a) => sleeveRing(s, u, a),
      pinTarget: shoulderSkin(meshes.C, meshes['UA' + i], s),
      colliders: [[meshes['UA' + i], 'UA' + i, .012], [meshes['FA' + i], 'FA' + i, .012], [meshes.C, 'C', .012]],
      boneOf: u => u < SLEEVE_ELBOW ? meshes['UA' + i] : meshes['FA' + i],
      // algodón grueso: pesa (cae enseguida), se dobla fácil y no rebota
      dev: .8, stiff: 1, bend: .06, damping: .86, weight: 2.2, slack: .5,
      slide: u => .11 * Math.max(0, (u - .3) / .7), // el antebrazo se desliza hasta 11 cm hacia el codo; el hombro, nada
    }));
  }
  cloths.push(...reg.tubes);
  // personaje creado después de que cargó el HDRI (por ejemplo, un uke agregado con U): le asignamos la luz ambiente
  const env = scene.userData.envMap;
  if (env) for (const g of [...Object.values(meshes), ...reg.tubes.map(t => t.mesh)]) g.traverse(o => {
    const m = o.material; if (m && m.userData && m.userData.env !== undefined && m.envMap !== env) { m.envMap = env; m.envMapIntensity = m.userData.env; m.needsUpdate = true; }
  });
  return meshes;
}
// saca del todo a un personaje (piezas y telas): al bajar la cantidad de ukes
export function removeBody(scene, meshes) {
  const k = registry.findIndex(r => r.meshes === meshes); if (k < 0) return;
  const reg = registry[k]; registry.splice(k, 1);
  for (const t of reg.tubes) { cloths.splice(cloths.indexOf(t), 1); scene.remove(t.mesh); t.mesh.geometry.dispose(); }
  for (const n of PART_NAMES) scene.remove(meshes[n]);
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
