struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>, // xyz = world pos, w = intensity
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) depth: f32,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) depth: f32,
  @location(2) waveCrest: f32,
};

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  let t = frame.cameraPos.w;
  var p = in.pos;
  // Attenuate wave amplitude right at shoreline so water meets beaches smoothly
  let shoreDamp = smoothstep(-0.2, 1.8, in.depth);

  let w1 = sin(p.x * 0.28 + p.z * 0.14 + t * 1.9) * 0.09;
  let w2 = cos(p.z * 0.34 - p.x * 0.21 + t * 1.45) * 0.065;
  let w3 = sin((p.x + p.z) * 0.65 - t * 2.6) * 0.025;
  let wave = (w1 + w2 + w3) * shoreDamp;
  p.y += wave;

  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(p, 1.0);
  out.worldPos = p;
  out.depth = in.depth + wave;
  out.waveCrest = clamp((wave + 0.12) * 3.5, 0.0, 1.0);
  return out;
}

fn hash2(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

fn vnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i), hash2(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hash2(i + vec2<f32>(0.0, 1.0)), hash2(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  if (in.depth < -0.18) {
    discard;
  }

  let t = frame.cameraPos.w;
  let viewVec = frame.cameraPos.xyz - in.worldPos;
  let dist = length(viewVec);
  let viewDir = viewVec / max(0.001, dist);
  let underwaterCam = frame.cameraPos.y < 0.0;

  // Multi-octave procedural capillary wave normal
  let p = in.worldPos.xz;
  let n1 = sin(p.x * 1.3 + p.y * 0.7 + t * 2.2) * 0.065;
  let n2 = cos(p.y * 1.7 - p.x * 0.9 + t * 1.8) * 0.055;
  let micro = (vnoise(p * 2.4 + vec2<f32>(t * 0.55, -t * 0.4)) - 0.5) * 0.14;
  let microZ = (vnoise(p * 2.6 + vec2<f32>(-t * 0.45, t * 0.5)) - 0.5) * 0.14;
  let n = normalize(vec3<f32>(n1 + micro, 1.0, n2 + microZ));

  let sun = normalize(frame.sunDir.xyz);
  let dayFactor = smoothstep(-0.12, 0.3, sun.y);
  let ndv = max(dot(viewDir, n), 0.0);
  let fresnel = 0.04 + 0.96 * pow(max(0.0001, 1.0 - ndv), 4.2);

  // Beer-Lambert shallow-to-deep absorption
  let shallowCol = vec3<f32>(0.11, 0.58, 0.60);
  let midCol = vec3<f32>(0.035, 0.27, 0.39);
  let deepCol = vec3<f32>(0.005, 0.025, 0.075);
  let depthFac = clamp(in.depth / 34.0, 0.0, 1.0);
  let baseWater = mix(shallowCol, mix(midCol, deepCol, smoothstep(0.22, 1.0, depthFac)), smoothstep(0.0, 0.42, depthFac));

  // Subsurface sun scatter through wave crests
  let sss = pow(max(0.0001, dot(-viewDir, sun + vec3<f32>(0.0, 0.25, 0.0))), 3.5) * in.waveCrest * dayFactor;
  let sssCol = vec3<f32>(0.12, 0.78, 0.72) * sss * 0.55;

  // Sky reflection approximation
  let reflDir = reflect(-viewDir, n);
  let skyRefl = mix(frame.fogColor.rgb, mix(vec3<f32>(0.03, 0.06, 0.14), vec3<f32>(0.24, 0.52, 0.85), dayFactor), clamp(reflDir.y, 0.0, 1.0));

  // Sun specular glints
  let halfVec = normalize(sun + viewDir);
  let spec = pow(max(dot(n, halfVec), 0.0001), 180.0) * dayFactor;
  let sunCol = mix(vec3<f32>(1.0, 0.58, 0.32), vec3<f32>(1.0, 0.96, 0.88), dayFactor);

  // Animated shoreline foam where water meets land
  let foamNoise = vnoise(p * 1.9 + vec2<f32>(t * 0.45, t * 0.35));
  let shorePulse = sin(in.depth * 14.0 - t * 2.8) * 0.5 + 0.5;
  let foamMask = (1.0 - smoothstep(0.0, 0.62, in.depth)) * smoothstep(0.32, 0.72, foamNoise + shorePulse * 0.35);
  let foamCol = mix(vec3<f32>(0.10, 0.15, 0.22), vec3<f32>(0.92, 0.98, 1.0), dayFactor);

  var col = mix(baseWater * (0.12 + 0.88 * dayFactor) + sssCol, skyRefl, fresnel * 0.78) + sunCol * spec * 1.35;
  col = mix(col, foamCol, clamp(foamMask * 0.82, 0.0, 1.0));

  // Warm lantern reflection & water illumination
  if (frame.lanternLight.w > 0.01) {
    let toL = frame.lanternLight.xyz - in.worldPos;
    let dL = length(toL);
    let atten = frame.lanternLight.w / (1.0 + dL * dL * 0.0085 + dL * 0.035);
    let rangeFade = 1.0 - smoothstep(34.0, 62.0, dL);
    let lDir = toL / max(0.001, dL);
    let hL = normalize(lDir + viewDir);
    let lSpec = pow(max(dot(n, hL), 0.0001), 42.0);
    col += vec3<f32>(1.0, 0.78, 0.44) * min(2.2, atten * rangeFade * (0.34 + 1.05 * lSpec));
  }

  let abyssDepth = clamp(-frame.cameraPos.y / 36.0, 0.0, 1.0);
  let hadalDepth = clamp((-frame.cameraPos.y - 26.0) / 36.0, 0.0, 1.0);
  let uwFogCol = mix(mix(vec3<f32>(0.03, 0.23, 0.31), vec3<f32>(0.008, 0.055, 0.12), abyssDepth), vec3<f32>(0.004, 0.015, 0.048), hadalDepth);
  let fogCol = select(frame.fogColor.rgb, uwFogCol, underwaterCam);
  let fogDensity = select(frame.fogColor.w, mix(0.027, 0.022, hadalDepth), underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  col = mix(col, fogCol, clamp(fog, 0.0, 1.0));

  let alpha = clamp(mix(0.36, 0.94, smoothstep(-0.05, 2.2, in.depth)) + fresnel * 0.25 + foamMask * 0.45, 0.0, 0.98);
  return vec4<f32>(col, alpha);
}
