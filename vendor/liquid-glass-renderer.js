/*
 * Liquid Glass Studio — local, dependency-free WebGL2 renderer.
 * Derived from iyinchao/liquid-glass-studio, MIT, Copyright (c) 2024 Charles Yin.
 * Source revision: 36e8ef2e512886605c488ad760f1899b909b64ee
 * https://github.com/iyinchao/liquid-glass-studio
 * LCH helpers: GLSL-Color-Functions, MIT, Copyright (c) 2022 Adam Lastowka.
 * See LIQUID-GLASS-STUDIO-LICENSE.txt, GLSL-COLOR-LICENSE.txt and README.md.
 *
 * Retains the upstream final-pass Snell refraction, RGB dispersion, LCH Fresnel,
 * directional glare, rounded-rectangle SDF, and contour-based dark edge.
 * Local changes: classic script, one source texture, transparent exterior,
 * physical-pixel antialiasing, fixed lighting reference height, no demo loop.
 */
(function (global) {
  'use strict';
  const VERTEX_SHADER = String.raw`#version 300 es

in vec4 a_position;
out vec2 v_uv;
// in vec4 a_color;

// out vec4 v_color;

void main() {
  v_uv = (a_position.xy + 1.0) * 0.5;
  gl_Position = a_position;
  // v_color = a_color;
}
`;
  const FRAGMENT_SHADER = String.raw`#version 300 es

precision highp float;

#define PI (3.14159265359)

const float N_R = 1.0 - 0.02;
const float N_G = 1.0;
const float N_B = 1.0 + 0.02;

in vec2 v_uv;
uniform sampler2D u_blurredBg;
uniform sampler2D u_bg;
uniform vec2 u_resolution;
uniform float u_dpr;
uniform vec2 u_mouse;
uniform vec2 u_mouseSpring;
uniform float u_mergeRate;
uniform float u_shapeWidth;
uniform float u_shapeHeight;
uniform float u_shapeRadius;
uniform vec4 u_cornerHorizontal;
uniform vec4 u_cornerVertical;
uniform vec4 u_tint;
uniform float u_refThickness;
uniform float u_refDistance;
uniform float u_refFactor;
uniform float u_refDispersion;
uniform float u_refFresnelRange;
uniform float u_refFresnelFactor;
uniform float u_refFresnelHardness;
uniform float u_darkEdgeWidth;
uniform float u_darkEdgeFactor;
uniform float u_darkEdgeSoftness;
uniform float u_darkEdgeFade;
uniform float u_darkEdgeRange;
uniform float u_darkEdgeLighting;
uniform int u_contourCount;
uniform vec4 u_contourPoints[128];
uniform float u_glareRange;
uniform float u_glareConvergence;
uniform float u_glareOppositeFactor;
uniform float u_glareFactor;
uniform float u_glareHardness;
uniform float u_glareAngle;
uniform int u_blurEdge;
uniform int u_showShape1;

uniform float u_lift;

out vec4 fragColor;

// Signed distance functions shared by the background and main passes.
// \`#include\`d into a shader that already declares \`#version\` / \`precision\`.
// Requires these uniforms to be declared by the includer:
//   float u_dpr; vec2 u_resolution; int u_showShape1;
//   float u_shapeWidth, u_shapeHeight, u_shapeRadius, u_mergeRate;

float sdCircle(vec2 p, float r) {
  return length(p) - r;
}

// Cubic transition in unit-radius coordinates. k=(b,c,d,extra extent).
vec2 transitionPosition(float t, vec4 k) {
  return vec2(k.x * (6.0 * t - 3.0 * t * t) + k.y * t * t * t, k.z * t * t * t);
}

vec2 transitionTangent(float t, vec4 k) {
  return vec2(6.0 * k.x * (1.0 - t) + 3.0 * k.y * t * t, 3.0 * k.z * t * t);
}

// Squared distance and outward signed projection; endpoints remain candidates.
vec2 transitionDistance(vec2 p, vec4 k) {
  vec2 end = vec2(3.0 * k.x + k.y, k.z);
  float low = 0.0;
  float high = 1.0;
  float t = 0.0;
  float best = 1e30;
  vec2 previous = vec2(0.0);
  // A short coarse search also handles points inside the curve's evolute.
  // A single endpoint derivative can miss the closest stationary point there.
  for (int i = 0; i < 8; i++) {
    float from = float(i) / 8.0;
    vec2 nextPoint = transitionPosition(from + 0.125, k);
    vec2 edge = nextPoint - previous;
    float along = clamp(dot(p - previous, edge) / max(dot(edge, edge), 1e-12), 0.0, 1.0);
    vec2 delta = p - mix(previous, nextPoint, along);
    float distance = dot(delta, delta);
    if (distance < best) {
      best = distance;
      t = from + along / 8.0;
      low = max(0.0, from - 0.125);
      high = min(1.0, from + 0.25);
    }
    previous = nextPoint;
  }
  for (int i = 0; i < 10; i++) {
    vec2 offset = transitionPosition(t, k) - p;
    vec2 tangent = transitionTangent(t, k);
    float f = dot(offset, tangent);
    if (f > 0.0) high = t;
    else low = t;
    vec2 second = vec2(-6.0 * k.x + 6.0 * k.y * t, 6.0 * k.z * t);
    float derivative = dot(tangent, tangent) + dot(offset, second);
    float next = t - f / max(derivative, 0.00000001);
    if (abs(next - t) < 0.0000005) break;
    if (next <= low || next >= high || derivative <= 0.0) next = 0.5 * (low + high);
    t = next;
  }
  vec2 offset = p - transitionPosition(t, k);
  vec2 tangent = transitionTangent(t, k);
  vec2 result = vec2(dot(offset, offset), dot(offset, vec2(tangent.y, -tangent.x)));
  if (dot(p, p) < result.x) result = vec2(dot(p, p), -p.y);
  vec2 endOffset = p - end;
  if (dot(endOffset, endOffset) < result.x) {
    result = vec2(dot(endOffset, endOffset), dot(endOffset, vec2(k.z, -k.y)));
  }
  return result;
}

float continuousRoundedRectSDF(vec2 p, vec2 halfSize, float radius) {
  p = abs(p);
  if (radius < 0.0000001) {
    vec2 d = p - halfSize;
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
  }
  // Every candidate is measured in the same Euclidean metric, including fusion/shadows.
  p /= radius;
  halfSize /= radius;
  vec4 top = u_cornerHorizontal;
  vec4 side = u_cornerVertical;
  vec2 start = max(halfSize - vec2(1.0) - vec2(top.w, side.w), vec2(0.0));
  vec2 topOffset = p - vec2(clamp(p.x, 0.0, start.x), halfSize.y);
  vec2 nearest = vec2(dot(topOffset, topOffset), topOffset.y);
  vec2 sideOffset = p - vec2(halfSize.x, clamp(p.y, 0.0, start.y));
  if (dot(sideOffset, sideOffset) < nearest.x) nearest = vec2(dot(sideOffset, sideOffset), sideOffset.x);

  vec2 radial = p - (halfSize - vec2(1.0));
  vec2 sideNormal = vec2(1.0, 0.0);
  vec2 topNormal = vec2(0.0, 1.0);
  if (side.z > 0.0) sideNormal = normalize(vec2(side.y, side.z));
  if (top.z > 0.0) topNormal = normalize(vec2(top.z, top.y));
  vec2 circlePoint = radial / max(length(radial), 0.0000001);
  if (sideNormal.x * radial.y - sideNormal.y * radial.x < 0.0) circlePoint = sideNormal;
  else if (radial.x * topNormal.y - radial.y * topNormal.x < 0.0) circlePoint = topNormal;
  else if (dot(radial, radial) < 0.000000000001) circlePoint = sideNormal;
  vec2 circleOffset = radial - circlePoint;
  vec2 circleCandidate = vec2(dot(circleOffset, circleOffset), dot(circleOffset, circlePoint));
  if (circleCandidate.x < nearest.x) nearest = circleCandidate;

  if (top.z > 0.0) {
    vec2 query = vec2(p.x - start.x, halfSize.y - p.y);
    vec2 extent = vec2(3.0 * top.x + top.y, top.z);
    vec2 boxOffset = max(max(-query, query - extent), vec2(0.0));
    if (dot(boxOffset, boxOffset) < nearest.x) {
      vec2 candidate = transitionDistance(query, top);
      if (candidate.x < nearest.x) nearest = candidate;
    }
  }
  if (side.z > 0.0) {
    vec2 query = vec2(p.y - start.y, halfSize.x - p.x);
    vec2 extent = vec2(3.0 * side.x + side.y, side.z);
    vec2 boxOffset = max(max(-query, query - extent), vec2(0.0));
    if (dot(boxOffset, boxOffset) < nearest.x) {
      vec2 candidate = transitionDistance(query, side);
      if (candidate.x < nearest.x) nearest = candidate;
    }
  }
  return sqrt(max(nearest.x, 0.0)) * (nearest.y < 0.0 ? -1.0 : 1.0) * radius;
}

float smin(float a, float b, float k) {
  if (k <= 0.0) return min(a, b);
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

vec2 shapeDistances(vec2 p1, vec2 p2, vec2 p) {
  vec2 p1n = p1 + p / u_resolution.y;
  vec2 p2n = p2 + p / u_resolution.y;

  float d1 = u_showShape1 == 1 ? sdCircle(p1n, 100.0 * u_dpr / u_resolution.y) : 1.0;
  float d2 = continuousRoundedRectSDF(
    p2n,
    vec2(u_shapeWidth, u_shapeHeight) * (0.5 * u_dpr / u_resolution.y),
    u_shapeRadius * u_dpr / u_resolution.y
  );

  return vec2(d1, d2);
}

float mainSDF(vec2 p1, vec2 p2, vec2 p) {
  vec2 distances = shapeDistances(p1, p2, p);
  return smin(distances.x, distances.y, u_mergeRate);
}

// Math helpers shared across shader passes.
// \`#include\`d into a shader that already declares \`#version\` / \`precision\`.

// asin with domain-clamped input. Plain asin(x) is undefined for |x| > 1 in
// GLSL (drivers may return NaN or an out-of-range value), which corrupts the
// refraction edge just outside the shape where x_R_ratio > 1. Clamping keeps
// the result well-defined and matches the WebGPU backend.
float safeAsin(float x) {
  return asin(clamp(x, -1.0, 1.0));
}


vec2 getNormal(vec2 p1, vec2 p2, vec2 p) {
  // 使用场景尺度自适应的 eps
  vec2 h = vec2(max(abs(dFdx(p.x)), 0.0001), max(abs(dFdy(p.y)), 0.0001));

  vec2 grad =
    vec2(
      mainSDF(p1, p2, p + vec2(h.x, 0.0)) - mainSDF(p1, p2, p - vec2(h.x, 0.0)),
      mainSDF(p1, p2, p + vec2(0.0, h.y)) - mainSDF(p1, p2, p - vec2(0.0, h.y))
    ) /
    (2.0 * h);

  // return normalize(grad);
  return grad * 1.414213562 * 1000.0;
}

// Color space conversions: HSV / sRGB / linear RGB / XYZ / Lab / LCH.
// Pure helper functions (no uniforms) — meant to be \`#include\`d into a shader
// that already declares \`#version\` and \`precision\`.
// LCH stack from https://github.com/Rachmanin0xFF/GLSL-Color-Functions/blob/main/color-functions.glsl

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

//                          0.3127/0.3290  1.0  (1.0-0.3127-0.3290)/0.329
const vec3 D65_WHITE = vec3(0.95045592705, 1.0, 1.08905775076);
//                          0.3457/0.3585  1.0  (1.0-0.3457-0.3585)/0.3585
const vec3 D50_WHITE = vec3(0.96429567643, 1.0, 0.82510460251);
vec3 WHITE = D65_WHITE;
const mat3 RGB_TO_XYZ_M = mat3(
  0.4124, 0.3576, 0.1805,
  0.2126, 0.7152, 0.0722,
  0.0193, 0.1192, 0.9505
);
const mat3 XYZ_TO_XYZ50_M = mat3(
   1.0479298208405488  ,  0.022946793341019088, -0.05019222954313557 ,
   0.029627815688159344,  0.990434484573249   , -0.01707382502938514 ,
  -0.009243058152591178,  0.015055144896577895,  0.7518742899580008
);
const mat3 XYZ_TO_RGB_M = mat3(
   3.2406255, -1.537208 , -0.4986286,
  -0.9689307,  1.8757561,  0.0415175,
   0.0557101, -0.2040211,  1.0569959
);
const mat3 XYZ50_TO_XYZ_M = mat3(
   0.9554734527042182  , -0.023098536874261423,  0.0632593086610217  ,
  -0.028369706963208136,  1.0099954580058226  ,  0.021041398966943008,
   0.012314001688319899, -0.020507696433477912,  1.3303659366080753
);
float UNCOMPAND_SRGB(float a) {
  return a > 0.04045
    ? pow((a + 0.055) / 1.055, 2.4)
    : a / 12.92;
}
float COMPAND_RGB(float a) {
  return a <= 0.0031308
    ? 12.92 * a
    : 1.055 * pow(a, 0.41666666666) - 0.055;
}
vec3 RGB_TO_XYZ(vec3 rgb) {
  return WHITE == D65_WHITE
    ? rgb * RGB_TO_XYZ_M
    : rgb * RGB_TO_XYZ_M * XYZ_TO_XYZ50_M;
}
vec3 SRGB_TO_RGB(vec3 srgb) {
  return vec3(UNCOMPAND_SRGB(srgb.x), UNCOMPAND_SRGB(srgb.y), UNCOMPAND_SRGB(srgb.z));
}
vec3 RGB_TO_SRGB(vec3 rgb) {
  return vec3(COMPAND_RGB(rgb.x), COMPAND_RGB(rgb.y), COMPAND_RGB(rgb.z));
}
vec3 SRGB_TO_XYZ(vec3 srgb) {
  return RGB_TO_XYZ(SRGB_TO_RGB(srgb));
}
float XYZ_TO_LAB_F(float x) {
  //          (24/116)^3                         1/(3*(6/29)^2)     4/29
  return x > 0.00885645167
    ? pow(x, 0.333333333)
    : 7.78703703704 * x + 0.13793103448;
}
vec3 XYZ_TO_LAB(vec3 xyz) {
  vec3 xyz_scaled = xyz / WHITE;
  xyz_scaled = vec3(
    XYZ_TO_LAB_F(xyz_scaled.x),
    XYZ_TO_LAB_F(xyz_scaled.y),
    XYZ_TO_LAB_F(xyz_scaled.z)
  );
  return vec3(
    116.0 * xyz_scaled.y - 16.0,
    500.0 * (xyz_scaled.x - xyz_scaled.y),
    200.0 * (xyz_scaled.y - xyz_scaled.z)
  );
}
vec3 SRGB_TO_LAB(vec3 srgb) {
  return XYZ_TO_LAB(SRGB_TO_XYZ(srgb));
}
vec3 LAB_TO_LCH(vec3 Lab) {
  return vec3(Lab.x, sqrt(dot(Lab.yz, Lab.yz)), atan(Lab.z, Lab.y) * 57.2957795131);
}
vec3 SRGB_TO_LCH(vec3 srgb) {
  return LAB_TO_LCH(SRGB_TO_LAB(srgb));
}
vec3 XYZ_TO_RGB(vec3 xyz) {
  return WHITE == D65_WHITE
    ? xyz * XYZ_TO_RGB_M
    : xyz * XYZ50_TO_XYZ_M * XYZ_TO_RGB_M;
}
vec3 XYZ_TO_SRGB(vec3 xyz) {
  return RGB_TO_SRGB(XYZ_TO_RGB(xyz));
}
float LAB_TO_XYZ_F(float x) {
  //                                     3*(6/29)^2         4/29
  return x > 0.206897
    ? x * x * x
    : 0.12841854934 * (x - 0.137931034);
}
vec3 LAB_TO_XYZ(vec3 Lab) {
  float w = (Lab.x + 16.0) / 116.0;
  return WHITE *
  vec3(LAB_TO_XYZ_F(w + Lab.y / 500.0), LAB_TO_XYZ_F(w), LAB_TO_XYZ_F(w - Lab.z / 200.0));
}
vec3 LAB_TO_SRGB(vec3 lab) {
  return XYZ_TO_SRGB(LAB_TO_XYZ(lab));
}
vec3 LCH_TO_LAB(vec3 LCh) {
  return vec3(LCh.x, LCh.y * cos(LCh.z * 0.01745329251), LCh.y * sin(LCh.z * 0.01745329251));
}
vec3 LCH_TO_SRGB(vec3 lch) {
  return LAB_TO_SRGB(LCH_TO_LAB(lch));
}


float vec2ToAngle(vec2 v) {
  if (dot(v, v) < 0.000000000001) return 0.0;
  float angle = atan(v.y, v.x);
  if (angle < 0.0) angle += 2.0 * PI;
  return angle;
}

vec4 getTextureDispersion(
  sampler2D tex1,
  sampler2D tex2,
  float mixRate,
  vec2 offset,
  float factor
) {
  vec4 pixel = vec4(1.0);

  float bgR = texture(tex1, v_uv + offset * (1.0 - (N_R - 1.0) * factor)).r;
  float bgG = texture(tex1, v_uv + offset * (1.0 - (N_G - 1.0) * factor)).g;
  float bgB = texture(tex1, v_uv + offset * (1.0 - (N_B - 1.0) * factor)).b;

  float blurR = texture(tex2, v_uv + offset * (1.0 - (N_R - 1.0) * factor)).r;
  float blurG = texture(tex2, v_uv + offset * (1.0 - (N_G - 1.0) * factor)).g;
  float blurB = texture(tex2, v_uv + offset * (1.0 - (N_B - 1.0) * factor)).b;

  pixel.r = mix(bgR, blurR, mixRate);
  pixel.g = mix(bgG, blurG, mixRate);
  pixel.b = mix(bgB, blurB, mixRate);

  return pixel;
}

// Local rectangle coordinates never change when shapes translate or merge.
vec2 rectangleContourPhase(vec2 pixel) {
  float bestDistance = 1e30;
  float fraction = 0.0;
  for (int i = 0; i < 128; i++) {
    if (i >= u_contourCount) break;
    vec4 a = u_contourPoints[i];
    int next = (i + 1) % u_contourCount;
    vec4 b = u_contourPoints[next];
    vec2 edge = b.xy - a.xy;
    float t = clamp(dot(pixel - a.xy, edge) / max(dot(edge, edge), 0.000001), 0.0, 1.0);
    vec2 offset = pixel - mix(a.xy, b.xy, t);
    float distance = dot(offset, offset);
    if (distance < bestDistance) {
      bestDistance = distance;
      // Unwrap before interpolation, including on long straight edges.
      fraction = mix(a.z, b.z + (next == 0 ? 1.0 : 0.0), t);
    }
  }
  float phase = 4.0 * PI * fraction;
  return vec2(cos(phase), sin(phase));
}

// Double-angle vectors encode the two opposite highlight peaks without a 0/2PI seam.
vec2 doublePhase(vec2 v, float denominator) {
  return vec2(v.x * v.x - v.y * v.y, 2.0 * v.x * v.y) / max(denominator, 1e-12);
}

void main() {
  vec2 u_resolution1x = u_resolution.xy / u_dpr;
  // center of shape 1
  vec2 p1 = (vec2(0, 0) - u_resolution.xy * 0.5) / u_resolution.y;
  // center of shape 2
  vec2 p2 = (vec2(0, 0) - u_mouseSpring) / u_resolution.y;
  // merged shape
  vec2 distances = shapeDistances(p1, p2, gl_FragCoord.xy);
  float merged = smin(distances.x, distances.y, u_mergeRate);


  // Normalize the SDF gradient so the border stays in CSS pixels, including at merged corners.
  vec2 sdfGradientVector = vec2(dFdx(merged), dFdy(merged));
  float sdfGradient = max(length(sdfGradientVector), 0.000001);
  float insideDistance = max(-merged / (sdfGradient * u_dpr), 0.0);
  float edgeSoftness = max(u_darkEdgeSoftness, 0.5 / u_dpr);
  float rimShade = 0.0;
  if (u_contourCount > 1 && u_darkEdgeWidth > 0.0 && u_darkEdgeFactor > 0.0 &&
      abs(merged) / (sdfGradient * u_dpr) < u_darkEdgeWidth + edgeSoftness + 2.0 / u_dpr) {
    // Use the same smooth-union weight as the silhouette.
    float h = u_mergeRate > 0.0
      ? clamp(0.5 + 0.5 * (distances.y - distances.x) / u_mergeRate, 0.0, 1.0)
      : step(distances.x, distances.y);
    if (u_showShape1 != 1) h = 0.0;
    vec2 localCircle = (gl_FragCoord.xy - u_resolution * 0.5) / u_dpr;
    vec2 circlePhase = doublePhase(localCircle, dot(localCircle, localCircle));
    vec2 rectanglePhase = rectangleContourPhase((gl_FragCoord.xy - u_mouseSpring) / u_dpr);
    vec2 arcPhase = mix(rectanglePhase, circlePhase, h);

    vec2 dx = 0.5 * (shapeDistances(p1, p2, gl_FragCoord.xy + vec2(1.0, 0.0)) - shapeDistances(p1, p2, gl_FragCoord.xy - vec2(1.0, 0.0)));
    vec2 dy = 0.5 * (shapeDistances(p1, p2, gl_FragCoord.xy + vec2(0.0, 1.0)) - shapeDistances(p1, p2, gl_FragCoord.xy - vec2(0.0, 1.0)));
    vec2 circleGradient = vec2(dx.x, dy.x);
    vec2 rectangleGradient = vec2(dx.y, dy.y);
    vec2 gradient = mix(rectangleGradient, circleGradient, h);
    float reference = mix(length(rectangleGradient), length(circleGradient), h);
    // Preserve cancellation at the neck: normalizing this vector would amplify noise.
    vec2 physicalPhase = doublePhase(gradient, reference * reference);
    vec2 phase = mix(arcPhase, physicalPhase, clamp(u_darkEdgeLighting, 0.0, 1.0));
    float signal = dot(phase, vec2(cos(2.0 * u_glareAngle), -sin(2.0 * u_glareAngle)));
    float progress = acos(clamp(signal, -1.0, 1.0)) / PI;
    float arcRate = mix(u_contourPoints[0].w, 2.0 / (PI * 100.0), h);
    float coverage = clamp(u_darkEdgeRange, 0.0, 1.0);
    float fade = coverage * clamp(u_darkEdgeFade, 0.0, 1.0);
    float antialias = max(arcRate / u_dpr, 0.00001);
    rimShade = (1.0 - smoothstep(
      max(coverage - max(fade, antialias), 0.0),
      max(coverage, 0.00001),
      progress
    )) * step(0.00001, coverage);
  }
  // Arc-length coverage changes opacity; radial width remains fixed inside the outline.
  float darkEdgeOpacity = u_darkEdgeFactor * rimShade *
    step(0.0001, u_darkEdgeWidth) *
    (1.0 - smoothstep(
      max(u_darkEdgeWidth - edgeSoftness, 0.0),
      u_darkEdgeWidth + edgeSoftness,
      insideDistance
    ));

  vec4 outColor;

    if (merged < 0.005) {
      float nmerged = -1.0 * (merged * u_resolution1x.y);

      // calculate refraction edge factor:
      float x_R_ratio = 1.0 - nmerged / u_refThickness;
      float thetaI = safeAsin(pow(x_R_ratio, 2.0));
      float thetaT = safeAsin(1.0 / u_refFactor * sin(thetaI));
      float edgeFactor = -1.0 * tan(thetaT - thetaI);
      // Will have value > 0 inside of shape, force normalize here
      if (nmerged >= u_refThickness) {
        edgeFactor = 0.0;
      }

      if (edgeFactor <= 0.0) {
        outColor = texture(u_blurredBg, v_uv);
        outColor = mix(outColor, vec4(u_tint.r, u_tint.g, u_tint.b, 1.0), u_tint.a * 0.8);
      } else {
        // height of glass edge:
        // h = r - sqrt(r*r - x*x) // (0<=x<=r)
        float edgeH = nmerged / u_refThickness;
        // (u_refThickness - sqrt(u_refThickness * u_refThickness - nmerged * nmerged)) /
        // u_refThickness;
        // u_refThickness - pow(u_refThickness * u_refThickness - nmerged * nmerged, 0.5);
        // u_refThickness - pow(u_refThickness * u_refThickness - nmerged * nmerged, 0.5);
        // calculate parameters
        vec2 normal = getNormal(p1, p2, gl_FragCoord.xy);
        vec4 blurredPixel = getTextureDispersion(
          u_bg,
          u_blurredBg,
          u_blurEdge > 0
            ? 1.0
            : edgeH,
          -normal *
            edgeFactor *
            u_refDistance *
            u_dpr *
            vec2(
              u_resolution.y / (u_resolution1x.x * u_dpr), /* resolution independent */
              1.0
            ),
          u_refDispersion
        );

        // basic tint
        outColor = mix(blurredPixel, vec4(u_tint.r, u_tint.g, u_tint.b, 1.0), u_tint.a * 0.8);

        // add fresnel
        float fresnelFactor = clamp(
          pow(max(1.0 +
              merged * u_resolution1x.y / 1500.0 * pow(500.0 / u_refFresnelRange, 2.0) +
              u_refFresnelHardness, 0.0), 5.0),
          0.0,
          1.0
        );

        vec3 fresnelTintLCH = SRGB_TO_LCH(
          mix(vec3(1.0), vec3(u_tint.r, u_tint.g, u_tint.b), u_tint.a * 0.5)
        );
        fresnelTintLCH.x += 20.0 * fresnelFactor * u_refFresnelFactor;
        fresnelTintLCH.x = clamp(fresnelTintLCH.x, 0.0, 100.0);

        outColor = mix(
          outColor,
          vec4(LCH_TO_SRGB(fresnelTintLCH), 1.0),
          fresnelFactor * u_refFresnelFactor * 0.7 * length(normal) * u_resolution.y / 1000.0
        );

        // add glare
        float glareGeoFactor = clamp(
          pow(max(1.0 +
              merged * u_resolution1x.y / 1500.0 * pow(500.0 / u_glareRange, 2.0) +
              u_glareHardness, 0.0), 5.0),
          0.0,
          1.0
        );

        float glareAngle = (vec2ToAngle(normalize(normal)) - PI / 4.0 + u_glareAngle) * 2.0;
        int glareFarside = 0;
        if (
          glareAngle > PI * (2.0 - 0.5) && glareAngle < PI * (4.0 - 0.5) ||
          glareAngle < PI * (0.0 - 0.5)
        ) {
          glareFarside = 1;
        }
        float glareAngleFactor =
          (0.5 + sin(glareAngle) * 0.5) *
          (glareFarside == 1
            ? 1.2 * u_glareOppositeFactor
            : 1.2) *
          u_glareFactor;
        glareAngleFactor = clamp(pow(glareAngleFactor, 0.1 + u_glareConvergence * 2.0), 0.0, 1.0);

        vec3 glareTintLCH = SRGB_TO_LCH(
          mix(blurredPixel.rgb, vec3(u_tint.r, u_tint.g, u_tint.b), u_tint.a * 0.5)
        );
        glareTintLCH.x += 150.0 * glareAngleFactor * glareGeoFactor;
        glareTintLCH.y += 30.0 * glareAngleFactor * glareGeoFactor;
        glareTintLCH.x = clamp(glareTintLCH.x, 0.0, 120.0);

        float glareWeight = glareAngleFactor * glareGeoFactor * length(normal) * u_resolution.y / 1000.0;
        outColor = mix(
          outColor,
          vec4(LCH_TO_SRGB(glareTintLCH), 1.0),
          glareWeight
        );
      }
    } else {
      outColor = texture(u_bg, v_uv);
    }

    // The transparent angular plateau reproduces the original highlight exactly.
    outColor.rgb *= 1.0 - darkEdgeOpacity;


  // Local adaptation: the native HTML remains visible outside the lens.
  float coverage = 1.0 - smoothstep(-0.5 * sdfGradient, 0.5 * sdfGradient, merged);
  // Safari can composite straight-alpha canvas pixels as additive color.
  // Premultiply explicitly, including zero RGB outside the lens. Clamp before
  // multiplication because LCH highlights can exceed the displayable range.
  float alpha = clamp(coverage * u_lift, 0.0, 1.0);
  fragColor = alpha <= 0.0
    ? vec4(0.0)
    : vec4(clamp(outColor.rgb, 0.0, 1.0) * alpha, alpha);
}
`;
  // Upstream defaults, except this small control uses a 10px optical edge and
  // 0.016 refraction distance (22.6 CSS px maximum) instead of 20px and 0.05.
  const DEFAULT_OPTICS = Object.freeze({
    refThickness: 10,
    refDistance: 0.016,
    refFactor: 1.4,
    refDispersion: 7,
    refFresnelRange: 30,
    refFresnelFactor: 0.2,
    refFresnelHardness: 0.2,
    glareRange: 30,
    glareFactor: 0.9,
    glareHardness: 0.2,
    glareConvergence: 0.5,
    glareOppositeFactor: 0.8,
    glareAngle: 0,
    darkEdgeWidth: 1,
    darkEdgeFactor: 0.6,
    darkEdgeSoftness: 0,
    darkEdgeFade: 0.67,
    darkEdgeRange: 0.75,
    darkEdgeLighting: 0.25,
    tint: [1, 1, 1, 0]
  });

  // Upstream uses an adaptive continuous-corner contour. This page only needs
  // circular capsule corners; sample that exact circular perimeter and retain
  // the same unwrapped arc-length encoding consumed by the upstream shader.
  function buildContour(width, height, radius) {
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    const r = Math.max(0, Math.min(radius, halfWidth, halfHeight));
    const quarter = [{ x: halfWidth, y: 0, length: 0 }];
    const append = (x, y) => {
      const previous = quarter[quarter.length - 1];
      const distance = Math.hypot(x - previous.x, y - previous.y);
      if (distance > 0.000001) quarter.push({ x, y, length: previous.length + distance });
    };
    append(halfWidth, halfHeight - r);
    for (let i = 0; i <= 24; i++) {
      const angle = i * Math.PI / 48;
      append(halfWidth - r + r * Math.cos(angle), halfHeight - r + r * Math.sin(angle));
    }
    append(0, halfHeight);
    const quarterLength = quarter[quarter.length - 1].length;
    const segmentCount = quarter.length - 1;
    const points = new Float32Array(128 * 4);
    let count = 0;
    const write = (x, y, length) => {
      points[count * 4] = x;
      points[count * 4 + 1] = y;
      points[count * 4 + 2] = length / (4 * quarterLength);
      points[count * 4 + 3] = 1 / quarterLength;
      count++;
    };
    for (let i = 0; i < segmentCount; i++) {
      const p = quarter[i]; write(p.x, p.y, p.length);
    }
    for (let i = segmentCount; i > 0; i--) {
      const p = quarter[i]; write(-p.x, p.y, 2 * quarterLength - p.length);
    }
    for (let i = 0; i < segmentCount; i++) {
      const p = quarter[i]; write(-p.x, -p.y, 2 * quarterLength + p.length);
    }
    for (let i = segmentCount; i > 0; i--) {
      const p = quarter[i]; write(p.x, -p.y, 4 * quarterLength - p.length);
    }
    return { points, count };
  }

  function createRenderer(canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'low-power'
    });
    if (!gl) return null;

    const shaders = [];
    let program;
    let vertexArray;
    let vertexBuffer;
    let sourceTexture;
    let destroyed = false;
    let textureWidth = 0;
    let textureHeight = 0;
    let contourKey = '';
    const uniforms = new Map();

    const compile = (type, source) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Unable to create a Liquid Glass shader.');
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error('Liquid Glass shader: ' + gl.getShaderInfoLog(shader));
      }
      return shader;
    };

    const dispose = () => {
      if (destroyed) return;
      destroyed = true;
      if (sourceTexture) gl.deleteTexture(sourceTexture);
      if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
      if (vertexArray) gl.deleteVertexArray(vertexArray);
      if (program) gl.deleteProgram(program);
      shaders.forEach(shader => gl.deleteShader(shader));
      uniforms.clear();
    };

    try {
      const vertex = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
      const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      program = gl.createProgram();
      if (!program) throw new Error('Unable to create a Liquid Glass program.');
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error('Liquid Glass program: ' + gl.getProgramInfoLog(program));
      }
      gl.useProgram(program);
      const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < count; i++) {
        const info = gl.getActiveUniform(program, i);
        const name = info.name.replace(/\[0\]$/, '');
        uniforms.set(name, { type: info.type, location: gl.getUniformLocation(program, info.name) });
      }
      vertexArray = gl.createVertexArray();
      vertexBuffer = gl.createBuffer();
      sourceTexture = gl.createTexture();
      if (!vertexArray || !vertexBuffer || !sourceTexture) throw new Error('Unable to allocate Liquid Glass resources.');
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, 'a_position');
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } catch (error) {
      dispose();
      throw error;
    }

    function setUniform(name, value) {
      const uniform = uniforms.get(name);
      if (!uniform) return;
      const location = uniform.location;
      switch (uniform.type) {
        case gl.FLOAT: gl.uniform1f(location, value); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(location, value); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(location, value); break;
        case gl.INT:
        case gl.SAMPLER_2D: gl.uniform1i(location, value); break;
      }
    }

    setUniform('u_bg', 0);
    setUniform('u_blurredBg', 0);
    setUniform('u_mergeRate', 0);
    setUniform('u_showShape1', 0);
    setUniform('u_blurEdge', 0);
    setUniform('u_cornerHorizontal', [0, 0, 0, 0]);
    setUniform('u_cornerVertical', [0, 0, 0, 0]);

    return {
      gl,
      /**
       * Render synchronously. Geometry is top-left CSS pixels; source is a
       * matching opaque Canvas2D texture (normally rendered at the same DPR).
       * Optional optics uses DEFAULT_OPTICS keys; all factors use 0..1, angles
       * use radians. Source is uploaded each call to include current label color.
       */
      render({ source, width, height, lens, lift = 1, dpr = 1, optics = {} }) {
        if (destroyed || gl.isContextLost()) return false;
        if (!source || !lens || !(width > 0 && height > 0 && dpr > 0)) return false;
        const pixelWidth = Math.max(1, Math.round(width * dpr));
        const pixelHeight = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
          canvas.width = pixelWidth;
          canvas.height = pixelHeight;
        }
        gl.viewport(0, 0, pixelWidth, pixelHeight);
        gl.useProgram(program);
        gl.bindVertexArray(vertexArray);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        if (source.width !== textureWidth || source.height !== textureHeight) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
          textureWidth = source.width;
          textureHeight = source.height;
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
        }
        const w = Math.max(0.1, lens.width);
        const h = Math.max(0.1, lens.height);
        const radius = Math.max(0, Math.min(lens.radius ?? h / 2, w / 2, h / 2));
        const nextContourKey = [w, h, radius].join(',');
        if (nextContourKey !== contourKey) {
          const contour = buildContour(w, h, radius);
          setUniform('u_contourCount', contour.count);
          setUniform('u_contourPoints', contour.points);
          contourKey = nextContourKey;
        }
        setUniform('u_resolution', [pixelWidth, pixelHeight]);
        setUniform('u_dpr', dpr);
        setUniform('u_mouseSpring', [(lens.x + w / 2) * dpr, (height - lens.y - h / 2) * dpr]);
        setUniform('u_shapeWidth', w);
        setUniform('u_shapeHeight', h);
        setUniform('u_shapeRadius', radius);
        setUniform('u_lift', Math.max(0, Math.min(1, lift)));
        const material = Object.assign({}, DEFAULT_OPTICS, optics);
        material.refThickness = Math.max(0.01, material.refThickness);
        material.refFactor = Math.max(1, material.refFactor);
        material.refFresnelRange = Math.max(0.01, material.refFresnelRange);
        material.glareRange = Math.max(0.01, material.glareRange);
        Object.keys(DEFAULT_OPTICS).forEach(key => setUniform('u_' + key, material[key]));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return true;
      },
      getError() { return gl.getError(); },
      destroy: dispose
    };
  }

  global.LiquidGlassStudio = Object.freeze({ createRenderer, defaults: DEFAULT_OPTICS });
})(window);
