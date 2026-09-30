/*
 * GLSL ES 3.00 (WebGL2).
 *
 *   vert   full-screen triangle, no buffers
 *   scene  the stone: a body tone, four depths of opal domains, light shafts, sparks,
 *          fracture veils and an iridescent film
 *   post   bloom from the mip chain, radial dispersion, a slow breath, dither
 */
(function (global) {
  'use strict';

  const vert = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const scene = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform vec2  uRes;
uniform float uTime;
uniform float uSeed;
uniform vec2  uTilt;        // the pointer turns the stone (radians)
uniform vec2  uShift[4];    // parallax travel per depth: far, mid, near, front
uniform vec2  uLight;       // where the soft light sits
uniform float uHue;         // slow global drift of every wavelength (nm)
uniform float uEnergy;      // how lively the pointer has been, 0..1
uniform float uReveal;      // exposure, 0..1
uniform float uBloom;       // how much play-of-colour has woken up, 0..1
uniform float uFocus;       // 1 = soft focus, 0 = sharp
uniform float uFlash;       // position of the rolling flash
uniform float uRays;        // the light entering the stone, 0..1
uniform vec2  uSway;        // how far the shafts lean, how brightly they breathe (-1..1)
uniform float uIri;         // iridescence
uniform float uBril;        // brilliance
uniform float uGain;        // how bright this stone runs
uniform vec4  uPal;         // this stone's palette: lamMin, lamSpan, skew, warm damping
uniform vec4  uPair;        // a second lattice plane reflects a second band: weight, factor; then colour swing, rest
uniform vec4  uFar;         // palette of the far layers: lamMin, lamSpan, skew
uniform vec4  uStyleA;      // pattern: scale, dome, stretch, turn
uniform vec4  uStyleB;      // pattern: jitter, veils, sparks, near coverage
uniform vec4  uRay;         // shafts: source x, source y, frequency, gain
uniform vec3  uRayCol;
uniform vec3  uBodyA;       // body tone: deep
uniform vec3  uBodyB;       //            milky
uniform vec3  uBodyC;       //            warm
uniform sampler2D uSpec;    // row 0: band colour by wavelength, row 1: thin-film colour

out vec4 outColor;

const float TAU  = 6.28318530718;
const vec3  LUMA = vec3(0.2126, 0.7152, 0.0722);

// ---------------------------------------------------------------- hash + noise
// Dave Hoskins, "hash without sine"
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

// value noise with Perlin's quintic fade
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

const mat2 OCTAVE = mat2(0.8, 0.6, -0.6, 0.8);

// fractal Brownian motion, centred on 0.5
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = OCTAVE * p * 2.02 + 7.3;
    a *= 0.5;
  }
  return s / 0.875;
}
float fbm2(vec2 p) {
  return (0.5 * vnoise(p) + 0.25 * vnoise(OCTAVE * p * 2.02 + 7.3)) / 0.75;
}

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

// ---------------------------------------------------------------- spectrum
vec3 spec(float nm) { return textureLod(uSpec, vec2((nm - 360.0) / 420.0, 0.25), 0.0).rgb; }
vec3 thin(float nm) { return textureLod(uSpec, vec2(nm / 1600.0, 0.75), 0.0).rgb; }

// ---------------------------------------------------------------- light shafts
// Sun through the mouth of a cenote: beams that fall from above, nearly parallel, each one
// thickening and thinning as the surface moves. Noise in angle space around a far source,
// with soft skirts and brighter cores, the whole pattern sliding slowly across.
float beamAt(float a) {
  float k = uRay.z;
  float s = uTime * 0.025;
  float f = 0.55 * vnoise(vec2(a * k + s, uTime * 0.008 + 11.0))
          + 0.30 * vnoise(vec2(a * k * 2.3 + 5.0 + s * 1.3, uTime * 0.013 + 3.0))
          + 0.15 * vnoise(vec2(a * k * 5.1 + 9.0 + s * 1.7, uTime * 0.022 + 7.0));
  return smoothstep(0.53, 0.80, f) * (0.6 + 0.6 * smoothstep(0.62, 0.70, f));
}

// ---------------------------------------------------------------- voronoi
struct Vor {
  vec2 id1; vec2 id2;   // the two nearest cells
  vec2 r1;  vec2 r2;    // vectors from this pixel to their feature points
};

