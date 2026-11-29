// Cuerpos visuales y telas (hakama y mangas del keikogi) con física propia.
// Solo es cosmético: cada grupo sigue a su cuerpo rígido de Rapier (index.html lo sincroniza) y la tela
// choca contra esos mismos cuerpos, pero nunca les devuelve fuerza.
import * as THREE from 'three';
import { mergeGeometries } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/BufferGeometryUtils.js';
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
const skin = Object.assign(new THREE.MeshStandardMaterial({ color: 0xd3a07e, roughness: .58, metalness: 0 }), { userData: { env: .35 } });
const lip = Object.assign(new THREE.MeshStandardMaterial({ color: 0xa86a5a, roughness: .5 }), { userData: { env: .3 } });
const eyeMat = Object.assign(new THREE.MeshStandardMaterial({ color: 0x120c08, roughness: .25 }), { userData: { env: .6 } });
// el algodón del gi: textura de piqué (0.28 m) — los UV de las piezas están en metros
const GI_TS = .28, HK_TS = .1;
const gi = fabric('waffle_pique_cotton', 0xf3f0e8, { rough: .95, sheen: .5 });
const giCloth = fabric('waffle_pique_cotton', 0xf3f0e8, { rough: .95, sheen: .5, side: THREE.DoubleSide });

// ---------- registro de telas (una lista para todos los personajes) ----------
const cloths = [];
let acc = 0;
const SIM_H = 1 / 120, ITERS = 4;
// dt es el tiempo de juego (incluye la cámara lenta de las caídas; 0 en pausa)
export function stepCloth(dt) {
  acc += dt;
  let n = Math.min(4, Math.floor(acc / SIM_H));
  if (n === 4) acc = 0; else acc -= n * SIM_H;
  for (const c of cloths) c.step(n, SIM_H);
}

export const clothWrongSide = () => cloths.map(c => c.wrongSide());

