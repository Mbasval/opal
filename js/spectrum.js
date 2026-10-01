/*
 * Spectral look-up texture (512 x 2, RGBA16F).
 *
 *   row 0  colour of a narrow band of light centred on a wavelength, 360-780 nm.
 *          One opal domain reflects a Bragg peak like this, never a full rainbow.
 *   row 1  thin-film interference colour for an optical thickness of 0-1600 nm
 *          (Newton's colours). Drives the iridescent film that slides across the stone.
 *
 * Colour matching uses the multi-lobe Gaussian fit of the CIE 1931 2-degree
 * observer from Wyman, Sloan & Shirley, "Simple Analytic Approximations to the
 * CIE XYZ Color Matching Functions" (JCGT, 2013).
 */
(function (global) {
  'use strict';

  const WIDTH = 512;
  const LAMBDA_MIN = 360;     // nm, left edge of row 0
  const LAMBDA_SPAN = 420;    // nm, row 0 covers 360 -> 780
  const FILM_MAX = 1600;      // nm, row 1 covers 0 -> 1600
  const BAND_SIGMA = 24;      // nm, width of one domain's reflection peak
  const BAND_EASE = 0.24;     // exponent easing the brightness gap between green and blue/red
  const STEP = 2.5;           // nm, integration step

  function lobe(l, mu, s1, s2) {
    const t = (l - mu) / (l < mu ? s1 : s2);
    return Math.exp(-0.5 * t * t);
  }

  function cmf(l) {
    return [
      1.056 * lobe(l, 599.8, 37.9, 31.0) + 0.362 * lobe(l, 442.0, 16.0, 26.7) - 0.065 * lobe(l, 501.1, 20.4, 26.2),
      0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1),
      1.217 * lobe(l, 437.0, 11.8, 36.0) + 0.681 * lobe(l, 459.0, 26.0, 13.8),
    ];
  }

  function xyzToRGB(x, y, z) {
    return [
      3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
      -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
      0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
    ];
  }

  // The visible range, sampled once.
  const samples = [];
  for (let l = 380; l <= 740; l += STEP) samples.push({ l, c: cmf(l) });

  // Scale so that a flat spectrum (white light) lands exactly on (1, 1, 1).
  const white = (() => {
    let x = 0, y = 0, z = 0;
    for (const s of samples) { x += s.c[0]; y += s.c[1]; z += s.c[2]; }
    return xyzToRGB(x, y, z).map((v) => 1 / v);
  })();

  // Colours outside sRGB are pulled toward white just far enough to be displayable.
  function intoGamut(c) {
    const m = Math.min(c[0], c[1], c[2]);
    return m < 0 ? c.map((v) => v - m) : c;
  }

  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

  // A band of light, as a colour, before any artistic scaling.
  function bandRaw(centre) {
    let x = 0, y = 0, z = 0;
    for (const s of samples) {
      const w = Math.exp(-0.5 * ((s.l - centre) / BAND_SIGMA) ** 2);
      x += w * s.c[0]; y += w * s.c[1]; z += w * s.c[2];
    }
    const c = intoGamut(xyzToRGB(x, y, z).map((v, i) => v * white[i]));
    return { c, y: luma(c) };
  }

  // Hue comes from the physics; brightness is eased so blue, violet and deep red stay present
  // instead of vanishing, while bands that have slid out of the visible range still fade to black.
  function bandRow() {
    const raw = [];
    let yMax = 0;
    for (let i = 0; i < WIDTH; i++) {
      const r = bandRaw(LAMBDA_MIN + (LAMBDA_SPAN * (i + 0.5)) / WIDTH);
      raw.push(r);
      yMax = Math.max(yMax, r.y);
    }
    return raw.map((r) => {
      const peak = Math.max(r.c[0], r.c[1], r.c[2]);
      if (peak < 1e-6) return [0, 0, 0];
      const ease = Math.pow(r.y / yMax, BAND_EASE);
      return r.c.map((v) => (v / peak) * ease);
    });
  }

  function filmColour(thickness) {
    let x = 0, y = 0, z = 0;
    for (const s of samples) {
      const r = Math.sin((2 * Math.PI * thickness) / s.l) ** 2;
      x += r * s.c[0]; y += r * s.c[1]; z += r * s.c[2];
    }
    return intoGamut(xyzToRGB(x, y, z).map((v, i) => v * white[i]));
  }

  function build() {
    const data = new Float32Array(WIDTH * 2 * 4);
    const bands = bandRow();
    for (let i = 0; i < WIDTH; i++) {
      const u = (i + 0.5) / WIDTH;
      const band = bands[i];
      const film = filmColour(FILM_MAX * u);
      data.set([band[0], band[1], band[2], 1], i * 4);
      data.set([film[0], film[1], film[2], 1], (WIDTH + i) * 4);
    }
    return { width: WIDTH, height: 2, data };
  }

  global.OpalSpectrum = { build, WIDTH, LAMBDA_MIN, LAMBDA_SPAN, FILM_MAX };
})(window);
