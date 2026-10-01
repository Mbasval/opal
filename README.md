# Opal

An interaction experiment that simulates being inside an opal. One screen, no scrolling:
light diffracts through a lattice of silica spheres and falls in slow shafts through the dark.
The pointer turns the stone a few degrees, and when nobody is touching it the light still
drifts, barely.

Built with **WebGL2**, **GLSL** and **GSAP**, by Miguel Bastida · [mbasval.com](https://mbasval.com)

## Run it

Open `index.html` in a browser. It needs a connection once, to load GSAP from cdnjs.
WebGL2 draws the stone; without it a quiet gradient stand-in appears instead.

To run it offline, save `gsap.min.js` (3.13) into `js/` and point the first `<script>`
in `index.html` at it.

## Use it

| | |
|---|---|
| Move the pointer | The stone turns, slowly; four depths follow at different speeds |
| Tap or click | Another stone: fade to dark, draw a new one, fade back in (so does `N`) |
| Turn with your phone | Like scanning a room: the stone is bigger than the screen, and the phone is a window onto it. Turn and the stone turns with you, almost one to one (56° of turning carries it one screen across), so you see more of it. Looking up or down works too. It follows where the back of the phone points, so it behaves the same held upright or sideways, and turning the phone in its own plane (upright to sideways) moves nothing |
| Tilt your phone | The colours play, livelier than a pointer makes them. Hold still and the colour settles, while the place you are looking stays put. A hand's little tremors are ignored, so nothing fidgets |
| Walk | Every real step you take carries you a stride further in, the near layers faster than the far ones, so you feel yourself travelling through it. Steps are counted from the accelerometer, and only a steady rhythm counts (about four steps, a few seconds, before it believes you): standing, turning the phone, tremor and the odd jolt add nothing, though a deliberate steady shake does count as walking. It cannot tell forwards from backwards |
| Phone permission | Android just works. iPhones ask once, through a small "Enable motion" button. Until motion is on, dragging a finger steers it |
| Leave it alone | Colour drifts and the shafts of light slide and breathe, very slowly |
| `?seed=123456` | A specific stone (the console prints the address of every stone drawn) |
| `?palette=Welo` | Force a palette, by name or number (0 to 5) |
| `?dpr=1` · `?pixels=1500000` | Cap the render resolution, or the pixels drawn (phones draw at up to 2x, others 1.5x, and the stone steps down by itself if the GPU can't keep up) |
| `?debug` | A small readout on the phone: how many orientation and motion readings arrive per second, how hard you are bouncing, steps counted, where it is looking. If a sensor shows "none yet", the browser is not giving it to the page (it needs HTTPS and motion access) |
| `?stride=0.2` | How far one step carries you, in screen heights (default 0.16) |

**Every visit draws a new stone**: a palette, a pattern and a direction for the light, and it
never repeats the palette of the visit before (remembered in `localStorage`, nothing is sent
anywhere). One integer seed fixes all of it.

It is responsive: the footer is three columns on wide or short screens and a centred stack on
narrow ones, respects phone safe areas, and the stone fills any shape of window. It times a few
real frames while the screen is still dark and starts at a resolution your GPU can hold, then
steps down if it ever can't keep 60 fps. `prefers-reduced-motion` eases all motion to 30%.

In the console, `opal.config` is live. Try `opal.config.rays = 0`, `opal.config.brilliance = 1.6`,
`opal.config.iridescence = 0` or `opal.config.tilt = 0.2` to feel what each knob does. For the phone,
`opal.config.lookFov` is how many degrees of turning carry the stone one screen across (smaller turns
it faster), `phoneTilt` and `phoneShift` set how lively the tilt is, and `stride` how far one step carries you.
`opal.set(123456, 'Welo')` shows a stone straight away.

## The stones

| Palette | Plays |
|---|---|
| Welo | emerald and teal over indigo |
| Coober Pedy | crystal blue and violet |
| Lightning Ridge | near-black navy, green and blue, a spark of red |
| Queretaro | rose and amber over garnet |
| Virgin Valley | orchid and violet over plum |
| Mintabie | lagoon green and gold |

(Named for where opals are found; the colours are inspired by them, not measured from them.)

| Pattern | Looks like |
|---|---|
| harlequin | broad, near-regular patches |
| flagstone | irregular plates |
| ribbon | domains stretched into straw-like bands |
| pinfire | small, dense, quieter |

## Files

```
index.html        the page: one canvas, a wordmark, a few words
css/style.css     no-scroll frame, responsive footer, no-WebGL stand-in
js/spectrum.js    builds the spectral look-up texture (CIE colour matching, thin-film)
js/stones.js      the catalogue: palettes, patterns, the seeded generator
js/shaders.js     the GLSL: scene pass + post pass
js/opal.js        WebGL plumbing, calibration and every GSAP tween
vercel.json       makes browsers revalidate every file, so a new deploy shows without a hard reload
```

Where to change the look: palettes and patterns in `js/stones.js` (wavelengths in nm); the
`Mosaic(...)` lines in `main()` of `js/shaders.js` set each depth's scale, flash and softness.

## Deploy on Vercel

Set the project's **Root Directory** to this folder (`opal`), or drag the folder into Vercel.
There is no build step. `vercel.json` sends `Cache-Control: public, max-age=0, must-revalidate`
on everything: the browser may keep a copy, but must ask first, so a new deploy shows on the
next visit and unchanged files come back as a quick 304. No hard reload needed.

---

## Arts, styles and techniques

### Optics it imitates (what an opal actually does)

- **Play-of-colour**, the signature of precious opal
- **Bragg diffraction / 3-D diffraction grating**: silica spheres stacked in a lattice act as a
  *photonic crystal*; each domain reflects one narrow band, `λ = 2·n·d·cos α`, so its hue shifts
  as the angle to the light changes
- **Domains** (grains) and their patterns: **mosaic / flagstone**, **harlequin**, **pinfire**,
  **rolling flash**, **straw / ribbon** striations
- **Second-order colour**: a second lattice plane reflecting a second band, so red with a little
  violet reads as **magenta** and violet with a little red as **orchid**
- **Flash** and **brilliance**: a domain lights up when its lattice planes line up with the
  half-vector between light and eye
- **Iridescence**: a **thin-film interference** sheen (**Newton's colours**) that slides with the
  viewing angle, and a rainbow drifting across every facet
- **Prismatic dispersion**: light splitting into a thread of spectrum along the soft **bevels** of
  feathered facet walls, and at the edges of the shafts (crisp walls are left plain: a hard bright
  line looks like nothing inside an opal)
- **Opalescence**: the milky scatter of the body (Rayleigh / Mie scattering, the **Tyndall effect**)
- **Black-opal body tone** and **potch** (the dark, colourless stretches that make colour glow)
- **Light shafts**: a few broad, soft **crepuscular rays** ("god rays", **Tyndall beams**) falling
  through the stone the way sun falls through the water of a **cenote**; where light passes, the
  stone shines a little and plays other colours. They are light from above, so turning only slides them slowly, and moving
  never makes more of them

### Computer-graphics techniques

- **Fragment shader** in **WebGL2 / GLSL ES 3.00**, a full-screen triangle with no buffers,
  and a **two-pass pipeline** (scene, then post)
- **Procedural noise**: **value noise** with Perlin's **quintic fade**, **fractal Brownian motion
  (fBm)** with rotated octaves, Dave Hoskins' **hash without sine**, a seeded **mulberry32** generator
- **Domain warping** (Inigo Quilez)
- **Worley / cellular noise**: a **Voronoi tessellation**, blended across the wall between the two
  nearest cells so every wall can be crisp or feathered, and **anisotropic** (stretched) for ribbons
- **Spectral rendering**: the **CIE 1931** colour-matching functions (Wyman, Sloan & Shirley analytic
  fit), XYZ to linear sRGB, **gamut mapping**, baked into a **look-up texture** (RGBA16F)
- **Physically inspired shading**: Bragg's law plus a **Blinn half-vector** flash
- **Five depths**: a flowing bed, then far, mid, near and front mosaics, with **multi-plane
  parallax** and **lagged parallax** for the viscous feel
- **Volumetric light, faked**: soft shafts as low-frequency noise in angle space around a far source, chromatically split
- **Dome / stereographic lens mapping**, so the pattern swells, softens and shades toward the rim,
  leaving calm, open space around the sharper facets (a tall screen is measured a little by its own
  shape too, so the top and bottom of a phone are not left wholly in the dark)
- **Premultiplied alpha compositing**, **additive blending in linear light**, **soft-shoulder tone
  mapping**, a gentle **S-curve**, **sRGB** encoding
- **Bloom** from the **mip chain** (`textureLod`), thresholded; **radial chromatic aberration**;
  **vignette**; **depth-of-field-style edge softness**; a **focus pull** on entry
- **Triangular-PDF dithering** and faint **film grain**, so the dark never bands
- **Performance craft**: **early-out branching** (one domain away from walls, none where a plate is
  absent), a shared warp field, **startup GPU calibration**, a **pixel budget**, **dynamic resolution**,
  a 60 fps cap, **context-loss recovery**

### Motion design (GSAP)

- `gsap.ticker` as the render clock
- `gsap.quickTo`, a **damped follow** with `power3.out`, one lag per depth
- `gsap.timeline` for the entrance (exposure, focus, colour, then the light, then the words with a
  **stagger**); `fromTo` / `to`; `delayedCall` to let the pointer's energy fade
- **Yoyo sine loops** (`repeat: -1`, `yoyo: true`, `sine.inOut`) of unrelated lengths
  (19, 23, 29, 31, 37, 67, 150 s), random start phase via `totalTime`
- `gsap.utils` (`clamp`, `random`, `toArray`)
- Principles: **slow-in / slow-out**, **follow-through and overlapping action**, **ambient (idle)
  motion**; **phasing** in the sense of Steve Reich's tape loops

### Web craft

- **Responsive design**: CSS grid footer that changes shape, `clamp()` type, `env(safe-area-inset-*)`,
  `dvh`-safe full-bleed canvas, pointer and touch parity, double tap
- **Device Orientation API** (the phone's gyroscope and magnetometer): a **world-locked "magic window"**,
  as in AR and 360-degree viewers. The three Euler angles the browser reports (Z-X'-Y'') are turned
  straight into a **rotation matrix** and never used as angles again: held upright or sideways the angles
  are ambiguous and leap about (**gimbal lock**, and the flip of gamma at 90 degrees), while the matrix is
  always smooth. The view is the direction the back of the phone points: its heading is counted a reading
  at a time, so it **unwraps** through full turns, and it is weighted down toward the floor and ceiling,
  where a heading means little; a roll about the viewing axis moves nothing. It pans an **unbounded
  procedural stone** (noise and Voronoi never repeat, so there is always more to see). Tilt is how the
  screen's normal leans from a slow "rest" follower (so holding still lets the colour settle), measured
  along the screen's own right and up, which makes it the same in any orientation; the iOS permission
  prompt sits behind a button. Sensors need HTTPS (or localhost). A **dead-band** (hysteresis) ignores
  hand tremor, so the stone drifts, never fidgets
- **Pedometer**: the accelerometer's magnitude (unchanged by how the phone is turned) as a fraction of
  gravity (so it is unit-free), **band-passed** with two exponential filters (tremor out, arm sway out),
  with **peak detection** against a bar that follows the recent peak strength (so a careful hand and a
  swinging pocket both count, and the weaker foot as well as the stronger), **hysteresis** and an
  adaptive **refractory period** against double bumps, and a **rhythm test** on the median gap (a missed or
  doubled step is forgiven, a shake is not a rhythm). Each step adds a stride of travel with
  **depth-dependent parallax**
- **Progressive enhancement**: `<noscript>` and a CSS gradient stand-in; `prefers-reduced-motion`
- **Cache control** for static hosting (`Cache-Control: max-age=0, must-revalidate`)

### Art and design lineage (influences, not code)

- **Generative art** / **creative coding** / **shader art** (demoscene tradition)
- **Light and Space** (James Turrell's Ganzfeld rooms, Robert Irwin, Helen Pashgian)
- **Lumia**, the art of light (Thomas Wilfred's Clavilux)
- **Color Field** painting (Rothko's luminous fields)
- **Macro gem photography**, soft focus, **bokeh**, underwater and cave photography (the cenote)
- The **iridescent / aurora-gradient** look in interface design
- **Minimalism**, **zero-UI**, **calm technology** (Weiser & Brown), the **slow web**

## Credits

By [Miguel Bastida](https://mbasval.com) · [GSAP](https://gsap.com) · CIE fit: Wyman, Sloan & Shirley,
*Simple Analytic Approximations to the CIE XYZ Color Matching Functions*, JCGT 2013 · hash: Dave
Hoskins · domain warping and Voronoi ideas: Inigo Quilez
