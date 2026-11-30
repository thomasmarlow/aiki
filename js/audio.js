// Sonido: todo sintetizado con WebAudio (no hay archivos). El contexto arranca con el primer click o tecla.
// Los golpes y pasos se ubican en 3D respecto de la cámara.

let ctx = null, master = null, sfxBus = null, ambBus = null, noiseBuf = null, brownBuf = null, verbIn = null;
const lis = { x: 0, y: 1.6, z: 6 }; // última posición del oyente (para distancia: aire y reverb)
let muted = false, inMenu = true;
const vol = { amb: .7, sfx: .8 }; // volumen del fondo (viento, pájaros) y de los efectos
try {
  muted = localStorage.getItem('aiki-mute') === '1';
  for (const k of ['amb', 'sfx']) { const v = parseFloat(localStorage.getItem('aiki-vol-' + k)); if (isFinite(v)) vol[k] = Math.min(1, Math.max(0, v)); }
} catch (e) {}

const now = () => ctx.currentTime;
const rnd = (a, b) => a + (b - a) * Math.random();

function init() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  ctx = new AC();
  // master: compresor de "pegamento" y limitador al final
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 3; comp.attack.value = .004; comp.release.value = .18;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .001; lim.release.value = .08;
  master = ctx.createGain(); master.gain.value = muted ? 0 : .9;
  master.connect(comp).connect(lim).connect(ctx.destination);
  // efectos: un poco de cuerpo en graves, se recortan los agudos ásperos y una saturación suave (como pasar por cinta)
  sfxBus = ctx.createGain();
  const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 140; low.gain.value = 2.5;
  const harsh = ctx.createBiquadFilter(); harsh.type = 'peaking'; harsh.frequency.value = 3200; harsh.Q.value = 1.2; harsh.gain.value = -2.5;
  const air = ctx.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 14000; air.Q.value = .5;
  const sat = ctx.createWaveShaper(); sat.oversample = '2x';
  { const N = 2048, c = new Float32Array(N); for (let i = 0; i < N; i++) { const x = i / (N - 1) * 2 - 1; c[i] = Math.tanh(1.6 * x) / Math.tanh(1.6); } sat.curve = c; }
  const pre = ctx.createGain(); pre.gain.value = .7; const post = ctx.createGain(); post.gain.value = 1 / .7;
  sfxBus.connect(low).connect(harsh).connect(air).connect(pre).connect(sat).connect(post).connect(master);
  // sala: dojo de madera con tatami (convolución con una respuesta generada)
  verbIn = ctx.createGain();
  const vhp = ctx.createBiquadFilter(); vhp.type = 'highpass'; vhp.frequency.value = 170;
  const conv = ctx.createConvolver(); conv.buffer = roomIR();
  const vlp = ctx.createBiquadFilter(); vlp.type = 'lowpass'; vlp.frequency.value = 6500;
  const vout = ctx.createGain(); vout.gain.value = 1.1;
  verbIn.connect(vhp).connect(conv).connect(vlp).connect(vout).connect(sfxBus);
  ambBus = ctx.createGain(); ambBus.gain.value = 0; ambBus.connect(master);
  // ruido blanco y marrón (para viento y telas)
  const n = ctx.sampleRate * 2;
  noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
  brownBuf = ctx.createBuffer(1, n * 2, ctx.sampleRate);
  const w = noiseBuf.getChannelData(0), b = brownBuf.getChannelData(0);
  for (let i = 0; i < n; i++) w[i] = Math.random() * 2 - 1;
  let last = 0;
  for (let i = 0; i < b.length; i++) { last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
  ambience();
  setMenu(inMenu);
}
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, init, { capture: true });

