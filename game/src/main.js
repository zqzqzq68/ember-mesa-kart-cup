// Ember Mesa Kart Cup — an original pseudo-3D kart racer.
// Race 7 rivals over 3 laps of a sunset mesa circuit: drift through curves to
// charge a boost, grab item boxes (boost flame, bubble shield, peel trap, star),
// dodge cacti and oil, and cross the finish first. Keyboard + mouse, offline.
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const W = 1280, H = 720;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
let seed = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function rr(a, b) { return a + rnd() * (b - a); }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const overlap = (x1, w1, x2, w2, p = 1) => { const h1 = w1 * p / 2, h2 = w2 * p / 2; return !(x1 + h1 < x2 - h2 || x1 - h1 > x2 + h2); };

// ---------- track ----------
const SEG = 200, RUMBLE = 3, ROAD_W = 2100, LANES = 3;
const CAM_H = 1150, CAM_DEPTH = 0.84, DRAW = 170, FOG = 5;
const MAX_SPEED = SEG * 62, CENTRIFUGAL = 0.31;
const segments = [];
let trackLength = 0;
function lastY() { return segments.length === 0 ? 0 : segments[segments.length - 1].p2.world.y; }
function addSeg(curve, y) {
  const n = segments.length;
  segments.push({
    index: n, curve,
    p1: { world: { y: lastY(), z: n * SEG }, camera: {}, screen: {} },
    p2: { world: { y, z: (n + 1) * SEG }, camera: {}, screen: {} },
    sprites: [], karts: [], item: null, trap: null,
    color: Math.floor(n / RUMBLE) % 2 ? 'dark' : 'light', fog: 0, clip: 0, looped: false,
  });
}
function addRoad(enter, hold, leave, curve, y) {
  const startY = lastY(), endY = startY + y * SEG, total = enter + hold + leave;
  for (let n = 0; n < enter; n++) addSeg(curve * n / enter, lerp(startY, endY, n / total));
  for (let n = 0; n < hold; n++) addSeg(curve, lerp(startY, endY, (enter + n) / total));
  for (let n = 0; n < leave; n++) addSeg(curve * (1 - n / leave), lerp(startY, endY, (enter + hold + n) / total));
}
function buildTrack() {
  segments.length = 0; seed = 1234567;
  addRoad(25, 25, 25, 0, 0);          // start straight
  addRoad(30, 30, 30, 2, 12);         // gentle right climb
  addRoad(30, 30, 30, -3, -6);        // left sweeper
  addRoad(25, 25, 25, 0, 18);         // mesa crest
  addRoad(35, 35, 35, 4, -14);        // fast downhill right
  addRoad(25, 25, 25, -2, 4);
  addRoad(30, 30, 30, -5, 8);         // hairpin left
  addRoad(25, 25, 25, 0, -10);
  addRoad(30, 30, 30, 3, 16);         // climb to the arch
  addRoad(35, 35, 35, -4, -18);       // canyon drop
  addRoad(25, 25, 25, 2, 6);
  addRoad(30, 30, 30, 0, -8);         // final straight home
  // close the loop smoothly
  const dy = -lastY() / SEG;
  addRoad(20, 20, 20, 1, dy);
  trackLength = segments.length * SEG;
  // roadside dressing + item rows
  for (let n = 10; n < segments.length; n += 4) {
    const s = segments[n];
    if (rnd() < 0.75) s.sprites.push({ kind: rnd() < 0.55 ? 'cactus' : (rnd() < 0.5 ? 'rock' : 'sign'), offset: (rnd() < 0.5 ? -1 : 1) * rr(1.5, 3.4), scale: rr(0.8, 1.5) });
    if (rnd() < 0.4) s.sprites.push({ kind: 'tuft', offset: (rnd() < 0.5 ? -1 : 1) * rr(1.25, 2.2), scale: rr(0.7, 1.2) });
  }
  for (let n = 60; n < segments.length - 30; n += 85) {
    for (const off of [-0.55, 0, 0.55]) segments[n].item = segments[n].item || [];
    segments[n].item = [-0.55, 0, 0.55].map(off => ({ offset: off, taken: 0 }));
  }
  segments[2].color = 'start'; segments[3].color = 'start';
  for (let n = 0; n < RUMBLE; n++) segments[segments.length - 1 - n].color = 'finish';
}
function findSeg(z) { return segments[Math.floor(z / SEG) % segments.length]; }
function increase(start, inc, max) { let r = start + inc; while (r >= max) r -= max; while (r < 0) r += max; return r; }

// ---------- racers ----------
const RIVALS = [
  { name: 'PICO', body: '#ff5964', helmet: '#ffe74c' }, { name: 'JUNIPER', body: '#35d0ba', helmet: '#ffffff' },
  { name: 'COBALT', body: '#4361ee', helmet: '#ffd166' }, { name: 'MANGO', body: '#ff9f1c', helmet: '#6a4c93' },
  { name: 'VIOLET', body: '#9b5de5', helmet: '#f1fa8c' }, { name: 'SLATE', body: '#5a6c7d', helmet: '#ff5964' },
  { name: 'PEPPER', body: '#2ec4b6', helmet: '#ff9f1c' },
];
const ITEMS = ['FLAME BOOST', 'BUBBLE SHIELD', 'PEEL TRAP', 'STAR POWER'];
let state, player, rivals, keys = {}, particles = [], banners = [];
let audio = null, engineOsc = null, engineGain = null;
function resetRace() {
  buildTrack();
  player = {
    x: 0, z: 0, speed: 0, lap: 1, total: 0, item: null, itemT: 0, boost: 0, shield: 0, star: 0,
    spin: 0, drift: 0, driftCharge: 0, offroad: false, finished: false, finishTime: 0, lapStart: 0, bestLap: 0, lastLap: 0,
  };
  rivals = RIVALS.map((r, i) => ({
    ...r, x: (i % 2 ? 0.45 : -0.45), z: (i + 1) * SEG * 2.2, total: (i + 1) * SEG * 2.2,
    speed: 0, top: MAX_SPEED * rr(0.76, 0.865), wobble: rr(0, 9), finished: false, finishTime: 0, number: String(i + 1),
  }));
  state = { mode: 'grid', t: 0, count: 3.6, raceTime: 0, position: 8, message: '', messageT: 0, paused: false };
  particles = []; banners = [];
}
function positionOf() {
  let pos = 1;
  for (const r of rivals) if (r.total > player.total) pos++;
  return pos;
}
function say(text, color = '#ffffff') { banners.push({ text, color, t: 0 }); if (banners.length > 3) banners.shift(); }
function burst(x, y, n, colors, spread = 3) {
  for (let i = 0; i < n; i++) particles.push({ x, y, vx: rr(-spread, spread), vy: rr(-spread, 0.5), life: rr(0.4, 1.1), t: 0, c: colors[Math.floor(rnd() * colors.length)], s: rr(2, 6) });
}

