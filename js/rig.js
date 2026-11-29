// Cuerpo con esqueleto manejado por el ragdoll de Rapier (solo visual).
// Modelo: "Man Base Mesh" de Grab3D (CC0), contextura común, simplificado con gltf-transform (assets/man/SOURCE.txt).
// Cada hueso copia la rotación del cuerpo rígido que le corresponde y se ubica en la articulación real del ragdoll,
// así la malla queda calzada sobre las cápsulas de la física. El keikogi se pinta encima en el shader.
import * as THREE from 'three';
import { GLTFLoader } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/SkeletonUtils.js';

const V3 = THREE.Vector3, Q = THREE.Quaternion;
const HEIGHT = 1.77; // altura del ragdoll (coronilla del collider de la cabeza)

// todo lo que depende del modelo está acá
const MODEL = {
  file: 'assets/man/man.glb', height: 1.80,
  pelvis: 'Hips', spine: ['Spine02', 'Spine01', 'Spine'], neck: 'neck', head: 'Head',
  side: { l: { clavicle: 'LeftShoulder', upper: 'LeftArm', lower: 'LeftForeArm', hand: 'LeftHand', thigh: 'LeftUpLeg', calf: 'LeftLeg', foot: 'LeftFoot' },
          r: { clavicle: 'RightShoulder', upper: 'RightArm', lower: 'RightForeArm', hand: 'RightHand', thigh: 'RightUpLeg', calf: 'RightLeg', foot: 'RightFoot' } },
  skinTint: [.76, .6, .48],  // la piel del modelo es clara: la llevamos a trigueña
  skinBase: [.62, .4, .29],  // piel del modelo (lineal), para el escote: ahí la textura original es la remera
};

// pose de reposo del ragdoll (index.html, PARTS): todos sin rotación, en estas posiciones
const REST = { L: [0, .95, 0], C: [0, 1.33, 0], UA0: [-.24, 1.32, 0], UA1: [.24, 1.32, 0], FA0: [-.24, .985, 0], FA1: [.24, .985, 0], TH0: [-.1, .68, 0], TH1: [.1, .68, 0], SH0: [-.1, .265, 0], SH1: [.1, .265, 0] };
// articulaciones del ragdoll en el marco de cada cuerpo (las mismas anclas de los joints de index.html).
// índice 0 = x negativa = lado DERECHO del personaje (mira hacia +z)
const LIMBS = [];
for (const [i, s] of [['0', 'r'], ['1', 'l']]) {
  const B = MODEL.side[s];
  LIMBS.push(
    { bone: B.upper, body: 'UA' + i, aim: ['FA' + i, [0, .175, 0]], to: ['FA' + i, [0, .175, 0]], from: ['UA' + i, [0, .155, 0]] }, // hombro del modelo → codo real
    { bone: B.lower, body: 'FA' + i, at: [0, .175, 0], to: ['FA' + i, [0, -.13, 0]] },  // codo → muñeca
    { bone: B.hand, body: 'FA' + i, at: [0, -.13, 0], follow: B.lower },
    { bone: B.thigh, body: 'TH' + i, at: [0, .22, 0], to: ['SH' + i, [0, .195, 0]] },   // cadera → rodilla
    { bone: B.calf, body: 'SH' + i, at: [0, .195, 0], to: ['SH' + i, [0, -.155, 0]] },  // rodilla → tobillo
    { bone: B.foot, body: 'SH' + i, at: [0, -.155, 0] },
  );
}
// tronco: rotación repartida entre pelvis (L) y pecho (C); la posición la da la jerarquía
const TRUNK = { [MODEL.pelvis]: ['L', 'L', 0], [MODEL.spine[0]]: ['L', 'C', .35], [MODEL.spine[1]]: ['L', 'C', .7], [MODEL.spine[2]]: ['C', 'C', 0],
  [MODEL.neck]: ['C', 'C', 0], [MODEL.head]: ['C', 'C', 0], [MODEL.side.l.clavicle]: ['C', 'C', 0], [MODEL.side.r.clavicle]: ['C', 'C', 0] };

const bodyMeshOf = scene => { let m = null; scene.traverse(o => { if (o.isSkinnedMesh && !m) m = o; }); return m; };

export const rigTemplate = (async () => {
  const gltf = await new GLTFLoader().loadAsync(MODEL.file);
  const scene = gltf.scene, mesh = bodyMeshOf(scene);
  // Ojo: el nodo de la malla está escalado al 1 %, pero la geometría ya viene en metros en el espacio del personaje
  // (el skinning ignora la transformación del nodo). Las medidas de los huesos y la geometría coinciden tal cual.
  const L = landmarks(scene);
  relaxCloth(mesh.geometry, L);
  const mat = mesh.material;
  mat.metalness = 0;
  return { scene, L, mat };
})();