Vor voronoi(vec2 x, float jitter, float seed) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  Vor v;
  v.id1 = vec2(0.0); v.id2 = vec2(0.0);
  v.r1  = vec2(0.0); v.r2  = vec2(0.0);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g + seed);
      vec2 r = g + 0.5 + (o - 0.5) * jitter - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1; v.id2 = v.id1; v.r2 = v.r1;
        d1 = d;  v.id1 = n + g; v.r1 = r;
      } else if (d < d2) {
        d2 = d;  v.id2 = n + g; v.r2 = r;
      }
    }
  }
  return v;
}

// distance to the wall between the two nearest cells, in cell units
float wall(Vor v) {
  return dot(0.5 * (v.r1 + v.r2), normalize(v.r2 - v.r1));
}

// ---------------------------------------------------------------- opal domains
struct Mosaic {
  float scale;     // cells per screen height
  float turn;      // the mosaic's rotation
  float aniso;     // stretch along the turned axis (1 = none)
  float warp;      // how far the walls wander
  float jitter;    // 0 = regular lattice, 1 = fully scattered
  float seed;
  float tilt;      // how far the lattice normals may lean (radians)
  float lamMin;    // peak wavelength range at normal incidence (nm)
  float lamSpan;
  float skew;      // bias of the colour trend: higher leans toward the short end
  float kFlash;    // how narrowly a domain flashes
  float ribbons;   // share of domains with straw-like striations
  float cover;     // share of domains that are present at all
  float feather;   // how soft the walls between domains are
  float fringe;    // how much prismatic light and glint the walls carry
  float body;      // how much of the domains' own light shows (1 = all)
};

// A domain is a patch of silica spheres stacked in one orientation. Its lattice planes
// have a normal n. Bragg: lambda = 2 n_eff d cos(alpha), alpha being the angle between
// the light and n. The domain flashes when the half-vector lines up with n.
// Returns emission in rgb and whether this domain is present in a. The colour is premultiplied:
// a domain that is not there is simply black, and costs almost nothing to ask about.
vec4 opalCell(Mosaic m, vec2 x, vec2 id, vec2 r, vec3 L, vec3 H, float t) {
  if (hash12(id * 5.171 + m.seed + 3.3) >= m.cover) return vec4(0.0);

  vec3 h  = hash32(id + m.seed);
  vec3 h2 = hash32(id * 1.731 + m.seed + 19.19);
  vec3 h3 = hash32(id * 2.377 + m.seed + 43.07);

  // Neighbouring domains settled at similar angles, so colour trends smoothly across the
  // stone and each domain scatters around that trend. The trend drifts very slowly.
  vec2  at  = rot(-m.turn) * ((x + r) * vec2(m.aniso, 1.0)) / m.scale;
  float fld = pow(smoothstep(0.22, 0.78, vnoise(at * 1.3 + vec2(t * 0.0025, -t * 0.0018) + uSeed)), m.skew);
  float F   = clamp(fld + (h.z - 0.5) * 0.42, 0.0, 1.0);

  // The normal is fixed by how the spheres settled, and precesses so slowly that
  // nothing in the stone is ever completely still.
  float az = h.x * TAU + 0.30 * sin(t * 0.022 + h.z * TAU);
  float po = m.tilt * (0.15 + 0.85 * h.y) * (1.0 + 0.10 * sin(t * 0.030 + h2.x * TAU));
  vec3  n  = normalize(vec3(sin(po) * cos(az), sin(po) * sin(az), cos(po)) + vec3(uTilt, 0.0));

  // silk: fine fibres through the domain, running along the stretch when the mosaic is stretched
  float fiber = 0.5;
  if (m.body > 0.9 && m.feather < 2.0) {        // the big soft layers are too blurred to show them
    float fa = mix(h3.z * TAU, 0.0, clamp(m.aniso - 1.0, 0.0, 1.0));
    fiber = vnoise(rot(fa) * r * vec2(9.0, 63.0) + h.xy * 40.0);
  }

  // sphere size sets the peak, the angle to the light shifts it (a little exaggerated, for iridescence)
  float ca  = dot(L, n);
  float lam = (m.lamMin + m.lamSpan * F) * (1.0 - uPair.z * (1.0 + 0.25 * uIri) * (1.0 - ca)) + uHue;

  // sphere size also drifts across a domain, and along its fibres: a slow rainbow within each facet
  float ga = h2.y * TAU;
  lam += 110.0 * (h2.z - 0.5) * dot(r, vec2(cos(ga), sin(ga))) * (0.6 + 0.4 * uIri);
  lam += 14.0 * (fiber - 0.5) * uIri;

  // flash, each domain's own reflectivity, and a brighter side
  float flash = exp(-(1.0 - dot(H, n)) * m.kFlash);
  float ia    = h3.x * TAU;
  float side  = 0.6 + 0.4 * smoothstep(-0.5, 0.5, dot(r, vec2(cos(ia), sin(ia))));
  float I     = (0.04 + 0.96 * flash) * mix(0.45, 1.0, h3.z) * side;
  I *= 0.86 + 0.28 * fiber;

  // ribbons (straw): coarser striations in some domains
  float sd = h2.x * TAU + 1.3;
  float stripe = 0.5 + 0.5 * sin(dot(r, vec2(cos(sd), sin(sd))) * (8.0 + 10.0 * h3.y) + h.y * TAU + t * 0.02);
  I *= mix(1.0, 0.55 + 0.45 * stripe, m.ribbons * step(0.55, hash12(id * 3.113 + m.seed + 7.7)));

  // warm light is the rarest and the quietest, in the stones that keep it so
  I *= 1.0 - uPal.w * 0.5 * smoothstep(545.0, 625.0, lam);

  // a second lattice plane reflects a second band: red with a little violet reads as magenta
  vec3 e = spec(lam) + uPair.x * spec(lam * uPair.y);

  // the milky body scatters a little of everything
  e = e * I + I * 0.05 * vec3(0.72, 0.86, 1.0);

  return vec4(e, 1.0);
}