// respuesta al impulso del dojo: reflexiones tempranas del piso, las paredes de madera y el techo, y una cola
// difusa de ~1,1 s (el tatami absorbe bastante) donde los agudos se apagan antes que los graves. Cada canal distinto
// para que la sala suene ancha.
function roomIR() {
  const sr = ctx.sampleRate, len = Math.floor(sr * 1.7), ir = ctx.createBuffer(2, len, sr), pre = Math.floor(sr * .009);
  const refl = [[.0035, .55], [.0105, .4], [.016, .33], [.0225, .3], [.029, .24], [.037, .2], [.046, .16], [.057, .13], [.069, .1], [.083, .08]];
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (const [tt, a] of refl) {
      const i = Math.floor(sr * (tt * (c ? 1.06 : .95) + rnd(0, .0015)));
      if (i < len) { d[i] += a * (Math.random() < .5 ? -1 : 1); d[i + 1] += a * .4 * (Math.random() < .5 ? -1 : 1); }
    }
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr, env = Math.exp(-6.9 * t / 1.1) * Math.min(1, t / .025);
      const k = .85 * Math.exp(-t * 2.4) + .07; // filtro que se cierra con el tiempo
      lp += k * ((Math.random() * 2 - 1) - lp);
      d[i] += lp * env * .55;
    }
  }
  return ir;
}

// ---------- piezas ----------
// salida de un sonido: seco (con el aire que se come los agudos a distancia y paneo binaural) más un envío a la sala
// que pesa más cuanto más lejos está la fuente. wet: cuánta sala lleva este sonido (1 = normal).
function out(pos, gain = 1, wet = 1) {
  const g = ctx.createGain(); g.gain.value = gain;
  const send = ctx.createGain(); g.connect(send).connect(verbIn);
  if (pos) {
    const d = Math.hypot(pos.x - lis.x, pos.y - lis.y, pos.z - lis.z);
    const airF = ctx.createBiquadFilter(); airF.type = 'lowpass'; airF.Q.value = .5;
    airF.frequency.value = Math.max(2500, 19000 / (1 + d * .18));
    const p = ctx.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 2.2; p.rolloffFactor = 1.1;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    g.connect(airF).connect(p).connect(sfxBus);
    send.gain.value = wet * .3 * (.6 + Math.min(d, 14) * .06) / (1 + d * .06);
  } else { g.connect(sfxBus); send.gain.value = wet * .22; }
  return g;
}
function noise(dest, t, dur, { type = 'bandpass', f = 1000, q = 1, f2, a = .003, peak = 1, buf } = {}) {
  const s = ctx.createBufferSource(); s.buffer = buf || noiseBuf; s.loop = true;
  const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  s.connect(fl).connect(g).connect(dest);
  s.start(t, Math.random() * 1.5); s.stop(t + dur + .05);
  return { fl, g };
}
function tone(dest, t, dur, { f = 440, f2, type = 'sine', peak = 1, a = .002 } = {}) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(dest); o.start(t); o.stop(t + dur + .05);
}

// ---------- ambiente: viento suave entre los cedros y pájaros ----------
function ambience() {
  const s = ctx.createBufferSource(); s.buffer = brownBuf; s.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
  const g = ctx.createGain(); g.gain.value = .22;
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = .07; lg.gain.value = .12;
  lfo.connect(lg).connect(g.gain);
  const lfo2 = ctx.createOscillator(), lg2 = ctx.createGain(); lfo2.frequency.value = .031; lg2.gain.value = 180;
  lfo2.connect(lg2).connect(lp.frequency);
  s.connect(lp).connect(g).connect(ambBus); s.start(); lfo.start(); lfo2.start();
  // hojas: un siseo alto y muy tenue
  const s2 = ctx.createBufferSource(); s2.buffer = noiseBuf; s2.loop = true;
  const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 5200; hp.Q.value = .7;
  const g2 = ctx.createGain(); g2.gain.value = .012;
  const lg3 = ctx.createGain(); lg3.gain.value = .008; lfo.connect(lg3).connect(g2.gain);
  s2.connect(hp).connect(g2).connect(ambBus); s2.start();
  const bird = () => {
    if (ctx.state === 'running') {
      const p = ctx.createStereoPanner(); p.pan.value = rnd(-.9, .9);
      const g = ctx.createGain(); g.gain.value = rnd(.025, .06); g.connect(p).connect(ambBus);
      let t = now() + .05; const base = rnd(2600, 4200), notes = 2 + Math.floor(Math.random() * 5);
      for (let i = 0; i < notes; i++) {
        const d = rnd(.05, .12);
        tone(g, t, d, { f: base * rnd(.85, 1.15), f2: base * rnd(1.1, 1.5), peak: rnd(.5, 1), a: .008 });
        t += d + rnd(.03, .12);
      }
    }
    setTimeout(bird, rnd(3500, 11000));
  };
  setTimeout(bird, 2500);
}