const rigs = [];
export function updateRigs() { for (const r of rigs) r.update(); }

// groups: los grupos que index.html sincroniza con cada cuerpo de Rapier (body.js)
export async function createRig(scene, groups) {
  const t = await rigTemplate;
  const root = cloneSkinned(t.scene);
  root.scale.setScalar(HEIGHT / MODEL.height);
  scene.add(root);
  // material propio de cada personaje: el flameo depende de cómo se mueve cada uno
  const mat = t.mat.clone(); mat.userData = { env: .4 };
  if (scene.userData.envMap) { mat.envMap = scene.userData.envMap; mat.envMapIntensity = .4; }
  const giU = paintGi(mat, t.L);
  root.traverse(o => { if (o.isSkinnedMesh) { o.material = mat; o.frustumCulled = false; o.castShadow = o.receiveShadow = true; } });

  const bones = {}; root.traverse(o => { if (o.isBone) bones[o.name] = o; });
  root.updateMatrixWorld(true);

  // ---- pose de bind: el modelo con sus articulaciones en las del ragdoll en reposo ----
  const bodyPoint = (n, p) => new V3(...REST[n]).add(new V3(...p));
  const origQ = {}; for (const n in bones) origQ[n] = bones[n].getWorldQuaternion(new Q()); // pose original (A)
  const bind = {};
  const Y = new V3(0, 1, 0);
  for (const L of LIMBS) {
    const qo = origQ[L.bone];
    let q;
    if (L.to) { // apuntar el hueso de su articulación a la siguiente, girando lo mínimo desde la pose original
      const d = bodyPoint(...L.to).sub(bodyPoint(...(L.from ?? [L.body, L.at]))).normalize();
      q = new Q().setFromUnitVectors(Y.clone().applyQuaternion(qo), d).multiply(qo);
    } else if (L.follow) { // la mano conserva su orientación relativa al antebrazo
      q = bind[L.follow].q.clone().multiply(origQ[L.follow].clone().invert()).multiply(qo);
    } else q = qo.clone(); // el pie queda como en la pose original
    bind[L.bone] = { q, at: L.at ? new V3(...L.at) : null, body: L.body, aim: L.aim ? { body: L.aim[0], p: new V3(...L.aim[1]) } : null };
  }
  for (const n in TRUNK) bind[n] = { q: origQ[n].clone() };
  bind[MODEL.pelvis].at = bones[MODEL.pelvis].getWorldPosition(new V3()).sub(new V3(...REST.L));
  bind[MODEL.pelvis].body = 'L';

  const order = []; bones[MODEL.pelvis].traverse(o => { if (o.isBone && bind[o.name]) order.push(o); });
  const gq = n => groups[n].quaternion, gp = n => groups[n].position;
  const qW = new Q(), qP = new Q(), pW = new V3(), tmpQ = new Q(), qA = new Q(), pH = new V3(), pT = new V3(), dCur = new V3(), dWant = new V3();

  // movimiento del cuerpo (velocidad real de torso y brazos), para que la tela flamee al moverse
  const motionParts = ['C', 'L', 'FA0', 'FA1'], last = motionParts.map(n => groups[n].position.clone());
  let lastT = performance.now(), motion = 0;
  const api = {
    root, bones,
    update() {
      const now = performance.now(), dt = Math.min(.1, (now - lastT) / 1000); lastT = now;
      if (dt > 0) {
        let v = 0;
        motionParts.forEach((n, i) => { v = Math.max(v, groups[n].position.distanceTo(last[i]) / dt * (n[0] === 'F' ? .5 : 1)); last[i].copy(groups[n].position); });
        motion += (Math.min(1, v / 2.2) - motion) * (1 - Math.exp(-dt * (v / 2.2 > motion ? 8 : 2)));
        giU.uMotion.value = motion; giU.uTime.value += dt;
      }
      for (const b of order) {
        const B = bind[b.name], T = TRUNK[b.name];
        if (T) qW.copy(gq(T[0])).slerp(tmpQ.copy(gq(T[1])), T[2]).multiply(B.q);
        else qW.copy(gq(B.body)).multiply(B.q);
        b.parent.getWorldQuaternion(qP);
        b.quaternion.copy(qP.invert()).multiply(qW);
        if (B.at) { pW.copy(B.at).applyQuaternion(gq(B.body)).add(gp(B.body)); b.position.copy(b.parent.worldToLocal(pW)); }
        b.updateWorldMatrix(false, false);
        if (B.aim) { // el hueso sale de su lugar natural en el modelo y se orienta hacia la articulación real del ragdoll
          b.getWorldPosition(pH); pT.copy(B.aim.p).applyQuaternion(gq(B.aim.body)).add(gp(B.aim.body));
          dCur.set(0, 1, 0).applyQuaternion(b.getWorldQuaternion(qA)); dWant.subVectors(pT, pH).normalize();
          qW.setFromUnitVectors(dCur, dWant).multiply(qA);
          b.parent.getWorldQuaternion(qP); b.quaternion.copy(qP.invert()).multiply(qW);
          b.updateWorldMatrix(false, false);
        }
      }
      root.updateMatrixWorld(true);
      for (const f of api.after) f();
    },
    after: [], // callbacks después de mover los huesos (body.js: proxies de las mangas)
    arm: i => { const B = MODEL.side[i === 0 ? 'r' : 'l']; return { upper: bones[B.upper], lower: bones[B.lower], hand: bones[B.hand] }; },
  };
  rigs.push(api);
  return api;
}