// Two nearest domains, blended across the wall between them. Some walls are crisp,
// some are feathered, decided by the pair of cells so both sides agree. A wall is also
// a bevel: light splits along it into a thread of spectrum, and walls that face the
// shafts catch a glint. Away from a wall there is only one domain to look at, which is
// most of the screen, so the second is only worked out near a wall.
vec4 mosaic(Mosaic m, vec2 q, vec2 wv, float soft, vec3 L, vec3 H, float t, vec3 lit) {
  vec2 x = rot(m.turn) * q * m.scale * vec2(1.0 / m.aniso, 1.0);
  x += m.warp * wv;

  Vor   v  = voronoi(x, m.jitter, m.seed);
  float hs = hash12(v.id1 + v.id2 + m.seed);
  float dw = wall(v);
  float fc = soft * m.feather * m.scale * mix(0.5, 9.0, hs * hs);
  float fw = 0.6 * fc + 0.008 * m.scale;

  vec4 c = opalCell(m, x, v.id1, v.r1, L, H, t);

  if (dw < max(fc, 2.6 * fw)) {
    vec4 c1 = c;
    vec4 c2 = opalCell(m, x, v.id2, v.r2, L, H, t);
    c = mix(c2, c1, 0.5 + 0.5 * smoothstep(0.0, fc, dw));
    c.rgb *= m.body;

    if (m.fringe > 0.0) {
      float sgn   = step(hash12(v.id2 + m.seed), hash12(v.id1 + m.seed)) * 2.0 - 1.0;
      float prof  = exp(-(dw * dw) / (fw * fw));
      float lum   = 0.5 * (dot(c1.rgb, LUMA) + dot(c2.rgb, LUMA));
      vec3  prism = spec(535.0 + 125.0 * clamp(sgn * dw / fw, -1.0, 1.0)) * prof * smoothstep(0.02, 0.22, lum);
      vec2  wn    = normalize(v.r2 - v.r1);
      float glint = exp(-(dw * dw) / (0.25 * fw * fw)) * pow(abs(dot(wn, rot(m.turn) * lit.xy)), 3.0)
                  * step(0.45, hs) * (0.10 + 1.9 * lit.z);
      c.rgb += (prism * 0.6 + glint * vec3(0.72, 0.90, 1.0) * uBril) * m.fringe * c.a;
    }
  } else {
    c.rgb *= m.body;
  }
  return c;
}

