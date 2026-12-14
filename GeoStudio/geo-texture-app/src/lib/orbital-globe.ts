import type { CustomLayerInterface, Map } from "maplibre-gl";

const vertexSource = `#version 300 es
precision highp float;

uniform mat4 u_globeMatrix;
out vec3 v_near;
out vec3 v_far;
flat out vec3 v_sun;

vec3 unproject(mat4 inverseGlobe, vec3 clipPoint) {
  vec4 world = inverseGlobe * vec4(clipPoint, 1.0);
  return world.xyz / world.w;
}

void main() {
  vec2 screen = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  mat4 inverseGlobe = inverse(u_globeMatrix);
  vec3 center = unproject(inverseGlobe, vec3(0.0, 0.0, -1.0));
  vec3 right = normalize(unproject(inverseGlobe, vec3(1.0, 0.0, -1.0)) - center);
  vec3 up = normalize(unproject(inverseGlobe, vec3(0.0, 1.0, -1.0)) - center);
  v_sun = normalize(0.88 * right + 0.29 * up + 0.28 * cross(right, up));
  v_near = unproject(inverseGlobe, vec3(screen, -1.0));
  v_far = unproject(inverseGlobe, vec3(screen, 0.0));
  gl_Position = vec4(screen, 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;

uniform float u_opacity;
uniform float u_pixelRatio;
in vec3 v_near;
in vec3 v_far;
flat in vec3 v_sun;
out vec4 outColor;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float dust(vec2 p) {
  vec2 id = floor(p);
  vec2 f = smoothstep(0.0, 1.0, fract(p));
  return mix(mix(hash(id), hash(id + vec2(1, 0)), f.x),
             mix(hash(id + vec2(0, 1)), hash(id + vec2(1, 1)), f.x), f.y);
}

vec3 stars(vec2 pixel, float spacing, float cutoff, float strength) {
  vec2 grid = pixel / spacing;
  vec2 cell = floor(grid);
  float seed = hash(cell);
  vec2 offset = 0.16 + 0.68 * vec2(hash(cell + 31.0), hash(cell + 59.0));
  float distanceToStar = length((fract(grid) - offset) * spacing);
  float brightness = pow(smoothstep(cutoff, 1.0, seed), 1.8);
  float core = 1.0 - smoothstep(0.14, 0.70 + 0.50 * brightness, distanceToStar);
  float halo = exp(-1.95 * distanceToStar) * brightness * 0.24;
  vec3 color = mix(vec3(0.58, 0.75, 1.0), vec3(1.0, 0.87, 0.70), hash(cell + 93.0));
  return color * (core + halo) * brightness * strength;
}

vec3 starfield(vec2 pixel) {
  float streak = (pixel.y - 0.47 * pixel.x) / 260.0 - 0.63;
  float haze = exp(-streak * streak * 2.3);
  haze *= dust(pixel / 122.0) * 0.65 + dust(pixel / 38.0) * 0.35;
  return vec3(0.008, 0.011, 0.023) + vec3(0.028, 0.029, 0.044) * haze
    + stars(pixel, 13.0, 0.58 - 0.25 * haze, 0.34)
    + stars(pixel + 281.0, 35.0, 0.54, 0.82);
}

void main() {
  // Limit the sky to rays that miss MapLibre's globe. The map supplies the surface.
  vec3 ray = normalize(v_far - v_near);
  float closest = -dot(v_near, ray);
  vec3 tangent = v_near + closest * ray;
  float radius = length(tangent);
  float edge = max(fwidth(radius), 0.0001);
  float skyAlpha = closest < 0.0 ? 1.0 : smoothstep(1.0 - edge, 1.0 + edge, radius);
  float innerAir = 0.0;
  vec3 airColor = vec3(0.32, 0.63, 1.0);
  vec3 sky = skyAlpha > 0.0 ? starfield(gl_FragCoord.xy / u_pixelRatio) : vec3(0.0);
  if (closest >= 0.0 && radius > 0.93 && radius < 1.16) {
    float side = 0.30 + 0.70 * smoothstep(-0.54, 0.65, dot(normalize(tangent), v_sun));
    float height = max(radius - 1.0, 0.0);
    float outerAir = (0.44 * exp(-height * 96.0) + 0.20 * exp(-height * 33.0))
      * (1.0 - smoothstep(0.10, 0.16, height));
    innerAir = 0.30 * exp(-max(1.0 - radius, 0.0) * 91.0) * side * (1.0 - skyAlpha);
    sky += airColor * outerAir * side;
  }
  outColor = vec4(sky * skyAlpha + airColor * innerAir, skyAlpha + innerAir) * u_opacity;
}`;

function createProgram(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  if (!program) return null;
  const sources = [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const;
  for (const [type, source] of sources) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return null;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  console.warn("GeoStudio globe shader:", gl.getProgramInfoLog(program));
  gl.deleteProgram(program);
  return null;
}

export function createGlobeAtmosphere(): CustomLayerInterface {
  let map: Map;
  let scene: ReturnType<typeof prepareScene> = null;
  let initialized = false;

  function prepareScene(gl: WebGL2RenderingContext) {
    const program = createProgram(gl);
    if (!program) return null;
    return {
      program, vao: gl.createVertexArray(),
      matrix: gl.getUniformLocation(program, "u_globeMatrix"),
      opacity: gl.getUniformLocation(program, "u_opacity"),
      pixelRatio: gl.getUniformLocation(program, "u_pixelRatio"),
    };
  }

  return {
    id: "globe-atmosphere",
    type: "custom",
    renderingMode: "2d",
    onAdd(instance) {
      map = instance;
      initialized = false;
    },
    render(gl, { defaultProjectionData }) {
      const fadeStart = Math.max(3.60, map.getMinZoom() + 0.58);
      const fadeEnd = Math.min(5.02, fadeStart + 1.05);
      const fade = Math.max(0, Math.min(1, (map.getZoom() - fadeStart) / (fadeEnd - fadeStart)));
      const opacity = 1 - fade * fade * (3 - 2 * fade);
      if (opacity <= 0 || defaultProjectionData.projectionTransition < 0.99 ||
          !(gl instanceof WebGL2RenderingContext)) return;

      if (!initialized) {
        initialized = true;
        scene = prepareScene(gl);
      }
      if (!scene) return;

      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(scene.program);
      gl.bindVertexArray(scene.vao);
      gl.uniformMatrix4fv(scene.matrix, false, defaultProjectionData.mainMatrix);
      gl.uniform1f(scene.opacity, opacity);
      gl.uniform1f(scene.pixelRatio, gl.drawingBufferWidth / Math.max(map.getCanvas().clientWidth, 1));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },
    onRemove(_map, gl) {
      if (!scene || !(gl instanceof WebGL2RenderingContext)) return;
      gl.deleteVertexArray(scene.vao);
      gl.deleteProgram(scene.program);
      scene = null;
    },
  };
}
