/*
 * The catalogue. Every visit draws a new stone: a palette (the colour it plays), a kind
 * (how its domains are laid out) and a direction for the light. One integer seed fixes all
 * of it, so ?seed=123456 brings a stone back.
 *
 * lam  = [lowest peak, span, skew] in nm, where a domain's lattice peaks at normal
 *        incidence. The angle to the light pulls every peak shorter. Skew above 1 leans
 *        the colour toward the short end, so warm colour is the rarer gift.
 * far  = the same for the large, soft layers at the back.
 * pair = [weight, factor, swing, rest]: a second band from a second lattice plane (red with a little
 *        violet reads as magenta, violet with a little red as orchid), and how far the angle to
 *        the light swings the colour (1 = the full rainbow, lower keeps a stone to its family),
 *        and how much darker the quiet parts lie.
 * warm = how much the warm end is quieted (1 = a lot, 0 = not at all).
 * gain = how bright the palette runs, for the ones that are bright by nature.
 * body = linear colours of the stone itself: deep, milky, warm.
 * ray  = the tint of the light shafts.
 */
(function (global) {
  'use strict';

  const PALETTES = [
    {
      name: 'Welo', note: 'Ethiopia: emerald and teal over indigo',
      lam: [455, 175, 2.0], far: [425, 120, 1.5], pair: [0.0, 1.5, 1.0, 0.0], warm: 1.0,
      body: [[0.0022, 0.0045, 0.0120], [0.018, 0.028, 0.058], [0.030, 0.012, 0.005]],
      ray: [0.62, 0.86, 1.0],
    },
    {
      name: 'Coober Pedy', note: 'South Australia: crystal blue and violet',
      lam: [430, 130, 1.3], far: [410, 95, 1.2], pair: [0.30, 1.45, 0.75, 0.0], warm: 1.0,
      body: [[0.0020, 0.0040, 0.0140], [0.014, 0.024, 0.066], [0.020, 0.010, 0.032]],
      ray: [0.70, 0.82, 1.0],
    },
    {
      name: 'Lightning Ridge', note: 'New South Wales: black opal, green and blue with a spark of red',
      lam: [448, 215, 1.35], far: [425, 100, 1.2], pair: [0.28, 0.70, 0.95, 0.07], warm: 0.0,
      body: [[0.0008, 0.0018, 0.0042], [0.006, 0.014, 0.030], [0.030, 0.010, 0.004]],
      ray: [0.58, 0.95, 0.90],
    },
    {
      name: 'Queretaro', note: 'Mexico: rose and amber over garnet',
      lam: [626, 64, 1.0], far: [604, 50, 1.0], pair: [0.32, 0.68, 0.20, 0.02], warm: 0.0, gain: 1.25,
      body: [[0.0050, 0.0012, 0.0030], [0.020, 0.006, 0.016], [0.028, 0.008, 0.008]],
      ray: [1.0, 0.82, 0.58],
    },
    {
      name: 'Virgin Valley', note: 'Nevada: orchid and violet over plum',
      lam: [434, 66, 1.0], far: [420, 62, 1.0], pair: [0.68, 1.42, 0.40, 0.0], warm: 1.0,
      body: [[0.0040, 0.0020, 0.0120], [0.032, 0.014, 0.060], [0.040, 0.012, 0.030]],
      ray: [0.95, 0.76, 1.0],
    },
    {
      name: 'Mintabie', note: 'South Australia: lagoon green and gold',
      lam: [494, 110, 1.15], far: [455, 85, 1.1], pair: [0.12, 0.68, 0.65, 0.03], warm: 0.25, gain: 0.92,
      body: [[0.0030, 0.0050, 0.0030], [0.018, 0.032, 0.026], [0.045, 0.032, 0.006]],
      ray: [0.78, 1.0, 0.80],
    },
  ];

  // How the domains lie. scale = cells per screen height, jitter = how scattered,
  // aniso = how stretched, near = how much of the finer mosaic shows through, gain = how bright it runs
  // (a dense pattern has more lit facets, so it runs quieter), rest = extra dark in its quiet parts.
  const KINDS = [
    { name: 'harlequin', weight: 30, scale: [4.2, 5.4], jitter: [0.50, 0.68], aniso: [1.0, 1.25], near: 0.26 },
    { name: 'flagstone', weight: 35, scale: [4.6, 6.0], jitter: [0.88, 0.97], aniso: [1.0, 1.45], near: 0.28, rest: 0.03 },
    { name: 'ribbon',    weight: 23, scale: [3.6, 4.8], jitter: [0.82, 0.95], aniso: [1.8, 2.6],  near: 0.22 },
    { name: 'pinfire',   weight: 12, scale: [6.2, 7.6], jitter: [0.85, 0.97], aniso: [1.0, 1.3],  near: 0.26, gain: 0.62, rest: 0.07 },
  ];

  // mulberry32: small, fast, and the same numbers for the same seed
  function mulberry32(a) {
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // A seed always makes the same stone. A palette can be forced; the rest still follows the seed.
  function make(seed, palette) {
    const rand = mulberry32(seed);
    const between = (a, b) => a + (b - a) * rand();

    const drawn = Math.floor(rand() * PALETTES.length);
    const index = palette == null ? drawn : palette;
    const pal = PALETTES[index];

    let pick = rand() * KINDS.reduce((sum, k) => sum + k.weight, 0);
    const kind = KINDS.find((k) => (pick -= k.weight) < 0) || KINDS[0];

    const shift = between(-12, 12);             // nm, so no two stones of one palette match
    const side = rand() < 0.5 ? -1 : 1;         // which side the light falls from

    return {
      seed,
      palette: index,
      name: pal.name,
      note: pal.note,
      kind: kind.name,
      shaderSeed: 1 + rand() * 98,
      gain: (kind.gain || 1) * (pal.gain || 1),
      pal: [pal.lam[0] + shift, pal.lam[1], pal.lam[2], pal.warm],
      pair: [pal.pair[0], pal.pair[1], pal.pair[2], pal.pair[3] + (kind.rest || 0)],
      far: [pal.far[0] + shift, pal.far[1], pal.far[2], 0],
      styleA: [between(kind.scale[0], kind.scale[1]), between(0.36, 0.70), between(kind.aniso[0], kind.aniso[1]), between(0, Math.PI)],
      styleB: [between(kind.jitter[0], kind.jitter[1]), between(0.65, 1.30), between(0.7, 1.35), kind.near],
      ray: [side * between(0.12, 0.70), between(1.7, 2.3), between(3.0, 5.2), between(0.85, 1.15)],
      body: pal.body,
      rayCol: pal.ray,
    };
  }

  // A fresh stone for this visit. It never repeats the palette of the one before (`avoid`).
  function draw(avoid, palette) {
    let stone;
    for (let i = 0; i < 16; i++) {
      stone = make(Math.floor(Math.random() * 1e9), palette);
      if (palette != null || stone.palette !== avoid) break;
    }
    return stone;
  }

  // ?palette= accepts an index or a name
  function find(query) {
    if (query == null || query === '') return undefined;
    const n = Number(query);
    if (Number.isInteger(n) && PALETTES[n]) return n;
    const plain = (s) => String(s).toLowerCase().replace(/\s+/g, '');
    const i = PALETTES.findIndex((p) => plain(p.name) === plain(query));
    return i < 0 ? undefined : i;
  }

  global.OpalStones = { PALETTES, KINDS, make, draw, find };
})(window);