// medidas del modelo en su pose original (metros, espacio del personaje), sacadas de sus huesos
function landmarks(scene) {
  scene.updateMatrixWorld(true);
  const b = {}; scene.traverse(o => { if (o.isBone) b[o.name] = o; });
  const P = n => b[n].getWorldPosition(new V3());
  const S = MODEL.side.l;
  const elbow = P(S.lower).x, wrist = P(S.hand).x, neck = P(MODEL.neck), head = P(MODEL.head).y;
  const neckBase = neck.y + (head - neck.y) * .1 + .03; // tapa el cuello redondo de la remera del modelo
  return {
    armCut: elbow + (wrist - elbow) * .55,    // gi pintado (pegado) hasta donde la manga nunca se desliza (~11 cm de 26): lo que asome del codo es tela; lo de abajo, piel (en pose A el brazo va en diagonal: fracción del antebrazo, no centímetros en x)
    shoulder: P(S.upper).x,
    neckBase, cross: neckBase - .14,           // escote de ~14 cm
    pelvis: P(MODEL.pelvis).y, ankle: P(S.foot).y + .025,
    neck: new THREE.Vector2(neck.x, neck.z),
  };
}
const isGi = (L, x, y, z) => {
  const ax = Math.abs(x), neckCut = L.neckBase + Math.max(0, Math.hypot(x - L.neck.x, Math.min(z - L.neck.y, 0)) - .065) * 2;
  return ax < L.armCut && y < neckCut && y > L.ankle;
};