export function buildBody(scene, colors) {
  const meshes = {};
  for (const n of PART_NAMES) { const g = new THREE.Group(); scene.add(g); meshes[n] = g; }
  const hk = fabric('denim_fabric', colors.hakama, { rough: .9, sheen: .8, sheenColor: 0x8090b0, nScale: .5, side: THREE.DoubleSide });
  const hkSolid = fabric('denim_fabric', colors.hakama, { rough: .9, sheen: .8, sheenColor: 0x8090b0, nScale: .5 });
  const hair = Object.assign(new THREE.MeshStandardMaterial({ color: colors.hair, roughness: .75 }), { userData: { env: .3 } });
  const add = (n, geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; meshes[n].add(m); return m; };
  const at = (geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => geo.applyMatrix4(new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz)));
  const metricUV = (geo, ts) => { const uv = geo.attributes.uv, p = geo.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + p.getZ(i)) / ts, p.getY(i) / ts); return geo; };

  // --- torso (C): chaqueta del keikogi con solapas cruzadas, cuello y cabeza ---
  {
    const prof = [[0, -.31], [.16, -.31], [.168, -.2], [.178, -.06], [.19, .04], [.188, .11], [.165, .155], [.11, .19], [.055, .205], [0, .205]];
    const torso = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 28);
    torso.scale(1, 1, .64);
    add('C', metricUV(torso, GI_TS), gi);
    // escote en V con piel, y las dos solapas (izquierda sobre derecha)
    const v = new THREE.BufferGeometry().setFromPoints([new V3(-.055, .2, .095), new V3(.055, .2, .095), new V3(0, .02, .124)]);
    v.computeVertexNormals(); add('C', v, skin);
    for (const [s, z] of [[1, .126], [-1, .131]]) {
      const lap = new THREE.BoxGeometry(.05, .4, .012);
      at(lap, s * .03, .03, z, -.08, 0, s * .32);
      add('C', metricUV(lap, GI_TS), gi);
    }
    for (const s of [-1, 1]) add('C', at(new THREE.SphereGeometry(.082, 16, 12), s * .205, .125, 0, 0, 0, 0, 1, .9, .85), gi); // hombros
    add('C', at(new THREE.CylinderGeometry(.047, .055, .12, 14), 0, .245, -.005), skin);
    // cabeza: cráneo, mandíbula, nariz, orejas, ojos, cejas, labios y pelo
    const H = .335;
    add('C', at(new THREE.SphereGeometry(.104, 28, 22), 0, H + .012, -.006, 0, 0, 0, .86, 1.0, .98), skin);
    add('C', at(new THREE.SphereGeometry(.08, 24, 16), 0, H - .045, .022, 0, 0, 0, .82, .82, .95), skin);
    const nose = new THREE.ConeGeometry(.017, .05, 4); nose.rotateY(Math.PI / 4); nose.scale(1, 1, .9);
    add('C', at(nose, 0, H - .012, .098, -.35), skin);
    for (const s of [-1, 1]) {
      add('C', at(new THREE.SphereGeometry(.026, 12, 10), s * .09, H, -.008, 0, 0, 0, .35, 1, .7), skin);
      add('C', at(new THREE.SphereGeometry(.011, 10, 8), s * .033, H + .018, .083), eyeMat);
      add('C', at(new THREE.BoxGeometry(.034, .007, .01), s * .034, H + .042, .087, 0, 0, s * -.12), hair);
    }
    add('C', at(new THREE.BoxGeometry(.036, .007, .01), 0, H - .056, .085), lip);
    const hr = new THREE.SphereGeometry(.107, 28, 16, 0, Math.PI * 2, 0, Math.PI * .5);
    add('C', at(hr, 0, H + .022, -.014, -.5, 0, 0, .9, 1, 1.0), hair);
  }

  // --- pelvis (L): banda de la hakama y koshi-ita ---
  {
    const band = new THREE.CylinderGeometry(.19, .19, .075, 28, 1, true); band.scale(1, 1, .74);
    add('L', metricUV(band, HK_TS), hk).position.y = .085;
    const ki = new RoundedBoxGeometry(.25, .14, .022, 2, .01);
    add('L', at(metricUV(ki, HK_TS), 0, .075, -.145, .12), hkSolid);
    for (const s of [-1, 1]) add('L', at(new THREE.BoxGeometry(.03, .022, .16), s * .02, .1, .16, 0, s * .2, 0), hkSolid); // nudo de los himo
  }

  // --- brazos ---
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1, inward = -s; // la palma mira hacia el cuerpo
    add('UA' + i, metricUV(new THREE.CylinderGeometry(.058, .052, .3, 14), GI_TS), gi);  // brazo bajo la manga
    const fa = 'FA' + i;
    add(fa, at(new THREE.CylinderGeometry(.037, .029, .3, 14), 0, .02, 0), skin);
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
    cloths.push(makeTube(scene, hk, {
      anchor: meshes.L, radial: 20, rows: 12, ts: HK_TS,
      ring: (u, k, a) => {
        const r = .14 + .12 * u, pleat = 1 + .07 * (k % 2 ? 1 : -1) * Math.min(1, u * 4);
        return new V3(s * (.088 + .04 * u) + Math.cos(a) * r * pleat * .92, .085 - .99 * u, Math.sin(a) * r * pleat * 1.08);
      },
      colliders: [[meshes['TH' + i], 'TH' + i, .05], [meshes['SH' + i], 'SH' + i, .05], [meshes['TH' + (1 - i)], 'TH' + (1 - i), .045], [meshes['SH' + (1 - i)], 'SH' + (1 - i), .045], [C.L, 'L', .02]],
      chain: [[meshes.L, new V3(s * .088, .085, 0)], [meshes['TH' + i], new V3(0, .22, 0)], [meshes['TH' + i], new V3(0, -.22, 0)], [meshes['SH' + i], new V3(0, -.17, 0)], [meshes['SH' + i], new V3(0, -.24, 0)]],
      bones: [meshes.L, meshes['TH' + i], meshes['SH' + i], meshes['SH' + i]],  // hueso de cada tramo de la cadena
      dev: .85, stiff: 1, bend: .5, damping: .985,
    }));
    // manga: colgada del brazo, cae con la gravedad cuando el brazo sube
    cloths.push(makeTube(scene, giCloth, {
      anchor: meshes['UA' + i], radial: 12, rows: 8, ts: GI_TS,
      ring: (u, k, a) => { const r = .074 + .022 * u; return new V3(Math.cos(a) * r, .165 - .48 * u, Math.sin(a) * r); },
      colliders: [[meshes['UA' + i], 'UA' + i, .025], [meshes['FA' + i], 'FA' + i, .024], [C.C, 'C', .015]],
      chain: [[meshes['UA' + i], new V3(0, .165, 0)], [meshes['UA' + i], new V3(0, -.155, 0)], [meshes['FA' + i], new V3(0, -.15, 0)]],
      bones: [meshes['UA' + i], meshes['FA' + i]],
      dev: .9, stiff: 1, bend: .35, damping: .98,
    }));
  }
  return meshes;
}

