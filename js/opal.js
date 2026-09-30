/*
 * Opal: the inside of a stone.
 *
 * WebGL2 draws the optics (see shaders.js). GSAP is the clock and the choreographer:
 *   - gsap.ticker     drives the render loop
 *   - gsap.quickTo    gives the pointer its slow, viscous follow; each depth lags differently
 *   - sine loops      of unrelated lengths keep the stone alive when nobody is touching it
 *   - one timeline    brings the stone out of the dark and into focus
 */
(() => {
  'use strict';

  const root = document.documentElement;
  const canvas = document.getElementById('stone');
  const params = new URLSearchParams(location.search);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const CFG = {
    seed: Number(params.get('seed')) || 7.31,
    dpr: Number(params.get('dpr')) || 1.25,  // render-resolution cap; the image is soft, so this is plenty
    minQuality: 0.5,                         // the adaptive floor
    fps: 60,
    motion: reduced ? 0.3 : 1,               // global scale on everything that moves
    tilt: 0.085,                             // how far the pointer turns the stone at the screen edge (radians)
    parallax: [0.010, 0.026, 0.056],         // far, mid, near travel, in screen heights
    lag: [3.8, 2.7, 1.8],                    // seconds each depth takes to settle; deeper is more viscous
    idle: 0.18,                              // ambient drift as a share of full pointer travel
    glow: 0.55,                              // bloom strength
  };

  const S = {
    time: 0,
    seed: CFG.seed,
    reveal: 0,              // exposure
    bloom: 0,               // play-of-colour waking up
    focus: 1,               // 1 = soft focus
    energy: 0,              // how lively the pointer has been
    flash: -1.3,            // rolling flash position
    turn: { x: 0, y: 0 },   // pointer, smoothed, for the tilt of the stone
    depth: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],  // pointer, smoothed per depth
  };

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

  try {
    setup();
  } catch (err) {
    console.error('[opal] shader setup failed\n', err);
    return fallback();
  }

  // ------------------------------------------------------------------ size + adaptive quality
  let quality = 1;

  function fit() {
    const scale = Math.min(window.devicePixelRatio || 1, CFG.dpr) * quality;
    const w = Math.max(2, Math.round(innerWidth * scale));
    const h = Math.max(2, Math.round(innerHeight * scale));
    if (target && canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    allocTarget(w, h);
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

  // ------------------------------------------------------------------ pointer: slow and viscous
  const followX = S.depth.map((d, i) => gsap.quickTo(d, 'x', { duration: CFG.lag[i], ease: 'power3.out' }));
  const followY = S.depth.map((d, i) => gsap.quickTo(d, 'y', { duration: CFG.lag[i], ease: 'power3.out' }));
  const turnX = gsap.quickTo(S.turn, 'x', { duration: 2.2, ease: 'power3.out' });
  const turnY = gsap.quickTo(S.turn, 'y', { duration: 2.2, ease: 'power3.out' });
  const energyTo = gsap.quickTo(S, 'energy', { duration: 1.4, ease: 'power2.out' });
  const calm = gsap.delayedCall(0.18, () => energyTo(0)).pause();

  let last = null;

  function aim(e) {
    if (!e.isPrimary) return;
    const x = gsap.utils.clamp(-1, 1, (e.clientX / innerWidth) * 2 - 1);
    const y = gsap.utils.clamp(-1, 1, 1 - (e.clientY / innerHeight) * 2);
    followX.forEach((f) => f(x));
    followY.forEach((f) => f(y));
    turnX(x);
    turnY(y);

    const now = performance.now();
    if (last) {
      const speed = Math.hypot(x - last.x, y - last.y) / (Math.max(16, now - last.t) / 1000);
      energyTo(Math.min(1, speed * 0.5));
      calm.restart(true);
    }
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

  addEventListener('pointermove', aim, { passive: true });
  addEventListener('pointerdown', aim, { passive: true });
  addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') rest(); });
  addEventListener('pointercancel', rest);
  root.addEventListener('mouseleave', rest);
  addEventListener('blur', rest);

  // ------------------------------------------------------------------ ambient life
  // Unrelated periods (they phase against each other like Steve Reich tape loops),
  // so the drift never lines up and never visibly repeats.
  const idle = { x: 0, y: 0, hue: 0, breath: 0 };

  function sway(prop, seconds) {
    return gsap
      .fromTo(idle, { [prop]: -1 }, { [prop]: 1, duration: seconds, ease: 'sine.inOut', repeat: -1, yoyo: true })
      .totalTime(Math.random() * seconds * 2);
  }
  sway('x', 23);
  sway('y', 31);
  sway('hue', 67);
  sway('breath', 19);

  gsap
    .fromTo(S, { flash: -1.3 }, { flash: 1.3, duration: 150, ease: 'sine.inOut', repeat: -1, yoyo: true, repeatDelay: 3 })
    .totalTime(Math.random() * 300);

  // ------------------------------------------------------------------ entrance
  gsap
    .timeline()
    .to(S, { reveal: 1, duration: 4.5, ease: 'sine.inOut' }, 0.2)
    .to(S, { focus: 0, duration: 6, ease: 'power3.out' }, 0)
    .to(S, { bloom: 1, duration: 8.5, ease: 'power2.inOut' }, 0.6)
    .fromTo('.mark', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 3, ease: 'power2.out' }, 5);

  // Press N for another stone: fade to dark, re-seed, fade back in.
  let shuffle;
  function reseed(seed = 1 + Math.random() * 90) {
    shuffle?.kill();
    shuffle = gsap
      .timeline()
      .to(S, { reveal: 0, bloom: 0, duration: 1.6, ease: 'sine.in' })
      .call(() => { S.seed = seed; })
      .to(S, { reveal: 1, duration: 4, ease: 'sine.inOut' })
      .to(S, { bloom: 1, duration: 6, ease: 'power2.inOut' }, '<0.5');
  }
  addEventListener('keydown', (e) => {
    if (e.key === 'n' || e.key === 'N') reseed();
  });

  // ------------------------------------------------------------------ frame
  const shifts = new Float32Array(6);
  let lost = false;

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { setup(); fit(); lost = false; });

  function draw() {
    const { w, h } = target;
    const m = CFG.motion;

    for (let i = 0; i < 3; i++) {
      shifts[i * 2] = (S.depth[i].x + idle.x * CFG.idle) * CFG.parallax[i] * m;
      shifts[i * 2 + 1] = (S.depth[i].y + idle.y * CFG.idle) * CFG.parallax[i] * m;
    }

    let u = scene.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(scene.prog);
    gl.uniform2f(u.uRes, w, h);
    gl.uniform1f(u.uTime, S.time);
    gl.uniform1f(u.uSeed, S.seed);
    gl.uniform2f(u.uTilt, (S.turn.x + idle.x * CFG.idle) * CFG.tilt * m, (S.turn.y + idle.y * CFG.idle) * CFG.tilt * m);
    gl.uniform2fv(u.uShift, shifts);
    gl.uniform2f(u.uLight, (idle.y * 0.05 + S.turn.x * 0.06) * m, (idle.x * 0.04 + S.turn.y * 0.05) * m);
    gl.uniform1f(u.uHue, idle.hue * 6 * m);
    gl.uniform1f(u.uEnergy, S.energy * m);
    gl.uniform1f(u.uReveal, S.reveal);
    gl.uniform1f(u.uBloom, S.bloom);
    gl.uniform1f(u.uFocus, S.focus);
    gl.uniform1f(u.uFlash, S.flash);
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
    gl.uniform1f(u.uGlow, CFG.glow);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  fit();
  gsap.ticker.fps(CFG.fps);
  gsap.ticker.add((time, dt) => {
    if (lost) return;
    S.time += (Math.min(dt, 100) / 1000) * CFG.motion;
    watch(dt);
    draw();
  });

  // a handle for tweaking in the console, e.g. opal.config.tilt = 0.2
  window.opal = { state: S, config: CFG, reseed };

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
