/*
 * GLSL ES 3.00 (WebGL2).
 *
 *   vert   full-screen triangle, no buffers
 *   scene  the stone: body tone, flowing colour bed, opal domains, pinfire, veils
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
uniform vec2  uShift[3];    // parallax travel per depth: far, mid, near
uniform vec2  uLight;       // where the soft light sits
uniform float uHue;         // slow global drift of every wavelength (nm)
uniform float uEnergy;      // how lively the pointer has been, 0..1
uniform float uReveal;      // exposure, 0..1
uniform float uBloom;       // how much play-of-colour has woken up, 0..1
uniform float uFocus;       // 1 = soft focus, 0 = sharp
uniform float uFlash;       // position of the rolling flash
uniform sampler2D uSpec;    // row 0: band colour by wavelength, row 1: thin-film colour

out vec4 outColor;

const float TAU = 6.28318530718;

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
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = OCTAVE * p * 2.02 + 7.3;
    a *= 0.5;
  }
  return s / 0.9375;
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
  float warp;      // how far the walls wander
  float jitter;    // 0 = regular lattice, 1 = fully scattered
  float seed;
  float tilt;      // how far the lattice normals may lean (radians)
  float lamMin;    // peak wavelength range at normal incidence (nm)
  float lamSpan;
  float kFlash;    // how narrowly a domain flashes
  float ribbons;   // share of domains with straw-like striations
  float cover;     // share of domains that are present at all
  float feather;   // how soft the walls between domains are
};

// A domain is a patch of silica spheres stacked in one orientation. Its lattice planes
// have a normal n. Bragg: lambda = 2 n_eff d cos(alpha), alpha being the angle between
// the light and n. The domain flashes when the half-vector lines up with n.
// Returns emission in rgb and whether this domain is present in a.
vec4 opalCell(Mosaic m, vec2 x, vec2 id, vec2 r, vec3 L, vec3 H, float t) {
  vec3 h  = hash32(id + m.seed);
  vec3 h2 = hash32(id * 1.731 + m.seed + 19.19);
  vec3 h3 = hash32(id * 2.377 + m.seed + 43.07);

  // Neighbouring domains settled at similar angles, so colour trends smoothly across the
  // stone and each domain scatters around that trend. The trend leans cool (blue, teal,
  // violet) with warm colour as the rarer gift, and it drifts very slowly.
  vec2  at  = rot(-m.turn) * (x + r) / m.scale;
  float fld = pow(smoothstep(0.26, 0.74, fbm2(at * 1.5 + vec2(t * 0.0025, -t * 0.0018) + uSeed)), 2.0);
  float F   = clamp(fld + (h.z - 0.5) * 0.42, 0.0, 1.0);

  // The normal is fixed by how the spheres settled, and precesses so slowly that
  // nothing in the stone is ever completely still.
  float az = h.x * TAU + 0.30 * sin(t * 0.022 + h.z * TAU);
  float po = m.tilt * (0.15 + 0.85 * h.y) * (1.0 + 0.10 * sin(t * 0.030 + h2.x * TAU));
  vec3  n  = normalize(vec3(sin(po) * cos(az), sin(po) * sin(az), cos(po)) + vec3(uTilt, 0.0));

  // sphere size sets the peak, the angle to the light shifts it
  float lam = (m.lamMin + m.lamSpan * F) * dot(L, n) + uHue;

  // sphere size also drifts across a domain: a slow gradient of hue
  float ga = h2.y * TAU;
  lam += 40.0 * (h2.z - 0.5) * dot(r, vec2(cos(ga), sin(ga)));

  // flash, each domain's own reflectivity, and a brighter side
  float flash = exp(-(1.0 - dot(H, n)) * m.kFlash);
  float ia    = h3.x * TAU;
  float side  = 0.6 + 0.4 * smoothstep(-0.5, 0.5, dot(r, vec2(cos(ia), sin(ia))));
  float I     = (0.04 + 0.96 * flash) * mix(0.45, 1.0, h3.z) * side;

  // silk: fine fibres running one way through the domain
  vec2  fr    = rot(h3.z * TAU) * r * vec2(1.0, 7.0);
  float fiber = vnoise(fr * 9.0 + h.xy * 40.0);
  I *= 0.86 + 0.28 * fiber;

  // ribbons (straw): coarser striations in some domains
  float sd = h2.x * TAU + 1.3;
  float stripe = 0.5 + 0.5 * sin(dot(r, vec2(cos(sd), sin(sd))) * (8.0 + 10.0 * h3.y) + h.y * TAU + t * 0.02);
  I *= mix(1.0, 0.55 + 0.45 * stripe, m.ribbons * step(0.55, hash12(id * 3.113 + m.seed + 7.7)));

  // warm light is the rarest and the quietest
  I *= 1.0 - 0.5 * smoothstep(545.0, 625.0, lam);

  // the milky body scatters a little of everything
  vec3 e = spec(lam) * I + I * 0.05 * vec3(0.72, 0.86, 1.0);

  float present = step(hash12(id * 5.171 + m.seed + 3.3), m.cover);
  return vec4(e, present);
}

// Two nearest domains, blended across the wall between them. Some walls are crisp,
// some are feathered, decided by the pair of cells so both sides agree.
vec4 mosaic(Mosaic m, vec2 q, float soft, vec3 L, vec3 H, float t) {
  vec2 x = rot(m.turn) * q * m.scale;
  x += m.warp * (vec2(fbm2(x * 0.42 + vec2(3.0, t * 0.004)), fbm2(x * 0.42 + vec2(t * 0.003, 9.0))) - 0.5);

  Vor   v  = voronoi(x, m.jitter, m.seed);
  float hs = hash12(v.id1 + v.id2 + m.seed);
  float w  = 0.5 + 0.5 * smoothstep(0.0, soft * m.feather * m.scale * mix(0.5, 9.0, hs * hs), wall(v));
  return mix(opalCell(m, x, v.id2, v.r2, L, H, t), opalCell(m, x, v.id1, v.r1, L, H, t), w);
}

void main() {
  vec2  p  = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  float t  = uTime;
  float r2 = dot(p, p);

  // Looking into a dome: toward the rim the surface is stretched, so the pattern swells
  // and softens, the way the inside of a sphere does through a wide lens.
  vec2 ps = p / (1.0 + 0.55 * r2);

  // the eye sits above the middle of the stone, the light a little off to one side
  vec3 V = normalize(vec3(-p, 2.3));
  vec3 L = normalize(vec3(uLight - p, 2.1));
  vec3 H = normalize(L + V);

  // lens fall-off toward the rim, plus the focus pull on entry
  float soft   = 0.004 + 0.03 * r2 + 0.45 * uFocus;
  float detail = 1.0 - uFocus;

  // a broad band of flash that rolls across the stone
  float fp   = dot(p, vec2(0.82, 0.57)) - uFlash;
  float band = exp(-fp * fp * 5.0);

  // ---- far: a flowing colour bed, domain-warped noise ------------------------
  vec2  xa = (ps + uShift[0]) * 0.9 + uSeed;
  vec2  q  = vec2(fbm(xa + vec2(0.0, t * 0.004)), fbm(xa + vec2(5.2, 1.3 - t * 0.0035)));
  float f  = fbm(xa + 1.9 * q + vec2(t * 0.002, 0.0));
  vec3  nA = normalize(vec3((q - 0.5) * 0.9 + uTilt * 1.3, 1.0));
  float lamA = (415.0 + 120.0 * pow(f, 1.5)) * dot(L, nA) + uHue - 30.0 * band;
  vec3  cA = spec(lamA) * smoothstep(0.28, 0.80, f);

  // where the stone is richest, and where it rests
  float dens = mix(0.03, 1.0, smoothstep(0.40, 0.68, fbm2(p * 0.9 + uSeed * 1.3 + vec2(0.0, t * 0.0015))));
  float haze = mix(0.15, 1.0, smoothstep(0.30, 0.70, fbm2(p * 0.6 + uSeed * 0.9 + vec2(t * 0.001, 4.0))));

  // ---- three depths of domains -------------------------------------------------
  // far: large and feathered, an atmosphere of colour
  Mosaic m0 = Mosaic(2.4, 0.30, 0.30, 0.95, uSeed + 11.0, 0.50, 415.0, 120.0, 6.0, 0.0, 1.0, 3.0);
  vec4   M0 = mosaic(m0, ps + uShift[0], soft, L, H, t);

  // mid: the main mosaic, harlequin-like
  Mosaic m1 = Mosaic(5.0, 0.0, 0.28, 0.92, uSeed, 0.75, 440.0, 175.0, 9.0, 1.0, 1.0, 1.0);
  vec4   M1 = mosaic(m1, ps + uShift[1], soft, L, H, t);

  // near: finer, rotated, present only in some places, and in front of the rest
  Mosaic m2 = Mosaic(9.5, 0.62, 0.20, 0.88, uSeed + 31.0, 0.70, 440.0, 175.0, 11.0, 0.6, 0.30, 0.6);
  vec4   M2 = mosaic(m2, ps + uShift[2] * 0.9 + vec2(0.05, -0.03), soft, L, H, t);

  vec3 E = M0.rgb * 0.20 * haze + mix(M1.rgb, M2.rgb, M2.a * 0.85) * dens;

  // ---- near: pinfire, tiny sparks that answer the slightest movement -------------
  Mosaic mp = Mosaic(26.0, 0.0, 0.0, 1.0, uSeed + 41.0, 0.70, 440.0, 170.0, 20.0, 0.0, 1.0, 1.0);
  vec2  xp  = (ps + uShift[2]) * 26.0;
  vec2  np  = floor(xp);
  vec2  fq  = fract(xp);
  float dp  = 8.0;
  vec2  idp = vec2(0.0);
  vec2  rp  = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash22(np + g + uSeed * 2.3) - fq;
      float d = dot(r, r);
      if (d < dp) { dp = d; idp = np + g; rp = r; }
    }
  }
  vec3  hp  = hash32(idp + 71.3);
  float live = smoothstep(0.03, 0.22, dot(E, vec3(0.2126, 0.7152, 0.0722)));
  float pin = exp(-dp * 90.0) * step(0.66, hp.x) * live * (0.65 + 0.35 * sin(t * 0.3 + hp.z * TAU));
  vec3  cP  = opalCell(mp, xp, idp, rp, L, H, t).rgb * pin;

  // ---- near: veils, thin-film fringes along hairline fractures ------------------
  vec2  xv = (ps + uShift[2] * 0.8) * 1.6 + vec2(2.0, -1.0) * uSeed * 0.3;
  xv += 0.55 * (vec2(fbm2(xv * 0.8 + vec2(0.0, t * 0.004)), fbm2(xv * 0.8 + vec2(4.0, 2.0 - t * 0.003))) - 0.5);
  float nv   = vnoise(xv * 1.7);
  float line = 1.0 - smoothstep(0.0, fwidth(nv) * 1.6 + 0.0012, abs(nv - 0.5));
  float rare = smoothstep(0.60, 0.82, fbm2(p * 0.85 + uSeed * 0.7 + 13.0));
  float thick = (380.0 + 700.0 * vnoise(xv * 0.6 + 5.0)) * (0.88 + 0.30 * dot(L, vec3(uTilt, 1.0)));
  vec3  cV = thin(thick) * line * rare;

  // ---- body tone: a deep, milky ground with a little warmth behind it ------------
  vec3 body = mix(vec3(0.0022, 0.0045, 0.0120), vec3(0.018, 0.028, 0.058), smoothstep(0.30, 0.85, f));
  body += vec3(0.030, 0.012, 0.005) * smoothstep(1.2, 0.0, length(p - vec2(0.62, -0.40)));

  // ---- compose in linear light ---------------------------------------------------
  float gain = uBloom * (1.0 + 0.30 * uEnergy);
  vec3  col  = body;
  col += cA * 0.10 * gain;
  col += E * 0.95 * gain * (1.0 + 0.5 * band * (1.0 + uEnergy));
  col += cP * 1.60 * gain * detail;
  col += cV * 0.22 * gain * detail;

  // peripheral vignette, exposure, soft-shoulder tone map, a little vibrance, sRGB
  float vig = smoothstep(1.30, 0.10, length(p * vec2(0.82, 1.10)));
  col *= mix(0.10, 1.0, vig) * uReveal;
  col = 1.0 - exp(-col * 1.3);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.45);
  col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.0);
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
  g = max(g - 0.12, 0.0) * 1.6;
  col = 1.0 - (1.0 - col) * (1.0 - g * uGlow);

  float n = hash12(gl_FragCoord.xy + fract(uTime * 0.71) * 53.1) + hash12(gl_FragCoord.xy * 1.61 + 5.7 + fract(uTime * 0.43) * 29.0) - 1.0;
  col += n / 255.0;

  outColor = vec4(col, 1.0);
}`;

  global.OpalShaders = { vert, scene, post };
})(window);
