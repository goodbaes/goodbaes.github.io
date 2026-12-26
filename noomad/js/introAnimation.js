import * as THREE from '../vendor/three.module.js';

// ─────────────────────────────────────────────────────────────────────────────
// Интро-сцена «Утро у костра»:
//   0–5.0 с  — Жолчу сидит на ковре и играет на комузе;
//   5.0–7.2 с — оглядывается по сторонам (слышен вой волков);
//   7.2–8.5 с — плавно встаёт: комуз сменяется луком, камера уезжает из
//               портретного кадра в игровой (camOffset), после чего стартует игра.
//
// createIntroController — логика/поза героя (проверяется Node-тестами).
// introCameraAt — кривая камеры для main.js (позиция, цель, FOV).
// createIntroStage — ковёр (существующий шырдак из мира) и тёплый свет у героя.
// ─────────────────────────────────────────────────────────────────────────────

export const INTRO_TIMINGS = Object.freeze({
  play: 5.0,
  look: 2.2,
  stand: 1.3,
});
export const INTRO_TOTAL = INTRO_TIMINGS.play + INTRO_TIMINGS.look + INTRO_TIMINGS.stand;
// Вой начинается, пока Жолчу ещё играет, и продолжается, пока он оглядывается.
export const WOLF_HOWL_CUE = 2.6;

