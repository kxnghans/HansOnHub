/*
 * Zero-dependency WebGL2 optical caustic and light-ray ambient field for #home.
 * Strictly follows Polite GPU Lifecycle: DPR <= 1.5, pauses off-screen via
 * IntersectionObserver and on tab hide via visibilitychange, renders a single
 * calm frame under prefers-reduced-motion, adapts live to Dark/Light theme,
 * and falls back silently to pure CSS when WebGL2 is unavailable.
 */

const VERTEX_SRC = `#version 300 es
precision mediump float;
out vec2 v_uv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  v_uv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT_SRC = `#version 300 es
precision mediump float;
in vec2 v_uv;
out vec4 fragColor;
uniform float u_time;
uniform vec2 u_resolution;
uniform float u_isLight;

void main() {
  vec2 uv = v_uv;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 p = vec2((uv.x - 0.64) * aspect, uv.y - 0.50);

  /* Seamless-loop gentle optical interference caustic waves. */
  float t = u_time * 0.24;
  float w1 = sin(p.x * 3.1 + p.y * 1.9 + t) * 0.5 + 0.5;
  float w2 = sin(p.x * 2.2 - p.y * 3.4 - t * 0.82 + w1 * 1.35) * 0.5 + 0.5;
  float caustic = pow(w1 * w2, 2.2);

  /* Soft diagonal optical ray passing behind the gate aperture. */
  float ray = exp(-abs(p.y * 1.35 - p.x * 0.28 + sin(t * 0.55) * 0.08) * 3.4);
  float radial = exp(-dot(p * vec2(0.75, 1.05), p * vec2(0.75, 1.05)) * 1.85);
  float edgeFade = smoothstep(0.0, 0.18, uv.x) * smoothstep(1.0, 0.82, uv.x)
                 * smoothstep(0.0, 0.22, uv.y) * smoothstep(1.0, 0.78, uv.y);

  float field = (caustic * 0.62 + ray * 0.38) * radial * edgeFade;

  /* Premultiply RGB by alpha so compositing with premultipliedAlpha: true stays whisper-soft and transparent at edges. */
  vec3 darkTint = vec3(0.482, 0.910, 0.800);
  vec3 lightTint = vec3(0.082, 0.380, 0.302);
  vec3 color = mix(darkTint, lightTint, u_isLight);
  float maxAlpha = mix(0.145, 0.085, u_isLight);
  float alpha = clamp(field * maxAlpha, 0.0, maxAlpha);
  fragColor = vec4(color * alpha, alpha);
}`;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const MAX_DPR = 1.5;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) {
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function isLightThemeActive() {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "light") {
    return true;
  }
  if (explicit === "dark") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: light)").matches;
}

/* Mount the WebGL2 ambient shader inside containerEl and return a leak-free cleanup hook. */
export function mountAmbientShader(containerEl) {
  if (!(containerEl instanceof HTMLElement)) {
    return () => {};
  }

  const canvas = document.createElement("canvas");
  canvas.className = "hero-ambient-canvas";
  canvas.setAttribute("aria-hidden", "true");

  let gl = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: "low-power",
      preserveDrawingBuffer: false,
    });
  } catch {
    gl = null;
  }

  if (!gl) {
    return () => {};
  }

  const program = createProgram(gl);
  if (!program) {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return () => {};
  }

  containerEl.prepend(canvas);

  const uTimeLoc = gl.getUniformLocation(program, "u_time");
  const uResLoc = gl.getUniformLocation(program, "u_resolution");
  const uLightLoc = gl.getUniformLocation(program, "u_isLight");
  const reducedMotionMql = window.matchMedia(REDUCED_MOTION_QUERY);

  let rafId = null;
  let isVisibleInViewport = true;
  let isDisposed = false;
  let elapsedSec = 2.4;
  let lastFrameMs = 0;

  function syncCanvasSize() {
    if (isDisposed) {
      return;
    }
    const rect = containerEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
  }

  function drawFrame(timeSec) {
    if (isDisposed || gl.isContextLost()) {
      return;
    }
    syncCanvasSize();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniform1f(uTimeLoc, timeSec);
    gl.uniform2f(uResLoc, canvas.width, canvas.height);
    gl.uniform1f(uLightLoc, isLightThemeActive() ? 1.0 : 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function stopLoop() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameMs = 0;
  }

  function tick(nowMs) {
    rafId = null;
    if (isDisposed || !isVisibleInViewport || document.hidden || reducedMotionMql.matches) {
      return;
    }
    if (lastFrameMs > 0) {
      elapsedSec += Math.min((nowMs - lastFrameMs) / 1000, 0.1);
    }
    lastFrameMs = nowMs;
    drawFrame(elapsedSec);
    rafId = window.requestAnimationFrame(tick);
  }

  function syncPlayback() {
    if (isDisposed) {
      return;
    }
    if (reducedMotionMql.matches) {
      stopLoop();
      drawFrame(2.4);
      return;
    }
    if (isVisibleInViewport && !document.hidden) {
      if (rafId === null) {
        lastFrameMs = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    } else {
      stopLoop();
    }
  }

  const handleVisibility = () => syncPlayback();
  const handleTheme = () => {
    drawFrame(elapsedSec);
    syncPlayback();
  };
  const handleResize = () => {
    drawFrame(elapsedSec);
  };

  /* Pause off-screen rendering automatically via IntersectionObserver. */
  const io =
    typeof window.IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            const entry = entries[0];
            isVisibleInViewport = entry ? entry.isIntersecting : true;
            syncPlayback();
          },
          { threshold: 0.01 }
        )
      : null;
  io?.observe(containerEl);

  const ro =
    typeof window.ResizeObserver === "function"
      ? new ResizeObserver(() => handleResize())
      : null;
  ro?.observe(containerEl);

  /* Track theme attribute changes even if triggered outside hansonhub:themechange. */
  const mo =
    typeof window.MutationObserver === "function"
      ? new MutationObserver(() => handleTheme())
      : null;
  mo?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  document.addEventListener("visibilitychange", handleVisibility);
  window.addEventListener("hansonhub:themechange", handleTheme);
  window.addEventListener("resize", handleResize, { passive: true });
  reducedMotionMql.addEventListener("change", syncPlayback);

  /* Render first calm frame immediately, then animate if policy permits. */
  drawFrame(elapsedSec);
  syncPlayback();

  return function cleanupAmbientShader() {
    if (isDisposed) {
      return;
    }
    isDisposed = true;
    stopLoop();
    io?.disconnect();
    ro?.disconnect();
    mo?.disconnect();
    document.removeEventListener("visibilitychange", handleVisibility);
    window.removeEventListener("hansonhub:themechange", handleTheme);
    window.removeEventListener("resize", handleResize);
    reducedMotionMql.removeEventListener("change", syncPlayback);
    try {
      gl.deleteProgram(program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // Ignore WebGL teardown errors if context was already reclaimed.
    }
    canvas.remove();
  };
}