// ---------- efectos ----------
// paso: el mismo golpe grave de un cuerpo sobre el tatami, pero muy tenue.
// k: qué tan rápido bajó el pie (0..1.5) · m: peso del que pisa
function step(pos, k = .5, m = 1) {
  if (!ctx) return; const t = now(), o = out(pos, (.03 + .06 * Math.min(1.5, k)) * m * rnd(.75, 1.2));
  const f0 = rnd(70, 105) - 10 * k;
  tone(o, t, rnd(.12, .2), { f: f0, f2: f0 * rnd(.45, .6), peak: .9, a: rnd(.002, .006) });
  noise(o, t, rnd(.05, .1), { type: 'lowpass', f: rnd(260, 420) + 120 * k, q: rnd(.5, 1), peak: .8, a: .003 });
  if (Math.random() < .5) noise(o, t + rnd(0, .03), rnd(.04, .08), { f: rnd(1200, 2400), q: 1, peak: rnd(.08, .2), a: .004 }); // roce del hakama
}
// antebrazo o pantorrilla contra el tatami: palmada seca sobre madera, como cerrar un libro.
// v: velocidad del impacto (m/s) · part: 'arm' o 'leg' · lie: cuánto apoya de plano (0..1, más plano = más "libro")
function slapFloor(pos, v, part = 'arm', lie = .5) {
  if (!ctx) return;
  const k = Math.min(1.6, Math.max(0, (v - .8) / 2.2)), t = now() + rnd(0, .004);
  const o = out(pos, (.12 + .55 * k) * rnd(.8, 1.15));
  const leg = part === 'leg';
  // el chasquido del aire atrapado entre la superficie plana y la madera
  const bright = (leg ? 1100 : 1500) + 900 * k + rnd(-250, 250);
  noise(o, t, rnd(.018, .03) + .015 * k, { f: bright, q: rnd(.5, .9) + .6 * lie, peak: 1, a: .0008 });
  // el cuerpo de madera: un golpe corto y hueco
  const body = (leg ? 150 : 210) + rnd(-30, 40) - 25 * k;
  noise(o, t, rnd(.05, .08) + .03 * k, { type: 'lowpass', f: body * 2.4, q: rnd(.7, 1.4), peak: .9, a: .0015 });
  tone(o, t, rnd(.05, .09) + .03 * k, { f: body, f2: body * rnd(.7, .85), type: 'triangle', peak: .35 + .2 * lie, a: .001 });
  // segundo contacto (el resto del brazo o el talón) en un golpe fuerte
  if (k > .5 && Math.random() < .6) {
    const t2 = t + rnd(.018, .05), o2 = out(pos, (.06 + .2 * k) * rnd(.6, 1));
    noise(o2, t2, rnd(.015, .025), { f: bright * rnd(.7, .9), q: .7, peak: .8, a: .0008 });
    noise(o2, t2, .05, { type: 'lowpass', f: body * 2, peak: .6, a: .002 });
  }
}
// aplauso: dos palmas que chocan, seco y fuerte; mucho de la sala (es lo que llena el dojo)
function clap(pos, k = 1) {
  if (!ctx) return; const t = now(), o = out(pos, .75 * k * rnd(.9, 1.1), 2.2);
  // varios contactos casi juntos (los dedos y la palma no llegan a la vez)
  for (let j = 0; j < 3; j++) noise(o, t + j * rnd(.0015, .005), rnd(.01, .018), { f: rnd(1050, 1700), q: rnd(.7, 1.3), peak: j ? rnd(.4, .7) : 1, a: .0004 });
  noise(o, t, rnd(.05, .075), { f: rnd(750, 1050), q: .8, peak: .45, a: .001 });           // el cuerpo del golpe
  noise(o, t, .03, { type: 'lowpass', f: rnd(380, 480), q: .7, peak: .5, a: .001 });        // el aire entre las palmas
}
// zumbido del brazo o de la tela al moverse rápido
function whoosh(pos, dur = .45, k = 1) {
  if (!ctx) return; const t = now(), o = out(pos, .22 * k * rnd(.75, 1.15));
  dur *= rnd(.85, 1.15);
  const n = noise(o, t, dur, { f: rnd(300, 450), f2: rnd(1100, 1800), q: rnd(1, 1.8), a: dur * rnd(.45, .65), peak: 1 });
  n.fl.frequency.exponentialRampToValueAtTime(rnd(420, 650), t + dur);
}
// la conexión se corta: roce de tela que se escapa
function slip(pos) {
  if (!ctx) return; const t = now(), o = out(pos, .14 * rnd(.7, 1.2));
  noise(o, t, rnd(.16, .28), { f: rnd(1800, 2700), f2: rnd(650, 1000), q: rnd(.7, 1.3), a: rnd(.01, .04) });
}
// rin: campana de templo (inicio y combos)
function bell(k = 1, f = 520) {
  if (!ctx) return; const t = now(), o = out(null, .16 * k, 2.5);
  for (const [r, d, a] of [[1, 4.5, 1], [1.004, 4.2, .6], [2.76, 2.6, .45], [5.4, 1.4, .25], [8.93, .7, .12]])
    tone(o, t, d, { f: f * r, peak: a, a: .003 });
}
// menú
function tick() { if (!ctx) return; const t = now(), o = out(null, .09, .35); noise(o, t, .03, { f: 2400, q: 6, a: .001 }); tone(o, t, .04, { f: 1400, peak: .3 }); }
function select() { if (!ctx) return; const t = now(), o = out(null, .15, .5); noise(o, t, .05, { f: 1500, q: 8, a: .001 }); tone(o, t, .09, { f: 880, peak: .4, type: 'triangle' }); }

