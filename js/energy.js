// Bola de energía (modo gracioso, js/gag.js): se forma entre las manos de tori.
// Núcleo con brillo de borde, halos aditivos que laten, energía que converge desde alrededor, chispas eléctricas
// y una luz real que ilumina el dojo. charge (0 → 1) controla el tamaño y la intensidad.
import * as THREE from 'three';

const V3 = THREE.Vector3;
const CORE = new THREE.Color(0xf4fbff), TINT = new THREE.Color(0x5fc8ff), DEEP = new THREE.Color(0x1a6dff);

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.2, 'rgba(255,255,255,.75)');
  gr.addColorStop(.5, 'rgba(255,255,255,.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createEnergyBall(scene) {
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const glowTex = glowTexture();

  // núcleo: blanco en el centro, celeste en el borde (fresnel), con un hervor de ruido
  const coreMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPower: { value: 0 }, uCore: { value: CORE }, uTint: { value: TINT } },
    vertexShader: `varying vec3 vN, vV, vP; uniform float uTime, uPower;
      void main() {
        vec3 p = position;
        float n = sin(p.x * 23.0 + uTime * 9.0) * sin(p.y * 19.0 - uTime * 11.0) * sin(p.z * 21.0 + uTime * 7.0);
        p += normal * n * 0.08 * length(position) * (0.5 + uPower);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vP = position;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying vec3 vN, vV, vP; uniform float uTime, uPower; uniform vec3 uCore, uTint;
      void main() {
        float f = 1.0 - max(dot(vN, vV), 0.0);
        float flick = 0.85 + 0.15 * sin(uTime * 37.0 + vP.y * 40.0);
        vec3 c = mix(uCore, uTint, smoothstep(0.15, 0.95, f)) * (1.6 + 1.2 * uPower) * flick;
        gl_FragColor = vec4(c, 1.0);
      }`,
    toneMapped: false,
  });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), coreMat);
  group.add(core);

  // halos: uno chico y blanco, uno grande y azul; laten desfasados
  const halo = (color, op) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    group.add(s); return s;
  };
  const haloIn = halo(0xdff4ff, .9), haloOut = halo(DEEP, .55), haloWide = halo(TINT, .18);

  // energía que converge: partículas que nacen en una cáscara alrededor y se meten en la bola acelerando
  const N = 180, pPos = new Float32Array(N * 3), pAlpha = new Float32Array(N), parts = [];
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('alpha', new THREE.BufferAttribute(pAlpha, 1));
  const pMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: glowTex }, uSize: { value: 40 }, uColor: { value: TINT } },
    vertexShader: `attribute float alpha; varying float vA; uniform float uSize;
      void main() { vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSize * (0.3 + alpha) / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; uniform sampler2D uMap; uniform vec3 uColor;
      void main() { vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.45) * 1.8, t.a * vA); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  const points = new THREE.Points(pGeo, pMat); points.frustumCulled = false;
  scene.add(points); points.visible = false; // en coordenadas de mundo: las partículas no giran con la bola
  const seed = p => {
    const d = new V3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
    p.dir = d; p.r = .45 + Math.random() * .7; p.v = .3 + Math.random() * .5; p.life = 0;
    p.swirl = (Math.random() * 2 - 1) * 2.5;
  };
  for (let i = 0; i < N; i++) { const p = {}; seed(p); p.r *= Math.random(); parts.push(p); }

  // chispas: rayos quebrados cortos que saltan desde la bola y cambian varias veces por segundo
  const ARCS = 7, SEG = 6;
  const arcPos = new Float32Array(ARCS * SEG * 2 * 3);
  const arcGeo = new THREE.BufferGeometry(); arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPos, 3));
  const arcMat = new THREE.LineBasicMaterial({ color: 0xcdf0ff, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const arcs = new THREE.LineSegments(arcGeo, arcMat); arcs.frustumCulled = false; group.add(arcs);
  let arcT = 0;
  const rebuildArcs = (R, charge) => {
    let o = 0; const p = new V3(), q = new V3();
    for (let a = 0; a < ARCS; a++) {
      const on = Math.random() < .35 + .6 * charge;
      const dir = new V3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize();
      p.copy(dir).multiplyScalar(R * .9);
      const len = R * (1.2 + Math.random() * 2.2) * (on ? 1 : 0);
      for (let s = 0; s < SEG; s++) {
        q.copy(p).addScaledVector(dir, len / SEG).add(new V3(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(len * .45));
        arcPos.set([p.x, p.y, p.z, q.x, q.y, q.z], o); o += 6; p.copy(q);
      }
    }
    arcGeo.attributes.position.needsUpdate = true;
  };

  // luz real: tiñe a tori, el tatami y el dojo
  // vive siempre en la escena (apagada si no hay bola): si apareciera recién al mostrar la bola, cambiaría la cantidad
  // de luces y three recompilaría todos los materiales iluminados de golpe (traba visible en el corte)
  const light = new THREE.PointLight(0x7fd2ff, 0, 7, 1.6);
  scene.add(light);

  let charge = 0, time = 0;
  const center = new V3();
  return {
    group,
    get charge() { return charge; },
    show(on) { group.visible = on; points.visible = on; if (!on) light.intensity = 0; },
    setCharge(c) { charge = c; },
    setPos(p) { center.copy(p); group.position.copy(p); light.position.copy(p); },
    update(dt) {
      if (!group.visible) return;
      time += dt;
      const c = charge, pulse = 1 + .08 * Math.sin(time * 17) + .05 * Math.sin(time * 41);
      const R = (.015 + .12 * Math.pow(c, .8)) * pulse;
      core.scale.setScalar(R);
      coreMat.uniforms.uTime.value = time; coreMat.uniforms.uPower.value = c;
      haloIn.scale.setScalar(R * 5.5); haloOut.scale.setScalar(R * (11 + 2 * Math.sin(time * 6)));
      haloWide.scale.setScalar(R * 26); haloWide.material.opacity = .08 + .14 * c;
      haloOut.material.opacity = .35 + .3 * c;
      light.intensity = (2 + 30 * c * c) * pulse;
      // partículas
      const reach = .15 + .85 * Math.min(1, c * 1.5);
      for (let i = 0; i < N; i++) {
        const p = parts[i];
        p.life += dt; p.v += dt * (1.5 + 4 * c); p.r -= p.v * dt;
        if (p.r < R * .9) seed(p);
        const r = p.r * reach, ang = p.swirl * (1 - p.r);
        const ca = Math.cos(ang), sa = Math.sin(ang), d = p.dir;
        pPos[i * 3] = center.x + (d.x * ca - d.z * sa) * r; pPos[i * 3 + 1] = center.y + d.y * r; pPos[i * 3 + 2] = center.z + (d.x * sa + d.z * ca) * r;
        pAlpha[i] = Math.min(1, p.life * 3) * (.25 + .75 * c) * Math.min(1, (1.2 - p.r) * 1.5);
      }
      pGeo.attributes.position.needsUpdate = true; pGeo.attributes.alpha.needsUpdate = true;
      // chispas
      arcT -= dt; if (arcT <= 0) { rebuildArcs(R, c); arcT = .045 + Math.random() * .05; }
      arcMat.opacity = .25 + .7 * c;
    },
  };
}

// Rayo de energía: sale de las manos de tori hacia un punto y sigue de largo. Capas concéntricas (núcleo blanco,
// celeste, halo azul) con energía que corre a lo largo; crece de golpe con un pequeño rebote y la punta avanza rápido.
export function createBeam(scene, o = {}) {
  const SPEED = o.speed ?? 70, MAXLEN = o.maxLen ?? 60, LIGHT = o.light ?? 60;
  const group = new THREE.Group(); group.visible = false; scene.add(group);
  const geo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true); geo.translate(0, .5, 0); // base en el origen, a lo largo de +y
  const layer = (color, width, power, sharp) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uLen: { value: 1 }, uColor: { value: new THREE.Color(color) }, uPower: { value: power }, uSharp: { value: sharp }, uFade: { value: 1 } },
      vertexShader: `varying vec3 vN, vV; varying float vY; uniform float uLen;
        void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vY = position.y * uLen; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vN, vV; varying float vY; uniform float uTime, uPower, uSharp, uFade; uniform vec3 uColor;
        void main() {
          float facing = abs(dot(normalize(vN), normalize(vV)));          // 1 en el centro del cilindro, 0 en el borde
          float body = pow(facing, uSharp);
          float flow = 0.75 + 0.25 * sin(vY * 3.0 - uTime * 55.0) + 0.12 * sin(vY * 11.0 - uTime * 90.0);
          float base = smoothstep(0.0, 0.35, vY);                         // nace suave desde las palmas
          gl_FragColor = vec4(uColor * uPower * flow, body * base * uFade);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.userData.width = width; group.add(m);
    return m;
  };
  const layers = [layer(0xffffff, .45, 2.6, 1.2), layer(0x8fe0ff, .8, 1.6, 1.6), layer(0x2f7dff, 1.6, .9, 2.4), layer(0x1a4fd8, 2.8, .35, 3.5)];
  const light = new THREE.PointLight(0x9ad8ff, 0, 14, 1.4); scene.add(light);

  const from = new V3(), dir = new V3(0, 1, 0), q = new THREE.Quaternion();
  let t = 0, len = 0, R = .6, on = false;
  return {
    get on() { return on; },
    get tip() { return from.clone().addScaledVector(dir, len); },
    fire(origin, target, radius = .6, len0 = 0) {
      from.copy(origin); dir.copy(target).sub(origin).normalize(); R = radius;
      t = 0; len = len0; on = true; group.visible = true;
    },
    aim(origin, target) { from.copy(origin); dir.copy(target).sub(origin).normalize(); },
    show(v) { group.visible = v; }, // solo para precompilar sus shaders
    hide() { on = false; group.visible = false; light.intensity = 0; },
    update(dt) {
      if (!on) return;
      t += dt;
      len = Math.min(MAXLEN, len + dt * SPEED);                                // la punta avanza
      const grow = t < .18 ? t / .18 * 1.25 : 1 + .25 * Math.exp(-(t - .18) * 7); // aparece de golpe y rebota un poco
      const wob = 1 + .06 * Math.sin(t * 47) + .04 * Math.sin(t * 83);
      group.position.copy(from); group.quaternion.copy(q.setFromUnitVectors(new V3(0, 1, 0), dir));
      for (const m of layers) {
        const r = R * m.userData.width * grow * wob;
        m.scale.set(r, len, r);
        m.material.uniforms.uTime.value = t; m.material.uniforms.uLen.value = len;
      }
      light.position.copy(from).addScaledVector(dir, Math.min(len, 3));
      light.intensity = LIGHT * Math.min(1, t * 6) * wob;
    },
  };
}
