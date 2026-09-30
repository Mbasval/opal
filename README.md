# Opal

A single screen, no scrolling: the inside of an opal. Slow colour lives in the dark,
the pointer turns the stone a few degrees, and when nobody is touching it the light
still drifts, barely.

## Run it

Open `index.html` in a browser. It needs a connection once, to load GSAP from cdnjs.
WebGL2 draws the stone; without it a quiet gradient stand-in appears instead.

To run it offline, save `gsap.min.js` (3.13) into `js/` and point the first `<script>`
in `index.html` at it.

## Use it

| | |
|---|---|
| Move the pointer (or drag a finger) | The stone turns; three depths follow at different speeds |
| Leave it alone | Colour and light keep drifting, very slowly |
| `N` | Another stone: fade to dark, re-seed, fade back in |
| `?seed=12.4` | A specific stone |
| `?dpr=1` | Cap the render resolution (× CSS pixels). Default 1.25 |

It steps its own resolution down if the GPU can't hold 60 fps, and eases motion to 30%
under `prefers-reduced-motion`.

In the console, `opal.config` is live. Try `opal.config.tilt = 0.2`, `opal.config.glow = 0.9`
or `opal.config.idle = 0.5` to feel what each knob does.

## Files

```
index.html        the page: one canvas, one word
css/style.css     no-scroll frame, wordmark, no-WebGL stand-in
js/spectrum.js    builds the spectral look-up texture (CIE colour matching, thin-film)
js/shaders.js     the GLSL: scene pass + post pass
js/opal.js        WebGL plumbing and every GSAP tween
```

Where to change the look: the `Mosaic(...)` lines in `main()` of `shaders.js` set each
depth's scale, palette (`lamMin`, `lamSpan`, in nm) and how sharply domains flash.

---

## Arts, styles and techniques

### Optics it imitates (what an opal actually does)

- **Play-of-colour**, the signature of precious opal
- **Bragg diffraction / 3-D diffraction grating**: silica spheres stacked in a lattice
  act as a *photonic crystal*; each domain reflects one narrow band,
  `λ = 2·n·d·cos α`, so its hue shifts as the angle to the light changes
- **Domains** (grains) and their patterns: **mosaic / flagstone**, **harlequin**-style
  patches, **pinfire** (tiny sparks), **rolling flash** (a broad band of colour that sweeps
  across), **straw / ribbon** striations
- **Flash**: a domain lights up when its lattice planes line up with the half-vector
  between light and eye
- **Opalescence**: the milky scatter of the body (Rayleigh / Mie scattering, the
  **Tyndall effect**)
- **Black-opal body tone** and **potch** (the dark, colourless stretches that make the
  colour glow)
- **Thin-film interference** (**Newton's colours**) for the hairline **veils** that run
  along fractures
- **Chromatic dispersion**, a hair of it, toward the rim

### Computer-graphics techniques

- **Fragment shader** in **WebGL2 / GLSL ES 3.00**, a full-screen triangle with no buffers,
  and a **two-pass pipeline** (scene, then post)
- **Procedural noise**: **value noise** with Perlin's **quintic fade**, **fractal Brownian
  motion (fBm)** with rotated octaves, Dave Hoskins' **hash without sine**
- **Domain warping** (Inigo Quilez)
- **Worley / cellular noise**: a **Voronoi tessellation**, blended across the wall between
  the two nearest cells so every wall can be crisp or feathered
- **Spectral rendering**: the **CIE 1931** colour-matching functions (Wyman, Sloan &
  Shirley analytic fit), XYZ to linear sRGB, **gamut mapping**, baked into a
  **look-up texture** (RGBA16F)
- **Physically inspired shading**: Bragg's law plus a **Blinn half-vector** flash
- **Multi-plane parallax** in three depths, and **lagged parallax** for the viscous feel
- **Dome / stereographic lens mapping**, so the pattern swells toward the rim like the
  inside of a sphere seen through a wide lens
- **Additive compositing in linear light**, **soft-shoulder tone mapping**, a gentle
  **S-curve**, **sRGB** encoding
- **Bloom** from the **mip chain** (`textureLod`), thresholded, screen-blended
- **Radial chromatic aberration**, **vignette**, **depth-of-field-style edge softness**,
  a **focus pull** on entry
- **Triangular-PDF dithering** and faint **film grain**, so the dark never bands
- **Adaptive resolution scaling**, DPR cap, 60 fps cap, **context-loss recovery**,
  **progressive enhancement** (CSS fallback), `prefers-reduced-motion`

### Motion design (GSAP)

- `gsap.ticker` as the render clock
- `gsap.quickTo`, a **damped follow** with `power3.out`, one lag per depth
- `gsap.timeline` for the entrance; `fromTo` / `to`; `delayedCall` to let the pointer's
  energy fade
- **Yoyo sine loops** (`repeat: -1`, `yoyo: true`, `sine.inOut`) of unrelated lengths
  (23, 31, 67, 19, 150 s), random start phase via `totalTime`
- `gsap.utils` (`clamp`, `random`, `toArray`)
- Principles: **slow-in / slow-out**, **follow-through and overlapping action**,
  **ambient (idle) motion**; **phasing** in the sense of Steve Reich's tape loops

### Art and design lineage (influences, not code)

- **Generative art** / **creative coding** / **shader art** (demoscene tradition)
- **Light and Space** (James Turrell's Ganzfeld rooms, Robert Irwin, Helen Pashgian)
- **Lumia**, the art of light (Thomas Wilfred's Clavilux)
- **Color Field** painting (Rothko's luminous fields)
- **Macro gem photography**, soft focus, **bokeh**
- The **iridescent / aurora-gradient** look in interface design
- **Minimalism**, **zero-UI**, **calm technology** (Weiser & Brown), the **slow web**

## Credits

[GSAP](https://gsap.com) · CIE fit: Wyman, Sloan & Shirley, *Simple Analytic Approximations
to the CIE XYZ Color Matching Functions*, JCGT 2013 · hash: Dave Hoskins · domain warping and
Voronoi ideas: Inigo Quilez
