// Cuerpo con esqueleto (Quaternius, Universal Base Characters, CC0) manejado por el ragdoll de Rapier.
// Solo visual: cada hueso copia la rotación del cuerpo rígido que le corresponde y se ubica en la articulación
// real del ragdoll, así la malla queda calzada sobre las cápsulas de la física. La física no cambia.
import * as THREE from 'three';
import { GLTFLoader } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/SkeletonUtils.js';

const V3 = THREE.Vector3, Q = THREE.Quaternion;
const HEIGHT = 1.77;   // altura del ragdoll (coronilla del collider de la cabeza)
const MODEL_H = 1.81;  // altura del modelo

// pose de reposo del ragdoll (index.html, PARTS): todos sin rotación, en estas posiciones
const REST = { L: [0, .95, 0], C: [0, 1.33, 0], UA0: [-.24, 1.32, 0], UA1: [.24, 1.32, 0], FA0: [-.24, .985, 0], FA1: [.24, .985, 0], TH0: [-.1, .68, 0], TH1: [.1, .68, 0], SH0: [-.1, .265, 0], SH1: [.1, .265, 0] };
// articulaciones del ragdoll en el marco de cada cuerpo (las mismas anclas de los joints de index.html)
// índice 0 = x negativa = lado DERECHO del personaje (mira hacia +z) → huesos _r
const SIDES = [['0', 'r'], ['1', 'l']];
const LIMBS = [];
for (const [i, s] of SIDES) LIMBS.push(
  { bone: 'upperarm_' + s, body: 'UA' + i, at: [0, .155, 0], to: ['FA' + i, [0, .175, 0]] },   // hombro → codo
  { bone: 'lowerarm_' + s, body: 'FA' + i, at: [0, .175, 0], to: ['FA' + i, [0, -.13, 0]] },   // codo → muñeca
  { bone: 'hand_' + s, body: 'FA' + i, at: [0, -.13, 0], follow: 'lowerarm_' + s },
  { bone: 'thigh_' + s, body: 'TH' + i, at: [0, .22, 0], to: ['SH' + i, [0, .195, 0]] },     // cadera → rodilla
  { bone: 'calf_' + s, body: 'SH' + i, at: [0, .195, 0], to: ['SH' + i, [0, -.155, 0]] },    // rodilla → tobillo
  { bone: 'foot_' + s, body: 'SH' + i, at: [0, -.155, 0] },
);
// tronco: rotación repartida entre pelvis (L) y pecho (C); posición la da la jerarquía
const TRUNK = { pelvis: ['L', 'L', 0], spine_01: ['L', 'C', .35], spine_02: ['L', 'C', .7], spine_03: ['C', 'C', 0], neck_01: ['C', 'C', 0], Head: ['C', 'C', 0], clavicle_l: ['C', 'C', 0], clavicle_r: ['C', 'C', 0] };

const tl = new THREE.TextureLoader();
const tex = (p, srgb) => { const t = tl.load(p); t.flipY = false; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };

export const rigTemplate = (async () => {
  const loader = new GLTFLoader();
  const [body, hair] = await Promise.all([loader.loadAsync('assets/ubc/superhero_male.gltf'), loader.loadAsync('assets/ubc/hair_buzzed.gltf')]);
  const L = landmarks(body.scene);
  let mesh = null; body.scene.traverse(o => { if (o.isSkinnedMesh && o.name !== 'Eyes' && o.name !== 'Eyebrows') mesh = o; });
  normalBuild(mesh.geometry, L);
  relaxCloth(mesh.geometry, L);
  return { body: body.scene, hair: hair.scene, L };
})();