// ---------- audio (synthesised, no files) ----------
function ensureAudio() {
  if (audio || SHOT) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    engineOsc = audio.createOscillator(); engineGain = audio.createGain();
    engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 60; engineGain.gain.value = 0;
    const f = audio.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
    engineOsc.connect(f); f.connect(engineGain); engineGain.connect(audio.destination); engineOsc.start();
  } catch (e) { audio = null; }
}
function beep(freq, dur = 0.15, type = 'square', vol = 0.08) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
  o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
}
function jingle(notes, step = 0.13) { notes.forEach((n, i) => setTimeout(() => beep(n, 0.22, 'triangle', 0.12), i * step * 1000)); }

// ---------- input ----------
addEventListener('keydown', e => {
  keys[e.code] = true; ensureAudio();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'Enter' && state.mode === 'grid') startCountdown();
  if (e.code === 'Enter' && state.mode === 'done') resetRace();
  if (e.code === 'KeyP' && state.mode === 'race') state.paused = !state.paused;
  if (e.code === 'KeyR' && state.mode !== 'grid') resetRace();
  if ((e.code === 'Space' || e.code === 'KeyE') && state.mode === 'race') useItem();
});
addEventListener('keyup', e => { keys[e.code] = false; });
let mouseSteer = 0, mouseDown = false;
cv.addEventListener('mousemove', e => { const r = cv.getBoundingClientRect(); mouseSteer = clamp(((e.clientX - r.left) / r.width - 0.5) * 2.4, -1, 1); });
cv.addEventListener('mousedown', () => { mouseDown = true; ensureAudio(); if (state.mode === 'grid') startCountdown(); else if (state.mode === 'done') resetRace(); });
addEventListener('mouseup', () => { mouseDown = false; });
cv.addEventListener('dblclick', () => { if (state.mode === 'race') useItem(); });
function startCountdown() { if (state.mode !== 'grid') return; state.mode = 'count'; state.count = 3.6; beep(440, 0.2); }

function useItem() {
  if (!player.item || player.spin > 0) return;
  const it = player.item; player.item = null;
  if (it === 'FLAME BOOST') { player.boost = Math.max(player.boost, 2.2); say('FLAME BOOST!', '#ffb703'); beep(880, 0.3, 'sawtooth', 0.1); }
  else if (it === 'BUBBLE SHIELD') { player.shield = 8; say('BUBBLE SHIELD!', '#8ecae6'); beep(660, 0.3, 'sine', 0.12); }
  else if (it === 'STAR POWER') { player.star = 6; player.boost = Math.max(player.boost, 3); say('STAR POWER!', '#ffe74c'); jingle([523, 659, 784, 1046]); }
  else if (it === 'PEEL TRAP') {
    const seg = findSeg(player.z - SEG * 2);
    seg.trap = { offset: clamp(player.x, -0.8, 0.8) };
    say('PEEL DROPPED!', '#b7e4c7'); beep(330, 0.2, 'square', 0.08);
  }
}