// ---------- tela tubular (verlet + restricciones de distancia) ----------
function makeTube(scene, mat, o) {
  const R = o.radial, ROWS = o.rows, N = R * (ROWS + 1);
  const rest = [], pos = new Float32Array(N * 3), prev = new Float32Array(N * 3), w = new Float32Array(N);
  for (let r = 0; r <= ROWS; r++) for (let k = 0; k < R; k++) {
    const u = r / ROWS, a = k / R * Math.PI * 2;
    rest.push(o.ring(u, k, a));
    w[r * R + k] = r === 0 ? 0 : 1;   // fila de arriba cosida al cuerpo
  }
  // restricciones: anillo, vertical, diagonales (corte) y salteadas (flexión)
  const cons = [];
  const link = (i, j, k) => cons.push(i, j, rest[i].distanceTo(rest[j]), k);
  for (let r = 0; r <= ROWS; r++) for (let k = 0; k < R; k++) {
    const i = r * R + k, kn = r * R + (k + 1) % R;
    link(i, kn, o.stiff);
    link(i, r * R + (k + 2) % R, o.bend);
    if (r < ROWS) {
      link(i, i + R, o.stiff);
      link(i, (r + 1) * R + (k + 1) % R, o.stiff * .8);
      link(kn, i + R, o.stiff * .8);
      if (r < ROWS - 1) link(i, i + 2 * R, o.bend);
    }
  }
  const C = new Float32Array(cons);

  // malla: una columna extra para cerrar la costura con UVs continuos
  const VN = (R + 1) * (ROWS + 1);
  const gpos = new Float32Array(VN * 3), uv = new Float32Array(VN * 2), idx = [];
  const circ = rest[R >> 1].distanceTo(rest[0]) * Math.PI, len = rest[0].distanceTo(rest[ROWS * R]);
  for (let r = 0; r <= ROWS; r++) for (let k = 0; k <= R; k++) {
    const vi = r * (R + 1) + k; uv[vi * 2] = k / R * circ / o.ts; uv[vi * 2 + 1] = (1 - r / ROWS) * len / o.ts;
    if (r < ROWS && k < R) { const a = vi, b = vi + 1, c = vi + R + 1, d = vi + R + 2; idx.push(a, c, b, b, c, d); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(gpos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  scene.add(mesh);

  const tmp = new V3(), pinPrev = new Float32Array(R * 3), pinCur = new Float32Array(R * 3);
  const caps = o.colliders.map(([g, name, pad]) => ({ g, h: CAPS[name].h, r: CAPS[name].r + pad, a: new V3(), b: new V3() }));
  // "casa" de cada partícula: un punto pegado al hueso de su fila (rota con el muslo, la canilla, el brazo...).
  // La partícula puede alejarse de su casa menos que el radio del tubo, así que nunca cruza al otro lado
  // del miembro: la tela no puede quedar afuera de la pierna o del brazo por más vueltas que dé el cuerpo.
  const chainW = o.chain.map(() => new V3());
  const tubeLen = rest[0].distanceTo(rest[ROWS * R]);
  const rowCenter = [], rowBone = [], rowMax = new Float32Array(ROWS + 1);
  for (let r = 0; r <= ROWS; r++) {
    const c = new V3(); for (let k = 0; k < R; k++) c.add(rest[r * R + k]); c.divideScalar(R);
    rowCenter.push(new V3()); rowBone.push(null); rowMax[r] = rest[r * R].distanceTo(c) * o.dev;
  }
  const home = new Float32Array(N * 3), homeOff = new Float32Array(N * 3), q = new THREE.Quaternion();
  const computeHomes = () => {
    for (let i = R; i < N; i++) {
      const r = (i / R) | 0;
      tmp.fromArray(homeOff, i * 3).applyQuaternion(rowBone[r].quaternion).add(rowCenter[r]).toArray(home, i * 3);
    }
  };
  const captureHomes = () => { // con la tela en reposo: offset de cada partícula en el marco de su hueso
    for (let i = R; i < N; i++) {
      const r = (i / R) | 0;
      q.copy(rowBone[r].quaternion).invert();
      tmp.fromArray(pos, i * 3).sub(rowCenter[r]).applyQuaternion(q).toArray(homeOff, i * 3);
    }
  };
  const updateChain = () => {
    o.chain.forEach(([g, p], i) => chainW[i].copy(p).applyMatrix4(g.matrixWorld));
    let total = 0; const seg = [];
    for (let i = 1; i < chainW.length; i++) { const l = chainW[i].distanceTo(chainW[i - 1]); seg.push(l); total += l; }
    for (let r = 0; r <= ROWS; r++) {
      let d = Math.min(total, r / ROWS * tubeLen), i = 0;
      while (i < seg.length - 1 && d > seg[i]) d -= seg[i++];
      rowCenter[r].lerpVectors(chainW[i], chainW[i + 1], Math.min(1, d / (seg[i] || 1)));
      rowBone[r] = o.bones[i];
    }
  };
  let ready = false;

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

  return {
    // diagnóstico: partículas del lado opuesto del hueso respecto de su casa (tela "salida" del miembro)
    wrongSide() {
      let bad = 0;
      for (let i = R; i < N; i++) {
        const r = (i / R) | 0, c = rowCenter[r], j = i * 3;
        if ((pos[j] - c.x) * (home[j] - c.x) + (pos[j + 1] - c.y) * (home[j + 1] - c.y) + (pos[j + 2] - c.z) * (home[j + 2] - c.z) < 0) bad++;
      }
      return bad;
    },
    step(n, h) {
      o.anchor.updateMatrixWorld();
      for (const c of caps) { c.g.updateMatrixWorld(); c.a.set(0, c.h, 0).applyMatrix4(c.g.matrixWorld); c.b.set(0, -c.h, 0).applyMatrix4(c.g.matrixWorld); }
      for (const [g] of o.chain) g.updateMatrixWorld();
      updateChain();
      // posiciones de la costura en este frame; si saltó (reset del ragdoll), la tela se reubica entera
      let jump = 0;
      for (let k = 0; k < R; k++) {
        tmp.copy(rest[k]).applyMatrix4(o.anchor.matrixWorld);
        if (ready) jump = Math.max(jump, Math.hypot(tmp.x - pinCur[k * 3], tmp.y - pinCur[k * 3 + 1], tmp.z - pinCur[k * 3 + 2]));
        pinPrev[k * 3] = pinCur[k * 3]; pinPrev[k * 3 + 1] = pinCur[k * 3 + 1]; pinPrev[k * 3 + 2] = pinCur[k * 3 + 2];
        pinCur[k * 3] = tmp.x; pinCur[k * 3 + 1] = tmp.y; pinCur[k * 3 + 2] = tmp.z;
      }
      if (!ready) { placeRest(); captureHomes(); }
      else if (jump > .5) placeRest();
      if (!ready || jump > .5) { pinPrev.set(pinCur); ready = true; }
      computeHomes();
      const h2 = h * h;
      for (let s = 0; s < n; s++) {
        const f = (s + 1) / n;
        for (let i = 0; i < N; i++) {
          const j = i * 3;
          if (w[i] === 0) { for (let d = 0; d < 3; d++) { prev[j + d] = pos[j + d]; pos[j + d] = pinPrev[j + d] + (pinCur[j + d] - pinPrev[j + d]) * f; } continue; }
          for (let d = 0; d < 3; d++) {
            const x = pos[j + d], v = (x - prev[j + d]) * o.damping;
            prev[j + d] = x; pos[j + d] = x + v + (d === 1 ? -9.81 * h2 : 0);
          }
        }
        for (let it = 0; it < ITERS; it++) {
          for (let c = 0; c < C.length; c += 4) {
            const i = C[c] * 3, j = C[c + 1] * 3, wi = w[C[c]], wj = w[C[c + 1]], ws = wi + wj;
            if (ws === 0) continue;
            const dx = pos[j] - pos[i], dy = pos[j + 1] - pos[i + 1], dz = pos[j + 2] - pos[i + 2];
            const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, k = (l - C[c + 2]) / l * C[c + 3] / ws;
            pos[i] += dx * k * wi; pos[i + 1] += dy * k * wi; pos[i + 2] += dz * k * wi;
            pos[j] -= dx * k * wj; pos[j + 1] -= dy * k * wj; pos[j + 2] -= dz * k * wj;
          }
          if (it % 2 === 1 || it === ITERS - 1) collide();
        }
      }
      if (n === 0) { for (let k = 0; k < R; k++) for (let d = 0; d < 3; d++) pos[k * 3 + d] = pinCur[k * 3 + d]; collide(); }
      writeMesh();
    },
  };

  function collide() {
    for (let i = R; i < N; i++) {
      const j = i * 3, mx = rowMax[(i / R) | 0];
      for (let ci = 0; ci < caps.length; ci++) {
        const c = caps[ci], ax = c.a.x, ay = c.a.y, az = c.a.z, bx = c.b.x - ax, by = c.b.y - ay, bz = c.b.z - az;
        const px = pos[j] - ax, py = pos[j + 1] - ay, pz = pos[j + 2] - az;
        const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
        const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < c.r * c.r && d2 > 1e-10) { const d = Math.sqrt(d2), k = (c.r - d) / d; pos[j] += dx * k; pos[j + 1] += dy * k; pos[j + 2] += dz * k; }
      }
      if (pos[j + 1] < .008) { pos[j + 1] = .008; prev[j] = pos[j] - (pos[j] - prev[j]) * .6; prev[j + 2] = pos[j + 2] - (pos[j + 2] - prev[j + 2]) * .6; } // tatami con fricción
      // la casa tiene la última palabra: ningún empujón puede dejar la partícula del otro lado del miembro
      const tx = pos[j] - home[j], ty = pos[j + 1] - home[j + 1], tz = pos[j + 2] - home[j + 2], td = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (td > mx) { const k = mx / td; pos[j] = home[j] + tx * k; pos[j + 1] = home[j + 1] + ty * k; pos[j + 2] = home[j + 2] + tz * k; }
    }
  }
}