// medidas del modelo, en el espacio de la malla y en la pose original (pose T)
function landmarks(scene) {
  scene.updateMatrixWorld(true);
  const b = {}; scene.traverse(o => { if (o.isBone) b[o.name] = o; });
  let mesh = null; scene.traverse(o => { if (o.isSkinnedMesh && o.name !== 'Eyes' && o.name !== 'Eyebrows') mesh = o; });
  const inv = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
  const P = n => b[n].getWorldPosition(new V3()).applyMatrix4(inv);
  const elbow = P('lowerarm_l').x, wrist = P('hand_l').x, neck = P('neck_01'), head = P('Head').y;
  const neckBase = neck.y + (head - neck.y) * .1;
  return {
    armCut: elbow + (wrist - elbow) * .5,      // la manga termina a mitad del antebrazo
    shoulder: P('upperarm_l').x,
    neckBase, cross: neckBase - .14,           // escote de ~14 cm
    pelvis: P('pelvis').y, ankle: P('foot_l').y + .025,
    neck: new THREE.Vector2(neck.x, neck.z),
    arm: P('upperarm_l'), wristX: wrist, waist: P('spine_01').y, chest: P('spine_03').y,
  };
}

// El modelo es de contextura "superhéroe". Lo llevamos a un cuerpo común, en la pose original y antes del skinning:
// brazos más finos, hombros y espalda más angostos, trapecios bajos, menos pecho y una cintura sin entallar.
function normalBuild(geo, L) {
  const pos = geo.attributes.position, sm = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp;
  const sx = L.arm.x, sy = L.arm.y, sz = L.arm.z;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(x), sg = Math.sign(x) || 1;
    // brazos: más finos alrededor de su eje (sin tocar las manos)
    const arm = sm(ax, sx - .03, sx + .06) * (1 - sm(ax, L.wristX - .04, L.wristX));
    const fa = lerp(1, .76, arm);
    y = sy + (y - sy) * fa; z = sz + (z - sz) * fa;
    // tronco (entre la pelvis y el cuello, sin los brazos)
    const trunk = sm(y, L.pelvis - .05, L.pelvis + .05) * (1 - sm(y, L.neckBase - .02, L.neckBase + .03)) * (1 - sm(ax, sx - .02, sx + .04));
    if (trunk > 0) {
      const tw = sm(y, L.waist, L.chest + .08);                  // 0 cintura → 1 pecho y hombros
      const wx = lerp(1.07, .82, tw);                            // cintura un poco más ancha, espalda más angosta
      const wz = lerp(1.0, .85, tw);                             // menos pecho y menos dorsal
      x = lerp(x, x * wx, trunk); z = lerp(z, L.neck.y + (z - L.neck.y) * wz, trunk);
    }
    // trapecios: el monte entre el cuello y el hombro baja hacia la línea de los hombros
    const trap = sm(ax, .055, .095) * (1 - sm(ax, sx, sx + .04)) * sm(y, sy - .03, sy + .01) * (1 - sm(y, L.neckBase - .05, L.neckBase - .01)); // nunca la cabeza
    if (trap > 0) y = sy - .03 + (y - (sy - .03)) * lerp(1, .5, trap);
    pos.setXYZ(i, sg < 0 && x > 0 ? -x : x, y, z);
  }
  pos.needsUpdate = true;
}
const isGi = (L, x, y, z) => {
  const ax = Math.abs(x), neckCut = L.neckBase + Math.max(0, Math.hypot(x - L.neck.x, z - L.neck.y) - .065) * 2;
  return ax < L.armCut && y < neckCut && y > L.ankle;
};

