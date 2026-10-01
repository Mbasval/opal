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
    dpr: Number(params.get('dpr')) || (coarse ? 2 : 1.5),  // render-resolution cap (x CSS pixels); a phone is held close, so it gets more
    pixels: Number(params.get('pixels')) || (coarse ? 1.2e6 : 2.0e6),  // and a cap on pixels drawn, so a big screen is not a slow one
    minQuality: 0.5,                          // the adaptive floor
    fps: 60,
    motion: reduced ? 0.3 : 1,                // global scale on everything that moves
    tilt: 0.066,                              // how far the pointer turns the stone at the screen edge (radians)
    parallax: [0.008, 0.019, 0.038, 0.050],   // far, mid, near, front travel, in screen heights
    phoneTilt: 2.6,                           // on a phone, how much livelier the tilt is than a pointer's
    phoneShift: 1.5,                          // and the depth travel
    lookFov: 56,                              // degrees of turning that carry the stone one screen width across
    stride: Number(params.get('stride')) || 0.16,  // how far one real step carries you through the stone, in screen heights
    lag: [5.0, 3.6, 2.4, 1.8],                // seconds each depth takes to settle; deeper is more viscous
    idle: 0.12,                               // ambient drift as a share of full pointer travel
    glow: 0.6,                                // bloom strength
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
    walk: 0,                // how far you have walked into it, in screen heights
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
  const turnX = gsap.quickTo(S.turn, 'x', { duration: 3.0, ease: 'power3.out' });
  const turnY = gsap.quickTo(S.turn, 'y', { duration: 3.0, ease: 'power3.out' });
  const energyTo = gsap.quickTo(S, 'energy', { duration: 1.4, ease: 'power2.out' });
  const calm = gsap.delayedCall(0.18, () => energyTo(0)).pause();

  // a phone in the hand wants a quicker answer than a pointer, but never a nervous one
  const lagP = [2.8, 2.2, 1.7, 1.3];
  const followXP = S.depthP.map((d, i) => gsap.quickTo(d, 'x', { duration: lagP[i], ease: 'power3.out' }));
  const followYP = S.depthP.map((d, i) => gsap.quickTo(d, 'y', { duration: lagP[i], ease: 'power3.out' }));
  const turnXP = gsap.quickTo(S.turnP, 'x', { duration: 1.8, ease: 'power3.out' });
  const turnYP = gsap.quickTo(S.turnP, 'y', { duration: 1.8, ease: 'power3.out' });
  const panX = gsap.quickTo(S.pan, 'x', { duration: 0.55, ease: 'power2.out' });
  const panY = gsap.quickTo(S.pan, 'y', { duration: 0.55, ease: 'power2.out' });
  const walkTo = gsap.quickTo(S, 'walk', { duration: 1.6, ease: 'sine.out' });

  // see "the phone itself", below
  const phone = { on: false, rest: null, x: 0, y: 0, t: 0, yaw: 0, d: null, base: null, panX: 0, panY: 0, hx: 0, hy: 0, yawH: 0, pitchH: 0 };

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

  // A tap, or a click, draws another stone. A press that lingers or wanders is a drag, not a tap.
  let down = null;
  let lockUntil = 0;

  addEventListener('pointerdown', (e) => {
    aim(e);
    if (e.isPrimary) down = { t: performance.now(), x: e.clientX, y: e.clientY };
  }, { passive: true });

  addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch' && !phone.on) rest();
    if (!e.isPrimary || !down || (e.target.closest && e.target.closest('a, button'))) return;
    const now = performance.now();
    const tapped = now - down.t < 260 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 14;
    down = null;
    if (tapped && now > lockUntil) {
      lockUntil = now + 1800;                              // let one change finish before the next
      reseed();
    }
  });

  addEventListener('pointermove', aim, { passive: true });
  addEventListener('pointercancel', rest);
  root.addEventListener('mouseleave', rest);
  addEventListener('blur', rest);

  // ------------------------------------------------------------------ the phone itself
  // The stone is bigger than the screen, and the phone is a window onto it. Turn the way you
  // would to scan a room and the stone turns with you, almost one to one: you look around the
  // inside of the opal and see more of it. Tilting makes the colours play. A hand is never
  // perfectly still, so the little movements are ignored and only deliberate ones followed,
  // and everything answers slowly: it should feel like drifting, never like fidgeting.
  // Tilt is measured from a "rest" which follows the phone over about half a minute, so hold
  // still and the colour settles, while the place you are looking stays put.
  // Walking is a pedometer: every real step you take carries you a stride further in.
  const how = document.querySelector('.hint .how');
  const tapHint = document.querySelector('.hint .tap');
  const pill = document.querySelector('.motion');
  const say = (text) => { if (how) how.textContent = text; };
  const RAD = Math.PI / 180;
  const TILT_DEG = 15;                    // degrees of tilt that carry the colour the whole way across
  const TILT_BAND = 0.1;                  // and the tilt that is ignored, about a degree and a half
  const LOOK_BAND = 2 * RAD;              // two degrees of turning are ignored too
  const hold = (held, input, band) => (input > held + band ? input - band : input < held - band ? input + band : held);
  const count = { orient: 0, motion: 0 };

  if (tapHint) tapHint.textContent = coarse ? 'tap for another.' : 'click for another.';
  if (coarse) say('Drag to turn it.');

  function drivePhone(x, y, energy) {
    followXP.forEach((f) => f(x));
    followYP.forEach((f) => f(y));
    turnXP(x);
    turnYP(y);
    energyTo(energy);
    calm.restart(true);
  }

  // The phone's orientation as a rotation matrix (device to world, row by row), from the three
  // angles the sensors report, in the W3C's Z-X'-Y'' order. Everything below works with the
  // matrix and never with the angles themselves: held sideways, or straight up, the angles are
  // ambiguous and leap about (gimbal lock), while the matrix is always well behaved.
  function rotation(alpha, beta, gamma) {
    const a = alpha * RAD;
    const b = beta * RAD;
    const g = gamma * RAD;
    const cA = Math.cos(a), sA = Math.sin(a);
    const cB = Math.cos(b), sB = Math.sin(b);
    const cG = Math.cos(g), sG = Math.sin(g);
    return [
      cA * cG - sA * sB * sG, -sA * cB, cA * sG + sA * sB * cG,
      sA * cG + cA * sB * sG, cA * cB, sA * sG - cA * sB * cG,
      -cB * sG, sB, cB * cG,
    ];
  }

  function onTilt(e) {
    if (e.beta == null || e.gamma == null) return;        // a desktop sends one empty event
    count.orient++;
    const now = performance.now();

    if (!phone.on) {
      phone.on = true;
      rest();                                             // the phone steers now, not the pointer
      say('Turn to look around, walk to explore.');
      if (pill) gsap.to(pill, { autoAlpha: 0, duration: 0.8 });
    }

    const R = rotation(e.alpha || 0, e.beta, e.gamma);

    // ---- tilt: how the screen leans away from where it has rested, along the screen's own axes ----
    const n = [R[2], R[5], R[8]];                         // which way the screen faces, in the world
    const home = phone.rest || (phone.rest = { n: n.slice(), t: now });
    const dt = Math.min(0.25, (now - home.t) / 1000);
    home.t = now;
    const follow = 1 - Math.exp(-dt / 24);
    for (let i = 0; i < 3; i++) home.n[i] += (n[i] - home.n[i]) * follow;
    const len = Math.hypot(home.n[0], home.n[1], home.n[2]) || 1;
    for (let i = 0; i < 3; i++) home.n[i] /= len;

    // the screen's right and up, in the world: the phone's own axes, turned as the screen is
    const turned = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * RAD;
    const c = Math.cos(turned);
    const s = Math.sin(turned);
    const right = [c * R[0] - s * R[1], c * R[3] - s * R[4], c * R[6] - s * R[7]];
    const up = [s * R[0] + c * R[1], s * R[3] + c * R[4], s * R[6] + c * R[7]];
    const dn = [n[0] - home.n[0], n[1] - home.n[1], n[2] - home.n[2]];
    const sx = (dn[0] * right[0] + dn[1] * right[1] + dn[2] * right[2]) / RAD;
    const sy = -(dn[0] * up[0] + dn[1] * up[1] + dn[2] * up[2]) / RAD;

    phone.hx = hold(phone.hx, sx / TILT_DEG, TILT_BAND);
    phone.hy = hold(phone.hy, sy / TILT_DEG, TILT_BAND);
    const x = gsap.utils.clamp(-1, 1, phone.hx);
    const y = gsap.utils.clamp(-1, 1, phone.hy);

    // ---- look: where the back of the phone points, which way round and how high ----
    // Only that direction counts, so turning the phone in its own plane (upright to sideways, or
    // back) moves nothing, and held sideways it looks around exactly as it does upright. The way
    // round is counted a reading at a time, so it runs on through full turns, and no single
    // reading may throw the view. Pointing at the floor or the ceiling there is no "way round" to
    // speak of, so the nearer to either, the less of the turning is taken.
    const look = [-R[2], -R[5], -R[8]];
    const elevation = Math.asin(Math.max(-1, Math.min(1, look[2])));
    if (phone.d) {
      const was = phone.d;
      const turnedBy = Math.atan2(was[0] * look[1] - was[1] * look[0], was[0] * look[0] + was[1] * look[1]);
      const level = (v) => gsap.utils.clamp(0, 1, (Math.sqrt(Math.max(0, 1 - v[2] * v[2])) - 0.05) / 0.45);
      phone.yaw -= gsap.utils.clamp(-0.35, 0.35, turnedBy) * Math.min(level(was), level(look));   // a bearing runs clockwise
    }
    phone.d = look;
    if (!phone.base) {
      phone.yawH = phone.yaw;
      phone.pitchH = elevation;
      phone.base = { yaw: phone.yawH, pitch: phone.pitchH, x: phone.panX, y: phone.panY };
    }
    phone.yawH = hold(phone.yawH, phone.yaw, LOOK_BAND);
    phone.pitchH = hold(phone.pitchH, elevation, LOOK_BAND);
    const K = (180 / Math.PI) / CFG.lookFov;              // screen widths per radian of turning
    const lookX = phone.base.x + (phone.yawH - phone.base.yaw) * K;
    const lookY = phone.base.y + (phone.pitchH - phone.base.pitch) * K;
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

  // ---- walking ----
  // Bouncing is what walking does to a phone, and turning the phone changes none of it: the
  // strength of the pull on the accelerometer stays the same however it is held. The bounce is
  // measured as a fraction of gravity (so it does not matter what units the phone speaks), with
  // tremor smoothed out and the slow sway of an arm taken away. A step is a clean rise of it past
  // a bar that follows how hard you have lately been bouncing, so a phone held carefully in the
  // hand counts as well as one swinging in a pocket, and the weaker foot as well as the stronger.
  // Walking is steady, so it takes several steps with much the same gap between them to count
  // (a shake is not a rhythm), and from then on each step carries you a stride further. The
  // glide that follows is slow.
  const steps = { g: null, hi: 0, lo: 0, peak: 0, t: 0, above: false, last: 0, gaps: [], walking: false, goal: 0, n: 0, bar: 0 };
  const middle = (list) => list.slice().sort((a, b) => a - b)[list.length >> 1];

  function onStep(now) {
    const gap = now - steps.last;
    const typical = steps.gaps.length ? middle(steps.gaps) : 0;
    if (gap < (steps.walking ? Math.max(280, 0.6 * typical) : 300)) return;   // too soon to be another step
    steps.last = now;
    if (gap > 2000) {                                     // too long: a pause, so start counting again
      steps.gaps.length = 0;
      steps.walking = false;
      return;
    }
    steps.gaps.push(gap);
    if (steps.gaps.length > 5) steps.gaps.shift();
    if (steps.gaps.length < 4) return;
    // a rhythm: most of the recent gaps are close to the typical one (a missed or doubled step is forgiven)
    const usual = middle(steps.gaps);
    const even = steps.gaps.filter((g) => Math.abs(g - usual) <= 0.3 * usual).length;
    if (even < steps.gaps.length - 1) {
      steps.walking = false;
      return;
    }
    const credit = steps.walking ? 1 : 4;                 // the first time, credit the steps already taken
    steps.walking = true;
    steps.n += credit;
    steps.goal += credit * CFG.stride;
    walkTo(steps.goal);
  }

  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    count.motion++;
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0.004, (now - steps.t) / 1000));
    steps.t = now;

    const pull = Math.hypot(a.x, a.y, a.z);
    if (!(pull > 0.2)) return;                            // a sensor with nothing to say
    if (steps.g == null) steps.g = pull;
    steps.g += (pull - steps.g) * (1 - Math.exp(-dt / 2));                  // gravity, and how it is held
    const bounce = (pull - steps.g) / steps.g;
    steps.hi += (bounce - steps.hi) * (1 - Math.exp(-dt / 0.045));          // tremor smoothed out
    steps.lo += (bounce - steps.lo) * (1 - Math.exp(-dt / 0.6));            // and the sway of an arm taken away
    const d = steps.hi - steps.lo;
    steps.peak = Math.max(Math.abs(d), steps.peak * Math.exp(-dt / 2));     // how hard it has lately bounced
    steps.bar = Math.max(0.015, 0.25 * steps.peak);

    if (!steps.above && d > steps.bar) { steps.above = true; onStep(now); }
    else if (steps.above && d < 0.5 * steps.bar) steps.above = false;
    if (steps.walking && now - steps.last > 2000) {      // the steps have stopped coming
      steps.walking = false;
      steps.gaps.length = 0;
    }
  }

  if (window.DeviceOrientationEvent) addEventListener('deviceorientation', onTilt, { passive: true });
  if (window.DeviceMotionEvent) addEventListener('devicemotion', onMotion, { passive: true });
  document.addEventListener('visibilitychange', () => {   // pick up the phone again: new rest, same place
    phone.rest = null;
    phone.base = null;
    phone.d = null;
    steps.gaps.length = 0;
    steps.walking = false;
  });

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
          // one answer covers both, but ask for the step counter's too, in case it wants its own
          if (state === 'granted' && window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function') {
            DeviceMotionEvent.requestPermission().catch(() => {});
          }
        });
    });
  }

  // Add ?debug to the address to see what the phone's sensors are saying: how many readings a
  // second arrive, how hard you are bouncing, how many steps have counted.
  if (params.has('debug')) {
    const box = document.createElement('pre');
    box.style.cssText = 'position:fixed;z-index:9;left:8px;top:max(8px,env(safe-area-inset-top));margin:0;padding:6px 8px;' +
      'font:11px/1.35 ui-monospace,Menlo,monospace;color:#cfe8ff;background:rgba(0,0,0,.6);border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(box);
    let seen = { orient: 0, motion: 0, t: Date.now() };
    setInterval(() => {
      const now = Date.now();
      const secs = Math.max(0.001, (now - seen.t) / 1000);
      const o = Math.round((count.orient - seen.orient) / secs);
      const m = Math.round((count.motion - seen.motion) / secs);
      seen = { orient: count.orient, motion: count.motion, t: now };
      box.textContent =
        'orientation ' + o + '/s' + (count.orient ? '' : ' (none yet)') + '   motion ' + m + '/s' + (count.motion ? '' : ' (none yet)') + '\n' +
        'bounce ' + steps.peak.toFixed(3) + 'g   bar ' + steps.bar.toFixed(3) + 'g\n' +
        'steps ' + steps.n + (steps.walking ? '  walking' : '') + '   walked ' + S.walk.toFixed(2) + '\n' +
        'look ' + S.pan.x.toFixed(2) + ', ' + S.pan.y.toFixed(2) + '   tilt ' + S.turnP.x.toFixed(2) + ', ' + S.turnP.y.toFixed(2) + '\n' +
        'secure ' + window.isSecureContext + '   screen ' + (((screen.orientation && screen.orientation.angle) || window.orientation || 0)) + '°';
    }, 400);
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

  // Press N, or tap or click, for another stone: fade to dark, draw a new one, fade back in.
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
  const WALK_DEPTH = [-0.35, -0.12, 0.2, 0.5];   // walking carries the near layers further than the far ones: depth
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
      shifts[i * 2 + 1] = (S.depth[i].y + S.depthP[i].y * sg + idle.y * CFG.idle) * CFG.parallax[i] * m + S.walk * WALK_DEPTH[i];
    }

    // a narrow screen sees a smaller slice of the fan, so give it a little more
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
    gl.uniform2f(u.uPan, S.pan.x, S.pan.y + S.walk);
    gl.uniform1f(u.uHue, idle.hue * 4 * m);
    gl.uniform1f(u.uEnergy, S.energy * m);
    gl.uniform1f(u.uReveal, S.reveal);
    gl.uniform1f(u.uBloom, S.bloom);
    gl.uniform1f(u.uFocus, S.focus);
    gl.uniform1f(u.uFlash, S.flash);
    gl.uniform1f(u.uRays, S.rays * CFG.rays);
    gl.uniform2f(u.uSway, idle.rayA * m, idle.rayB);
    gl.uniform1f(u.uIri, CFG.iridescence);
    gl.uniform1f(u.uBril, CFG.brilliance);
    gl.uniform4f(u.uRay, ray[0], ray[1], ray[2] * (1 + 0.35 * narrow), ray[3]);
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
    steps,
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
