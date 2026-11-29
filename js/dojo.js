// Escenario: dojo de Iwama con el frente abierto al Aiki Jinja.
// Todo es cosmético: los colliders de Rapier (piso y=0, paredes con cara interna en 7.1) viven en index.html
// y acá solo se dibuja alrededor de ellos.
import * as THREE from 'three';
import { RGBELoader } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/RGBELoader.js';
import { mergeGeometries } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/utils/BufferGeometryUtils.js';

const V3 = THREE.Vector3;
export const IN = 7.15;       // cara interna de las paredes visuales
const KEN = 1.82;             // módulo entre columnas (1 ken)
const CEIL = 4.0, LINTEL = 2.1;
export const CEIL_CLEAR = CEIL - .58; // borde inferior de la viga más baja del techo
const GROUND = -.65;          // el dojo está elevado sobre el patio
const MAT_W = .91, MAT_L = 1.82, MAT_COLS = 14, MAT_ROWS = 7;
const TATAMI_HALF = MAT_COLS * MAT_W / 2;  // 6.37
const POSTS = [-IN + .075, -3 * KEN, -2 * KEN, -KEN, 0, KEN, 2 * KEN, 3 * KEN, IN - .075];
const SHRINE_X = 27, TORII_X = 18;
const SUN_ELEV = THREE.MathUtils.degToRad(27), SUN_AZ = THREE.MathUtils.degToRad(-22);
export const SUN_DIR = new V3(Math.cos(SUN_ELEV) * Math.cos(SUN_AZ), Math.sin(SUN_ELEV), Math.cos(SUN_ELEV) * Math.sin(SUN_AZ));

// lados del cuarto: 0 = +z kamiza · 1 = +x abierto al santuario · 2 = -z entrada · 3 = -x armas
const KAMIZA = 0, OPEN = 1, ENTRANCE = 2, WEAPONS = 3;

function rng(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const rand = rng(1945);
const rr = (a, b) => a + (b - a) * rand();

// ---------- materiales ----------
function makeMaterials(renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tl = new THREE.TextureLoader();
  const tex = (path, srgb) => {
    const t = tl.load(path); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  // ts: metros reales que cubre la textura (dato de Poly Haven) · grain: eje de la veta en la imagen
  const pbr = (id, o = {}) => {
    const arm = tex(`assets/tex/${id}/arm.jpg`);
    const m = new THREE.MeshStandardMaterial({
      map: o.noMap ? null : tex(`assets/tex/${id}/diff.jpg`, true), normalMap: tex(`assets/tex/${id}/nor.jpg`),
      roughnessMap: arm, aoMap: arm, aoMapIntensity: o.ao ?? 1, color: o.color ?? 0xffffff,
      roughness: o.rough ?? 1, metalness: 0,
    });
    m.normalScale.setScalar(o.nScale ?? 1);
    m.userData = { ts: o.ts ?? 1, grain: o.grain ?? null, env: o.env ?? .35 };
    return m;
  };
  const plain = ({ env = .35, ...o }) => { const m = new THREE.MeshStandardMaterial(o); m.userData = { ts: 1, grain: null, env }; return m; };
  const granite = canvasTex(512, 512, graniteCanvas, true);
  granite.wrapS = granite.wrapT = THREE.RepeatWrapping;
  return {
    hinoki: pbr('hinoki_planks', { ts: 1.89, grain: 'u', rough: .85 }),
    floorWood: pbr('hinoki_planks', { ts: 1.89, grain: 'u', rough: .55, color: 0xd9c3a3, env: .5 }),
    beam: pbr('hinoki_planks', { ts: 1.89, grain: 'u', rough: .8, color: 0x8a6c50 }),
    darkWood: pbr('hinoki_planks', { ts: 1.89, grain: 'u', rough: .45, color: 0x5a3f2a, env: .5 }),
    cedar: pbr('japanese_cedar_planks', { ts: 1.13, grain: 'v', rough: .8, color: 0xa8998a }),
    shrineWood: pbr('japanese_cedar_planks', { ts: 1.13, grain: 'v', rough: .85, color: 0xa88f7c, env: 1 }),
    plaster: pbr('white_plaster_rough_02', { ts: 1, noMap: true, color: 0xeee8dc, rough: .95, nScale: .5, ao: .4 }),
    plasterOut: pbr('white_plaster_rough_02', { ts: 1, noMap: true, color: 0xf0ede6, rough: .95, nScale: .5, ao: .4, env: 1 }),
    deck: pbr('weathered_planks', { ts: 2, grain: 'v', rough: .9, color: 0xb09a86, env: .7 }),
    roof: pbr('grey_roof_tiles', { ts: 3, rough: .9, color: 0x55585a, env: .6 }),
    gravel: pbr('gravel_floor_02', { ts: 2, rough: 1, color: 0xa39785, env: .8 }),
    bark: pbr('japanese_cedar_bark', { ts: [1, 2], rough: 1, color: 0xffffff, env: 1.5 }),
    stone: plain({ map: granite, bumpMap: granite, bumpScale: 2, roughness: .85, color: 0xd4d2cc, env: 1 }),
    dark: plain({ color: 0x17110c, roughness: 1, env: 0 }),
    paper: plain({ color: 0xf6f1e4, roughness: .9, side: THREE.DoubleSide, env: .5 }),
    oak: pbr('hinoki_planks', { ts: 1.89, grain: 'u', rough: .5, color: 0xa47a50, env: .5 }),
    glow: Object.assign(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.66, 1.52) }), { userData: { ts: 1 } }),
    glass: Object.assign(new THREE.MeshStandardMaterial({ color: 0xdde6ea, roughness: .05, metalness: 0, transparent: true, opacity: .18, depthWrite: false }), { userData: { ts: 1, env: 1 } }),
    rope: plain({ color: 0xcdb98a, roughness: 1, env: .5 }),
    green: plain({ color: 0x3f5a2a, roughness: .8, env: .5 }),
  };
}