void main() {
  vec2  p  = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float t  = uTime;
  float r2 = dot(p, p);

  // Looking into a dome: toward the rim the surface is stretched, so the pattern swells
  // and softens, the way the inside of a sphere does through a wide lens.
  vec2 ps = p / (1.0 + uStyleA.y * r2);

  // lens fall-off toward the rim, plus the focus pull on entry
  float soft   = 0.004 + 0.03 * r2 + 0.45 * uFocus;
  float detail = 1.0 - uFocus;

  // ---- light shafts: the source sits far above the stone, and leans with the pointer ---
  vec2  src  = vec2(uRay.x + uTilt.x * 0.6, uRay.y);
  vec2  rd   = p - src;
  float rl   = length(rd);
  float ang  = atan(rd.x, -rd.y) + 0.04 * uSway.x;
  float fall = smoothstep(3.6, 0.9, rl);
  float dust = 0.62 + 0.38 * vnoise(vec2(ang * 34.0 + 3.0, rl * 3.5 - t * 0.05));
  // red and blue sample the beam a hair apart: the edges split like light through a prism
  vec3  rays = vec3(beamAt(ang + 0.008), 0.0, beamAt(ang - 0.008));
  rays.g = 0.5 * (rays.r + rays.b);
  rays *= fall * dust * (0.85 + 0.15 * uSway.y) * uRay.w * uRays * (1.0 + 0.3 * uEnergy);
  float ray  = dot(rays, vec3(0.3333));
  vec3  lit  = vec3(normalize(src - p), ray);

  // the eye sits above the middle of the stone, the light a little off to one side;
  // inside a shaft the light comes down the shaft, so the domains there play other colours
  vec3 V  = normalize(vec3(-p, 2.3));
  vec3 L0 = normalize(vec3(uLight - p, 2.1));
  vec3 Lb = normalize(vec3(src - p, 2.6));
  vec3 L  = normalize(mix(L0, Lb, 0.4 * min(ray, 1.0)));
  vec3 H  = normalize(L + V);

  // a broad band of flash that rolls across the stone
  float fp   = dot(p, vec2(0.82, 0.57)) - uFlash;
  float band = exp(-fp * fp * 5.0);

  // ---- far: a flowing colour bed, domain-warped noise ------------------------------
  vec2  xa = (ps + uShift[0]) * 0.9 + uSeed;
  vec2  q  = vec2(fbm(xa + vec2(0.0, t * 0.004)), fbm(xa + vec2(5.2, 1.3 - t * 0.0035)));
  float f  = fbm(xa + 1.9 * q + vec2(t * 0.002, 0.0));
  vec3  nA = normalize(vec3((q - 0.5) * 0.9 + uTilt * 1.3, 1.0));
  float lamA = (uFar.x + uFar.y * pow(f, uFar.z)) * dot(L, nA) + uHue - 30.0 * band;
  vec3  cA = spec(lamA) * smoothstep(0.28, 0.80, f);

  // where the stone is richest, and where it rests
  float dens = mix(0.03, 1.0, smoothstep(0.40 + uPair.w, 0.68 + uPair.w, fbm2(p * 0.9 + uSeed * 1.3 + vec2(0.0, t * 0.0015))));
  float hz   = fbm2(p * 0.6 + uSeed * 0.9 + vec2(t * 0.001, 4.0));
  float haze = mix(0.15, 1.0, smoothstep(0.30, 0.70, hz));

  // the walls between domains wander a little, all depths together
  vec2 wv = vec2(vnoise(ps * 1.7 + vec2(3.0, t * 0.004)), vnoise(ps * 1.7 + vec2(t * 0.003, 9.0))) - 0.5;

  // ---- four depths of domains ----------------------------------------------------------
  float sc   = uStyleA.x;
  float tu   = uStyleA.w;
  float fore = clamp(0.9 * uStyleB.w + 0.24, 0.40, 0.60);

  // far: large and feathered, an atmosphere of colour
  Mosaic m0 = Mosaic(sc * 0.48, tu + 0.30, 1.0, 0.30, 0.95, uSeed + 11.0, 0.50, uFar.x, uFar.y, uFar.z, 6.0, 0.0, 1.0, 3.0, 0.0, 1.0);
  vec4   M0 = mosaic(m0, ps + uShift[0], wv, soft, L, H, t, lit);

  // mid: the main mosaic
  Mosaic m1 = Mosaic(sc, tu, uStyleA.z, 0.28, uStyleB.x, uSeed, 0.75, uPal.x, uPal.y, uPal.z, 9.0, 1.0, 1.0, 1.0, 0.35, 1.0);
  vec4   M1 = mosaic(m1, ps + uShift[1], wv, soft, L, H, t, lit);

  // near: finer, rotated, present only in some places, and in front of the rest
  Mosaic m2 = Mosaic(sc * 1.9, tu + 0.62, 1.0, 0.20, 0.88, uSeed + 31.0, 0.70, uPal.x, uPal.y, uPal.z, 11.0, 0.6, uStyleB.w, 0.6, 0.5, 1.0);
  vec4   M2 = mosaic(m2, ps + uShift[2] * 0.9 + vec2(0.05, -0.03), wv, soft, L, H, t, lit);

  // front: big, soft plates of glass close to the eye, mostly rim
  Mosaic m3 = Mosaic(sc * 0.55, tu - 0.50, 1.0, 0.35, 0.95, uSeed + 67.0, 0.55, uPal.x - 8.0, uPal.y, uPal.z, 5.0, 0.0, fore, 4.0, 0.55, 0.45);
  vec4   M3 = mosaic(m3, ps + uShift[3], wv, soft * 1.5, L, H, t, lit);

  vec3 E = (M0.rgb * 0.20 * haze + (M1.rgb * (1.0 - 0.85 * M2.a) + M2.rgb * 0.85) * dens) * uGain;
  E = E * (1.0 - 0.20 * M3.a) + M3.rgb * 0.42 * uGain * mix(0.35, 1.0, dens) * (1.0 + 1.2 * ray);

  // ---- near: sparks, tiny points of fire that answer the slightest movement ------------
  Mosaic mp = Mosaic(26.0, 0.0, 1.0, 0.0, 1.0, uSeed + 41.0, 0.70, uPal.x - 6.0, uPal.y, uPal.z, 20.0, 0.0, 1.0, 1.0, 0.0, 1.0);
  vec2  xp  = (ps + uShift[2]) * 26.0;
  vec2  np  = floor(xp);
  vec2  rp  = 0.2 + 0.6 * hash22(np + uSeed * 2.3) - fract(xp);
  vec3  hp  = hash32(np + 71.3);
  float live = smoothstep(0.03, 0.22, dot(E, LUMA));
  float pin  = exp(-dot(rp, rp) * 90.0) * step(1.0 - 0.34 * uStyleB.z, hp.x) * live * (0.65 + 0.35 * sin(t * 0.3 + hp.z * TAU));
  vec3  cP   = vec3(0.0);
  if (pin > 0.004) cP = opalCell(mp, xp, np, rp, L, H, t).rgb * pin * (1.0 + 1.5 * ray);

  // ---- near: motes, dust drifting through the light ------------------------------------
  vec2  xm   = (ps + uShift[2] * 1.2) * 30.0 + vec2(0.4 * sin(t * 0.05 + uSeed), t * 0.035) + uSeed * 3.1;
  vec2  nm   = floor(xm);
  float hm   = hash12(nm + 91.0);
  float dm   = length(fract(xm) - (0.2 + 0.6 * hash22(nm)));
  float mote = smoothstep(0.12, 0.0, dm) * step(0.78, hm) * (0.6 + 0.4 * sin(t * 0.4 + hm * 40.0));
  vec3  cM   = vec3(0.78, 0.93, 1.0) * mote * ray;

  // ---- near: veils, thin-film fringes along hairline fractures ---------------------------
  // they wander with the flowing bed and live where the stone is hazy
  vec2  xv = (ps + uShift[2] * 0.8) * 1.6 + vec2(2.0, -1.0) * uSeed * 0.3;
  xv += 0.55 * (q - 0.5);
  float nv   = vnoise(xv * 1.7);
  float line = 1.0 - smoothstep(0.0, fwidth(nv) * 1.6 + 0.0012, abs(nv - 0.5));
  float rare = smoothstep(0.62 - 0.10 * uStyleB.y, 0.80 - 0.08 * uStyleB.y, hz);
  float thick = (380.0 + 700.0 * vnoise(xv * 0.6 + 5.0)) * (0.88 + 0.30 * dot(L, vec3(uTilt, 1.0)));
  vec3  cV = thin(thick) * line * rare;

  // ---- iridescence: a soap-film swirl that slides with the viewing angle ---------------
  vec3  nF    = normalize(vec3((q - 0.5) * 0.9 + uTilt * 1.4, 1.0));
  vec3  iri   = thin((220.0 + 720.0 * f) * mix(1.0, dot(V, nF), 0.9));
  float sheen = smoothstep(0.48, 0.80, q.y);

  // ---- body tone: a deep, milky ground with a little warmth behind it -------------------
  vec3 body = mix(uBodyA, uBodyB, smoothstep(0.30, 0.85, f));
  body += uBodyC * smoothstep(1.2, 0.0, length(p - vec2(0.62, -0.40)));

  // ---- compose in linear light ---------------------------------------------------------
  float gain  = uBloom * (1.0 + 0.30 * uEnergy);
  float shine = 1.0 + 0.6 * ray;                       // where light passes, the stone shines
  float glow  = exp(-length(vec2((p.x - src.x) * 0.55, p.y - 0.9)) * 1.5);

  vec3 col = body;
  col += cA * 0.10 * gain;
  col += E * 0.95 * gain * (1.0 + 0.5 * band * (1.0 + uEnergy)) * shine;
  col += cP * 1.60 * uBril * gain * detail;
  col += cM * 1.10 * uBril * gain * detail;
  col += cV * 0.22 * gain * detail;
  col += iri * sheen * 0.075 * uIri * gain * detail * (0.5 + 1.2 * ray);
  col += rays * uRayCol * 0.05 * gain;                 // the shafts themselves, scattering in the milk
  col += uRayCol * glow * 0.035 * uRays * gain;

  // peripheral vignette, exposure, soft-shoulder tone map, a gentle S-curve, sRGB
  float vig = smoothstep(1.30, 0.10, length(p * vec2(0.82, 1.10)));
  col *= mix(0.10, 1.0, vig) * uReveal;
  col = 1.0 - exp(-col * 1.3);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.45);
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));

  // triangular dither and the faintest grain, so the dark never bands
  float n = hash12(gl_FragCoord.xy + fract(t * 0.37) * 91.7) + hash12(gl_FragCoord.xy * 1.37 + 17.3 + fract(t * 0.53) * 37.0) - 1.0;
  col += n * (1.0 / 255.0 + 0.006 * col);

  outColor = vec4(col, 1.0);
}`;

  const post = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D uTex;
uniform vec2  uRes;
uniform float uTime;
uniform float uBreath;     // -1..1, the stone slowly breathes
uniform float uGlow;

out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 c = gl_FragCoord.xy / uRes - 0.5;
  c *= 1.0 - 0.006 * uBreath;
  vec2 uv = c + 0.5;

  // red and blue come to focus a hair apart toward the rim
  vec2 d = c * (0.0035 + 0.010 * dot(c, c));
  vec3 col = vec3(texture(uTex, uv + d).r, texture(uTex, uv).g, texture(uTex, uv - d).b);

  // bloom: a few wide reads from the mip chain, and only the bright part of them
  vec3 g = textureLod(uTex, uv, 2.0).rgb * 0.30
         + textureLod(uTex, uv, 3.0).rgb * 0.30
         + textureLod(uTex, uv, 4.0).rgb * 0.25
         + textureLod(uTex, uv, 5.0).rgb * 0.15;
  g = max(g - 0.16, 0.0) * 1.6;
  col = 1.0 - (1.0 - col) * (1.0 - g * uGlow);

  float n = hash12(gl_FragCoord.xy + fract(uTime * 0.71) * 53.1) + hash12(gl_FragCoord.xy * 1.61 + 5.7 + fract(uTime * 0.43) * 29.0) - 1.0;
  col += n / 255.0;

  outColor = vec4(col, 1.0);
}`;

  global.OpalShaders = { vert, scene, post };
})(window);