// Suaviza (Taubin: suaviza sin achicar) los vértices que van vestidos: el gi no marca abdominales ni dorsales.
// Los vértices duplicados por las costuras de UV se tratan como uno solo para no abrir grietas.
function relaxCloth(geo, L, iters = 14) {
  const pos = geo.attributes.position, idx = geo.index.array, n = pos.count;
  const key = i => `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
  const weld = new Int32Array(n), groups = new Map();
  for (let i = 0; i < n; i++) { const k = key(i); if (!groups.has(k)) groups.set(k, groups.size); weld[i] = groups.get(k); }
  const W = groups.size, P = new Float32Array(W * 3), cloth = new Uint8Array(W), nb = Array.from({ length: W }, () => new Set());
  for (let i = 0; i < n; i++) { const w = weld[i]; P[w * 3] = pos.getX(i); P[w * 3 + 1] = pos.getY(i); P[w * 3 + 2] = pos.getZ(i); }
  for (let w = 0; w < W; w++) cloth[w] = isGi(L, P[w * 3], P[w * 3 + 1], P[w * 3 + 2]) ? 1 : 0;
  for (let t = 0; t < idx.length; t += 3) for (let a = 0; a < 3; a++) { const u = weld[idx[t + a]], v = weld[idx[t + (a + 1) % 3]]; if (u !== v) { nb[u].add(v); nb[v].add(u); } }
  const nbs = nb.map(s => [...s]), tmp = new Float32Array(W * 3);
  const pass = f => {
    tmp.set(P);
    for (let w = 0; w < W; w++) {
      if (!cloth[w] || !nbs[w].length) continue;
      let x = 0, y = 0, z = 0; for (const v of nbs[w]) { x += P[v * 3]; y += P[v * 3 + 1]; z += P[v * 3 + 2]; }
      const c = nbs[w].length;
      tmp[w * 3] += (x / c - P[w * 3]) * f; tmp[w * 3 + 1] += (y / c - P[w * 3 + 1]) * f; tmp[w * 3 + 2] += (z / c - P[w * 3 + 2]) * f;
    }
    P.set(tmp);
  };
  for (let k = 0; k < iters; k++) { pass(.5); pass(-.53); }
  for (let i = 0; i < n; i++) { const w = weld[i]; pos.setXYZ(i, P[w * 3], P[w * 3 + 1], P[w * 3 + 2]); }
  pos.needsUpdate = true; geo.computeVertexNormals();
  // misma normal para los duplicados de una costura: si no, al inflar la tela cada copia se va para su lado y se abre una grieta
  const nrm = geo.attributes.normal, acc = new Float32Array(W * 3);
  for (let i = 0; i < n; i++) { const w = weld[i]; acc[w * 3] += nrm.getX(i); acc[w * 3 + 1] += nrm.getY(i); acc[w * 3 + 2] += nrm.getZ(i); }
  for (let i = 0; i < n; i++) { const w = weld[i], l = Math.hypot(acc[w * 3], acc[w * 3 + 1], acc[w * 3 + 2]) || 1; nrm.setXYZ(i, acc[w * 3] / l, acc[w * 3 + 1] / l, acc[w * 3 + 2] / l); }
  nrm.needsUpdate = true;
}

const rigs = [];
export function updateRigs() { for (const r of rigs) r.update(); }

// groups: los grupos que index.html sincroniza con cada cuerpo de Rapier (body.js)
export async function createRig(scene, groups, { skin = 'mid', hairColor = 0x1a1410 } = {}) {
  const t = await rigTemplate;
  const root = cloneSkinned(t.body);
  const k = HEIGHT / MODEL_H;
  root.scale.setScalar(k);
  scene.add(root);

  // materiales
  const skinMat = new THREE.MeshStandardMaterial({ map: tex(`assets/ubc/skin_${skin}.jpg`, true), normalMap: tex('assets/ubc/skin_normal.jpg'), roughnessMap: tex('assets/ubc/skin_rough.jpg'), metalness: 0 });
  skinMat.color.setRGB(1.14, 1.08, 1.02); // tez trigueña: la luz interior la oscurece
  skinMat.userData = { env: .35 };
  const eyeMat = new THREE.MeshStandardMaterial({ map: tex('assets/ubc/eye.jpg', true), roughness: .25 }); eyeMat.userData = { env: .6 };
  const hairMat = new THREE.MeshStandardMaterial({ map: tex('assets/ubc/hair.png', true), normalMap: tex('assets/ubc/hair_normal.jpg'), color: hairColor, roughness: .95, alphaTest: .4, side: THREE.DoubleSide }); hairMat.userData = { env: .12 };
  paintGi(skinMat, t.L);
  let bodyMesh = null;
  root.traverse(o => {
    if (!o.isSkinnedMesh) return;
    o.frustumCulled = false; o.castShadow = o.receiveShadow = true;
    if (o.name === 'Eyes') o.material = eyeMat;
    else if (o.name === 'Eyebrows') o.material = hairMat;
    else { o.material = skinMat; bodyMesh = o; }
  });

  const bones = {}; root.traverse(o => { if (o.isBone) bones[o.name] = o; });
  // pelo: malla estática "con origen en 0" (en el espacio del personaje en reposo), colgada del hueso de la cabeza
  root.updateMatrixWorld(true);
  const hair = t.hair.clone(true);
  hair.traverse(o => { if (o.isMesh) { o.material = hairMat; o.castShadow = true; } });
  const hairM = new THREE.Matrix4().copy(bones.Head.matrixWorld).invert().multiply(root.matrixWorld);
  hair.applyMatrix4(hairM); bones.Head.add(hair);

  // ---- pose de bind: el modelo con sus articulaciones en las del ragdoll en reposo ----
  const restPos = n => new V3(...REST[n]);
  const bodyPoint = (n, p) => restPos(n).add(new V3(...p));
  const tWorldQ = {}; for (const n in bones) tWorldQ[n] = bones[n].getWorldQuaternion(new Q()); // pose T original
  const bind = {}; // por hueso: { q: rotación mundo en el bind, at: posición local en su cuerpo }
  const Y = new V3(0, 1, 0);
  for (const L of LIMBS) {
    const qt = tWorldQ[L.bone];
    let q;
    if (L.to) { // apuntar el hueso de la articulación a la siguiente, girando lo mínimo desde la pose T
      const d = bodyPoint(...L.to).sub(bodyPoint(L.body, L.at)).normalize();
      q = new Q().setFromUnitVectors(Y.clone().applyQuaternion(qt), d).multiply(qt);
    } else if (L.follow) { // la mano conserva su orientación relativa al antebrazo
      const p = bind[L.follow].q, pt = tWorldQ[L.follow];
      q = p.clone().multiply(pt.clone().invert()).multiply(qt);
    } else q = qt.clone(); // el pie queda como en la pose original
    bind[L.bone] = { q, at: new V3(...L.at), body: L.body };
  }
  for (const n in TRUNK) bind[n] = { q: tWorldQ[n].clone() };
  // la pelvis va a la posición del modelo relativa a la pelvis del ragdoll
  const pelvisW = bones.pelvis.getWorldPosition(new V3());
  bind.pelvis.at = pelvisW.clone().sub(restPos('L'));

  // orden jerárquico de los huesos manejados
  const order = []; bones.pelvis.traverse(o => { if (o.isBone && bind[o.name]) order.push(o); });
  const gq = n => groups[n].quaternion, gp = n => groups[n].position;
  const qW = new Q(), qP = new Q(), pW = new V3(), m = new THREE.Matrix4(), tmpQ = new Q();

  const api = {
    root, bones, bodyMesh,
    update() {
      root.position.set(0, 0, 0); root.updateMatrixWorld(false);
      for (const b of order) {
        const B = bind[b.name], T = TRUNK[b.name];
        if (T) qW.copy(gq(T[0])).slerp(tmpQ.copy(gq(T[1])), T[2]).multiply(B.q);
        else qW.copy(gq(B.body)).multiply(B.q);
        b.parent.getWorldQuaternion(qP);
        b.quaternion.copy(qP.invert()).multiply(qW);
        const body = B.body ?? (b.name === 'pelvis' ? 'L' : null);
        if (B.at && body) {
          pW.copy(B.at).applyQuaternion(gq(body)).add(gp(body));
          b.position.copy(b.parent.worldToLocal(pW));
        }
        b.updateWorldMatrix(false, false);
      }
      for (const b of order) b.updateMatrixWorld(true);
    },
  };
  rigs.push(api);
  return api;
}

// ---------- el keikogi pintado sobre el cuerpo ----------
// Se decide por fragmento con la posición en la pose original del modelo (no cambia con la animación), así los bordes
// del gi quedan nítidos y en su lugar en cualquier pose. Las medidas salen de los huesos del modelo.
function paintGi(mat, L) {
  const u = {
    uArm: { value: new THREE.Vector4(L.armCut, L.shoulder, 0, 0) },
    uTrunk: { value: new THREE.Vector4(L.neckBase, L.cross, L.pelvis, L.ankle) },
    uNeck: { value: L.neck.clone() },
    uGi: { value: new THREE.Color(0xf1eee7) },
  };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = `varying vec3 vBind; uniform vec4 uArm, uTrunk; uniform vec2 uNeck;
` + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;')
      // holgura: después del skinning la tela se separa del cuerpo; la manga se abre hacia el puño
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        {
          float ax = abs(position.x), y = position.y;
          float neckCut = uTrunk.x + max(0.0, length(position.xz - uNeck) - 0.065) * 2.0;
          float cloth = step(ax, uArm.x) * step(y, neckCut) * step(uTrunk.w, y);
          float t = clamp((ax - uArm.y) / max(uArm.x - uArm.y, 0.01), 0.0, 1.0);
          float loose = ax > uArm.y ? mix(0.02, 0.045, t) : 0.03;                 // torso 3 cm · manga 2 → 4,5 cm
          loose *= smoothstep(0.0, 0.07, neckCut - y);                            // el cuello del gi se apoya en el cuello
          loose *= smoothstep(uTrunk.z + 0.04, uTrunk.z + 0.16, y);              // ceñido donde entra en la hakama
          transformed += normalize(objectNormal) * loose * cloth;
        }`);
    sh.fragmentShader = `varying vec3 vBind; uniform vec4 uArm, uTrunk; uniform vec3 uGi; uniform vec2 uNeck;
` + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float ax = abs(vBind.x), y = vBind.y, front = smoothstep(-0.01, 0.02, vBind.z);
        float aa = 0.004;
        // 1 = tela, 0 = piel
        float gi = 1.0;
        gi *= 1.0 - smoothstep(uArm.x - aa, uArm.x + aa, ax);                 // antebrazo y manos
        float neckCut = uTrunk.x + max(0.0, length(vBind.xz - uNeck) - 0.065) * 2.0; // el gi envuelve trapecios y hombros
        gi *= 1.0 - smoothstep(neckCut - aa, neckCut + aa, y);                 // cuello y cabeza
        gi *= smoothstep(uTrunk.w - aa, uTrunk.w + aa, y);                    // pies descalzos
        float slope = 0.07 / max(uTrunk.x - uTrunk.y, 0.01);                  // ancho del escote en V
        float vEdge = (y - uTrunk.y) * slope;                                 // borde de la solapa a esta altura
        gi *= 1.0 - front * step(uTrunk.y, y) * (1.0 - smoothstep(vEdge - aa, vEdge + aa, ax));
        // solapas: banda gruesa junto al escote, y el panel izquierdo cruzando por encima hasta la cadera derecha
        float band = 0.045, shade = 1.0;
        float inLap = front * step(uTrunk.y - 0.01, y) * step(vEdge, ax) * (1.0 - step(vEdge + band, ax));
        float diag = -(uTrunk.y - y) * 0.55;                                  // borde del panel de arriba (va hacia x negativa)
        float inDiag = front * step(uTrunk.z, y) * (1.0 - step(uTrunk.y, y)) * step(diag, vBind.x) * (1.0 - step(diag + band, vBind.x));
        float edge = front * (1.0 - smoothstep(0.0, 0.004, abs(vBind.x - diag))) * step(uTrunk.z, y) * (1.0 - step(uTrunk.y, y));
        float collar = (1.0 - front) * smoothstep(neckCut - 0.05, neckCut - 0.035, y);
        shade -= 0.06 * max(max(inLap, inDiag), collar);
        shade -= 0.35 * edge;
        shade -= 0.25 * front * step(uTrunk.y, y) * (1.0 - smoothstep(0.0, 0.004, abs(ax - vEdge - band)));  // borde exterior de la solapa
        diffuseColor.rgb = mix(diffuseColor.rgb, uGi * shade, gi);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.92, gi);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, gi * 0.85)); // la tela tapa los músculos del mapa de relieve');
  };
  mat.needsUpdate = true;
}