// ---------- simulation ----------
function update(dt) {
  state.t += dt;
  for (const b of banners) b.t += dt;
  banners = banners.filter(b => b.t < 2.4);
  for (const p of particles) { p.t += dt; p.x += p.vx * 60 * dt; p.y += p.vy * 60 * dt; p.vy += 6 * dt; }
  particles = particles.filter(p => p.t < p.life);
  if (state.mode === 'count') {
    const before = Math.ceil(state.count);
    state.count -= dt;
    const after = Math.ceil(state.count);
    if (after !== before && after > 0) beep(440, 0.18);
    if (state.count <= 0) { state.mode = 'race'; state.raceTime = 0; player.lapStart = 0; say('GO!', '#7bf1a8'); beep(880, 0.45, 'square', 0.12); }
    return;
  }
  if (state.mode !== 'race' || state.paused) return;
  state.raceTime += dt;
  const seg = findSeg(player.z);
  const speedPct = player.speed / MAX_SPEED;
  const dx = dt * 2.1 * (0.35 + speedPct);
  const steerKey = (keys.ArrowLeft || keys.KeyA ? -1 : 0) + (keys.ArrowRight || keys.KeyD ? 1 : 0);
  const steer = steerKey !== 0 ? steerKey : (mouseDown ? mouseSteer : 0);
  const drifting = (keys.ShiftLeft || keys.ShiftRight) && steer !== 0 && speedPct > 0.45 && player.spin <= 0;
  if (player.spin > 0) {
    player.spin -= dt; player.speed = Math.max(0, player.speed - MAX_SPEED * 1.4 * dt);
  } else {
    player.x += dx * steer * (drifting ? 1.45 : 1);
    player.x -= dx * speedPct * seg.curve * CENTRIFUGAL;
    if (drifting) {
      player.drift = steer; player.driftCharge = Math.min(1.6, player.driftCharge + dt);
      if (rnd() < 0.7) burst(W / 2 + steer * 90, H - 92, 2, ['#ffd166', '#ffffff', '#8ecae6'], 2);
    } else {
      if (player.drift !== 0 && player.driftCharge > 0.55) {
        player.boost = Math.max(player.boost, player.driftCharge > 1.1 ? 1.6 : 0.9);
        say(player.driftCharge > 1.1 ? 'SUPER DRIFT BOOST!' : 'DRIFT BOOST!', '#ffd166'); beep(990, 0.25, 'sawtooth', 0.09);
      }
      player.drift = 0; player.driftCharge = 0;
    }
    const accelKey = keys.ArrowUp || keys.KeyW || mouseDown;
    const brakeKey = keys.ArrowDown || keys.KeyS;
    const topSpeed = MAX_SPEED * (player.boost > 0 || player.star > 0 ? 1.28 : 1);
    if (accelKey) player.speed += MAX_SPEED * 0.42 * dt * (player.boost > 0 ? 1.7 : 1);
    else player.speed -= MAX_SPEED * 0.25 * dt;
    if (brakeKey) player.speed -= MAX_SPEED * 0.95 * dt;
    player.speed = clamp(player.speed, 0, topSpeed);
    if (player.boost <= 0 && player.star <= 0 && player.speed > MAX_SPEED) player.speed -= MAX_SPEED * 0.8 * dt;
  }
  player.offroad = Math.abs(player.x) > 1;
  if (player.offroad && player.speed > MAX_SPEED * 0.32 && player.star <= 0) {
    player.speed -= MAX_SPEED * 0.85 * dt;
    if (rnd() < 0.8) burst(W / 2 + rr(-70, 70), H - 80, 2, ['#d9a05b', '#b07d4f'], 2.5);
  }
  player.x = clamp(player.x, -2.4, 2.4);
  player.boost = Math.max(0, player.boost - dt);
  player.shield = Math.max(0, player.shield - dt);
  player.star = Math.max(0, player.star - dt);
  const prevZ = player.z;
  player.z = increase(player.z, dt * player.speed, trackLength);
  player.total += dt * player.speed;
  if (player.z < prevZ && player.speed > 0) { // crossed the line
    const lapTime = state.raceTime - player.lapStart;
    player.lastLap = lapTime;
    if (!player.bestLap || lapTime < player.bestLap) player.bestLap = lapTime;
    player.lapStart = state.raceTime;
    if (player.lap >= 3 && !player.finished) {
      player.finished = true; player.finishTime = state.raceTime; state.mode = 'done';
      state.position = positionOf();
      jingle([523, 659, 784, 1046, 1318], 0.16);
      burst(W / 2, H / 2, 90, ['#ff5964', '#ffd166', '#35d0ba', '#9b5de5', '#ffffff'], 6);
    } else {
      player.lap++;
      say(player.lap === 3 ? 'FINAL LAP!' : 'LAP ' + player.lap + ' / 3', '#ffffff');
      jingle([659, 880], 0.12);
    }
  }
  // item pickup
  const here = findSeg(player.z);
  if (here.item && !player.item) {
    for (const box of here.item) {
      if (state.raceTime > box.taken && overlap(player.x, 0.55, box.offset, 0.4, 1.1)) {
        box.taken = state.raceTime + 6;
        // trailing racers draw stronger items — classic kart rubber-banding
        const pos = positionOf();
        const pool = pos <= 2 ? [0, 1, 2] : pos <= 5 ? [0, 1, 2, 3] : [0, 3, 3, 1];
        player.item = ITEMS[pool[Math.floor(rnd() * pool.length)]];
        say('GOT: ' + player.item + '  [SPACE]', '#ffe74c'); beep(1175, 0.18, 'triangle', 0.12);
        burst(W / 2, H - 190, 16, ['#ffe74c', '#ffffff', '#ff9f1c'], 3);
        break;
      }
    }
  }
  if (here.trap && overlap(player.x, 0.5, here.trap.offset, 0.35, 1) && player.speed > MAX_SPEED * 0.2) {
    here.trap = null;
    if (player.shield > 0 || player.star > 0) { say('SHIELD SAVED YOU!', '#8ecae6'); player.shield = 0; }
    else { player.spin = 1.15; say('YOU SLIPPED!', '#ff5964'); beep(196, 0.4, 'sawtooth', 0.1); }
  }
  // roadside collisions
  for (const spr of here.sprites) {
    if (spr.kind !== 'tuft' && overlap(player.x, 0.55, spr.offset, 0.5, 0.8) && player.speed > MAX_SPEED * 0.15) {
      if (player.star <= 0) { player.speed *= 0.42; say('OUCH! ' + spr.kind.toUpperCase() + '!', '#ff9f1c'); beep(147, 0.25, 'square', 0.1); }
      burst(W / 2, H - 130, 12, ['#d9a05b', '#ffffff'], 3);
    }
  }
  // rivals: follow the racing line, rubber-band gently, dodge traps
  for (const r of rivals) {
    if (r.finished) { r.speed = Math.max(0, r.speed - MAX_SPEED * dt); continue; }
    const rseg = findSeg(r.z);
    let target = r.top * (1 - Math.min(0.34, Math.abs(rseg.curve) * 0.055));
    const gap = r.total - player.total;
    if (gap > SEG * 55) target *= 0.94; else if (gap < -SEG * 55) target *= 1.07;
    r.speed += clamp(target - r.speed, -MAX_SPEED * 0.7 * dt, MAX_SPEED * 0.34 * dt);
    r.wobble += dt;
    const lineX = clamp(-rseg.curve * 0.14 + Math.sin(r.wobble * 0.7) * 0.35, -0.75, 0.75);
    r.x += clamp(lineX - r.x, -dt * 0.9, dt * 0.9);
    const rz = r.z;
    r.z = increase(r.z, dt * r.speed, trackLength);
    r.total += dt * r.speed;
    if (rseg.trap && overlap(r.x, 0.5, rseg.trap.offset, 0.35, 1) && rnd() < 0.6) {
      rseg.trap = null; r.speed *= 0.35; say(r.name + ' SLIPPED ON YOUR PEEL!', '#b7e4c7');
    }
    if (r.z < rz && r.total > trackLength * 3) { r.finished = true; r.finishTime = state.raceTime; }
    // bump with the player
    let dz = r.z - player.z; if (dz < -trackLength / 2) dz += trackLength; if (dz > trackLength / 2) dz -= trackLength;
    if (Math.abs(dz) < SEG * 0.9 && overlap(player.x, 0.6, r.x, 0.6, 0.85)) {
      if (player.star > 0) { r.speed *= 0.4; say('STAR BUMP! ' + r.name + ' SPINS!', '#ffe74c'); beep(784, 0.2, 'square', 0.1); }
      else if (player.speed > r.speed) { player.speed = r.speed * 0.92; player.x += (player.x < r.x ? -0.25 : 0.25); beep(220, 0.12, 'square', 0.07); }
    }
  }
  state.position = positionOf();
  if (engineOsc) {
    engineOsc.frequency.value = 55 + speedPct * 165 + (player.boost > 0 ? 35 : 0);
    engineGain.gain.value = state.mode === 'race' ? 0.018 + speedPct * 0.03 : 0;
  }
}

