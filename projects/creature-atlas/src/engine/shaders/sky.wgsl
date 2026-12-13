struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;

struct SkyOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> SkyOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  let p = positions[vid];
  var out: SkyOut;
  out.pos = vec4<f32>(p, 0.9999, 1.0);
  out.ndc = p;
  return out;
}

fn hash3(p: vec3<f32>) -> f32 {
  var q = fract(p * 0.3183099 + 0.1);
  q *= 17.0;
  return fract(q.x * q.y * q.z * (q.x + q.y + q.z));
}

fn hash2(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(0.3183099, 0.3678794) + 0.11);
  q += dot(q, q.yx + 19.19);
  return fract(q.x * q.y);
}

fn vnoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash2(i);
  let b = hash2(i + vec2<f32>(1.0, 0.0));
  let c = hash2(i + vec2<f32>(0.0, 1.0));
  let d = hash2(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm3(p: vec2<f32>) -> f32 {
  var sum = 0.0;
  var amp = 0.55;
  var pos = p;
  let rot = mat2x2<f32>(0.8, 0.6, -0.6, 0.8);
  sum += amp * vnoise2(pos);
  pos = rot * pos * 2.03 + 11.7;
  amp *= 0.5;
  sum += amp * vnoise2(pos);
  pos = rot * pos * 2.05 + 7.3;
  amp *= 0.5;
  sum += amp * vnoise2(pos);
  return sum;
}

@fragment
fn fs_main(in: SkyOut) -> @location(0) vec4<f32> {
  let farWorld = frame.invViewProj * vec4<f32>(in.ndc, 1.0, 1.0);
  let rayDir = normalize(farWorld.xyz / farWorld.w - frame.cameraPos.xyz);

  // Underwater sky replacement when submerged (darkens seamlessly into abyssal & hadal depths!)
  if (frame.cameraPos.y < 0.0) {
    let up = clamp(rayDir.y, -1.0, 1.0);
    let dayFactorUw = smoothstep(-0.18, 0.28, normalize(frame.sunDir.xyz).y);
    let abyssDepth = clamp(-frame.cameraPos.y / 36.0, 0.0, 1.0);
    let hadalDepth = clamp((-frame.cameraPos.y - 26.0) / 36.0, 0.0, 1.0);
    let uwFogBase = mix(
      mix(vec3<f32>(0.03, 0.23, 0.31), vec3<f32>(0.008, 0.055, 0.12), abyssDepth),
      vec3<f32>(0.004, 0.015, 0.048),
      hadalDepth
    );
    let deepFloor = uwFogBase * 0.65;
    let surfaceTint = mix(uwFogBase * 1.45, uwFogBase, hadalDepth * 0.75);
    let depthAtten = exp(frame.cameraPos.y * 0.095) * (0.20 + 0.80 * dayFactorUw);
    let rays = pow(max(0.0001, up), 2.5) * (0.35 + 0.25 * sin(rayDir.x * 9.0 + frame.cameraPos.w * 1.4)) * depthAtten;
    return vec4<f32>(mix(deepFloor, surfaceTint, up * 0.5 + 0.5) + vec3<f32>(0.18, 0.65, 0.72) * rays, 1.0);
  }

  let t = frame.cameraPos.w;
  let sun = normalize(frame.sunDir.xyz);
  let elevation = clamp(rayDir.y, -0.2, 1.0);
  let sunHeight = sun.y;
  let dayFactor = smoothstep(-0.18, 0.28, sunHeight);
  let twilight = exp(-abs(sunHeight) * 6.5);

  let zenithDay = vec3<f32>(0.15, 0.42, 0.78);
  let zenithNight = vec3<f32>(0.02, 0.04, 0.11);
  let zenith = mix(zenithNight, zenithDay, dayFactor);

  let horizon = frame.fogColor.rgb + vec3<f32>(0.24, 0.11, 0.04) * twilight;
  let skyGrad = mix(horizon, zenith, pow(clamp(elevation, 0.0001, 1.0), 0.55));

  // Sun disc and corona
  let sunCos = max(dot(rayDir, sun), 0.0001);
  let corona = pow(sunCos, 10.0) * (0.28 + 0.35 * twilight);
  let disc = smoothstep(0.9982, 0.9994, sunCos) * 2.2;
  let sunCol = mix(vec3<f32>(1.0, 0.52, 0.25), vec3<f32>(1.0, 0.95, 0.84), dayFactor);

  // Multi-type procedural clouds (cumulus billows, high cirrus wisps, altocumulus rows, stratocumulus swells)
  var cloudAlpha = 0.0;
  var cloudCol = vec3<f32>(0.0);
  if (rayDir.y > 0.015) {
    let horizonFade = smoothstep(0.015, 0.22, rayDir.y);
    let lowUv = frame.cameraPos.xz * 0.00045 + (rayDir.xz / (rayDir.y + 0.15)) * 1.4;
    let windSlow = vec2<f32>(t * 0.009, t * 0.004);
    let windJet = vec2<f32>(t * 0.022, -t * 0.008);

    // Regional weather selector drives cloud regimes across world space
    let regime = fbm3(lowUv * 0.24 + windSlow * 0.25);

    // 1. Puffy cumulus billows with self-shadow sampling toward sun
    let cumWarp = vec2<f32>(fbm3(lowUv * 0.75 + windSlow), fbm3(lowUv * 0.75 - windSlow + 5.2));
    let cumField = fbm3(lowUv * 1.05 + windSlow + cumWarp * 0.35);
    let cumSun = fbm3(lowUv * 1.05 + windSlow + cumWarp * 0.35 + sun.xz * 0.08);
    let cumMask = smoothstep(0.47, 0.74, cumField);
    let cumWeight = smoothstep(0.25, 0.52, regime) * (1.0 - smoothstep(0.62, 0.82, regime));

    // 2. Rippled altocumulus ("mackerel sky" cloudlet rows)
    let waveAngle = sin(lowUv.x * 4.6 + lowUv.y * 1.8 + fbm3(lowUv * 1.2 + windSlow) * 3.4 + t * 0.03);
    let altoField = fbm3(lowUv * 2.15 + windSlow * 1.3) * 0.65 + (waveAngle * 0.5 + 0.5) * 0.35;
    let altoMask = smoothstep(0.54, 0.78, altoField);
    let altoWeight = smoothstep(0.55, 0.78, regime);

    // 3. Broad stratocumulus swells / low layered cloud decks
    let strataField = fbm3(lowUv * 0.48 + windSlow * 0.7);
    let strataMask = smoothstep(0.42, 0.68, strataField) * 0.88;
    let strataWeight = 1.0 - smoothstep(0.28, 0.54, regime);

    let lowDensity = clamp(cumMask * cumWeight + altoMask * altoWeight + strataMask * strataWeight, 0.0, 1.0);
    let shadowTerm = clamp((cumSun - cumField) * 2.4 + strataField * 0.3, -0.35, 0.55);

    // 4. High-altitude stretched cirrus ice wisps floating above lower decks
    let highUv = frame.cameraPos.xz * 0.00025 + (rayDir.xz / (rayDir.y + 0.25)) * 2.2;
    let cirrusWarp = fbm3(highUv * 0.55 + windJet * 0.4);
    let cirrusCoord = vec2<f32>(highUv.x * 0.7 + highUv.y * 0.35, -highUv.x * 0.4 + highUv.y * 2.75);
    let cirrusStreak = fbm3(cirrusCoord * 1.15 + windJet + vec2<f32>(cirrusWarp * 0.8, 0.0));
    let cirrusDensity = smoothstep(0.52, 0.84, cirrusStreak) * smoothstep(0.32, 0.75, fbm3(highUv * 0.3 + 9.4)) * 0.48;

    // Cloud lighting across day, sunset/dawn, and starlit night
    let cloudShadowCol = mix(vec3<f32>(0.04, 0.06, 0.13), mix(vec3<f32>(0.42, 0.48, 0.62), vec3<f32>(0.45, 0.30, 0.38), twilight), dayFactor);
    let cloudLitCol = mix(vec3<f32>(0.11, 0.16, 0.27), mix(vec3<f32>(0.96, 0.98, 1.0), vec3<f32>(1.0, 0.68, 0.46), twilight), dayFactor);
    let silverLining = pow(sunCos, 6.0) * (0.35 + 0.55 * dayFactor) * (1.0 - lowDensity * 0.5);

    let lowLit = clamp(0.68 - shadowTerm * 1.25 - strataWeight * 0.22 + (1.0 - lowDensity) * 0.18, 0.08, 1.0);
    let lowCol = mix(cloudShadowCol, cloudLitCol, lowLit) + sunCol * silverLining * 0.42;
    let cirrusCol = mix(cloudLitCol, sunCol * (0.75 + 0.4 * dayFactor), 0.35 + twilight * 0.45);

    let totalLow = lowDensity * horizonFade * 0.86;
    let totalCirrus = cirrusDensity * horizonFade * (1.0 - totalLow * 0.65);
    cloudAlpha = clamp(totalLow + totalCirrus, 0.0, 0.92);
    cloudCol = mix(cirrusCol, lowCol, totalLow / max(0.001, totalLow + totalCirrus));
  }

  // Procedural starfield at dusk/night, masked behind clouds
  let starGrid = floor(rayDir * 240.0);
  let starHash = hash3(starGrid);
  let nightMask = (1.0 - dayFactor) * smoothstep(0.02, 0.35, rayDir.y);
  let star = select(0.0, pow((starHash - 0.993) / 0.007, 2.0), starHash > 0.993) * nightMask * (1.0 - cloudAlpha * 0.92);

  // Subtle aurora bands in night sky
  let auroraWave = sin(rayDir.x * 7.0 + t * 0.25 + sin(rayDir.z * 5.0));
  let aurora = smoothstep(0.2, 0.8, auroraWave) * smoothstep(0.1, 0.5, rayDir.y) * smoothstep(0.85, 0.25, rayDir.y) * (1.0 - dayFactor) * 0.16;
  let auroraCol = vec3<f32>(0.15, 0.85, 0.72) * aurora * (1.0 - cloudAlpha * 0.55);

  let baseSky = skyGrad + sunCol * (corona + disc) + vec3<f32>(star) + auroraCol;
  let color = mix(baseSky, cloudCol, cloudAlpha);
  return vec4<f32>(color, 1.0);
}
