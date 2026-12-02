// The page's sky: one dithered cloud field, in the brand's greens, fixed behind the page and drawn
// in WebGL. It shows wherever the page is green (the hero and the close); the white sections in
// between are solid and cover it.
//
// Two things make it more than a backdrop:
// 1. It is the join between green and white. A bank of white cloud is drawn against the top edge
//    of the first white section and the bottom edge of the last one, so the white page grows out
//    of the clouds and dissolves back into them. The script tells the shader where those two edges
//    are on screen.
// 2. It changes as the page moves: from a fresh morning with low mist at the top of the hero to a
//    brighter, cloudier day as the app comes up, then, at the end, from a deep dusk to a night with
//    a few bright dots.
//
// Two passes: the clouds are worked out once per dot cell into a small texture (an ordered dither
// decides which cells take the next colour up), then the full-size pass draws each cell as a
// round-cornered dot. Nothing is drawn while only white sections are on screen. Without WebGL the
// page keeps its flat green grounds; with reduced motion the clouds hold still.

type Scene = { pal: [string, string, string, string]; cover: number; contrast: number; scale: number; band: number; calm: number };

const SCENES: Record<"dawn" | "day" | "dusk" | "night", Scene> = {
  // the top of the page: fresh green, mist low under the app, calm behind the headline
  dawn: { pal: ["#0a633d", "#0e7a4d", "#2f9a6b", "#d9f2e6"], cover: -0.08, contrast: 1.7, scale: 1.5, band: 0.5, calm: 0.36 },
  // as the app comes up: brighter, the clouds whiter and fuller
  day: { pal: ["#0c6f46", "#128a57", "#4fb487", "#ffffff"], cover: 0.03, contrast: 1.7, scale: 1.4, band: 0.45, calm: 0.22 },
  // the close as the white page lifts: deep green, the cloud high, never lighter than a mid green under white words
  dusk: { pal: ["#07502f", "#0b6a42", "#0e7a4d", "#37996d"], cover: 0.0, contrast: 1.8, scale: 1.3, band: -0.35, calm: 0 },
  // the very end: night, a few bright dots
  night: { pal: ["#04301e", "#07462c", "#0b6a42", "#63d3a6"], cover: -0.2, contrast: 1.9, scale: 1.9, band: -0.2, calm: 0 },
};

const hex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

// pass 1, one fragment per dot cell: the cloud value cut into four levels by an 8x8 ordered dither,
// and how much white bank this cell takes from the two edges of the white page
const CLOUDS = `precision highp float;
uniform vec2 uGrid; uniform float uTime; uniform float uScroll; uniform float uScale; uniform float uCover; uniform float uContrast; uniform float uBand; uniform float uCalm;
uniform float uEdgeTop; uniform float uEdgeBottom; uniform float uBandBottom;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++){ v += a * n(p); p = r * p * 2.03 + 11.7; a *= 0.5; } return v; }
float b2(vec2 a){ a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float b8(vec2 a){ return (b2(0.25*a)*0.25 + b2(0.5*a))*0.25 + b2(a); }
void main(){
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 uv = (cell + 0.5) / uGrid.y;                   // square units, 1 = the screen's height
  float y = (cell.y + 0.5) / uGrid.y;                  // 0 at the bottom of the screen, 1 at the top
  vec2 p = uv * uScale + vec2(uTime * 0.018, -uScroll * 0.22 * uScale);
  vec2 w = vec2(fbm(p + vec2(0.0, uTime * 0.01)), fbm(p + vec2(5.2, 1.3) - uTime * 0.012));
  float raw = fbm(p + 1.4 * w);
  float v = (raw - 0.5) * uContrast + 0.5 + uCover + uBand * (0.55 - y);
  // a calm, wide oval at the top centre, behind the headline
  vec2 cc = vec2(0.5 * uGrid.x / uGrid.y, 0.72);
  float k = length((uv - cc) * vec2(0.5, 1.2)) / 0.44;
  v -= uCalm * exp(-k * k);
  float lv = clamp(v, 0.0, 0.999) * 3.0;
  float base = floor(lv);
  float d = b8(cell);
  float on = fract(lv) > d + 0.004 ? 1.0 : 0.0;
  // the white bank: full at an edge of the white page, thinning away from it along the cloud's own shapes
  float rTop = 1.0 - smoothstep(0.0, 0.46, y - uEdgeTop);
  float rBot = 1.0 - smoothstep(0.0, uBandBottom, uEdgeBottom - y);
  float r = max(rTop, rBot);
  // billows: a slow, large noise pushes the bank's edge up and down; the last stretch against the page is solid
  float puff = fbm(vec2(uv.x * 1.3 + uTime * 0.012, uv.y * 0.9 - uScroll * 0.1) + 3.7);
  float bank = clamp(((r - 0.55) * 2.0 + (puff - 0.5) * 3.2 + (raw - 0.5) * 1.4 + 0.5) * smoothstep(0.0, 0.22, r) + smoothstep(0.78, 0.98, r), 0.0, 1.0);
  float code = bank * 2.0 - 1.0 > d ? 1.0 : (bank * 2.0 > d + 0.004 ? 0.5 : 0.0);
  gl_FragColor = vec4(base / 3.0, on, code, 1.0);
}`;

