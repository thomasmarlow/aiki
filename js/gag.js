// Modo gracioso (tecla K): cinemática del lanzamiento al cielo.
// Corte a una escena armada (tori y uke enfrentados en el centro del dojo). Tori se agacha, agarra a uke con las dos
// manos y lo tira hacia arriba en cámara lenta; uke rompe el techo y queda suspendido en el cielo. Cuando llega arriba,
// tori se planta y junta energía entre las manos (js/energy.js), y le dispara un rayo enorme que sale por el agujero.
// Plano final: la Tierra desde el espacio con el rayo saliendo desde Iwama (js/space.js).
// No toca las mecánicas: maneja la intención de tori (giro, agachada, manos) y a uke desde afuera.
import * as THREE from 'three';
import { CEIL_CLEAR } from './dojo.js';
import { createEnergyBall, createBeam } from './energy.js';
import { createSpace } from './space.js';

const V3 = THREE.Vector3;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const smooth = t => t * t * (3 - 2 * t);
const HOVER_Y = 8;                  // pecho de uke suspendido: unos 7 m sobre su altura de pie, por arriba del techo
const HOLE_R = 2.4;                 // radio del agujero en el techo
const GAP = .62;                    // distancia entre las pelvis en la escena armada
// escena armada: tori mira hacia +z, uke enfrente
const DIR = new V3(0, 0, 1), SIDE = new V3(1, 0, 0); // SIDE = derecha de tori
const TORI_AT = new V3(0, 0, -GAP / 2), UKE_AT = new V3(0, 0, GAP / 2);
const MID = TORI_AT.clone().lerp(UKE_AT, .5);
const START_TORI = new V3(0, 0, -1.5), START_UKE = new V3(0, 0, 2.5); // posiciones de arranque del juego (index.html)
const CHARGE_T = 2.8;              // segundos hasta la bola llena
const WIDE = [new V3(-.3, 0, .1), new V3(.3, 0, -.1)]; // guardia ancha mientras carga
const AIM_T = .5;                   // pausa con la bola llena antes de disparar
const SHOT_T = 1.3, TILT_T = 2.2, FINAL_T = .5; // ... y el plano del rayo saliendo por el agujero
const SPACE_T = 6.5;                // plano final desde el espacio, antes de devolver el control   // cámara del disparo: plano de tori, después paneo hacia arriba siguiendo el rayo

