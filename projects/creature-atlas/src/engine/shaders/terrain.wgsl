struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) info: vec4<f32>, // x: moisture, y: heat, z: biomeId (0..3), w: unused
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) info: vec4<f32>,
};

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(in.pos, 1.0);
  out.worldPos = in.pos;
  out.normal = in.normal;
  out.info = in.info;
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
    mix(hash2(i + vec2<f32>(0.0, 0.0)), hash2(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hash2(i + vec2<f32>(0.0, 1.0)), hash2(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let n = normalize(in.normal);
  let slope = 1.0 - clamp(n.y, 0.0, 1.0);
  let moisture = in.info.x;
  let heat = in.info.y;
  let h = in.worldPos.y;
  let t = frame.cameraPos.w;

  // Procedural surface micro-detail
  let grain = vnoise(in.worldPos.xz * 0.45) * 0.6 + vnoise(in.worldPos.xz * 1.9) * 0.4;
  let strata = sin(h * 2.1 + vnoise(in.worldPos.xz * 0.18) * 3.5) * 0.5 + 0.5;
  let sporeSpots = smoothstep(0.68, 0.85, vnoise(in.worldPos.xz * 0.35 + 4.2));

  // Biome base palettes
  let tidalCol = mix(vec3<f32>(0.13, 0.35, 0.38), vec3<f32>(0.48, 0.62, 0.54), grain);
  let meadowCol = mix(vec3<f32>(0.11, 0.34, 0.24), vec3<f32>(0.24, 0.52, 0.34), grain);
  let forestCol = mix(vec3<f32>(0.06, 0.22, 0.16), vec3<f32>(0.15, 0.38, 0.25), grain);
  let canyonCol = mix(vec3<f32>(0.58, 0.27, 0.14), vec3<f32>(0.82, 0.52, 0.30), strata);
  let basaltCol = mix(vec3<f32>(0.10, 0.11, 0.16), vec3<f32>(0.22, 0.24, 0.33), grain);

  // Smooth biome blending based on elevation/moisture/heat
  let wTidal = 1.0 - smoothstep(1.2, 3.8, h);
  let wBasalt = smoothstep(17.5, 24.5, h);
  let dryWeight = smoothstep(0.54, 0.32, moisture) + smoothstep(0.56, 0.72, heat) * 0.6;
  let wCanyon = clamp(dryWeight, 0.0, 1.0) * (1.0 - wTidal) * (1.0 - wBasalt);
  let lushRem = max(0.0, 1.0 - wTidal - wBasalt - wCanyon);
  let wForest = lushRem * smoothstep(0.52, 0.66, moisture) * smoothstep(3.0, 6.0, h);
  let wMeadow = max(0.0, lushRem - wForest);

  var albedo = tidalCol * wTidal + meadowCol * wMeadow + forestCol * wForest + canyonCol * wCanyon + basaltCol * wBasalt;

  // Steep cliff rock exposure + cool layered cavernous interior stone
  let caveFactor = clamp(in.info.w, 0.0, 1.0);
  let cliffCol = mix(vec3<f32>(0.22, 0.20, 0.22), vec3<f32>(0.42, 0.31, 0.25), strata);
  albedo = mix(albedo, cliffCol, smoothstep(0.28, 0.65, slope));
  let caveFloorTint = mix(vec3<f32>(0.13, 0.16, 0.21), vec3<f32>(0.22, 0.27, 0.33), grain);
  let caveWallStone = mix(vec3<f32>(0.11, 0.13, 0.19), vec3<f32>(0.28, 0.26, 0.35), strata);
  let caveStone = mix(caveWallStone, caveFloorTint, smoothstep(0.55, 0.88, n.y));
  albedo = mix(albedo, caveStone, caveFactor * 0.92);

  // Subtle bioluminescence in tidal shallows, deepening abyssal trenches, hadal vents, spore meadow, basalt veins, and cave walls
  let vein = smoothstep(0.84, 0.94, 1.0 - abs(vnoise(in.worldPos.xz * 0.24 + in.worldPos.y * 0.14) - 0.5) * 2.0);
  let abyssMask = smoothstep(-8.0, -26.0, h);
  let hadalMask = smoothstep(-24.0, -60.0, h);
  let ventSpots = smoothstep(0.68, 0.88, vnoise(in.worldPos.xz * 0.19 - vec2<f32>(0.0, t * 0.04)));
  albedo = mix(albedo, mix(vec3<f32>(0.025, 0.045, 0.095), vec3<f32>(0.07, 0.11, 0.19), grain), abyssMask * 0.88);
  albedo = mix(albedo, vec3<f32>(0.012, 0.018, 0.042), hadalMask * 0.72);
  let tidalGlow = vec3<f32>(0.12, 0.92, 0.85) * wTidal * smoothstep(1.5, -0.5, h) * (1.0 - abyssMask * 0.85) * (0.18 + 0.12 * sin(t * 1.4 + in.worldPos.x * 0.2));
  let abyssPulse = 0.65 + 0.35 * sin(t * 1.3 + in.worldPos.z * 0.14 + in.worldPos.x * 0.11);
  let abyssGlow = vec3<f32>(0.08, 0.72, 1.0) * abyssMask * vein * abyssPulse;
  let hadalGlow = (vec3<f32>(0.24, 0.96, 0.86) * vein + vec3<f32>(0.48, 0.28, 1.0) * ventSpots * 0.65) * hadalMask * (0.75 + 0.45 * abyssPulse);
  let meadowGlow = vec3<f32>(0.35, 0.95, 0.52) * wMeadow * sporeSpots * 0.26;
  let basaltGlow = vec3<f32>(0.38, 0.55, 1.0) * wBasalt * vein * 0.42;
  let caveVeinTint = mix(vec3<f32>(0.16, 0.84, 0.95), vec3<f32>(0.64, 0.42, 1.0), smoothstep(0.35, 0.75, vnoise(in.worldPos.xz * 0.06)));
  let caveGlow = caveVeinTint * caveFactor * vein * (0.72 + 0.18 * sin(t * 1.1 + in.worldPos.y * 0.4));

  // Lighting (caves block direct sun while keeping crisp rock silhouette, pillar & floor readability)
  let sun = normalize(frame.sunDir.xyz);
  let dayFactor = smoothstep(-0.12, 0.28, sun.y);
  let waterLightAtten = clamp(exp(min(0.0, h) * 0.045), 0.10, 1.0);
  let ndl = max(dot(n, sun), 0.0) * (1.0 - caveFactor * 0.88) * waterLightAtten;
  let hemi = 0.5 + 0.5 * n.y;
  let caveSideRelief = 0.5 + 0.5 * dot(n, normalize(vec3<f32>(0.45, 0.65, -0.55)));
  let caveAmbient = vec3<f32>(0.16, 0.22, 0.31) * caveFactor * (0.45 + 0.55 * caveSideRelief);
  let ambient = mix(vec3<f32>(0.07, 0.10, 0.18), vec3<f32>(0.24, 0.32, 0.40), dayFactor) * hemi * mix(1.0, 0.32, hadalMask * 0.65 + abyssMask * 0.35) + caveAmbient;
  let sunLight = mix(vec3<f32>(0.18, 0.24, 0.42), vec3<f32>(1.0, 0.94, 0.82), dayFactor) * ndl;

  let emissive = (tidalGlow + meadowGlow + basaltGlow) * (1.25 - dayFactor * 0.75) + abyssGlow + hadalGlow + caveGlow;
  var lit = albedo * (ambient + sunLight * 0.92) + emissive;

  // Underwater caustics on exposed seabed (faded inside roofed underwater caves)
  if (h < 0.0) {
    let caustic = pow(0.5 + 0.5 * sin(in.worldPos.x * 1.3 + t * 2.1) * cos(in.worldPos.z * 1.3 - t * 1.7), 3.0);
    let depthFade = exp(h * 0.07) * (1.0 - caveFactor * 0.85);
    lit += vec3<f32>(0.12, 0.52, 0.58) * caustic * depthFade * 0.5;
  }

  // Atmospheric or underwater distance fog
  let dist = length(in.worldPos - frame.cameraPos.xyz);
  let underwaterCam = frame.cameraPos.y < 0.0;
  let abyssDepth = clamp(-frame.cameraPos.y / 36.0, 0.0, 1.0);
  let hadalDepth = clamp((-frame.cameraPos.y - 26.0) / 36.0, 0.0, 1.0);
  let uwFogCol = mix(mix(vec3<f32>(0.03, 0.23, 0.31), vec3<f32>(0.008, 0.055, 0.12), abyssDepth), vec3<f32>(0.004, 0.015, 0.048), hadalDepth);
  let fogCol = select(frame.fogColor.rgb, uwFogCol, underwaterCam);
  let fogDensity = select(frame.fogColor.w, mix(0.027, 0.022, hadalDepth), underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  lit = mix(lit, fogCol, clamp(fog, 0.0, 1.0));

  return vec4<f32>(lit, 1.0);
}