// ---------- estado ----------
function setMenu(m) {
  inMenu = m; if (!ctx) return;
  ambBus.gain.setTargetAtTime((m ? 1.3 : .8) * vol.amb, now(), .6);
  sfxBus.gain.setTargetAtTime(1.25 * vol.sfx, now(), .1);
}
function setVol(k, v) {
  vol[k] = v; try { localStorage.setItem('aiki-vol-' + k, String(v)); } catch (e) {}
  setMenu(inMenu);
}
function toggleMute() {
  muted = !muted; try { localStorage.setItem('aiki-mute', muted ? '1' : '0'); } catch (e) {}
  if (ctx) master.gain.setTargetAtTime(muted ? 0 : .9, now(), .05);
  return muted;
}
// oyente = cámara
function listen(camera) {
  if (!ctx || ctx.state !== 'running') return;
  const L = ctx.listener, p = camera.position, t = now();
  lis.x = p.x; lis.y = p.y; lis.z = p.z;
  const e = camera.matrixWorld.elements; // -z de la cámara es hacia adelante, +y arriba
  if (L.positionX) {
    L.positionX.setTargetAtTime(p.x, t, .02); L.positionY.setTargetAtTime(p.y, t, .02); L.positionZ.setTargetAtTime(p.z, t, .02);
    L.forwardX.setTargetAtTime(-e[8], t, .02); L.forwardY.setTargetAtTime(-e[9], t, .02); L.forwardZ.setTargetAtTime(-e[10], t, .02);
    L.upX.setTargetAtTime(e[4], t, .02); L.upY.setTargetAtTime(e[5], t, .02); L.upZ.setTargetAtTime(e[6], t, .02);
  } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); }
}

export const sfx = {
  setVol, vol, step, slapFloor, clap, whoosh, slip, bell, tick, select, setMenu, toggleMute, listen,
  get muted() { return muted; }, get ready() { return !!ctx && ctx.state === 'running'; },
};