// ---------- texturas de canvas ----------
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function graniteCanvas(g, w, h) {
  g.fillStyle = '#9a9894'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    const v = Math.floor(rr(60, 230)); g.fillStyle = `rgba(${v},${v},${v - 4},${rr(.3, .8)})`;
    g.fillRect(rand() * w, rand() * h, rr(1, 3.5), rr(1, 3.5));
  }
}
const MINCHO = '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif';
function scrollTex() { // kakejiku del kamiza (el mismo de antes, con montaje)
  return canvasTex(256, 768, (g) => {
    g.fillStyle = '#5b4a35'; g.fillRect(0, 0, 256, 768);
    g.fillStyle = '#efe6d2'; g.fillRect(22, 60, 212, 640);
    g.fillStyle = '#7a5a3a'; g.fillRect(0, 0, 256, 26); g.fillRect(0, 742, 256, 26);
    g.fillStyle = '#1a1410'; g.font = `bold 150px ${MINCHO}`; g.textAlign = 'center';
    ['合', '氣', '道'].forEach((ch, i) => g.fillText(ch, 128, 245 + i * 190));
    g.fillStyle = '#b02a2a'; g.fillRect(170, 640, 32, 32);
  });
}
function plaqueTex(text) { // gaku: tabla de madera con caligrafía horizontal
  return canvasTex(1024, 320, (g, w, h) => {
    g.fillStyle = '#3a2618'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#d9c7a4'; g.fillRect(24, 24, w - 48, h - 48);
    for (let i = 0; i < 60; i++) { g.strokeStyle = `rgba(120,90,50,${rr(.04, .12)})`; g.beginPath(); const y = rr(24, h - 24); g.moveTo(24, y); g.bezierCurveTo(300, y + rr(-8, 8), 700, y + rr(-8, 8), w - 24, y); g.stroke(); }
    g.fillStyle = '#16100b'; g.font = `bold 190px ${MINCHO}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    // se escribe de derecha a izquierda, como los gaku tradicionales
    const chars = [...text].reverse(), step = (w - 120) / chars.length;
    chars.forEach((ch, i) => g.fillText(ch, 60 + step * (i + .5), h / 2 + 8));
  });
}
const SURNAMES = '佐藤 鈴木 高橋 田中 渡辺 伊藤 山本 中村 小林 加藤 吉田 山田 佐々木 山口 松本 井上 木村 林 清水 斉藤 山崎 森 池田 橋本 阿部 石川 前田 藤田 小川 岡田 後藤 長谷川 石井 村上 近藤 坂本 遠藤 青木 藤井 西村 福田 太田 三浦 藤原 岡本 松田 中川 中野 原田 小野 田村 竹内 金子 和田 中山 石田 上田 森田 原 柴田 酒井 工藤 横山 宮崎 宮本 内田 高木 安藤'.split(' ');
function nafudaTex() { // nafudakake: tablilla con los nombres de los alumnos
  return canvasTex(1024, 460, (g, w, h) => {
    g.fillStyle = '#4a3220'; g.fillRect(0, 0, w, h);
    const cols = 22, rows = 3, pw = (w - 40) / cols, ph = (h - 40) / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (rand() < .08) continue;
      const x = 20 + c * pw, y = 20 + r * ph, l = rr(-10, 8);
      g.fillStyle = `rgb(${226 + l},${206 + l},${170 + l})`; g.fillRect(x + 3, y + 3, pw - 6, ph - 6);
      const name = SURNAMES[Math.floor(rand() * SURNAMES.length)];
      g.fillStyle = '#17110b'; g.font = `${Math.min(34, (ph - 20) / name.length)}px ${MINCHO}`; g.textAlign = 'center'; g.textBaseline = 'top';
      [...name].forEach((ch, i) => g.fillText(ch, x + pw / 2, y + 14 + i * 36));
    }
  });
}
function monumentTex() { // inscripción del monolito "合氣神社"
  return canvasTex(256, 1024, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(40,38,36,.85)'; g.font = `bold 200px ${MINCHO}`; g.textAlign = 'center'; g.textBaseline = 'top';
    ['合', '氣', '神', '社'].forEach((ch, i) => g.fillText(ch, w / 2, 40 + i * 235));
  });
}
function leavesTex() { // atlas: mitad izquierda arce rojo, mitad derecha arbusto verde
  return canvasTex(512, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const leaf = (x, y, s, rot, col, star) => {
      g.save(); g.translate(x, y); g.rotate(rot); g.fillStyle = col; g.beginPath();
      if (star) for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, r = i % 2 ? s * .45 : s; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      else g.ellipse(0, 0, s, s * .5, 0, 0, Math.PI * 2);
      g.fill(); g.restore();
    };
    for (let i = 0; i < 1400; i++) {
      const x = rr(8, 248), y = rr(8, 248), cx = x - 128, cy = y - 128; if (cx * cx + cy * cy > 118 * 118) continue;
      leaf(x, y, rr(5, 9), rr(0, 6.3), `hsl(${rr(0, 28)},${rr(55, 80)}%,${rr(28, 48)}%)`, true);
    }
    for (let i = 0; i < 1600; i++) {
      const x = rr(264, 504), y = rr(8, 248), cx = x - 384, cy = y - 128; if (cx * cx + cy * cy > 118 * 118) continue;
      leaf(x, y, rr(4, 7), rr(0, 6.3), `hsl(${rr(85, 120)},${rr(30, 50)}%,${rr(18, 34)}%)`, false);
    }
  });
}
// sombra moteada de copas (tileable): manchas claras sobre fondo en sombra
function dappleTex() {
  const t = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    g.filter = 'blur(5px)';
    for (let i = 0; i < 70; i++) {
      const x = rr(0, w), y = rr(0, h), r = rr(6, 26);
      g.fillStyle = `rgba(255,255,255,${rr(.5, 1)})`;
      for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) { g.beginPath(); g.ellipse(x + dx, y + dy, r, r * rr(.5, 1), rr(0, 3), 0, Math.PI * 2); g.fill(); }
    }
  }, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function dotTex() {
  return canvasTex(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.35, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });
}

// ---------- geometría con UVs en metros reales ----------
function uvScale(g, faces, ts, grain) {
  const [tu, tv] = Array.isArray(ts) ? ts : [ts, ts];
  const uv = g.attributes.uv;
  faces.forEach(([a, b, first, count]) => {
    const swap = grain === 'u' ? b > a : grain === 'v' ? a > b : false;
    const ou = rand(), ov = rand();
    for (let i = first; i < first + count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      if (swap) uv.setXY(i, v * b / tu + ou, u * a / tv + ov); else uv.setXY(i, u * a / tu + ou, v * b / tv + ov);
    }
  });
  return g;
}
function boxGeo(w, h, d, mat) {
  const g = new THREE.BoxGeometry(w, h, d);
  return uvScale(g, [[d, h, 0, 4], [d, h, 4, 4], [w, d, 8, 4], [w, d, 12, 4], [w, h, 16, 4], [w, h, 20, 4]], mat.userData.ts, mat.userData.grain);
}
function cylGeo(r0, r1, h, seg, mat, open = false) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1, open);
  const n = g.attributes.uv.count, faces = [[Math.PI * (r0 + r1), h, 0, (seg + 1) * 2]];
  uvScale(g, faces, mat.userData.ts, 'v');
  for (let i = (seg + 1) * 2; i < n; i++) g.attributes.uv.setXY(i, g.attributes.uv.getX(i) * r0 * 2, g.attributes.uv.getY(i) * r0 * 2);
  return g;
}

// ---------- armado ----------
export function buildDojo(scene, renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  scene.background = new THREE.Color(0xb8c4c8);
  scene.fog = null;

  const M = makeMaterials(renderer);
  const buckets = new Map();
  const put = (key, geo, m4, opts = {}) => {
    const k = key + (opts.noShadow ? '|ns' : '');
    if (!buckets.has(k)) buckets.set(k, { mat: M[key], geos: [], shadow: !opts.noShadow });
    geo.applyMatrix4(m4); buckets.get(k).geos.push(geo);
  };
  const sideRot = s => new THREE.Matrix4().makeRotationY(s * Math.PI / 2);
  const xf = (x, y, z, rx = 0, ry = 0, rz = 0, side = null) => {
    const m = new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(1, 1, 1));
    return side === null ? m : sideRot(side).multiply(m);
  };
  const box = (key, w, h, d, x, y, z, o = {}) => put(key, boxGeo(w, h, d, M[key]), xf(x, y, z, o.rx, o.ry, o.rz, o.side ?? null), o);
  // caja sobre una pared: t = posición a lo largo, z = profundidad desde la cara interna (positivo = hacia afuera)
  const wb = (side, key, t0, t1, y0, y1, z0, z1, o = {}) => box(key, t1 - t0, y1 - y0, z1 - z0, (t0 + t1) / 2, (y0 + y1) / 2, IN + (z0 + z1) / 2, { ...o, side });
  const bays = POSTS.slice(0, -1).map((p, i) => [p + .075, POSTS[i + 1] - .075]);

  // --- piso: tatami encastrado al ras del entablonado ---
  {
    const geos = [], col = new THREE.Color();
    for (let r = 0; r < MAT_ROWS; r++) for (let c = 0; c < MAT_COLS; c++) {
      const x = -TATAMI_HALF + (c + .5) * MAT_W, z = -TATAMI_HALF + (r + .5) * MAT_L;
      const g = new THREE.BoxGeometry(MAT_W - .006, .06, MAT_L - .006);
      g.translate(x, -.028, z);
      // UVs en planta (la trama corre a lo largo de cada tatami)
      const pos = g.attributes.pos ?? g.attributes.position, uv = g.attributes.uv, n = g.attributes.normal;
      const colors = new Float32Array(pos.count * 3);
      const tint = rr(0, 1), age = rr(-.03, .03);
      col.setRGB(1 + age, .985 + age - tint * .03, .93 + age - tint * .07);
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, pos.getX(i) / 2.2 + c * .37, pos.getZ(i) / 2.2);
        const s = n.getY(i) > .5 ? 1 : .45; // los cantos más oscuros: se lee la junta entre tatamis
        colors[i * 3] = col.r * s; colors[i * 3 + 1] = col.g * s; colors[i * 3 + 2] = col.b * s;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geos.push(g);
    }
    const tl = new THREE.TextureLoader(), aniso = renderer.capabilities.getMaxAnisotropy();
    const t = (p, s) => { const x = tl.load(p); x.wrapS = x.wrapT = THREE.RepeatWrapping; x.anisotropy = aniso; if (s) x.colorSpace = THREE.SRGBColorSpace; return x; };
    const arm = t('assets/tex/tatami_mat_borderless/arm.jpg');
    const mat = new THREE.MeshStandardMaterial({
      map: t('assets/tex/tatami_mat_borderless/diff.jpg', true), normalMap: t('assets/tex/tatami_mat_borderless/nor.jpg'),
      roughnessMap: arm, aoMap: arm, vertexColors: true, color: 0xf2ecd8, roughness: 1, metalness: 0,
    });
    mat.userData = { env: .45 };
    M.tatami = mat;
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    mesh.receiveShadow = true; scene.add(mesh);
    const under = new THREE.Mesh(new THREE.PlaneGeometry(TATAMI_HALF * 2, TATAMI_HALF * 2), new THREE.MeshBasicMaterial({ color: 0x120d08 }));
    under.rotation.x = -Math.PI / 2; under.position.y = -.05; scene.add(under);
  }
  // entablonado perimetral (las tablas corren paralelas a cada pared)
  for (let s = 0; s < 4; s++) {
    const len = s % 2 === 0 ? IN * 2 : TATAMI_HALF * 2;
    box('floorWood', len, .04, IN - TATAMI_HALF, 0, -.02, (IN + TATAMI_HALF) / 2, { side: s });
  }

  // --- paredes ---
  for (let s = 0; s < 4; s++) {
    // hashira (en el kamiza el paño central queda libre, como un tokonoma)
    for (const t of POSTS) if (!(s === KAMIZA && Math.abs(t) < KEN)) wb(s, 'hinoki', t - .075, t + .075, 0, CEIL, -.06, .09);
    const open = s === OPEN;
    const L = IN + .1;
    if (!open) {
      wb(s, 'cedar', -L, L, 0, .9, 0, .03);                    // zócalo de tablas (koshi-ita)
      wb(s, 'darkWood', -L, L, .88, .93, -.025, .03);          // listón
      wb(s, 'plaster', -L, L, .9, CEIL, .02, .12);             // revoque
    } else {
      for (const [t0, t1] of [bays[0], bays[7]]) {             // los dos paños de los extremos quedan cerrados
        wb(s, 'cedar', t0, t1, 0, .9, 0, .03);
        wb(s, 'darkWood', t0, t1, .88, .93, -.025, .03);
        wb(s, 'plaster', t0, t1, .9, LINTEL, .02, .12);
      }
      wb(s, 'plaster', -L, L, LINTEL, CEIL, .02, .12);
      wb(s, 'darkWood', bays[1][0], bays[6][1], 0, .035, -.04, .1); // umbral (shikii)
    }
    wb(s, 'beam', -L, L, LINTEL, LINTEL + .11, -.05, .02);    // nageshi / kamoi
    wb(s, 'beam', -L, L, CEIL - .3, CEIL, -.08, .02);         // viga perimetral
  }

  // ventanas altas (ranma con kumiko) en entrada y armas: dan la luz de relleno del otro lado
  for (const s of [ENTRANCE, WEAPONS]) {
    for (let b = 1; b < 7; b++) {
      const [t0, t1] = bays[b], y0 = LINTEL + .3, y1 = CEIL - .45;
      wb(s, 'glow', t0 + .05, t1 - .05, y0, y1, .015, .02, { noShadow: true });
      wb(s, 'darkWood', t0, t1, y0 - .04, y0, -.03, .02); wb(s, 'darkWood', t0, t1, y1, y1 + .04, -.03, .02);
      for (let t = t0 + .15; t < t1 - .05; t += .15) wb(s, 'darkWood', t - .008, t + .008, y0, y1, -.02, .012);
      for (let y = y0 + .25; y < y1 - .05; y += .25) wb(s, 'darkWood', t0, t1, y - .008, y + .008, -.02, .012);
    }
  }

  // cielorraso de tablas y vigas (hari) a la vista: malla propia, para poder romperlo (modo gracioso, js/gag.js)
  const ceiling = makeCeiling(scene, M);

  // --- kamiza ---
  {
    const s = KAMIZA;
    wb(s, 'darkWood', -KEN, KEN, 0, .12, -.5, -.06);                   // tokodai
    const scroll = new THREE.Mesh(new THREE.PlaneGeometry(.66, 1.98), new THREE.MeshStandardMaterial({ map: scrollTex(), roughness: 1 }));
    scroll.position.set(0, 1.15, IN - .07); scroll.rotation.y = Math.PI; scene.add(scroll);
    box('darkWood', .05, .05, .05, 0, 2.17, IN - .08, { side: s });     // clavo del kakejiku
    // kamidana: estante, miya y shimenawa
    wb(s, 'hinoki', -1, 1, 2.42, 2.46, -.48, -.06);
    for (const t of [-.8, .8]) wb(s, 'hinoki', t - .03, t + .03, 2.3, 2.42, -.4, -.06);
    wb(s, 'hinoki', -.34, .34, 2.46, 2.52, -.4, -.12);                  // base de la miya
    wb(s, 'hinoki', -.22, .22, 2.52, 2.8, -.36, -.16);                  // cuerpo
    wb(s, 'darkWood', -.06, .06, 2.56, 2.76, -.365, -.355);             // puertita
    for (const sg of [-1, 1]) box('darkWood', .56, .025, .2, 0, 2.86, IN - .26 + sg * .085, { side: s, rx: -sg * .62 }); // techito
    for (const t of [-.6, .6]) {                                        // sakaki
      wb(s, 'paper', t - .04, t + .04, 2.46, 2.6, -.3, -.22);
      const lv = new THREE.IcosahedronGeometry(.09, 1); lv.scale(.8, 1.3, .8);
      const m = new THREE.Mesh(lv, M.green); m.position.set(t, 2.7, IN - .26); m.rotation.y = Math.PI; scene.add(m);
    }
    const ropePts = []; for (let i = 0; i <= 24; i++) { const u = i / 24, t = -1 + 2 * u; ropePts.push(new V3(t, 2.98 - .09 * Math.sin(Math.PI * u), IN - .5)); }
    const rope = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ropePts), 40, .035, 8), M.rope); rope.castShadow = true; scene.add(rope);
    for (const t of [-.5, 0, .5]) { // shide en zigzag
      const sh = new THREE.Shape(); const w = .035;
      sh.moveTo(0, 0); sh.lineTo(w, 0); sh.lineTo(w, -.045); sh.lineTo(0, -.045); sh.lineTo(0, -.09); sh.lineTo(w, -.09); sh.lineTo(w, -.135); sh.lineTo(0, -.135); sh.lineTo(0, -.18); sh.lineTo(-w * .3, -.18); sh.lineTo(-w * .3, 0);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(sh), M.paper); m.position.set(t, 2.9 - .09 * Math.sin(Math.PI * (t + 1) / 2) + .02, IN - .5); scene.add(m);
    }
    // gaku a los costados
    for (const [t, text] of [[-4.55, '武産合氣'], [4.55, '合氣神社']]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.5, .47), new THREE.MeshStandardMaterial({ map: plaqueTex(text), roughness: .7 }));
      p.position.set(t, 2.72, IN - .06); p.rotation.y = Math.PI; scene.add(p);
    }
  }

  // --- pared de armas: bokken y jō en sus racks ---
  {
    const s = WEAPONS;
    const rack = (t0, t1, kind) => {
      const top = kind === 'jo' ? 1.15 : 1.86;
      wb(s, 'darkWood', t0, t1, top - .05, top, -.09, -.01);
      wb(s, 'darkWood', t0, t1, kind === 'jo' ? .0 : .93, kind === 'jo' ? .05 : .98, -.11, -.01);
      for (let t = t0 + .1; t < t1 - .06; t += kind === 'jo' ? .11 : .125) {
        if (rand() < .1) continue;
        const lean = rr(-.02, .02);
        if (kind === 'jo') put('oak', cylGeo(.013, .013, 1.28, 8, M.oak), xf(t, .02 + .64, IN - .06, lean, 0, 0, s));
        else put('oak', boxGeo(.034, 1.02, .026, M.oak), xf(t, .98 + .51, IN - .06, lean, 0, rr(-.01, .01), s));
      }
    };
    rack(bays[2][0] + .1, bays[2][1] - .1, 'bokken');
    rack(bays[5][0] + .1, bays[5][1] - .1, 'bokken');
    rack(bays[3][0] + .1, bays[4][1] - .1, 'jo');
  }

  // --- entrada: puertas corredizas y nafudakake ---
  {
    const s = ENTRANCE;
    for (const b of [3, 4]) {
      const [t0, t1] = bays[b], mid = (t0 + t1) / 2;
      for (const [a, c, z] of [[t0, mid + .02, -.02], [mid - .02, t1, -.05]]) {
        wb(s, 'hinoki', a, c, .035, LINTEL, z - .03, z);
        wb(s, 'darkWood', a, a + .05, .035, LINTEL, z - .045, z); wb(s, 'darkWood', c - .05, c, .035, LINTEL, z - .045, z);
        for (const y of [.035, .9, 1.5, LINTEL - .05]) wb(s, 'darkWood', a, c, y, y + .05, z - .045, z);
      }
    }
    for (const [t0, t1] of [[bays[1][0] + .1, bays[2][1] - .1], [bays[5][0] + .1, bays[6][1] - .1]]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(t1 - t0, 1.0), new THREE.MeshStandardMaterial({ map: nafudaTex(), roughness: .8 }));
      p.position.set((t0 + t1) / 2, 1.55, -IN + .03); scene.add(p);
      wb(s, 'darkWood', -t1 - .04, -t0 + .04, 1.03, 1.06, -.05, 0);
    }
  }

  // --- frente abierto: engawa, alero y puertas de vidrio corridas ---
  {
    const s = OPEN, L = IN + .3;
    for (const [t0, t1] of [bays[0], bays[7]]) for (const k of [0, 1]) { // hojas de vidrio apiladas en los extremos
      const z = -.03 - k * .045;
      wb(s, 'darkWood', t0, t1, .035, .09, z - .035, z); wb(s, 'darkWood', t0, t1, LINTEL - .06, LINTEL, z - .035, z);
      wb(s, 'darkWood', t0, t0 + .05, .035, LINTEL, z - .035, z); wb(s, 'darkWood', t1 - .05, t1, .035, LINTEL, z - .035, z);
      wb(s, 'darkWood', t0, t1, 1.05, 1.09, z - .035, z);
      wb(s, 'glass', t0 + .05, t1 - .05, .09, LINTEL - .06, z - .02, z - .015, { noShadow: true });
    }
    wb(s, 'deck', -L, L, -.075, -.035, .12, 1.65);                       // tablas del engawa
    wb(s, 'darkWood', -L, L, GROUND, -.075, 1.5, 1.6);                   // faldón hasta el patio
    wb(s, 'dark', -L, L, GROUND, -.075, .1, 1.5, { noShadow: true });
    const eaveIn = -.05, eaveOut = 2.7, yIn = CEIL + .25, yOut = CEIL - .5;
    const slope = Math.atan2(yIn - yOut, eaveOut - eaveIn), len = Math.hypot(yIn - yOut, eaveOut - eaveIn);
    const mz = IN + (eaveIn + eaveOut) / 2, my = (yIn + yOut) / 2;
    box('roof', L * 2 + 1.2, .06, len, 0, my + .07, mz, { side: s, rx: -slope });
    box('beam', L * 2 + 1.2, .04, len, 0, my, mz, { side: s, rx: -slope });
    for (let t = -L - .5; t <= L + .5; t += .36) box('beam', .055, .07, len, t, my - .05, mz, { side: s, rx: -slope }); // taruki
    wb(s, 'beam', -L - .6, L + .6, yOut - .12, yOut + .08, eaveOut - .05, eaveOut + .02);  // tabla de borde
    wb(s, 'beam', -L, L, CEIL - .75, CEIL - .55, 1.36, 1.54);            // viga del engawa
    for (const t of [-L + .05, -KEN * 1.5, KEN * 1.5, L - .05]) wb(s, 'hinoki', t - .07, t + .07, -.035, CEIL - .55, 1.38, 1.52);
    box('stone', 1.1, .22, .6, 0, GROUND + .11, IN + 2.15, { side: s }); // kutsunugi-ishi
  }

  // --- exterior: patio, torii, santuario, árboles ---
  {
    const gl = new THREE.Mesh(new THREE.CircleGeometry(34, 64), M.gravel);
    const uv = gl.geometry.attributes.uv, p = gl.geometry.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 2, p.getY(i) / 2);
    gl.rotation.x = -Math.PI / 2; gl.position.set(18, GROUND, 0); gl.receiveShadow = true;
    M.gravel.transparent = true;
    radialFade(M.gravel, new V3(18, 0, 0), 22, 34);
    scene.add(gl);

    // torii de piedra
    for (const z of [-1.45, 1.45]) put('stone', cylGeo(.21, .18, 3.5, 20, M.stone), xf(TORII_X, GROUND + 1.75, z));
    box('stone', .34, .3, 4.5, TORII_X, GROUND + 3.66, 0);
    box('stone', .3, .2, 4.0, TORII_X, GROUND + 3.42, 0);
    box('stone', .17, .22, 3.5, TORII_X, GROUND + 2.85, 0);
    box('stone', .2, .5, .16, TORII_X, GROUND + 3.12, 0);

    // haiden (salón de oración), mirando hacia el dojo
    const X = SHRINE_X, G = GROUND;
    box('stone', 6.4, .45, 9.0, X, G + .225, 0);
    box('dark', 6.0, .55, 8.6, X, G + .72, 0, { noShadow: true });
    for (const z of [-4.2, -2.1, 0, 2.1, 4.2]) for (const x of [X - 2.9, X + 2.9]) box('darkWood', .16, .55, .16, x, G + .72, z);
    box('deck', 6.4, .08, 9.0, X, G + 1.04, 0);
    box('shrineWood', 4.6, 2.2, 7.2, X, G + 2.18, 0);
    box('plasterOut', 4.62, .42, 7.22, X, G + 3.08, 0);
    for (const z of [-3.6, -1.25, 1.25, 3.6]) box('shrineWood', .2, 2.6, .2, X - 2.3, G + 2.38, z);
    box('dark', .05, 1.9, 2.3, X - 2.31, G + 2.03, 0, { noShadow: true });       // puertas abiertas: interior en sombra
    for (const z of [-2.45, 2.45]) box('dark', .05, .8, 1.3, X - 2.31, G + 2.2, z, { noShadow: true });
    for (const z of [-2.45, 2.45]) for (let k = -2; k <= 2; k++) box('darkWood', .06, .8, .03, X - 2.33, G + 2.2, z + k * .25);
    box('beam', .2, .18, 7.4, X - 2.32, G + 3.25, 0);
    // baranda del engawa
    box('darkWood', .07, .07, 9.0, X - 3.15, G + 1.6, 0); for (const z of [-4.4, -2.6, 2.6, 4.4]) box('darkWood', .08, .52, .08, X - 3.15, G + 1.34, z);
    for (const sg of [-1, 1]) box('darkWood', 6.4, .07, .07, X, G + 1.6, sg * 4.45);
    for (let k = 0; k < 4; k++) box('deck', .4, .16, 2.4, X - 3.4 - k * .4, G + .9 - k * .22, 0); // escalones
    put('roof', hipRoof(4.3, 5.4, 2.6, G + 3.45, G + 6.0, M.roof), xf(X, 0, 0));
    box('darkWood', .3, .25, 5.4, X, G + 6.05, 0);  // cumbrera
    box('beam', 8.6, .12, .12, X, G + 3.4, -5.35); box('beam', 8.6, .12, .12, X, G + 3.4, 5.35);
    box('beam', .12, .12, 10.8, X - 4.3, G + 3.4, 0); box('beam', .12, .12, 10.8, X + 4.3, G + 3.4, 0);

    // chōzuya
    for (const [dx, dz] of [[-.8, -.5], [.8, -.5], [-.8, .5], [.8, .5]]) box('hinoki', .12, 2.2, .12, 16 + dx, G + 1.1, 8 + dz);
    for (const sg of [-1, 1]) box('roof', 2.4, .06, 1.0, 16, G + 2.45, 8 + sg * .4, { rx: -sg * .55 });
    box('stone', 1.2, .55, .6, 16, G + .275, 8);
    box('dark', 1.05, .02, .45, 16, G + .55, 8, { noShadow: true });

    // monolito "合氣神社" y piedras
    {
      const rock = (x, z, sx, sy, sz, ry, seed) => {
        const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position, r2 = rng(seed);
        for (let i = 0; i < p.count; i++) { const v = new V3().fromBufferAttribute(p, i); const n = 1 + (Math.sin(v.x * 3.1 + seed) * Math.sin(v.y * 2.7) * Math.sin(v.z * 3.3)) * .08 + (r2() - .5) * .04; p.setXYZ(i, v.x * n, v.y * n, v.z * n); }
        g.computeVertexNormals(); g.scale(sx, sy, sz);
        const uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * sx * .7, p.getY(i) * sy * .7);
        const m = new THREE.Mesh(g, M.stone); m.position.set(x, GROUND + sy * .82, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; scene.add(m);
        return m;
      };
      rock(14.6, -6.2, 1.6, .5, 1.1, .3, 3);
      const mono = rock(14.6, -6.2, .45, 1.55, 1.05, .1, 7); mono.position.y += .55;
      const ins = new THREE.Mesh(new THREE.PlaneGeometry(.55, 2.0), new THREE.MeshStandardMaterial({ map: monumentTex(), transparent: true, roughness: .9, polygonOffset: true, polygonOffsetFactor: -4 }));
      ins.position.set(14.6 - .43, mono.position.y + .1, -6.2 - .05); ins.rotation.y = -Math.PI / 2 + .1; scene.add(ins);
      for (const [x, z, s] of [[13, -4.5, .35], [16.5, -7.4, .3], [22, 6.5, .45], [20.5, -6.8, .4], [12.4, 5.5, .3]]) rock(x, z, s * 1.3, s * .7, s, rr(0, 6), Math.floor(x * 10));
    }

    // cedros (sugi): troncos rectos que se pierden arriba del alero
    for (let i = 0; i < 58; i++) {
      let x, z, ok = false;
      for (let k = 0; k < 30 && !ok; k++) {
        x = rr(11, 52); z = rr(-34, 34);
        const axis = Math.abs(z) < 7.5 && x < 33, shrine = Math.abs(z) < 6.5 && x < 36;
        ok = !axis && !shrine && Math.hypot(x - 16, z - 8) > 2.5 && Math.hypot(x - 14.6, z + 6.2) > 2.5;
      }
      const r = rr(.25, .6);
      put('bark', cylGeo(r, r * .55, 30, 12, M.bark, true), xf(x, GROUND + 15 - .1, z, 0, rr(0, 6), 0), { noShadow: true });
    }
    // arces rojos y arbustos
    const leaves = new THREE.MeshStandardMaterial({ map: leavesTex(), alphaTest: .45, side: THREE.DoubleSide, roughness: .9 });
    leaves.userData = { env: 1 };
    M.leaves = leaves;
    const cards = [];
    const crown = (cx, cy, cz, R, n, red) => {
      for (let i = 0; i < n; i++) {
        const g = new THREE.PlaneGeometry(R * 1.3, R * 1.3), uv = g.attributes.uv;
        for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * .5 + (red ? 0 : .5));
        const m4 = new THREE.Matrix4().compose(new V3(cx + rr(-1, 1) * R * .6, cy + rr(-.5, .6) * R * .6, cz + rr(-1, 1) * R * .6),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(rr(-.6, .6), rr(0, Math.PI), rr(-.4, .4))), new V3(1, 1, 1));
        g.applyMatrix4(m4); cards.push(g);
      }
    };
    for (const [x, z, h] of [[21, -8.5, 3.4], [12.5, 9.2, 3.0], [31.5, -8, 3.8], [33, 7.4, 3.2]]) {
      put('bark', cylGeo(.13, .08, h, 8, M.bark, true), xf(x, GROUND + h / 2, z), { noShadow: true });
      crown(x, GROUND + h, z, 2.1, 22, true); crown(x + .8, GROUND + h - .7, z - .5, 1.4, 10, true);
    }
    for (const [x, z] of [[23.6, -5.2], [23.6, 5.2], [11.8, -8.4], [19.5, 10.4], [29, -10.5], [13.4, 2.8], [13.4, -2.8]]) crown(x, GROUND + .6, z, .9, 10, false);
    const lm = new THREE.Mesh(mergeGeometries(cards), leaves); scene.add(lm);
  }

  // --- volcado de los grupos a mallas (pocas draw calls) ---
  for (const { mat, geos, shadow } of buckets.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // --- luz ---
  const hemi = new THREE.HemisphereLight(0xf2eee6, 0x9c8458, .55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe9cc, 3.4);
  sun.target.position.set(3.5, 0, 0);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 30);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 5, far: 60 });
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .02;
  scene.add(sun, sun.target);

  const sky = makeSky();
  scene.add(sky.mesh);
  new THREE.TextureLoader().load('assets/env/forest_slope_bg.jpg', t => { t.colorSpace = THREE.SRGBColorSpace; sky.mesh.material.uniforms.map.value = t; sky.mesh.visible = true; });
  new RGBELoader().load('assets/env/forest_slope_1k.hdr', hdr => {
    const envScene = new THREE.Scene(), envSky = makeSky(false);
    envSky.mesh.material.uniforms.map.value = hdr; envSky.mesh.visible = true; envScene.add(envSky.mesh);
    const pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(envScene, 0, .1, 100).texture;
    pm.dispose(); hdr.dispose();
    scene.userData.envMap = env; // para los materiales que se crean después (el cuerpo con esqueleto)
    scene.traverse(o => {
      const ms = o.isMesh ? [].concat(o.material) : [];
      for (const m of ms) if (m.userData && m.userData.env !== undefined && 'envMap' in m) { m.envMap = env; m.envMapIntensity = m.userData.env; m.needsUpdate = true; }
    });
  });

  const dust = makeDust(scene, bays);
  const shafts = makeShafts(scene, bays);

  // cámara de debug por URL: ?cam=x,y,z,lx,ly,lz
  const q = new URLSearchParams(location.search).get('cam');
  if (q) { const v = q.split(',').map(Number); window.__debugCam = { pos: new V3(v[0], v[1], v[2]), look: new V3(v[3], v[4], v[5]) }; }

  let last = performance.now();
  (function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    dust.update(dt, now / 1000);
  })(last);

  return { sun, hemi, materials: M, shafts, ceiling };
}

// ---------- cielorraso rompible ----------
// Tablas de 30 cm a lo largo de x, vigas transversales (en cada columna) y la viga central a lo largo de z.
// break(c, r): abre un agujero irregular de radio ~r centrado en (c.x, c.z); lo que sale del agujero son escombros
// que vuelan hacia arriba y caen al tatami. update(dt) los mueve (con el tiempo del juego). repair() lo deja como nuevo.
const PLANK = .3;
function makeCeiling(scene, M) {
  const group = new THREE.Group(); scene.add(group);
  let mesh = null, hole = null;
  const span = (t0, t1, cut) => !cut ? [[t0, t1]] : [[t0, cut[0]], [cut[1], t1]].filter(([a, b]) => b - a > .02);
  function build() {
    if (mesh) { group.remove(mesh); mesh.geometry.dispose(); }
    const hino = [], beam = [];
    const add = (arr, mat, w, h, d, x, y, z) => { const g = boxGeo(w, h, d, mat); g.translate(x, y, z); arr.push(g); };
    const cutAt = (dz, jag) => { // medio ancho del agujero a esa distancia del centro (con borde astillado)
      if (!hole || Math.abs(dz) >= hole.r) return null;
      return Math.sqrt(hole.r * hole.r - dz * dz) * jag;
    };
    const L = IN + .1;
    for (let i = 0, z = -L + PLANK / 2; z < L; z += PLANK, i++) {
      const hw = cutAt(z - (hole?.z ?? 0), hole ? hole.jag[i % hole.jag.length] : 1);
      for (const [a, b] of span(-L, L, hw == null ? null : [hole.x - hw, hole.x + hw])) add(hino, M.hinoki, b - a, .05, PLANK - .004, (a + b) / 2, CEIL + .025, z);
    }
    for (const z of POSTS.slice(1, -1)) {
      const hw = cutAt(z - (hole?.z ?? 0), .85);
      for (const [a, b] of span(-IN, IN, hw == null ? null : [hole.x - hw, hole.x + hw])) add(beam, M.beam, b - a, .28, .2, (a + b) / 2, CEIL - .14, z);
    }
    { // viga central (x = 0)
      const hw = cutAt(0 - (hole?.x ?? 0), .85);
      for (const [a, b] of span(-IN, IN, hw == null ? null : [hole.z - hw, hole.z + hw])) add(beam, M.beam, .22, .3, b - a, 0, CEIL - .43, (a + b) / 2);
    }
    mesh = new THREE.Group();
    for (const [geos, mat] of [[hino, M.hinoki], [beam, M.beam]]) {
      const m = new THREE.Mesh(mergeGeometries(geos), mat); m.castShadow = m.receiveShadow = true; mesh.add(m);
    }
    mesh.geometry = { dispose: () => mesh.children.forEach(c => c.geometry.dispose()) };
    group.add(mesh);
  }

  // escombros: una InstancedMesh por material (cajas unitarias escaladas)
  const MAXD = 260;
  const pools = [M.hinoki, M.beam].map(mat => {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, MAXD);
    im.count = 0; im.castShadow = true; im.frustumCulled = false; group.add(im);
    return { im, items: [] };
  });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new V3();
  function spawn(pool, size, pos, up) {
    if (pool.items.length >= MAXD) return;
    const r = () => Math.random() * 2 - 1;
    pool.items.push({
      p: pos.clone(), s: size, q: new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * .3, r() * 3, r() * .3)),
      v: new V3(r() * 1.6, up * (.55 + Math.random() * .6), r() * 1.6), w: new V3(r() * 9, r() * 9, r() * 9), rest: false,
    });
  }
  function shatter() { // lo que había dentro del agujero sale en pedazos
    const L = IN + .1, [hp, bp] = pools;
    for (let i = 0, z = -L + PLANK / 2; z < L; z += PLANK, i++) {
      const dz = z - hole.z; if (Math.abs(dz) >= hole.r) continue;
      const hw = Math.sqrt(hole.r * hole.r - dz * dz) * hole.jag[i % hole.jag.length];
      for (let x = hole.x - hw; x < hole.x + hw - .05;) {
        const len = Math.min(hole.x + hw - x, .25 + Math.random() * .45);
        spawn(hp, new V3(len, .05, PLANK - .02), new V3(x + len / 2, CEIL + .025, z), 9 * (1 - .5 * Math.hypot(x - hole.x, dz) / hole.r));
        x += len;
      }
    }
    const beamPieces = (x0, z0, alongX, h, w, y, hw) => {
      for (let t = -hw; t < hw - .05;) {
        const len = Math.min(hw - t, .45 + Math.random() * .4);
        const c = alongX ? new V3(x0 + t + len / 2, y, z0) : new V3(x0, y, z0 + t + len / 2);
        spawn(bp, alongX ? new V3(len, h, w) : new V3(w, h, len), c, 6);
        t += len;
      }
    };
    for (const z of POSTS.slice(1, -1)) { const dz = z - hole.z; if (Math.abs(dz) < hole.r) beamPieces(hole.x, z, true, .28, .2, CEIL - .14, Math.sqrt(hole.r * hole.r - dz * dz) * .85); }
    if (Math.abs(hole.x) < hole.r) beamPieces(0, hole.z, false, .3, .22, CEIL - .43, Math.sqrt(hole.r * hole.r - hole.x * hole.x) * .85);
  }
  function update(dt) {
    if (!(dt > 0)) return;
    for (const { im, items } of pools) {
      if (!items.length) continue;
      items.forEach((d, i) => {
        if (!d.rest) {
          d.v.y -= 9.81 * dt; d.p.addScaledVector(d.v, dt);
          const wl = d.w.length(); if (wl > 1e-4) d.q.premultiply(q.setFromAxisAngle(sc.copy(d.w).divideScalar(wl), wl * dt));
          // piso: rebote corto y fricción; con poca energía queda quieto
          const floor = d.s.y / 2 + .005;
          if (d.p.y < floor) {
            d.p.y = floor; d.v.y *= -.25; d.v.x *= .6; d.v.z *= .6; d.w.multiplyScalar(.5);
            if (Math.abs(d.v.y) < .4) { d.v.set(0, 0, 0); d.w.set(0, 0, 0); e.setFromQuaternion(d.q, 'YXZ'); d.q.setFromEuler(e.set(0, e.y, 0, 'YXZ')); d.rest = true; }
          }
          // las paredes del cuarto
          for (const k of ['x', 'z']) if (Math.abs(d.p[k]) > IN - .1 && d.p.y < CEIL) { d.p[k] = Math.sign(d.p[k]) * (IN - .1); d.v[k] *= -.3; }
        }
        im.setMatrixAt(i, m4.compose(d.p, d.q, d.s));
      });
      im.count = items.length; im.instanceMatrix.needsUpdate = true;
    }
  }
  build();
  return {
    get broken() { return !!hole; },
    break(c, r) {
      if (hole) return;
      hole = { x: c.x, z: c.z, r, jag: Array.from({ length: 64 }, () => .75 + Math.random() * .4) };
      build(); shatter();
    },
    repair() {
      hole = null; build();
      for (const p of pools) { p.items.length = 0; p.im.count = 0; }
    },
    update,
  };
}

// techo a cuatro aguas: alero en (±ax, ±az), cumbrera de largo 2*rz sobre x=0
function hipRoof(ax, az, rz, yE, yR, mat) {
  const P = [
    [-ax, yE, -az], [-ax, yE, az], [0, yR, rz], [0, yR, -rz], // frente
    [ax, yE, az], [ax, yE, -az], [0, yR, -rz], [0, yR, rz],   // fondo
    [-ax, yE, az], [ax, yE, az], [0, yR, rz],                  // lado +z
    [ax, yE, -az], [-ax, yE, -az], [0, yR, -rz],               // lado -z
  ];
  const n = P.length, pos = new Float32Array(P.flat().concat(P.flat())), uv = new Float32Array(n * 4);
  const slopeX = Math.hypot(ax, yR - yE), slopeZ = Math.hypot(az - rz, yR - yE), ts = mat.userData.ts;
  const uvs = [[0, 0], [2 * az, 0], [az + rz, slopeX], [az - rz, slopeX], [0, 0], [2 * az, 0], [az + rz, slopeX], [az - rz, slopeX], [0, 0], [2 * ax, 0], [ax, slopeZ], [0, 0], [2 * ax, 0], [ax, slopeZ]];
  uvs.concat(uvs).forEach(([u, v], i) => { uv[i * 2] = u / ts; uv[i * 2 + 1] = v / ts; });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // la segunda copia de vértices es el revés (desde abajo se ve el alero), con sus propias normales
  const front = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13];
  const back = []; for (let i = 0; i < front.length; i += 3) back.push(front[i] + n, front[i + 2] + n, front[i + 1] + n);
  g.setIndex(front.concat(back));
  g.computeVertexNormals();
  return g;
}

function radialFade(mat, c, r0, r1) {
  const dapple = dappleTex();
  mat.onBeforeCompile = sh => {
    sh.uniforms.fadeC = { value: c }; sh.uniforms.fadeR = { value: new THREE.Vector2(r0, r1) };
    sh.vertexShader = 'varying vec3 vFadeW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvFadeW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.uniforms.dapple = { value: dapple };
    sh.fragmentShader = 'varying vec3 vFadeW;\nuniform vec3 fadeC;\nuniform vec2 fadeR;\nuniform sampler2D dapple;\n' + sh.fragmentShader.replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
      diffuseColor.a *= 1.0 - smoothstep(fadeR.x, fadeR.y, distance(vFadeW.xz, fadeC.xz));
      diffuseColor.rgb *= mix(.42, 1.0, texture2D(dapple, vFadeW.xz / 23.0).r);`);
  };
}