// ctx: { tori, T, U, keys, P, playing, release, setState, setTimeScale, resetRagdoll, resetPose, dojo, scene }
export function createGag(ctx) {
  const { tori, T, U, keys, P } = ctx;
  const ceiling = ctx.dojo.ceiling;
  let phase = 'idle', t = 0, prevH = .35, launched = false, crouch = 0, yaw = 0;
  const camPos = new V3(), camLook = new V3();
  const ball = createEnergyBall(ctx.scene), ballAt = new V3(), beam = createBeam(ctx.scene);
  let fired = false, gone = false;
  const lastAim = new V3();
  // fogonazo blanco al disparar (sin texto)
  const flash = document.createElement('div');
  Object.assign(flash.style, { position: 'fixed', inset: 0, background: '#e8f6ff', opacity: 0, zIndex: 49, pointerEvents: 'none', transition: 'opacity .6s ease-out' });
  document.body.appendChild(flash);

  // precompilado: los shaders de la bola, el rayo y los escombros se compilan al cargar el juego y no en el primer uso
  // (compilar en medio de la cinemática traba el corte la primera vez después de recargar)
  const space = createSpace(ctx.renderer);
  if (ctx.renderer && ctx.camera) {
    ball.show(true); beam.show(true);
    ctx.renderer.compile(ctx.scene, ctx.camera);
    ball.show(false); beam.hide();
    space.start(); ctx.renderer.compile(space.scene, space.camera); space.hide();
  }
  // en el plano del espacio, el juego sigue dibujando con su llamada de siempre, pero se muestra la escena del espacio
  {
    const r = ctx.renderer, render = r.render.bind(r);
    r.render = (sc, cam) => (phase === 'space' && sc !== space.scene ? render(space.scene, space.camera) : render(sc, cam));
  }
  const doFlash = () => { flash.style.transition = 'none'; flash.style.opacity = .85; requestAnimationFrame(() => { flash.style.transition = 'opacity .6s ease-out'; flash.style.opacity = 0; }); };

  // franjas de cine (sin texto)
  const bars = ['top', 'bottom'].map(edge => {
    const d = document.createElement('div');
    Object.assign(d.style, { position: 'fixed', left: 0, right: 0, [edge]: 0, height: '0', background: '#000', zIndex: 50, pointerEvents: 'none' });
    document.body.appendChild(d);
    return d;
  });
  const letterbox = on => bars.forEach(b => { b.style.height = on ? '11vh' : '0'; });

  const ukeCom = () => P(U.bodies.C);
  const ukeTop = () => Math.max(...Object.values(U.bodies).map(b => b.translation().y));
  const go = p => { phase = p; t = 0; };

  // corte: las dos poses se reinician (y el techo se repara), así nada de antes arruina el plano
  function start() {
    ctx.release();
    if (ceiling.broken) ceiling.repair();
    if (phase === 'idle') prevH = tori.h; // si se reinicia en medio de la cinemática, conserva la altura de manos del jugador
    launched = false; ctx.setTimeScale(1);
    tori.pos.copy(TORI_AT); tori.body.copy(TORI_AT); tori.vel.set(0, 0, 0); tori.yaw = 0; tori.h = .35;
    keys.ShiftLeft = false; crouch = 0; yaw = 0; T.stance = undefined;
    ball.show(false); ball.setCharge(0); beam.hide(); space.hide(); fired = false; gone = false;
    ctx.resetRagdoll(T, TORI_AT.x, TORI_AT.z, 0);
    ctx.resetPose(UKE_AT.x, UKE_AT.z, Math.PI);
    ctx.setState('gag'); // estado propio: la IA de uke no hace nada; queda parado en guardia
    U.vDes.set(0, 0, 0); U.yawDes = Math.PI;
    letterbox(true);
    go('set');
  }
  // fin: vuelve el juego normal, reiniciado (posiciones de arranque, techo sano, sin escombros)
  function end() {
    ctx.release();
    tori.pos.copy(START_TORI); tori.body.copy(START_TORI); tori.vel.set(0, 0, 0); tori.yaw = 0;
    ctx.resetRagdoll(T, START_TORI.x, START_TORI.z, 0);
    ctx.resetPose(START_UKE.x, START_UKE.z, Math.PI); ctx.setState('recover');
    if (ceiling.broken) ceiling.repair();
    keys.ShiftLeft = false; tori.h = prevH; T.stance = undefined; ball.show(false); beam.hide(); space.hide();
    ctx.setTimeScale(1);
    letterbox(false);
    go('idle');
  }

  // K secuestra todo: siempre arranca la cinemática desde cero, esté donde esté el juego (o la cinemática).
  // Mientras dura, el juego no recibe otras teclas (salvo Escape para pausar): nada puede meterse en el plano.
  // (captura en window: corre antes que el manejador de teclas del juego)
  addEventListener('keydown', e => {
    if (e.code === 'KeyK') {
      e.stopImmediatePropagation();
      if (!e.repeat && ctx.playing()) start();
      return;
    }
    if (phase !== 'idle' && e.code !== 'Escape') e.stopImmediatePropagation();
  }, { capture: true });

  // lanzamiento: uke sale despedido hacia arriba, girando de espaldas
  function launch() {
    launched = true;
    const B = U.bodies, com = ukeCom();
    U.fall = { start: com.clone(), yaw: 0, maxV: 0, conn: false, connGround: false, settleT: 0, groundT: 0, scored: true, scoredAt: Infinity };
    ctx.setState('fallen'); U.ukemiT = 0; U.braceT = 0;
    const vUp = Math.sqrt(2 * 9.81 * (HOVER_Y + .5 - com.y)); // llega un poco más arriba del punto de suspensión
    const v0 = new V3(0, vUp, 0).addScaledVector(DIR, .25);
    const w = SIDE.clone().multiplyScalar(-1.6); // gira hacia atrás
    for (const n in B) {
      const b = B[n], r = P(b).sub(com), v = v0.clone().add(new V3().crossVectors(w, r));
      b.setLinvel({ x: v.x, y: v.y, z: v.z }, true); b.setAngvel({ x: w.x, y: w.y, z: w.z }, true);
    }
  }

  // desintegrado: el cuerpo de uke queda guardado muy arriba, lejos del alcance de la cámara (y de los chequeos del juego)
  function stash() {
    const B = U.bodies, com = ukeCom();
    for (const n in B) {
      const b = B[n], p = P(b).sub(com);
      b.setTranslation({ x: p.x, y: 300 + p.y, z: p.z }, true);
      b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }

  // suspendido: el cuerpo entero (como sólido) va hacia el punto de suspensión y gira despacio
  const spin = new V3();
  function hold(rdt, dt) {
    const B = U.bodies, com = ukeCom();
    const target = new V3(com.x, HOVER_Y + .08 * Math.sin(t * 1.3), com.z);
    // velocidad pisada (mezclarla deja que la gravedad gane) + lo que la gravedad le saca durante el frame
    const vc = target.sub(com).multiplyScalar(3); vc.y += 9.81 * dt;
    spin.lerp(SIDE.clone().multiplyScalar(-.35), damp(2, rdt));
    const k = damp(6, rdt);
    for (const n in B) {
      const b = B[n], r = P(b).sub(com), v = vc.clone().add(new V3().crossVectors(spin, r)), ca = b.angvel();
      b.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
      b.setAngvel({ x: ca.x + (spin.x - ca.x) * k, y: ca.y + (spin.y - ca.y) * k, z: ca.z + (spin.z - ca.z) * k }, true);
    }
  }

  return {
    get active() { return phase !== 'idle'; },
    get phase() { return phase; },
    start, end,

    // 1) intención de tori (va antes de que tori integre su posición)
    drive(rdt, dt) {
      ceiling.update(dt); // los escombros siguen cayendo aunque la cinemática haya terminado
      if (phase === 'idle') return;
      t += dt;
      tori.vel.set(0, 0, 0); tori.yaw = yaw; tori.h = .35; // tori.h mueve las manos del juego: queda fijo, las manos las maneja hands()
      // hasta el lanzamiento uke no puede perder el equilibrio: el juego no lo tira aunque tori lo agarre
      if (!launched) { U.vDes.set(0, 0, 0); U.yawDes = Math.PI; U.graceT = 1; U.bal = 1; }
      if (launched && !ceiling.broken && ukeTop() > CEIL_CLEAR - .35) { const c = ukeCom(); ceiling.break({ x: c.x, z: c.z }, HOLE_R); }
      if (phase === 'set') {             // el plano se asienta un instante
        keys.ShiftLeft = false;
        if (t > .5) go('grab');
      } else if (phase === 'grab') {     // se agacha y lo agarra del torso con las dos manos; entra la cámara lenta
        keys.ShiftLeft = true;
        ctx.setTimeScale(.35);
        if (t > .3) go('throw');
      } else if (phase === 'throw') {    // sube explotando desde las piernas y lo tira hacia arriba
        keys.ShiftLeft = false;
        ctx.setTimeScale(t < .3 ? .25 : Math.min(1, .25 + (t - .3) * 2.5));
        if (!launched && t > .12) launch();
        if (t > .7) go('fly');
      } else if (phase === 'fly') {      // uke vuela y rompe el techo; tori queda con los brazos arriba
        const c = ukeCom(), vy = U.bodies.C.linvel().y;
        if ((vy < .8 && c.y > HOVER_Y - .8) || t > 4) { go('charge'); T.stance = WIDE; ball.setCharge(0); ball.show(true); }
      } else if (phase === 'charge') {   // uke arriba, suspendido; tori se planta y junta energía
        hold(rdt, dt);
        keys.ShiftLeft = false;
        crouch += (.55 - crouch) * damp(4, rdt); tori.crouch = crouch;   // semiagachado (la agachada del juego es todo o nada)
        yaw += (-.35 - yaw) * damp(3, rdt); tori.yaw = yaw;              // cadera derecha hacia atrás
        ball.setCharge(Math.min(1, ball.charge + dt / CHARGE_T));
        if (ball.charge >= 1 && t > CHARGE_T + AIM_T) { go('fire'); fired = false; }
      } else if (phase === 'fire') {     // empuja las manos hacia uke y sale el rayo
        if (gone) stash(); else hold(rdt, dt);
        crouch += (0 - crouch) * damp(6, rdt); tori.crouch = crouch;      // se levanta para disparar
        yaw += (0 - yaw) * damp(8, rdt); tori.yaw = yaw;
        const palms = tori.handW[0].clone().lerp(tori.handW[1], .5);
        if (!gone) lastAim.copy(ukeCom());
        if (!fired && t > .12) { fired = true; beam.fire(palms, lastAim, .6); doFlash(); }
        if (fired) beam.aim(palms, lastAim);
        // cuando la punta del rayo lo alcanza, uke desaparece
        if (fired && !gone && beam.tip.distanceTo(palms) >= lastAim.distanceTo(palms)) { gone = true; stash(); }
        if (t > SHOT_T + TILT_T + FINAL_T) { go('space'); space.start(); doFlash(); } // corte al espacio
      } else if (phase === 'space') {
        if (gone) stash();
        space.update(rdt, ctx.camera.aspect);
        if (t > SPACE_T) end(); // fin: devuelve el control
      }
      ball.update(dt); beam.update(dt);
    },

    // 2) manos (va después de que el juego calcula los objetivos de las manos)
    hands() {
      if (phase === 'idle' || phase === 'space') return;
      const low = .42 * tori.crouch;
      const at = (y, fwd, lat) => new V3(TORI_AT.x, y, TORI_AT.z).addScaledVector(DIR, fwd).addScaledVector(SIDE, lat);
      for (let i = 0; i < 2; i++) {
        const s = i === 0 ? -1 : 1;
        let p;
        if (phase === 'set') p = at(1.27, .3, s * .12);                          // guardia
        else if (phase === 'grab') p = at(1.05 - low * .4, .5, s * .2);           // a los costados del torso de uke
        else if (phase === 'throw') { const k = smooth(clamp(t / .22, 0, 1)); p = at(1.05 - low * .4 * (1 - k) + 1.15 * k, .5 - .22 * k, s * (.2 - .05 * k)); } // lo levanta
        else if (phase === 'fly') p = at(2.1, .25, s * .15);                     // brazos arriba
        else if (phase === 'charge') {                                            // carga: manos juntas al costado derecho, la bola entre las palmas
          const c = Math.cos(yaw), sn = Math.sin(yaw), R = .015 + .12 * Math.pow(ball.charge, .8);
          const lx = .25, lz = -.08, y = 1.02 - .42 * crouch * .75;
          ballAt.set(TORI_AT.x + lx * c + lz * sn, y, TORI_AT.z - lx * sn + lz * c);
          p = ballAt.clone().add(new V3(0, (i === 0 ? 1 : -1) * (R + .075), i === 0 ? .02 : 0));
          T.handT[i] = p; T.armK[i] = 1100; T.armMax[i] = 1400;
          continue;
        }
        if (phase === 'fire') {                                                  // disparo: brazos extendidos hacia uke, palmas juntas
          const chest = new V3(TORI_AT.x, 1.38 - .42 * crouch, TORI_AT.z), d = (gone ? lastAim.clone() : ukeCom()).sub(chest).normalize();
          ballAt.copy(chest).addScaledVector(d, .66);                           // brazos estirados hacia uke (arriba)
          T.handT[i] = ballAt.clone().addScaledVector(SIDE, s * .05); T.armK[i] = 2000; T.armMax[i] = 2600;
          continue;
        }
        T.handT[i] = p; T.armK[i] = 1500; T.armMax[i] = 1900;
      }
    },

    // 3) cámara: plano fijo de costado, bajo; cuando uke vuela, se abre y lo sigue a través del agujero del techo
    camera(camera, rdt) {
      if (phase === 'idle' || phase === 'space') return; // en el espacio manda la cámara de js/space.js
      const close = MID.clone().addScaledVector(SIDE, 2.2).addScaledVector(DIR, -.2).setY(.75);
      if (phase === 'set') { camPos.copy(close); camLook.copy(MID).setY(1.2); }
      else if (phase === 'grab' || phase === 'throw') { camPos.copy(close); camLook.lerp(ukeCom().lerp(MID.clone().setY(1.2), .4), damp(6, rdt)); }
      else if (phase === 'fly') {
        camPos.lerp(MID.clone().addScaledVector(SIDE, 3.6).addScaledVector(DIR, -.5).setY(1), damp(1.5, rdt));
        camLook.lerp(ukeCom(), damp(5, rdt));
      } else if (phase === 'fire') {     // tori disparando, de costado y bajo; después la cámara sube siguiendo el rayo hasta el agujero
        const k = smooth(clamp((t - SHOT_T) / TILT_T, 0, 1));
        const shotPos = TORI_AT.clone().addScaledVector(SIDE, 3).addScaledVector(DIR, .6).setY(.7);
        const tiltPos = MID.clone().addScaledVector(SIDE, 3.6).addScaledVector(DIR, -.3).setY(.6);
        camPos.copy(shotPos).lerp(tiltPos, k);
        const lookTori = new V3(TORI_AT.x, 1.6, TORI_AT.z + .2);
        camLook.copy(lookTori).lerp(gone ? lastAim : ukeCom(), k);
      } else {                           // carga: corte a un plano medio frontal y bajo de tori que se acerca despacio
        const k = smooth(clamp(t / (CHARGE_T + 1), 0, 1));
        const want = TORI_AT.clone().addScaledVector(DIR, 1.75 - .55 * k).addScaledVector(SIDE, 1.05 - .3 * k).setY(.95);
        if (t < 1e-3 || camPos.distanceTo(want) > 2) camPos.copy(want); else camPos.lerp(want, damp(3, rdt));
        camLook.copy(TORI_AT).setY(1.2).lerp(ballAt, .45);
      }
      camera.position.copy(camPos); camera.lookAt(camLook);
      if (phase === 'charge') { const sh = .012 * ball.charge * ball.charge; camera.position.add(new V3(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(sh)); }
      if (phase === 'fire' && fired) { const sh = .07 * Math.exp(-t * 1.8) + .008; camera.position.add(new V3(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(sh)); }
      if (phase === 'charge' || phase === 'fire') ball.setPos(tori.handW[0].clone().lerp(tori.handW[1], .5)); // entre las palmas reales (no el objetivo)
    },
  };
}