function smoothstep01(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

// Управляет позой героя и таймлайном. Возвращает elapsed/phase для камеры и аудио.
export function createIntroController(hero, opts = {}) {
  const playDuration = opts.playDuration ?? INTRO_TIMINGS.play;
  const lookDuration = opts.lookDuration ?? INTRO_TIMINGS.look;
  const standDuration = opts.standDuration ?? INTRO_TIMINGS.stand;
  const onReady = opts.onReady ?? (() => {});
  const onPhase = opts.onPhase ?? (() => {});
  // С этого момента музыка (прежний трек) встаёт на паузу, а перебор струн
  // замирает вместе с ней; возобновится игра/музыка только в бою после
  // первого попадания в волка.
  const howlCue = opts.howlCue ?? WOLF_HOWL_CUE;

  const lookEnd = playDuration + lookDuration;
  const standEnd = lookEnd + standDuration;

  let elapsed = 0;
  let active = true;
  let finished = false;
  let phase = 'play';
  const baseYaw = hero.root.rotation.y;

  hero.setMode?.('komuz');
  hero.setSitBlend?.(0);
  hero.setPlayPaused?.(false);
  hero.setAim?.(baseYaw);

  function setPhase(next) {
    if (next === phase) return;
    phase = next;
    onPhase(next);
  }

  function update(dt) {
    if (!active || finished) return;
    elapsed += Number.isFinite(dt) && dt > 0 ? dt : 0;

    // 1. 0–5 с: игра на комузе сидя.
    if (elapsed < playDuration) {
      setPhase('play');
      hero.setSitBlend?.(0);
      // 0–2,6 с — играет (перебор струн); 2,6–5 с — слушает вой, руки замерли.
      hero.setPlayPaused?.(elapsed >= howlCue);
      hero.setAim?.(baseYaw);
      hero.update(dt, false, baseYaw);
      return;
    }

    // 2. 5–7.2 с: тревожный осмотр по сторонам.
    if (elapsed < lookEnd) {
      setPhase('look');
      const t = (elapsed - playDuration) / lookDuration;
      let yawOffset = 0;
      if (t < 0.35) {
        yawOffset = -0.75 * smoothstep01(t / 0.35);
      } else if (t < 0.5) {
        yawOffset = -0.75 * (1 - smoothstep01((t - 0.35) / 0.15));
      } else if (t < 0.85) {
        yawOffset = 0.82 * smoothstep01((t - 0.5) / 0.35);
      } else {
        yawOffset = 0.82 * (1 - smoothstep01((t - 0.85) / 0.15));
      }

      hero.setSitBlend?.(0);
      hero.setPlayPaused?.(true);
      hero.setAim?.(baseYaw + yawOffset);
      hero.update(dt, false, baseYaw + yawOffset);
      return;
    }

    // 3. 7.2–8.5 с: плавный подъём; в середине комуз меняется на лук.
    // Сам hero.update() в archer-режиме продолжает подмешивать sitBlend,
    // поэтому переключение mode на p=0.5 не даёт скачка колен/рук/корпуса.
    if (elapsed < standEnd) {
      setPhase('stand');
      const p = smoothstep01((elapsed - lookEnd) / standDuration);
      hero.setSitBlend?.(p);
      hero.setPlayPaused?.(true);
      hero.setAim?.(baseYaw);
      hero.update(dt, false, baseYaw);

      if (p >= 0.5) {
        hero.setMode?.('archer');
      }
      return;
    }

    // 4. Готово: стойка лучника,game start.
    setPhase('done');
    finished = true;
    active = false;
    hero.setSitBlend?.(1);
    hero.setPlayPaused?.(false);
    hero.setMode?.('archer');
    hero.setAim?.(baseYaw);
    hero.update(0, false, baseYaw);
    onReady();
  }

  return {
    update,
    get isFinished() { return finished; },
    get isActive() { return active; },
    get elapsed() { return elapsed; },
    get phase() { return phase; },
    get baseYaw() { return baseYaw; },
    get lookEnd() { return lookEnd; },
    get standEnd() { return standEnd; },
    skip() {
      if (finished) return;
      elapsed = standEnd;
      update(0);
    },
  };
}

// Портретный кадр → игровая камера. Возвращает {position, target, fov}.
// В конце (elapsed >= standEnd) позиция, цель и FOV точно совпадают с
// игровыми (heroPos + camOffset, взгляд на +3.1, FOV из layoutCamera).
export function introCameraAt(elapsed, heroPos, camOffset, aspect, timings = INTRO_TIMINGS) {
  const play = timings.play ?? INTRO_TIMINGS.play;
  const lookEnd = play + (timings.look ?? INTRO_TIMINGS.look);
  const standEnd = lookEnd + (timings.stand ?? INTRO_TIMINGS.stand);
  const t = Math.max(0, Math.min(standEnd, Number(elapsed) || 0));
  const portrait = aspect < 0.8;

  const gamePos = new THREE.Vector3(
    heroPos.x + camOffset.x,
    heroPos.y + camOffset.y,
    heroPos.z + camOffset.z
  );
  const gameTarget = new THREE.Vector3(heroPos.x, heroPos.y + 3.1, heroPos.z);
  const gameFov = portrait ? 63 : 57;

  // Портретный кадр: чуть сбоку и спереди, невысоко, с медленным дрейфом.
  // Множитель для узких экранов чуть отводит камеру, чтобы герой и комуз
  // целиком помещались в портрете.
  const cs = portrait ? 1.08 : 1.0;
  const orbitAngle = 0.30 + Math.sin(t * 0.22) * 0.05;
  const dist = 4.95 * cs;
  const closePos = new THREE.Vector3(
    heroPos.x + Math.sin(orbitAngle) * dist + Math.sin(t * 0.36) * 0.10,
    heroPos.y + 2.15 * cs + Math.sin(t * 0.52) * 0.06,
    heroPos.z + Math.cos(orbitAngle) * dist + Math.cos(t * 0.31) * 0.08
  );
  const closeTarget = new THREE.Vector3(
    heroPos.x + Math.sin(t * 0.33) * 0.10,
    heroPos.y + 1.02 + Math.sin(t * 0.4) * 0.03,
    heroPos.z
  );
  const closeFov = portrait ? 46 : 43;

  // 7.2–8.5 с: камера синхронно с подъёмом героя уезжает вверх и назад.
  const pull = t <= lookEnd ? 0 : smoothstep01((t - lookEnd) / Math.max(0.001, standEnd - lookEnd));
  const position = closePos.lerp(gamePos, pull);
  const target = closeTarget.lerp(gameTarget, pull);
  const fov = closeFov + (gameFov - closeFov) * pull;
  return { position, target, fov, pull };
}

// Ковёр для интро: переносим существующий шырдак из лагеря под героя (0, 7)
// и добавляем мягкий тёплый свет, который гаснет, пока камера уезжает в игру.
export function createIntroStage(scene, heightAt, opts = {}) {
  const center = opts.center ?? { x: 0, z: 7 };
  const rug = opts.rug ?? null;
  const baseY = heightAt(center.x, center.z);
  if (rug) {
    rug.position.set(center.x, baseY + 0.055, center.z);
    rug.rotation.z = 0.12;
  }
  const light = new THREE.PointLight(0xffb36b, 0, 11, 2);
  light.position.set(center.x + 1.15, baseY + 1.75, center.z + 1.6);
  light.visible = false;
  scene.add(light);

  let energy = 1;
  let t = 0;
  return {
    rug,
    light,
    center,
    setEnergy(v) { energy = Math.max(0, Math.min(1, Number(v) || 0)); },
    update(dt) {
      t += dt;
      if (energy > 0.001) {
        light.visible = true;
        light.intensity = (10 + Math.sin(t * 7.1) * 0.8 + Math.sin(t * 13.3) * 0.4) * energy;
      } else {
        light.visible = false;
        light.intensity = 0;
      }
    },
  };
}
