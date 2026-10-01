/*
 * Opal: the inside of a stone.
 *
 * WebGL2 draws the optics (see shaders.js). GSAP is the clock and the choreographer:
 *   - gsap.ticker     drives the render loop
 *   - gsap.quickTo    gives the pointer its slow, viscous follow; each depth lags differently
 *   - sine loops      of unrelated lengths keep the stone alive when nobody is touching it:
 *                     the colour drifts, and the shafts of light lean and breathe
 *   - one timeline    brings the stone out of the dark, into focus, and lets the light in
 *
 * Every visit draws a new stone (see stones.js).
 */
(() => {
  'use strict';

  const root = document.documentElement;
  const canvas = document.getElementById('stone');
  const params = new URLSearchParams(location.search);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;

  const CFG = {
    dpr: Number(params.get('dpr')) || 1.5,    // render-resolution cap (x CSS pixels); the image is soft
    pixels: Number(params.get('pixels')) || (coarse ? 1.2e6 : 2.0e6),  // and a cap on pixels drawn, so a big screen is not a slow one
    minQuality: 0.5,                          // the adaptive floor
    fps: 60,
    motion: reduced ? 0.3 : 1,                // global scale on everything that moves
    tilt: 0.078,                              // how far the pointer turns the stone at the screen edge (radians)
    parallax: [0.010, 0.024, 0.048, 0.062],   // far, mid, near, front travel, in screen heights
    phoneTilt: 3.4,                           // on a phone, how much livelier the tilt is than a pointer's
    phoneShift: 2.6,                          // and the depth travel
    lookFov: 56,                              // degrees of turning that carry the stone one screen width across
    lag: [3.8, 2.7, 1.8, 1.3],                // seconds each depth takes to settle; deeper is more viscous
    idle: 0.18,                               // ambient drift as a share of full pointer travel
    glow: 0.7,                                // bloom strength
    rays: 1,                                  // light shafts, 0 = none
    iridescence: 1,
    brilliance: 1,
  };

  const S = {
    time: 0,
    reveal: 0,              // exposure
    bloom: 0,               // play-of-colour waking up
    focus: 1,               // 1 = soft focus
    rays: 0,                // the light entering the stone
    energy: 0,              // how lively the pointer has been
    flash: -1.3,            // rolling flash position
    turn: { x: 0, y: 0 },   // pointer, smoothed, for the tilt of the stone
    depth: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],  // pointer, smoothed per depth
    turnP: { x: 0, y: 0 },  // the same two, from a phone: it wants a quicker answer than a pointer
    depthP: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
    pan: { x: 0, y: 0 },    // where the phone is looking: the stone is bigger than the screen
  };

  // ------------------------------------------------------------------ this visit's stone
  const Stones = window.OpalStones;
  const LAST = 'opal:last';

  function lastPalette() {
    try { return Number(localStorage.getItem(LAST)); } catch (e) { return NaN; }
  }

  let stone;

  function setStone(next) {
    stone = next;
    try { localStorage.setItem(LAST, String(stone.palette)); } catch (e) { /* private mode: no memory, still fine */ }
    console.info(`[opal] ${stone.name} (${stone.note}), ${stone.kind}. Bring it back with ?seed=${stone.seed}&palette=${stone.palette}`);
    if (scene) applyStone();
  }

  const forcedSeed = Number(params.get('seed'));
  const forcedPalette = Stones.find(params.get('palette'));

  const gl = window.gsap && canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) return fallback();

  // ------------------------------------------------------------------ GL setup
  let scene, post, lut, target;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }

  function program(fragment) {
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, OpalShaders.vert));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(prog, info.name);
    }
    return { prog, u };
  }

  // Everything about the stone that does not change frame to frame.
  function applyStone() {
    const u = scene.u;
    gl.useProgram(scene.prog);
    gl.uniform1f(u.uSeed, stone.shaderSeed);
    gl.uniform1f(u.uGain, stone.gain);
    gl.uniform4fv(u.uPal, stone.pal);
    gl.uniform4fv(u.uPair, stone.pair);
    gl.uniform4fv(u.uFar, stone.far);
    gl.uniform4fv(u.uStyleA, stone.styleA);
    gl.uniform4fv(u.uStyleB, stone.styleB);
    gl.uniform3fv(u.uRayCol, stone.rayCol);
    gl.uniform3fv(u.uBodyA, stone.body[0]);
    gl.uniform3fv(u.uBodyB, stone.body[1]);
    gl.uniform3fv(u.uBodyC, stone.body[2]);
  }

  function setup() {
    scene = program(OpalShaders.scene);
    post = program(OpalShaders.post);

    const spectrum = OpalSpectrum.build();
    lut = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lut);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, spectrum.width, spectrum.height, 0, gl.RGBA, gl.FLOAT, spectrum.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.useProgram(scene.prog);
    gl.uniform1i(scene.u.uSpec, 1);
    gl.useProgram(post.prog);
    gl.uniform1i(post.u.uTex, 0);

    applyStone();
    target = null;
  }

  // The scene is drawn into a mip-mapped texture so the post pass can read wide, cheap blurs from it.
  function allocTarget(w, h) {
    if (target) {
      gl.deleteTexture(target.tex);
      gl.deleteFramebuffer(target.fbo);
    }
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    target = { tex, fbo, w, h };
  }

  setStone(forcedSeed ? Stones.make(forcedSeed, forcedPalette) : Stones.draw(lastPalette(), forcedPalette));

  try {
    setup();
  } catch (err) {
    console.error('[opal] shader setup failed\n', err);
    return fallback();
  }

  // ------------------------------------------------------------------ size + adaptive quality
  let quality = 1;

  // The pixel budget keeps a big screen from being a slow one, and a small one from being wasted.
  function fit() {
    const cssW = innerWidth;
    const cssH = innerHeight;
    const cap = Math.sqrt(CFG.pixels / Math.max(1, cssW * cssH));
    const scale = Math.min(window.devicePixelRatio || 1, CFG.dpr, cap) * quality;
    const w = Math.max(2, Math.round(cssW * scale));
    const h = Math.max(2, Math.round(cssH * scale));
    if (target && canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    allocTarget(w, h);
  }

  // While the screen is still dark, time a few real frames and start at a resolution this
  // GPU can hold comfortably, so nobody watches the image settle.
  function calibrate() {
    const px = new Uint8Array(4);
    const time = (n) => {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);   // waits for the GPU to finish
      }
      return (performance.now() - t0) / n;
    };
    time(2);                                   // the driver finishes compiling on first use
    const ms = time(4);
    const budget = (1000 / CFG.fps) * 0.75;
    if (ms > budget) {
      quality = Math.max(CFG.minQuality, Math.sqrt(budget / ms));
      fit();
    }
  }

  // Only ever steps down: if the GPU can't hold the frame budget, render fewer pixels.
  let ema = 1000 / CFG.fps;
  let cooldown = 2500;

  function watch(dt) {
    if (dt > 120) return;                      // a hitch (tab switch, resize), not a trend
    ema += (dt - ema) * 0.04;
    if ((cooldown -= dt) > 0) return;
    if (ema > (1000 / CFG.fps) * 1.35 && quality > CFG.minQuality) {
      quality = Math.max(CFG.minQuality, quality * 0.85);
      fit();
      ema = 1000 / CFG.fps;
      cooldown = 2500;
    }
  }

  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(fit, 80);
  });

  // ------------------------------------------------------------------ steering: slow and viscous
  const followX = S.depth.map((d, i) => gsap.quickTo(d, 'x', { duration: CFG.lag[i], ease: 'power3.out' }));
  const followY = S.depth.map((d, i) => gsap.quickTo(d, 'y', { duration: CFG.lag[i], ease: 'power3.out' }));
  const turnX = gsap.quickTo(S.turn, 'x', { duration: 2.2, ease: 'power3.out' });
  const turnY = gsap.quickTo(S.turn, 'y', { duration: 2.2, ease: 'power3.out' });
  const energyTo = gsap.quickTo(S, 'energy', { duration: 1.4, ease: 'power2.out' });
  const calm = gsap.delayedCall(0.18, () => energyTo(0)).pause();

  // a phone in the hand wants a quicker answer than a pointer, and looking around quicker still
  const lagP = [1.4, 1.0, 0.7, 0.5];
  const followXP = S.depthP.map((d, i) => gsap.quickTo(d, 'x', { duration: lagP[i], ease: 'power3.out' }));
  const followYP = S.depthP.map((d, i) => gsap.quickTo(d, 'y', { duration: lagP[i], ease: 'power3.out' }));
  const turnXP = gsap.quickTo(S.turnP, 'x', { duration: 0.9, ease: 'power3.out' });
  const turnYP = gsap.quickTo(S.turnP, 'y', { duration: 0.9, ease: 'power3.out' });
  const panX = gsap.quickTo(S.pan, 'x', { duration: 0.22, ease: 'power2.out' });
  const panY = gsap.quickTo(S.pan, 'y', { duration: 0.22, ease: 'power2.out' });

  // see "the phone itself", below
  const phone = { on: false, rest: null, x: 0, y: 0, t: 0, yaw: 0, prev: 0, base: null, panX: 0, panY: 0 };

  // Everything that steers the stone, a pointer or a phone, comes through here: x and y run
  // -1..1 across the screen, and energy says how lively the movement was.
  function drive(x, y, energy) {
    followX.forEach((f) => f(x));
    followY.forEach((f) => f(y));
    turnX(x);
    turnY(y);
    if (energy != null) {
      energyTo(energy);
      calm.restart(true);
    }
  }

  let last = null;

  function aim(e) {
    if (!e.isPrimary || (phone.on && e.pointerType === 'touch')) return;   // the phone itself is steering
    const x = gsap.utils.clamp(-1, 1, (e.clientX / innerWidth) * 2 - 1);
    const y = gsap.utils.clamp(-1, 1, 1 - (e.clientY / innerHeight) * 2);
    const now = performance.now();
    const speed = last ? Math.hypot(x - last.x, y - last.y) / (Math.max(16, now - last.t) / 1000) : null;
    drive(x, y, speed == null ? null : Math.min(1, speed * 0.5));
    last = { x, y, t: now };
  }

  // When the pointer leaves, the stone drifts back to rest, slowly.
  function rest() {
    last = null;
    followX.forEach((f) => f(0));
    followY.forEach((f) => f(0));
    turnX(0);
    turnY(0);
    energyTo(0);
  }

  // A double tap (or double click) draws another stone: the keyboard-free way to press N.
  let down = null;
  let lastTap = null;

  addEventListener('pointerdown', (e) => {
    aim(e);
    down = { t: performance.now(), x: e.clientX, y: e.clientY };
  }, { passive: true });

  addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch' && !phone.on) rest();
    if (!down || (e.target.closest && e.target.closest('a, button'))) return;
    const now = performance.now();
    const tapped = now - down.t < 260 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 14;
    down = null;
    if (!tapped) { lastTap = null; return; }
    if (lastTap && now - lastTap.t < 360 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      lastTap = null;
      reseed();
    } else {
      lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
  });

  addEventListener('pointermove', aim, { passive: true });
  addEventListener('pointercancel', rest);
  root.addEventListener('mouseleave', rest);
  addEventListener('blur', rest);

  // ------------------------------------------------------------------ the phone itself
  // The stone is bigger than the screen, and the phone is a window onto it. Turn the way you
  // would to scan a room and the stone turns with you, almost one to one: you look around the
  // inside of the opal and see more of it. (A phone cannot tell how far it has slid through the
  // air, only where it is pointing.) Tilting it makes the colours play, much livelier than a
  // pointer does: that part is measured from a "rest" which follows the phone over about half a
  // minute, so hold it still and the colour settles, while the place you are looking stays put.
  const how = document.querySelector('.hint .how');
  const pill = document.querySelector('.motion');
  const say = (text) => { if (how) how.textContent = text; };
  const wrap = (d) => (((d + 180) % 360) + 360) % 360 - 180;
  const wrapRad = (d) => (((d + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  const TILT_DEG = 13;   // degrees of tilt that carry the colour the whole way across

  if (coarse) say('Drag to turn it.');

  function drivePhone(x, y, energy) {
    followXP.forEach((f) => f(x));
    followYP.forEach((f) => f(y));
    turnXP(x);
    turnYP(y);
    energyTo(energy);
    calm.restart(true);
  }

  // Where the back of the phone is pointing, as a compass bearing and an elevation, from the
  // three angles the sensors report (Z-X'-Y'' order, as the W3C defines them). `level` says how
  // near the horizon it looks: a bearing means nothing when it points straight up or down.
  function lookDir(alpha, beta, gamma) {
    const r = Math.PI / 180;
    const a = alpha * r;
    const b = beta * r;
    const g = gamma * r;
    const x = -Math.sin(g) * Math.cos(a) - Math.cos(g) * Math.sin(b) * Math.sin(a);
    const y = -Math.sin(g) * Math.sin(a) + Math.cos(g) * Math.sin(b) * Math.cos(a);
    const z = -Math.cos(g) * Math.cos(b);
    return { bearing: Math.atan2(x, y), elevation: Math.asin(Math.max(-1, Math.min(1, z))), level: Math.hypot(x, y) };
  }

  function onTilt(e) {
    if (e.beta == null || e.gamma == null) return;        // a desktop sends one empty event
    const now = performance.now();

    if (!phone.on) {
      phone.on = true;
      rest();                                             // the phone steers now, not the pointer
      say('Turn to look around.');
      if (pill) gsap.to(pill, { autoAlpha: 0, duration: 0.8 });
    }

    // ---- tilt: how the phone leans away from where it has rested ----
    const home = phone.rest || (phone.rest = { b: e.beta, g: e.gamma, t: now });
    const dt = Math.min(0.25, (now - home.t) / 1000);
    home.t = now;

    const db = e.beta - home.b;
    const dg = e.gamma - home.g;
    const follow = 1 - Math.exp(-dt / 24);
    home.b += db * follow;
    home.g += dg * follow;

    // the phone's axes belong to its body, the screen's to the way it is held
    const held = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    let sx = dg;
    let sy = db;
    if (held === 90) { sx = db; sy = -dg; }
    else if (Math.abs(held) === 180) { sx = -dg; sy = -db; }
    else if (held === 270 || held === -90) { sx = -db; sy = dg; }

    const x = gsap.utils.clamp(-1, 1, sx / TILT_DEG);
    const y = gsap.utils.clamp(-1, 1, sy / TILT_DEG);

    // ---- look: where the phone is pointing, which never settles back ----
    const dir = lookDir(e.alpha || 0, e.beta, e.gamma);
    if (!phone.base) {
      phone.base = { yaw: phone.yaw, pitch: dir.elevation, x: phone.panX, y: phone.panY };
      phone.prev = dir.bearing;
    }
    if (e.alpha != null && dir.level > 0.3) {
      phone.yaw += wrapRad(dir.bearing - phone.prev);     // keep counting through a full turn
      phone.prev = dir.bearing;
    }
    const K = (180 / Math.PI) / CFG.lookFov;              // screen widths per radian of turning
    const lookX = phone.base.x + (phone.yaw - phone.base.yaw) * K;
    const lookY = phone.base.y + (dir.elevation - phone.base.pitch) * K;
    panX(lookX);
    panY(lookY);

    // how lively: the colour's tilt, or how fast the view is sweeping
    const dts = Math.max(0.016, (now - phone.t) / 1000);
    const tiltSpeed = Math.hypot(x - phone.x, y - phone.y) / dts;
    const lookSpeed = Math.hypot(lookX - phone.panX, lookY - phone.panY) / dts;
    phone.t = now;
    phone.x = x;
    phone.y = y;
    phone.panX = lookX;
    phone.panY = lookY;
    drivePhone(x, y, Math.min(1, Math.max(tiltSpeed * 0.5, lookSpeed * 0.6)));
  }

  if (window.DeviceOrientationEvent) addEventListener('deviceorientation', onTilt, { passive: true });
  document.addEventListener('visibilitychange', () => { phone.rest = null; phone.base = null; });   // pick up the phone again: new rest, same place

  // iPhones keep motion behind a question, which can only be asked after a tap
  if (pill && coarse && window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
    gsap.delayedCall(9, () => { if (!phone.on) gsap.to(pill, { autoAlpha: 1, duration: 1.6 }); });
    pill.addEventListener('click', () => {
      pill.disabled = true;
      DeviceOrientationEvent.requestPermission()
        .catch(() => 'denied')
        .then((state) => {
          if (state !== 'granted') say('Drag to turn it.');
          gsap.to(pill, { autoAlpha: 0, duration: 0.8 });
        });
    });
  }

  // ------------------------------------------------------------------ ambient life
  // Unrelated periods (they phase against each other like Steve Reich tape loops),
  // so the drift never lines up and never visibly repeats.
  const idle = { x: 0, y: 0, hue: 0, breath: 0, rayA: 0, rayB: 0 };

  function sway(prop, seconds) {
    return gsap
      .fromTo(idle, { [prop]: -1 }, { [prop]: 1, duration: seconds, ease: 'sine.inOut', repeat: -1, yoyo: true })
      .totalTime(Math.random() * seconds * 2);
  }
  sway('x', 23);
  sway('y', 31);
  sway('hue', 67);
  sway('breath', 19);
  sway('rayA', 37);     // the shafts lean
  sway('rayB', 29);     // and breathe

  gsap
    .fromTo(S, { flash: -1.3 }, { flash: 1.3, duration: 150, ease: 'sine.inOut', repeat: -1, yoyo: true, repeatDelay: 3 })
    .totalTime(Math.random() * 300);

  // ------------------------------------------------------------------ entrance
  gsap
    .timeline()
    .to(S, { reveal: 1, duration: 4.5, ease: 'sine.inOut' }, 0.2)
    .to(S, { focus: 0, duration: 6, ease: 'power3.out' }, 0)
    .to(S, { bloom: 1, duration: 8.5, ease: 'power2.inOut' }, 0.6)
    .to(S, { rays: 1, duration: 9, ease: 'sine.inOut' }, 3)
    .fromTo('.mark', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 3, ease: 'power2.out' }, 5)
    .fromTo('.about, .credit', { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 3, ease: 'power2.out', stagger: 0.5 }, 6);

  // Press N (or double tap) for another stone: fade to dark, draw a new one, fade back in.
  let shuffle;
  function reseed(seed, palette) {
    shuffle?.kill();
    shuffle = gsap
      .timeline()
      .to(S, { reveal: 0, bloom: 0, rays: 0, duration: 1.6, ease: 'sine.in' })
      .call(() => setStone(seed ? Stones.make(seed, palette) : Stones.draw(stone.palette, palette)))
      .to(S, { reveal: 1, duration: 4, ease: 'sine.inOut' })
      .to(S, { bloom: 1, duration: 6, ease: 'power2.inOut' }, '<0.5')
      .to(S, { rays: 1, duration: 8, ease: 'sine.inOut' }, '<1.5');
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'n' || e.key === 'N') reseed();
  });

  // ------------------------------------------------------------------ frame
  const shifts = new Float32Array(8);
  let lost = false;

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { setup(); fit(); lost = false; });

  function draw() {
    const { w, h } = target;
    const m = CFG.motion;

    const tg = CFG.phoneTilt;
    const sg = CFG.phoneShift;
    const tx = S.turn.x + S.turnP.x * tg;
    const ty = S.turn.y + S.turnP.y * tg;

    for (let i = 0; i < 4; i++) {
      shifts[i * 2] = (S.depth[i].x + S.depthP[i].x * sg + idle.x * CFG.idle) * CFG.parallax[i] * m;
      shifts[i * 2 + 1] = (S.depth[i].y + S.depthP[i].y * sg + idle.y * CFG.idle) * CFG.parallax[i] * m;
    }

    // a narrow screen sees fewer shafts across it, so pack more into the angle
    const narrow = gsap.utils.clamp(0, 1, (1 - w / h) / 0.55);
    const ray = stone.ray;

    let u = scene.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(scene.prog);
    gl.uniform2f(u.uRes, w, h);
    gl.uniform1f(u.uTime, S.time);
    gl.uniform2f(u.uTilt, (tx + idle.x * CFG.idle) * CFG.tilt * m, (ty + idle.y * CFG.idle) * CFG.tilt * m);
    gl.uniform2fv(u.uShift, shifts);
    gl.uniform2f(u.uLight, (idle.y * 0.05 + tx * 0.06) * m, (idle.x * 0.04 + ty * 0.05) * m);
    gl.uniform2f(u.uPan, S.pan.x, S.pan.y);
    gl.uniform1f(u.uHue, idle.hue * 6 * m);
    gl.uniform1f(u.uEnergy, S.energy * m);
    gl.uniform1f(u.uReveal, S.reveal);
    gl.uniform1f(u.uBloom, S.bloom);
    gl.uniform1f(u.uFocus, S.focus);
    gl.uniform1f(u.uFlash, S.flash);
    gl.uniform1f(u.uRays, S.rays * CFG.rays);
    gl.uniform2f(u.uSway, idle.rayA * m, idle.rayB);
    gl.uniform1f(u.uIri, CFG.iridescence);
    gl.uniform1f(u.uBril, CFG.brilliance);
    gl.uniform4f(u.uRay, ray[0], ray[1], ray[2] * (1 + 0.8 * narrow), ray[3]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    u = post.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.viewport(0, 0, w, h);
    gl.useProgram(post.prog);
    gl.uniform2f(u.uRes, w, h);
    gl.uniform1f(u.uTime, S.time);
    gl.uniform1f(u.uBreath, idle.breath * m);
    gl.uniform1f(u.uGlow, CFG.glow * (0.7 + 0.3 * CFG.brilliance));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  fit();
  calibrate();
  gsap.ticker.fps(CFG.fps);
  gsap.ticker.add((time, dt) => {
    if (lost) return;
    S.time += (Math.min(dt, 100) / 1000) * CFG.motion;
    watch(dt);
    draw();
  });

  // a handle for tweaking in the console, e.g. opal.config.tilt = 0.2, or opal.set(123456, 'Welo')
  window.opal = {
    state: S,
    config: CFG,
    stone: () => stone,
    reseed,
    set: (seed, palette) => setStone(Stones.make(seed, Stones.find(palette))),
    frame: () => { if (!lost) draw(); },   // draw one frame now, without waiting for the next tick
    phone,
    idle,
  };

  // ------------------------------------------------------------------ no WebGL2: a quiet gradient stand-in
  function fallback() {
    root.classList.add('no-webgl');
    if (!window.gsap) return;
    const field = document.querySelector('.fallback');
    gsap.utils.toArray('.fallback i').forEach((blob) => {
      gsap.to(blob, {
        x: () => gsap.utils.random(-0.14, 0.14) * innerWidth,
        y: () => gsap.utils.random(-0.12, 0.12) * innerHeight,
        scale: () => gsap.utils.random(0.85, 1.25),
        duration: () => gsap.utils.random(14, 26),
        ease: 'sine.inOut',
        repeat: -1,
        repeatRefresh: true,
      });
    });
    const x = gsap.quickTo(field, 'x', { duration: 2.6, ease: 'power3.out' });
    const y = gsap.quickTo(field, 'y', { duration: 2.6, ease: 'power3.out' });
    addEventListener('pointermove', (e) => {
      x(-(e.clientX / innerWidth - 0.5) * 24);
      y(-(e.clientY / innerHeight - 0.5) * 24);
    }, { passive: true });
  }
})();