// cielo: el HDRI proyectado sobre el piso del bosque, para que el horizonte no flote
function makeSky(project = true) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: null }, cap: { value: new V3(18, GROUND + 1.8, 0) }, radius: { value: 70 }, camH: { value: 1.8 }, yaw: { value: 0 }, gain: { value: 1 } },
    vertexShader: `varying vec3 vDir;
      void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 cap; uniform float radius, camH, yaw, gain; varying vec3 vDir;
      #include <common>
      void main() {
        vec3 rd = normalize(vDir), p = rd;
        #ifdef PROJECT
        vec3 ro = cameraPosition - cap;
        float b = dot(ro, rd), c = dot(ro, ro) - radius * radius, h = b * b - c;
        float t = -b + sqrt(max(h, 0.0));
        if (rd.y < 0.0) { float tg = (-camH - ro.y) / rd.y; if (tg > 0.0) t = min(t, tg); }
        p = normalize(ro + rd * t);
        #endif
        float cs = cos(yaw), sn = sin(yaw);
        p = vec3(cs * p.x - sn * p.z, p.y, sn * p.x + cs * p.z);
        gl_FragColor = vec4(texture2D(map, equirectUv(p)).rgb * gain, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
  });
  if (project) mat.defines = { PROJECT: 1 };
  else mat.toneMapped = true;
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  mesh.frustumCulled = false; mesh.renderOrder = -1000; mesh.visible = false;
  if (!project) mesh.scale.setScalar(50);
  return { mesh };
}

// polvo suspendido en los haces de sol que entran por el frente
function makeDust(scene, bays) {
  const N = 450, pos = new Float32Array(N * 3), seed = new Float32Array(N);
  const openBays = bays.slice(1, 7);
  const sample = (i) => {
    const [t0, t1] = openBays[Math.floor(rand() * openBays.length)];
    const y = rr(.15, LINTEL - .1), t = rr(t0, t1), s = rr(0, y / SUN_DIR.y);
    pos[i * 3] = IN - SUN_DIR.x * s; pos[i * 3 + 1] = y - SUN_DIR.y * s; pos[i * 3 + 2] = t - SUN_DIR.z * s;
    seed[i] = rand() * 100;
  };
  for (let i = 0; i < N; i++) sample(i);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ map: dotTex(), size: .014, color: 0xfff0d0, transparent: true, opacity: .7, depthWrite: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; scene.add(pts);
  const inBeam = (x, y, z) => {
    if (y < .02 || x > IN) return false;
    const s = (IN - x) / SUN_DIR.x, yo = y + SUN_DIR.y * s, to = z + SUN_DIR.z * s; // se traza hacia el sol hasta el vano
    return yo < LINTEL && openBays.some(([a, b]) => to > a && to < b);
  };
  return {
    update(dt, time) {
      for (let i = 0; i < N; i++) {
        const k = seed[i];
        pos[i * 3] += Math.sin(time * .31 + k) * .012 * dt;
        pos[i * 3 + 1] += (Math.sin(time * .23 + k * 1.7) * .01 - .004) * dt;
        pos[i * 3 + 2] += Math.cos(time * .27 + k * 2.3) * .012 * dt;
        if (!inBeam(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])) sample(i);
      }
      g.attributes.position.needsUpdate = true;
    },
  };
}

// haces de luz volumétricos (falsos): un prisma por vano, aditivo y muy tenue
function makeShafts(scene, bays) {
  const geos = [];
  const floorHit = p => p.clone().addScaledVector(SUN_DIR, -p.y / SUN_DIR.y);
  for (const [t0, t1] of bays.slice(1, 7)) {
    const top0 = new V3(IN, LINTEL, t0), top1 = new V3(IN, LINTEL, t1), bot0 = new V3(IN, 0, t0), bot1 = new V3(IN, 0, t1);
    const f0 = floorHit(top0), f1 = floorHit(top1);
    const P = [top0, top1, f1, f0, bot0, bot1];
    const fade = [1, 1, .15, .15, .5, .5];
    const pos = new Float32Array(P.flatMap(p => [p.x, p.y, p.z])), a = new Float32Array(fade);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('fade', new THREE.BufferAttribute(a, 1));
    // caras: techo inclinado (top0, top1, f1, f0) y los dos laterales triangulares
    g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 1, 5, 2]);
    geos.push(g);
  }
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(1, .9, .72) }, strength: { value: .07 } },
    vertexShader: `attribute float fade; varying float vFade; varying vec3 vN; varying vec3 vV;
      void main() { vFade = fade; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 color; uniform float strength; varying float vFade; varying vec3 vV;
      void main() { gl_FragColor = vec4(color * strength * vFade, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
  mesh.renderOrder = 10; scene.add(mesh);
  return mesh;
}