// pass 2, every screen pixel: its cell's level drawn as a dot of the next colour up on the level's own colour,
// then the bank: a white dot, or the whole cell white
const DOTS = `precision highp float;
uniform sampler2D uLevels; uniform vec2 uGrid; uniform float uCell; uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3;
vec3 pal(float i){ return i < 0.5 ? uC0 : i < 1.5 ? uC1 : i < 2.5 ? uC2 : uC3; }
void main(){
  vec2 g = gl_FragCoord.xy / uCell;
  vec4 L = texture2D(uLevels, (floor(g) + 0.5) / uGrid);
  float base = floor(L.r * 3.0 + 0.5);
  vec2 q = abs(fract(g) - 0.5);
  float d = length(max(q - 0.18, 0.0)) + min(max(q.x, q.y) - 0.18, 0.0);   // a rounded square
  float m = 1.0 - smoothstep(0.2 - 0.7 / uCell, 0.2 + 0.7 / uCell, d);
  vec3 c = mix(pal(base), pal(min(base + 1.0, 3.0)), L.g * m);
  c = mix(c, vec3(1.0), L.b > 0.75 ? 1.0 : (L.b > 0.25 ? m : 0.0));
  gl_FragColor = vec4(c, 1.0);
}`;

export function setupSky(): void {
  const html = document.documentElement;
  const hero = document.querySelector<HTMLElement>("[data-sky-hero]");
  const first = document.querySelector<HTMLElement>("[data-sky-from]");
  const last = document.querySelector<HTMLElement>("[data-sky-to]");
  const close = document.querySelector<HTMLElement>("[data-sky-close]");
  if (!hero || !first || !last || !close) return;
  const reducedQ = matchMedia("(prefers-reduced-motion: reduce)");

  const canvas = document.createElement("canvas");
  canvas.className = "sky";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: "low-power" });
  if (!gl) return;   // the page keeps its flat green grounds

  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    return s;
  };
  const program = (frag: string) => {
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(p, 0, "p");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
    return p;
  };
  let clouds: WebGLProgram, dots: WebGLProgram;
  try {
    clouds = program(CLOUDS);
    dots = program(DOTS);
  } catch {
    return;
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const fbo = gl.createFramebuffer();
  const u = (p: WebGLProgram, name: string) => gl.getUniformLocation(p, name);
  const U = {
    grid: u(clouds, "uGrid"), time: u(clouds, "uTime"), scroll: u(clouds, "uScroll"), scale: u(clouds, "uScale"),
    cover: u(clouds, "uCover"), contrast: u(clouds, "uContrast"), band: u(clouds, "uBand"), calm: u(clouds, "uCalm"),
    edgeTop: u(clouds, "uEdgeTop"), edgeBottom: u(clouds, "uEdgeBottom"), bandBottom: u(clouds, "uBandBottom"),
    dGrid: u(dots, "uGrid"), cell: u(dots, "uCell"), levels: u(dots, "uLevels"),
    c: [u(dots, "uC0"), u(dots, "uC1"), u(dots, "uC2"), u(dots, "uC3")],
  };

  let W = 0, H = 0, GW = 0, GH = 0, cellPx = 0;
  const resize = () => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const css = innerWidth < 640 ? 3.5 : 4;   // one dot cell, in CSS pixels
    W = Math.round(innerWidth * dpr);
    H = Math.round(innerHeight * dpr);
    cellPx = Math.round(css * dpr);   // whole pixels, or the dots smear
    GW = Math.ceil(W / cellPx);
    GH = Math.ceil(H / cellPx);
    canvas.width = W;
    canvas.height = H;
    canvas.style.height = `${innerHeight}px`;   // the shader measures in screen heights, so the canvas must be exactly one
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GW, GH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };

  // where the page is: which two scenes to blend, and where the white page's two edges sit on screen
  const state = () => {
    const vh = innerHeight;
    const top = first.getBoundingClientRect().top;         // the first white section's top edge
    const bottom = last.getBoundingClientRect().bottom;    // the last white section's bottom edge
    const inHero = top > 0;
    const inClose = bottom < vh;
    const heroT = smooth(clamp01(scrollY / Math.max(1, hero.offsetHeight - vh * 0.4)));
    const closeT = smooth(clamp01((vh - bottom) / Math.max(1, Math.min(vh, close.offsetHeight) * 0.9)));
    return {
      seen: inHero || inClose,
      inClose,
      a: inClose ? SCENES.dusk : SCENES.dawn,
      b: inClose ? SCENES.night : SCENES.day,
      t: inClose ? closeT : heroT,
      // screen fractions from the bottom; far off screen when the edge does not apply
      edgeTop: inClose ? -9 : 1 - top / vh,
      edgeBottom: inClose ? 1 - bottom / vh : 9,
    };
  };

  const start = performance.now();
  let held = 0;
  const draw = (now: number) => {
    const s = state();
    if (!s.seen) return false;
    const { a, b, t } = s;
    const time = reducedQ.matches ? held : (held = (now - start) / 1000);
    gl.useProgram(clouds);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, GW, GH);
    gl.uniform2f(U.grid, GW, GH);
    gl.uniform1f(U.time, time);
    gl.uniform1f(U.scroll, reducedQ.matches ? 0 : scrollY / innerHeight);
    gl.uniform1f(U.scale, mix(a.scale, b.scale, t));
    gl.uniform1f(U.cover, mix(a.cover, b.cover, t));
    gl.uniform1f(U.contrast, mix(a.contrast, b.contrast, t));
    gl.uniform1f(U.band, mix(a.band, b.band, t));
    gl.uniform1f(U.calm, mix(a.calm, b.calm, t));
    gl.uniform1f(U.edgeTop, s.edgeTop);
    gl.uniform1f(U.edgeBottom, s.edgeBottom);
    const band = mix(0.42, 0.16, s.inClose ? s.t : 0);   // the bank under the white page thins as the close opens
    gl.uniform1f(U.bandBottom, band);
    // the close's words stay out of the bank: they fade in below it
    if (s.inClose) {
      const cut = last.getBoundingClientRect().bottom - close.getBoundingClientRect().top;
      close.style.setProperty("--bank-a", `${Math.round(cut + band * innerHeight * 0.3)}px`);
      close.style.setProperty("--bank-b", `${Math.round(cut + band * innerHeight * 0.85)}px`);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(dots);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(U.levels, 0);
    gl.uniform2f(U.dGrid, GW, GH);
    gl.uniform1f(U.cell, cellPx);
    U.c.forEach((loc, k) => { const x = hex(a.pal[k]), y = hex(b.pal[k]); gl.uniform3f(loc, mix(x[0], y[0], t), mix(x[1], y[1], t), mix(x[2], y[2], t)); });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };

  // the clouds drift at about 30 frames a second while a green part of the page is on screen; a scroll draws at once
  let raf = 0, last30 = 0, dirty = true;
  const loop = (now: number) => {
    raf = 0;
    if (document.hidden) return;
    let seen = true;
    if (dirty || (!reducedQ.matches && now - last30 > 33)) { last30 = now; dirty = false; seen = draw(now); }
    if (seen && !reducedQ.matches) raf = requestAnimationFrame(loop);
  };
  const kick = () => { dirty = true; if (!raf) raf = requestAnimationFrame(loop); };

  document.body.prepend(canvas);
  html.classList.add("has-sky");
  resize();
  draw(performance.now());
  kick();
  addEventListener("scroll", kick, { passive: true });
  addEventListener("resize", () => { resize(); kick(); }, { passive: true });
  document.addEventListener("visibilitychange", kick);
  reducedQ.addEventListener?.("change", kick);
  new ResizeObserver(kick).observe(document.body);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; html.classList.remove("has-sky"); canvas.remove(); });
}
