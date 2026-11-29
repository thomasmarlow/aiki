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
  return { body: body.scene, hair: hair.scene };
})();

const rigs = [];
export function updateRigs() { for (const r of rigs) r.update(); }

// groups: los grupos que index.html sincroniza con cada cuerpo de Rapier (body.js)
export async function createRig(scene, groups, { skin = 'light', hairColor = 0x1a1410 } = {}) {
  const t = await rigTemplate;
  const root = cloneSkinned(t.body);
  const k = HEIGHT / MODEL_H;
  root.scale.setScalar(k);
  scene.add(root);

  // materiales
  const skinMat = new THREE.MeshStandardMaterial({ map: tex(`assets/ubc/skin_${skin}.jpg`, true), normalMap: tex('assets/ubc/skin_normal.jpg'), roughnessMap: tex('assets/ubc/skin_rough.jpg'), metalness: 0 });
  skinMat.userData = { env: .35 };
  const eyeMat = new THREE.MeshStandardMaterial({ map: tex('assets/ubc/eye.jpg', true), roughness: .25 }); eyeMat.userData = { env: .6 };
  const hairMat = new THREE.MeshStandardMaterial({ map: tex('assets/ubc/hair.png', true), normalMap: tex('assets/ubc/hair_normal.jpg'), color: hairColor, roughness: .7, alphaTest: .4, side: THREE.DoubleSide }); hairMat.userData = { env: .3 };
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