// ---------- rendering ----------
function project(p, camX, camY, camZ) {
  p.camera.x = (p.world.x || 0) - camX;
  p.camera.y = p.world.y - camY;
  p.camera.z = p.world.z - camZ;
  p.screen.scale = CAM_DEPTH / Math.max(1, p.camera.z);
  p.screen.x = Math.round(W / 2 + p.screen.scale * p.camera.x * W / 2);
  p.screen.y = Math.round(H / 2 - p.screen.scale * p.camera.y * H / 2);
  p.screen.w = Math.round(p.screen.scale * ROAD_W * W / 2);
}
function poly(x1, y1, x2, y2, x3, y3, x4, y4, color) {
  ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath(); ctx.fill();
}
const PAL = {
  light: { road: '#6b6f7a', grass: '#c96f2e', rumble: '#f4f1de', lane: '#f4f1de' },
  dark: { road: '#62666f', grass: '#bd6529', rumble: '#e63946', lane: null },
  start: { road: '#565a63', grass: '#c96f2e', rumble: '#ffffff', lane: null },
  finish: { road: '#565a63', grass: '#c96f2e', rumble: '#22223b', lane: null },
};
function drawSegment(x1, y1, w1, x2, y2, w2, color) {
  const c = PAL[color];
  ctx.fillStyle = c.grass; ctx.fillRect(0, y2, W, y1 - y2);
  const r1 = w1 / 7, r2 = w2 / 7;
  poly(x1 - w1 - r1, y1, x1 - w1, y1, x2 - w2, y2, x2 - w2 - r2, y2, c.rumble);
  poly(x1 + w1 + r1, y1, x1 + w1, y1, x2 + w2, y2, x2 + w2 + r2, y2, c.rumble);
  poly(x1 - w1, y1, x1 + w1, y1, x2 + w2, y2, x2 - w2, y2, c.road);
  if (color === 'finish') { // checker strip across the road
    for (let i = 0; i < 8; i++) {
      const a = -1 + i * 0.25, b = a + 0.25;
      poly(x1 + w1 * a, y1, x1 + w1 * b, y1, x2 + w2 * b, y2, x2 + w2 * a, y2, i % 2 ? '#f8f9fa' : '#212529');
    }
  }
  if (c.lane) {
    const lw1 = w1 * 0.018, lw2 = w2 * 0.018;
    for (const lx of [-1 / 3, 1 / 3]) poly(x1 + w1 * lx - lw1, y1, x1 + w1 * lx + lw1, y1, x2 + w2 * lx + lw2, y2, x2 + w2 * lx - lw2, y2, c.lane);
  }
}
function drawKart(cx, cy, s, body, helmet, opts = {}) {
  // rear view of a kart: fat rear tyres, body shell, spoiler, driver + helmet
  const w = 190 * s, h = 120 * s;
  ctx.save(); ctx.translate(cx, cy);
  if (opts.tilt) ctx.rotate(opts.tilt);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(0, h * 0.46, w * 0.52, h * 0.13, 0, 0, 7); ctx.fill();
  if (opts.flame) {
    for (const fx of [-0.30, 0.30]) {
      const fl = (0.5 + rnd() * 0.7) * h;
      const g = ctx.createLinearGradient(0, h * 0.30, 0, h * 0.30 + fl);
      g.addColorStop(0, '#fff3b0'); g.addColorStop(0.4, '#ff9f1c'); g.addColorStop(1, 'rgba(230,57,70,0)');
      ctx.fillStyle = g; ctx.beginPath();
      ctx.moveTo(w * fx - w * 0.07, h * 0.30); ctx.lineTo(w * fx + w * 0.07, h * 0.30); ctx.lineTo(w * fx, h * 0.30 + fl);
      ctx.closePath(); ctx.fill();
    }
  }
  // tyres
  for (const tx of [-0.42, 0.42]) {
    ctx.fillStyle = '#1b1b22';
    roundRect(w * tx - w * 0.13, h * 0.02, w * 0.26, h * 0.46, w * 0.07); ctx.fill();
    ctx.fillStyle = '#3a3a46'; roundRect(w * tx - w * 0.13, h * 0.10, w * 0.26, h * 0.07, 3); ctx.fill();
    ctx.fillStyle = '#e9ecef'; ctx.beginPath(); ctx.arc(w * tx, h * 0.25, w * 0.055, 0, 7); ctx.fill();
  }
  for (const tx of [-0.30, 0.30]) { ctx.fillStyle = '#23232c'; roundRect(w * tx - w * 0.07, -h * 0.16, w * 0.14, h * 0.30, w * 0.04); ctx.fill(); }
  // body shell
  const bg = ctx.createLinearGradient(0, -h * 0.4, 0, h * 0.4);
  bg.addColorStop(0, shade(body, 45)); bg.addColorStop(0.55, body); bg.addColorStop(1, shade(body, -45));
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(-w * 0.40, h * 0.34); ctx.quadraticCurveTo(-w * 0.44, -h * 0.10, -w * 0.24, -h * 0.22);
  ctx.lineTo(w * 0.24, -h * 0.22); ctx.quadraticCurveTo(w * 0.44, -h * 0.10, w * 0.40, h * 0.34);
  ctx.quadraticCurveTo(0, h * 0.46, -w * 0.40, h * 0.34); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  roundRect(-w * 0.16, h * 0.06, w * 0.32, h * 0.20, w * 0.04); ctx.fill();
  ctx.fillStyle = '#22223b'; ctx.font = `900 ${Math.max(8, h * 0.17)}px Verdana`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(opts.number || '7', 0, h * 0.165);
  // exhausts
  for (const ex of [-0.30, 0.30]) { ctx.fillStyle = '#8d99ae'; ctx.beginPath(); ctx.arc(w * ex, h * 0.32, w * 0.045, 0, 7); ctx.fill(); ctx.fillStyle = '#343a40'; ctx.beginPath(); ctx.arc(w * ex, h * 0.32, w * 0.026, 0, 7); ctx.fill(); }
  // spoiler
  ctx.fillStyle = shade(body, -25);
  roundRect(-w * 0.46, -h * 0.52, w * 0.92, h * 0.13, w * 0.05); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.font = `900 ${Math.max(6, h * 0.09)}px Verdana`;
  ctx.fillText(opts.name || '', 0, -h * 0.45);
  for (const sx of [-0.30, 0.30]) { ctx.fillStyle = '#343a40'; ctx.fillRect(w * sx - w * 0.025, -h * 0.40, w * 0.05, h * 0.20); }
  // driver: suit, arms, helmet with visor stripe
  ctx.fillStyle = shade(helmet, -70);
  ctx.beginPath(); ctx.ellipse(0, -h * 0.18, w * 0.17, h * 0.20, 0, 0, 7); ctx.fill();
  for (const ax of [-0.20, 0.20]) { ctx.strokeStyle = shade(helmet, -70); ctx.lineWidth = w * 0.07; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(w * ax * 0.7, -h * 0.24); ctx.lineTo(w * ax * 1.25, -h * 0.05); ctx.stroke(); }
  const hg = ctx.createRadialGradient(-w * 0.05, -h * 0.52, w * 0.03, 0, -h * 0.42, w * 0.20);
  hg.addColorStop(0, shade(helmet, 60)); hg.addColorStop(1, shade(helmet, -35));
  ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(0, -h * 0.42, w * 0.155, 0, 7); ctx.fill();
  ctx.fillStyle = body; ctx.beginPath(); ctx.arc(0, -h * 0.42, w * 0.155, Math.PI * 1.08, Math.PI * 1.92); ctx.lineTo(0, -h * 0.42); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.ellipse(-w * 0.06, -h * 0.50, w * 0.045, h * 0.05, -0.6, 0, 7); ctx.fill();
  if (opts.star) {
    ctx.strokeStyle = 'rgba(255,231,76,0.9)'; ctx.lineWidth = 4 * s + 1;
    ctx.beginPath(); ctx.arc(0, -h * 0.05, w * 0.58, 0, 7); ctx.stroke();
    drawStar(w * 0.45, -h * 0.62, w * 0.11, '#ffe74c');
  }
  if (opts.shield) {
    ctx.fillStyle = 'rgba(142,202,230,0.28)'; ctx.strokeStyle = 'rgba(190,235,255,0.95)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, -h * 0.05, w * 0.60, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.ellipse(-w * 0.30, -h * 0.42, w * 0.10, h * 0.07, -0.7, 0, 7); ctx.fill();
  }
  ctx.restore();
}
function roundRect(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2); ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp((n >> 8 & 255) + amt, 0, 255), b = clamp((n & 255) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}
function drawStar(cx, cy, r, color) {
  ctx.fillStyle = color; ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 ? r * 0.45 : r, a = -Math.PI / 2 + i * Math.PI / 5;
    const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.fill();
}
function drawSprite(kind, cx, cy, s, t) {
  ctx.save(); ctx.translate(cx, cy);
  if (kind === 'cactus') {
    const h = 210 * s, w = 46 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(0, 0, w * 1.1, h * 0.05, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#2a9d5c'; roundRect(-w / 2, -h, w, h, w / 2); ctx.fill();
    roundRect(-w * 1.5, -h * 0.72, w * 0.62, h * 0.34, w * 0.3); ctx.fill();
    roundRect(w * 0.9, -h * 0.58, w * 0.62, h * 0.28, w * 0.3); ctx.fill();
    ctx.fillStyle = '#37b96b'; roundRect(-w * 0.32, -h * 0.96, w * 0.2, h * 0.9, w * 0.1); ctx.fill();
    ctx.fillStyle = '#ff8fab'; ctx.beginPath(); ctx.arc(0, -h - 4 * s, 11 * s, 0, 7); ctx.fill();
    ctx.fillStyle = '#ffe74c'; ctx.beginPath(); ctx.arc(0, -h - 4 * s, 5 * s, 0, 7); ctx.fill();
  } else if (kind === 'rock') {
    const w = 170 * s, h = 105 * s;
    ctx.fillStyle = '#8d6e63'; ctx.beginPath();
    ctx.moveTo(-w / 2, 0); ctx.lineTo(-w * 0.3, -h * 0.8); ctx.lineTo(w * 0.05, -h); ctx.lineTo(w * 0.42, -h * 0.55); ctx.lineTo(w / 2, 0);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#a1887f'; ctx.beginPath();
    ctx.moveTo(-w * 0.3, -h * 0.8); ctx.lineTo(w * 0.05, -h); ctx.lineTo(w * 0.1, -h * 0.3); ctx.lineTo(-w * 0.18, -h * 0.25);
    ctx.closePath(); ctx.fill();
  } else if (kind === 'sign') {
    const h = 190 * s;
    ctx.fillStyle = '#6d4c41'; ctx.fillRect(-5 * s, -h, 10 * s, h);
    ctx.fillStyle = '#e63946'; roundRect(-62 * s, -h - 58 * s, 124 * s, 62 * s, 10 * s); ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4 * s; roundRect(-62 * s, -h - 58 * s, 124 * s, 62 * s, 10 * s); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.font = `900 ${34 * s}px Verdana`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('KART', 0, -h - 26 * s);
  } else { // tuft
    ctx.strokeStyle = '#e9c46a'; ctx.lineWidth = Math.max(1, 4 * s); ctx.lineCap = 'round';
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(i * 9 * s, 0); ctx.quadraticCurveTo(i * 14 * s, -34 * s, i * 20 * s, -52 * s); ctx.stroke(); }
  }
  ctx.restore();
}
function drawItemBox(cx, cy, s, t) {
  const bob = Math.sin(t * 3.2 + cx * 0.01) * 8 * s;
  const w = 92 * s;
  ctx.save(); ctx.translate(cx, cy - w * 0.75 + bob); ctx.rotate(Math.sin(t * 2.2) * 0.14);
  const g = ctx.createLinearGradient(-w / 2, -w / 2, w / 2, w / 2);
  g.addColorStop(0, '#caf0f8'); g.addColorStop(0.5, '#48cae4'); g.addColorStop(1, '#0077b6');
  ctx.fillStyle = g; roundRect(-w / 2, -w / 2, w, w, w * 0.18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = Math.max(1.5, 4 * s);
  roundRect(-w / 2, -w / 2, w, w, w * 0.18); ctx.stroke();
  drawStar(0, 0, w * 0.30, '#ffe74c');
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; roundRect(-w * 0.42, -w * 0.42, w * 0.34, w * 0.16, w * 0.08); ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(cx, cy, w * 0.42, w * 0.09, 0, 0, 7); ctx.fill();
}

let skyOffset = 0, hillOffset = 0;
function drawBackdrop(curve, speedPct, dt) {
  skyOffset = increase(skyOffset, 0.0016 * curve * speedPct, 1);
  hillOffset = increase(hillOffset, 0.006 * curve * speedPct, 1);
  const g = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  g.addColorStop(0, '#3a0ca3'); g.addColorStop(0.45, '#9d4edd'); g.addColorStop(0.78, '#ff7b54'); g.addColorStop(1, '#ffd166');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // sun with banding
  const sunX = W * 0.72 - skyOffset * 220, sunY = H * 0.34;
  const sg = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 150);
  sg.addColorStop(0, 'rgba(255,243,176,1)'); sg.addColorStop(0.55, 'rgba(255,183,3,0.95)'); sg.addColorStop(1, 'rgba(255,123,84,0)');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sunX, sunY, 150, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff3b0'; ctx.beginPath(); ctx.arc(sunX, sunY, 74, 0, 7); ctx.fill();
  // clouds
  ctx.fillStyle = 'rgba(255,214,224,0.75)';
  for (let i = 0; i < 7; i++) {
    const cx = ((i * 263 + 90 - skyOffset * 900) % (W + 260) + W + 260) % (W + 260) - 130;
    const cy = 52 + (i % 3) * 46;
    ctx.beginPath(); ctx.ellipse(cx, cy, 74, 17, 0, 0, 7); ctx.ellipse(cx + 44, cy + 6, 52, 13, 0, 0, 7); ctx.fill();
  }
  // mesas (two parallax layers)
  mesaLayer(hillOffset * 0.5, H * 0.52, '#7b2d8b', 0.75);
  mesaLayer(hillOffset, H * 0.575, '#5a189a', 1);
  ctx.fillStyle = '#c96f2e'; ctx.fillRect(0, H * 0.575, W, H * 0.425);
}
function mesaLayer(off, baseY, color, sc) {
  ctx.fillStyle = color;
  const shapes = [[0, 150, 90], [210, 110, 60], [380, 190, 120], [640, 130, 70], [830, 220, 105], [1120, 140, 80]];
  for (let rep = -1; rep < 2; rep++) {
    for (const [x, w, h] of shapes) {
      const sx = x - off * W + rep * W;
      ctx.beginPath();
      ctx.moveTo(sx - w * sc * 0.7, baseY); ctx.lineTo(sx - w * sc * 0.42, baseY - h * sc);
      ctx.lineTo(sx + w * sc * 0.42, baseY - h * sc); ctx.lineTo(sx + w * sc * 0.7, baseY);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,209,102,0.28)';
      ctx.fillRect(sx - w * sc * 0.42, baseY - h * sc, w * sc * 0.84, 7 * sc);
      ctx.fillStyle = color;
    }
  }
}
function render(dt) {
  const baseSeg = findSeg(player.z);
  const basePct = (player.z % SEG) / SEG;
  const playerSeg = findSeg(player.z + CAM_H * CAM_DEPTH);
  const playerPct = ((player.z + CAM_H * CAM_DEPTH) % SEG) / SEG;
  const playerY = lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, playerPct);
  let maxY = H, x = 0, dx = -(baseSeg.curve * basePct);
  drawBackdrop(baseSeg.curve, player.speed / MAX_SPEED, dt);
  const drawn = [];
  for (let n = 0; n < DRAW; n++) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    seg.looped = seg.index < baseSeg.index;
    seg.fog = Math.exp(-FOG * Math.pow(n / DRAW, 2)) * -1 + 1; // 0 near -> 1 far
    seg.clip = maxY;
    const camZ = player.z - (seg.looped ? trackLength : 0);
    project(seg.p1, player.x * ROAD_W - x, playerY + CAM_H, camZ);
    project(seg.p2, player.x * ROAD_W - x - dx, playerY + CAM_H, camZ);
    x += dx; dx += seg.curve;
    if (seg.p1.camera.z <= CAM_DEPTH || seg.p2.screen.y >= seg.p1.screen.y || seg.p2.screen.y >= maxY) { drawn.push(null); continue; }
    drawSegment(seg.p1.screen.x, seg.p1.screen.y, seg.p1.screen.w, seg.p2.screen.x, seg.p2.screen.y, seg.p2.screen.w, seg.color);
    if (seg.fog > 0.03) { ctx.fillStyle = `rgba(255,158,100,${(seg.fog * 0.55).toFixed(3)})`; ctx.fillRect(0, seg.p2.screen.y, W, seg.p1.screen.y - seg.p2.screen.y); }
    maxY = seg.p1.screen.y;
    drawn.push(seg);
  }
  // arch over the start line
  // sprites, items, traps, rival karts — far to near
  for (let n = DRAW - 1; n >= 0; n--) {
    const seg = drawn[n]; if (!seg) continue;
    const scale = seg.p1.screen.scale;
    const destX = seg.p1.screen.x, destY = seg.p1.screen.y;
    for (const spr of seg.sprites) {
      const sx = destX + scale * spr.offset * ROAD_W * W / 2;
      const ss = scale * W / 2 * (ROAD_W / 2100) * spr.scale;
      if (destY < seg.clip + 260 * ss) drawSprite(spr.kind, sx, destY, ss * 1.9, state.t);
    }
    if (seg.item) for (const box of seg.item) {
      if (state.raceTime <= box.taken && state.mode === 'race') continue;
      const sx = destX + scale * box.offset * ROAD_W * W / 2;
      drawItemBox(sx, destY, scale * W / 2 * 1.35, state.t);
    }
    if (seg.trap) {
      const sx = destX + scale * seg.trap.offset * ROAD_W * W / 2;
      const s = scale * W / 2;
      ctx.fillStyle = '#ffe74c'; ctx.beginPath(); ctx.ellipse(sx, destY - 8 * s, 42 * s, 15 * s, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#b7e4c7'; ctx.beginPath(); ctx.ellipse(sx, destY - 15 * s, 20 * s, 9 * s, 0, 0, 7); ctx.fill();
    }
    for (const r of rivals) {
      let dz = r.z - player.z; if (dz < -trackLength / 2) dz += trackLength; if (dz > trackLength / 2) dz -= trackLength;
      if (Math.floor((player.z + dz) / SEG) % segments.length !== seg.index || dz < -SEG) continue;
      const pct = ((r.z % SEG) / SEG);
      const rx = lerp(seg.p1.screen.x, seg.p2.screen.x, pct) + scale * r.x * ROAD_W * W / 2;
      const ry = lerp(seg.p1.screen.y, seg.p2.screen.y, pct);
      const rs = scale * W / 2 * 1.55;
      if (rs > 0.02) drawKart(rx, ry - 52 * rs, rs, r.body, r.helmet, { name: r.name, number: r.number });
    }
  }
  drawStartArch(baseSeg, drawn);
  // player kart
  const bounce = player.speed > 0 ? Math.sin(state.t * 26) * 2.2 * (player.speed / MAX_SPEED) : 0;
  const steerTilt = player.drift ? player.drift * 0.16 : ((keys.ArrowLeft || keys.KeyA) ? -0.05 : (keys.ArrowRight || keys.KeyD) ? 0.05 : 0);
  const spinTilt = player.spin > 0 ? Math.sin(state.t * 22) * 0.7 : 0;
  drawKart(W / 2, H - 118 + bounce, 1.28, '#e63946', '#ffd166', {
    name: 'YOU', number: '7', tilt: steerTilt + spinTilt,
    flame: player.boost > 0 || player.star > 0, shield: player.shield > 0, star: player.star > 0,
  });
  for (const p of particles) { ctx.globalAlpha = 1 - p.t / p.life; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  drawHUD();
}
function drawStartArch(baseSeg, drawn) {
  // gantry over segment 4 when it is in view
  const idx = (4 - baseSeg.index + segments.length) % segments.length;
  if (idx >= DRAW || !drawn[idx]) return;
  const seg = drawn[idx], s = seg.p1.screen.scale * W / 2;
  if (s < 0.05) return;
  const cx = seg.p1.screen.x, cy = seg.p1.screen.y, halfW = seg.p1.screen.w * 1.18, topY = cy - 330 * s;
  ctx.fillStyle = '#22223b';
  ctx.fillRect(cx - halfW - 14 * s, topY, 26 * s, cy - topY);
  ctx.fillRect(cx + halfW - 12 * s, topY, 26 * s, cy - topY);
  ctx.fillStyle = '#e63946'; roundRect(cx - halfW - 20 * s, topY - 64 * s, halfW * 2 + 40 * s, 70 * s, 12 * s); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.font = `900 ${Math.max(9, 40 * s)}px Verdana`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('EMBER MESA KART CUP', cx, topY - 28 * s);
  for (let i = 0; i < 12; i++) { ctx.fillStyle = i % 2 ? '#f8f9fa' : '#212529'; ctx.fillRect(cx - halfW + i * halfW * 2 / 12, topY + 8 * s, halfW * 2 / 12, 16 * s); }
}
function fmtTime(t) {
  if (!t) return '--:--.-';
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}
function panel(x, y, w, h, alpha = 0.55) {
  ctx.fillStyle = `rgba(22,11,46,${alpha})`; roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; roundRect(x, y, w, h, 14); ctx.stroke();
}
function drawHUD() {
  ctx.textBaseline = 'middle';
  // lap + position (top left)
  panel(22, 20, 250, 104);
  ctx.fillStyle = '#ffd166'; ctx.font = '900 30px Verdana'; ctx.textAlign = 'left';
  ctx.fillText('LAP ' + Math.min(3, player.lap) + '/3', 42, 52);
  ctx.fillStyle = '#ffffff'; ctx.font = '700 21px Verdana';
  ctx.fillText('TIME ' + fmtTime(state.raceTime), 42, 88);
  ctx.fillText('BEST ' + fmtTime(player.bestLap), 42, 112 - 0);
  panel(W - 272, 20, 250, 104);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#7bf1a8'; ctx.font = '900 44px Verdana';
  ctx.fillText(state.position + ordinal(state.position), W - 42, 58);
  ctx.fillStyle = '#ffffff'; ctx.font = '700 19px Verdana';
  ctx.fillText('of 8 racers', W - 42, 98);
  // speedometer (bottom right)
  const kmh = Math.round(player.speed / MAX_SPEED * 148);
  panel(W - 252, H - 128, 230, 106);
  ctx.fillStyle = player.boost > 0 ? '#ffb703' : '#ffffff'; ctx.font = '900 52px Verdana'; ctx.textAlign = 'right';
  ctx.fillText(String(kmh), W - 96, H - 82);
  ctx.font = '700 18px Verdana'; ctx.fillStyle = '#ffd166'; ctx.fillText('km/h', W - 42, H - 82);
  ctx.fillStyle = 'rgba(255,255,255,0.25)'; roundRect(W - 232, H - 48, 190, 12, 6); ctx.fill();
  ctx.fillStyle = player.boost > 0 ? '#ffb703' : '#35d0ba';
  roundRect(W - 232, H - 48, 190 * clamp(player.speed / (MAX_SPEED * 1.28), 0, 1), 12, 6); ctx.fill();
  // item slot (bottom left)
  panel(22, H - 128, 250, 106);
  ctx.textAlign = 'left'; ctx.fillStyle = '#8ecae6'; ctx.font = '900 17px Verdana';
  ctx.fillText('ITEM  [SPACE]', 42, H - 104);
  if (player.item) {
    drawItemBox(72, H - 38, 0.52, state.t);
    ctx.fillStyle = '#ffe74c'; ctx.font = '900 22px Verdana';
    ctx.fillText(player.item, 118, H - 66);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = '700 20px Verdana';
    ctx.fillText('grab a ? box', 42, H - 62);
  }
  if (player.shield > 0) { ctx.fillStyle = '#8ecae6'; ctx.font = '900 16px Verdana'; ctx.fillText('SHIELD ' + player.shield.toFixed(0) + 's', 42, H - 34); }
  if (player.star > 0) { ctx.fillStyle = '#ffe74c'; ctx.font = '900 16px Verdana'; ctx.fillText('STAR ' + player.star.toFixed(0) + 's', 150, H - 34); }
  // drift charge
  if (player.driftCharge > 0.05) {
    panel(W / 2 - 130, H - 52, 260, 30, 0.45);
    ctx.fillStyle = player.driftCharge > 1.1 ? '#ff5964' : player.driftCharge > 0.55 ? '#ffb703' : '#8ecae6';
    roundRect(W / 2 - 120, H - 44, 240 * clamp(player.driftCharge / 1.6, 0, 1), 14, 7); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '900 14px Verdana'; ctx.textAlign = 'center';
    ctx.fillText('DRIFT', W / 2, H - 36);
  }
  drawMinimap();
  // banners
  banners.forEach((b, i) => {
    const a = b.t < 0.15 ? b.t / 0.15 : b.t > 1.9 ? (2.4 - b.t) / 0.5 : 1;
    ctx.globalAlpha = clamp(a, 0, 1);
    ctx.font = '900 46px Verdana'; ctx.textAlign = 'center';
    ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(22,11,46,0.85)';
    const y = 168 + i * 56;
    ctx.strokeText(b.text, W / 2, y); ctx.fillStyle = b.color; ctx.fillText(b.text, W / 2, y);
    ctx.globalAlpha = 1;
  });
  if (state.mode === 'grid') drawGrid();
  else if (state.mode === 'count') {
    const n = Math.ceil(state.count);
    ctx.font = '900 150px Verdana'; ctx.textAlign = 'center';
    ctx.lineWidth = 14; ctx.strokeStyle = 'rgba(22,11,46,0.9)';
    ctx.strokeText(String(n), W / 2, H * 0.40); ctx.fillStyle = '#ffd166'; ctx.fillText(String(n), W / 2, H * 0.40);
    // start lights
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < 4 - n ? '#e63946' : 'rgba(255,255,255,0.25)';
      ctx.beginPath(); ctx.arc(W / 2 - 70 + i * 70, H * 0.40 + 105, 26, 0, 7); ctx.fill();
      ctx.strokeStyle = '#22223b'; ctx.lineWidth = 4; ctx.stroke();
    }
  } else if (state.mode === 'done') drawResults();
  if (state.paused) {
    ctx.fillStyle = 'rgba(22,11,46,0.6)'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff'; ctx.font = '900 64px Verdana'; ctx.textAlign = 'center';
    ctx.fillText('PAUSED', W / 2, H / 2);
    ctx.font = '700 24px Verdana'; ctx.fillText('P to resume · R to restart', W / 2, H / 2 + 56);
  }
}
function ordinal(n) { return n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'; }
function drawMinimap() {
  const cx = W / 2, cy = 94, rx = 150, ry = 44;
  panel(cx - 185, 18, 370, 138, 0.42);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 7; ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const a = i / 60 * Math.PI * 2;
    const wob = 1 + 0.16 * Math.sin(a * 3 + 1.2) + 0.08 * Math.cos(a * 5);
    const x = cx + Math.cos(a) * rx * wob, y = cy + Math.sin(a) * ry * wob;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
  const dot = (total, color, r) => {
    const a = (total / trackLength % 1) * Math.PI * 2 - Math.PI / 2;
    const wob = 1 + 0.16 * Math.sin(a * 3 + 1.2) + 0.08 * Math.cos(a * 5);
    ctx.fillStyle = color; ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * ry * wob, r, 0, 7); ctx.fill();
    ctx.strokeStyle = '#160b2e'; ctx.lineWidth = 2; ctx.stroke();
  };
  for (const r of rivals) dot(r.total, r.body, 6);
  dot(player.total, '#ffffff', 8);
  ctx.fillStyle = '#ffd166'; ctx.font = '900 15px Verdana'; ctx.textAlign = 'center';
  ctx.fillText('SUNSET MESA CIRCUIT', cx, 36);
}
function drawGrid() {
  ctx.fillStyle = 'rgba(22,11,46,0.45)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 84px Verdana'; ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(22,11,46,0.95)';
  ctx.strokeText('EMBER MESA', W / 2, 150); ctx.fillStyle = '#ffd166'; ctx.fillText('EMBER MESA', W / 2, 150);
  ctx.strokeText('KART CUP', W / 2, 238); ctx.fillStyle = '#ff7b54'; ctx.fillText('KART CUP', W / 2, 238);
  ctx.font = '700 25px Verdana'; ctx.fillStyle = '#ffffff';
  ctx.fillText('3 laps · 8 racers · drift, boost and outrun the mesa sunset', W / 2, 292);
  // the grid of rivals ahead, named
  RIVALS.forEach((r, i) => {
    const gx = W / 2 + (i % 4 - 1.5) * 240, gy = 420 + Math.floor(i / 4) * 128;
    drawKart(gx, gy, 0.82, r.body, r.helmet, { name: r.name, number: String(i + 1) });
  });
  panel(W / 2 - 430, H - 108, 860, 84, 0.72);
  ctx.fillStyle = '#ffffff'; ctx.font = '700 21px Verdana';
  ctx.fillText('W / ↑ accelerate · A D / ← → steer · SHIFT drift · SPACE use item · mouse steers too', W / 2, H - 78);
  ctx.fillStyle = '#7bf1a8'; ctx.font = '900 26px Verdana';
  ctx.fillText('Press ENTER or click to start', W / 2, H - 44);
}
function drawResults() {
  ctx.fillStyle = 'rgba(22,11,46,0.62)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 76px Verdana'; ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(22,11,46,0.95)';
  const title = state.position === 1 ? 'YOU WIN THE CUP!' : 'FINISHED ' + state.position + ordinal(state.position).toUpperCase();
  ctx.strokeText(title, W / 2, 168); ctx.fillStyle = state.position === 1 ? '#ffe74c' : '#ffffff'; ctx.fillText(title, W / 2, 168);
  if (state.position === 1) drawStar(W / 2, 268, 52, '#ffe74c');
  const rows = [{ name: 'YOU', body: '#e63946', time: player.finishTime, you: true },
    ...rivals.map(r => ({ name: r.name, body: r.body, time: r.finished ? r.finishTime : 0 }))];
  rows.sort((a, b) => (a.time || 1e9) - (b.time || 1e9));
  panel(W / 2 - 300, 320, 600, 300, 0.78);
  rows.forEach((r, i) => {
    const y = 356 + i * 34;
    ctx.fillStyle = r.body; ctx.beginPath(); ctx.arc(W / 2 - 240, y, 11, 0, 7); ctx.fill();
    ctx.fillStyle = r.you ? '#ffe74c' : '#ffffff'; ctx.font = (r.you ? '900' : '700') + ' 24px Verdana'; ctx.textAlign = 'left';
    ctx.fillText((i + 1) + '.  ' + r.name, W / 2 - 212, y);
    ctx.textAlign = 'right'; ctx.fillText(r.time ? fmtTime(r.time) : 'still racing…', W / 2 + 252, y);
  });
  ctx.textAlign = 'center'; ctx.fillStyle = '#7bf1a8'; ctx.font = '900 26px Verdana';
  ctx.fillText('Best lap ' + fmtTime(player.bestLap) + ' · ENTER to race again', W / 2, H - 52);
}