// Suaviza (Taubin: suaviza sin achicar) los vértices que van vestidos: el gi no marca músculos ni las costuras de la
// remera del modelo. Los vértices duplicados por las costuras de UV se tratan como uno solo para no abrir grietas.
function relaxCloth(geo, L, iters = 30) {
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

// ---------- el keikogi pintado sobre el cuerpo ----------
// Se decide por fragmento con la posición en la pose original (no cambia con la animación), así los bordes del gi
// quedan nítidos y en su lugar en cualquier pose. Después del skinning, la tela se separa del cuerpo (holgura).
function paintGi(mat, L) {
  const u = {
    uArm: { value: new THREE.Vector4(L.armCut, L.shoulder, 0, 0) },
    uTrunk: { value: new THREE.Vector4(L.neckBase, L.cross, L.pelvis, L.ankle) },
    uNeck: { value: L.neck.clone() },
    uGi: { value: new THREE.Color(0xf1eee7) },
    uTint: { value: new THREE.Vector3(...MODEL.skinTint) },
    uSkin: { value: new THREE.Vector3(...MODEL.skinBase) },
    uTime: { value: 0 }, uMotion: { value: 0 },
  };
  const mask = `
    // el gi envuelve trapecios y espalda: sube con la distancia al cuello hacia los costados y atrás, nunca hacia la cara
    float neckCutAt(vec3 p) { vec2 d = vec2(p.x - uNeck.x, min(p.z - uNeck.y, 0.0)); return uTrunk.x + max(0.0, length(d) - 0.065) * 2.0; }
  `;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = `varying vec3 vBind; uniform vec4 uArm, uTrunk; uniform vec2 uNeck; uniform float uTime, uMotion;
${mask}
` + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vBind = position;
        {
          // caída recta: la chaqueta cuelga del pecho y no sigue la cintura (en la pose original, antes del skinning)
          float ax = abs(position.x), y = position.y;
          float drop = 1.0 - smoothstep(uTrunk.z + 0.18, uTrunk.y + 0.06, y);   // 0 en el pecho → 1 hacia la cadera
          drop *= step(uTrunk.z - 0.02, y) * (1.0 - smoothstep(uArm.y - 0.07, uArm.y, ax)); // solo el tronco; se apaga suave hacia el hombro (sin cortes)
          drop *= smoothstep(uTrunk.z + 0.1, uTrunk.z + 0.17, y);                 // metida en la hakama recién en el borde de la banda
          transformed.x = uNeck.x + (transformed.x - uNeck.x) * (1.0 + 0.24 * drop);
          transformed.z = uNeck.y + (transformed.z - uNeck.y) * (1.0 + 0.14 * drop);
        }`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        {
          float ax = abs(position.x), y = position.y, neckCut = neckCutAt(position);
          float cloth = step(ax, uArm.x) * step(y, neckCut) * step(uTrunk.w, y);
          float t = clamp((ax - uArm.y) / max(uArm.x - uArm.y, 0.01), 0.0, 1.0);
          float loose = ax > uArm.y ? mix(0.03, -0.008, smoothstep(0.0, 0.3, t)) : 0.06; // torso 6 cm · brazo apenas hundido: va siempre bajo la manga pesada y así no la atraviesa
          loose *= smoothstep(0.0, 0.07, neckCut - y);                            // el cuello del gi se apoya en el cuello
          float tuck = smoothstep(uTrunk.z + 0.1, uTrunk.z + 0.18, y);            // metida en la hakama recién en el borde de la banda
          loose *= tuck;
          vec3 n = normalize(objectNormal);
          transformed += n * loose * cloth;
          // flameo: ondas que viajan por la tela, más en puños y ruedo; casi nada quieto, más al moverse
          float hem = ax > uArm.y ? 0.0 : 1.0 - smoothstep(uTrunk.z + 0.2, uTrunk.y, y); // el brazo va adentro de la manga: no flamea
          float wave = sin(uTime * 7.0 + y * 22.0 + position.x * 9.0) * 0.6 + sin(uTime * 11.3 + position.z * 31.0 + y * 13.0) * 0.4;
          transformed += n * wave * (0.002 + 0.016 * uMotion) * hem * cloth * tuck;
        }`);
    sh.fragmentShader = `varying vec3 vBind; uniform vec4 uArm, uTrunk; uniform vec3 uGi, uTint, uSkin; uniform vec2 uNeck;
${mask}
` + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float ax = abs(vBind.x), y = vBind.y, front = smoothstep(uNeck.y - 0.01, uNeck.y + 0.02, vBind.z);
        float aa = 0.004;
        // 1 = tela, 0 = piel
        float gi = 1.0;
        gi *= 1.0 - smoothstep(uArm.x - aa, uArm.x + aa, ax);                 // antebrazo y manos
        float neckCut = neckCutAt(vBind);
        gi *= smoothstep(uTrunk.w - aa, uTrunk.w + aa, y);                    // pies descalzos
        float slope = 0.07 / max(uTrunk.x - uTrunk.y, 0.01);                  // ancho del escote en V
        float vEdge = (y - uTrunk.y) * slope;                                 // borde de la solapa a esta altura
        // piel = cuello y cabeza, o el escote en V: una sola zona, así no queda una franja de borde entre las dos
        float aboveNeck = smoothstep(neckCut - aa, neckCut + aa, y);
        float vRegion = front * step(uTrunk.y, y) * (1.0 - smoothstep(vEdge - aa, vEdge + aa, ax));
        gi *= 1.0 - max(aboveNeck, vRegion);
        diffuseColor.rgb = mix(diffuseColor.rgb, uSkin, vRegion * (1.0 - aboveNeck)); // piel en el escote (debajo hay remera en la textura)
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
        diffuseColor.rgb = mix(diffuseColor.rgb * uTint, uGi * shade, gi);
        if (y < uTrunk.z + 0.11 && y > uTrunk.w + 0.12 && ax < uArm.y) discard; // bajo la banda de la hakama: no se ve y la atravesaría (las manos, en pose A, quedan afuera)`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.92, gi);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, gi * 0.85)); // la tela tapa los pliegues del modelo');
  };
  mat.needsUpdate = true;
  return u;
}