// ---------- shot staging (deterministic stills of real gameplay states) ----------
function stageShot() {
  if (!SHOT) return;
  resetRace();
  if (SHOT === 'grid') { state.mode = 'grid'; return; }
  state.mode = 'race';
  // drive the simulation with a scripted driver so stills show genuine play
  const drive = (seconds, script) => {
    const steps = Math.floor(seconds * 60);
    for (let i = 0; i < steps; i++) {
      keys = script(i / 60);
      update(1 / 60);
      if (state.mode !== 'race') break;
    }
    keys = {};
  };
  // autopilot: steer back toward the racing line so stills show clean racing
  const auto = (driftAt) => (t) => {
    const seg = findSeg(player.z + SEG * 6);
    const target = clamp(-seg.curve * 0.10, -0.5, 0.5);
    const err = target - player.x;
    return {
      ArrowUp: true,
      ArrowRight: err > 0.08, ArrowLeft: err < -0.08,
      ShiftLeft: driftAt && Math.abs(seg.curve) > 2.4 && Math.abs(err) > 0.05,
    };
  };
  if (SHOT === 'race') {
    drive(17, auto(true));
    player.boost = Math.max(player.boost, 1.4);
    if (!player.item) player.item = 'FLAME BOOST';
    banners = []; say('DRIFT BOOST!', '#ffd166'); banners[0].t = 0.5;
  } else if (SHOT === 'item') {
    drive(11, auto(false));
    player.item = 'STAR POWER'; player.star = 5; player.boost = 2;
    banners = []; say('STAR POWER!', '#ffe74c'); banners[0].t = 0.5;
  } else if (SHOT === 'finish') {
    drive(13, auto(false));
    player.lap = 3; player.bestLap = 48.2; player.finishTime = 151.4;
    rivals.forEach((r, i) => { if (i < 1) { r.finished = true; r.finishTime = 148.6; } });
    state.position = 2; state.mode = 'done';
    burst(W / 2, 240, 70, ['#ff5964', '#ffd166', '#35d0ba', '#ffffff'], 5);
  }
  state.t = 12.5;
}

// ---------- main loop ----------
resetRace();
stageShot();
let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!SHOT) update(dt);
  else { // keep banners/particles gently alive for the still, state stays staged
    for (const p of particles) { p.t += dt * 0.3; p.x += p.vx * 18 * dt; p.y += p.vy * 18 * dt; }
  }
  render(SHOT ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
