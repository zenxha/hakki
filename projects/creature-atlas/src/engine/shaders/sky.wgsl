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
  var q = fract(p * 0.3183099 + vec3<f32>(0.1, 0.1, 0.1));
  q *= 17.0;
  return fract(q.x * q.y * q.z * (q.x + q.y + q.z));
}

fn hash2(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(0.3183099, 0.3678794) + vec2<f32>(0.11, 0.11));
  let d = dot(q, q.yx + vec2<f32>(19.19, 19.19));
  q += vec2<f32>(d, d);
  return fract(q.x * q.y);
}

fn vnoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0, 3.0) - f * 2.0);
  let a = hash2(i);
  let b = hash2(i + vec2<f32>(1.0, 0.0));
  let c = hash2(i + vec2<f32>(0.0, 1.0));
  let d = hash2(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm3(p: vec2<f32>) -> f32 {
  var sum = 0.0;
  var amp = 0.54;
  var pos = p;
  let rot = mat2x2<f32>(0.8, 0.6, -0.6, 0.8);
  sum += amp * vnoise2(pos);
  pos = rot * pos * 2.03 + vec2<f32>(11.7, 5.4);
  amp *= 0.5;
  sum += amp * vnoise2(pos);
  pos = rot * pos * 2.05 + vec2<f32>(7.3, 13.1);
  amp *= 0.5;
  sum += amp * vnoise2(pos);
  return sum;
}

fn fbm4(p: vec2<f32>) -> f32 {
  var sum = 0.0;
  var amp = 0.52;
  var pos = p;
  let rot = mat2x2<f32>(0.8, 0.6, -0.6, 0.8);
  sum += amp * vnoise2(pos);
  pos = rot * pos * 2.02 + vec2<f32>(11.7, 5.4);
  amp *= 0.5;
  sum += amp * vnoise2(pos);
  pos = rot * pos * 2.04 + vec2<f32>(7.3, 13.1);
  amp *= 0.5;
  sum += amp * vnoise2(pos);
  pos = rot * pos * 2.03 + vec2<f32>(3.9, 17.6);
  amp *= 0.5;
  sum += amp * vnoise2(pos);
  return sum;
}

// Curved planetary atmosphere shell intersection (avoids flat-plane pinching near horizon)
fn shellDist(rayY: f32, shellAlt: f32) -> f32 {
  let R = 58.0;
  let b = R * rayY;
  return sqrt(b * b + 2.0 * R * shellAlt + shellAlt * shellAlt) - b;
}

// Evaluates 3D multi-type cloud density at horizontal coords `p` and normalized slab height `h` (0..1).
// Blends towering billowy cumulus, broad stratocumulus decks, and clustered altocumulus puffs.
fn sampleCloudSlab(p: vec2<f32>, h: f32, wind: vec2<f32>, morph: f32, regA: f32, regB: f32) -> vec2<f32> {
  // 1. Towering billowy cumulus (flat base, tall rounded cauliflower domes)
  let cumProfile = smoothstep(0.0, 0.20, h) * (1.0 - smoothstep(0.42, 1.0, h));
  let cumWeight = smoothstep(0.28, 0.56, regA);
  var cumMask = 0.0;
  if (cumProfile > 0.002 && cumWeight > 0.002) {
    let cumWarp = vec2<f32>(
      fbm3(p * 0.42 + wind + vec2<f32>(morph, 0.0)),
      fbm3(p * 0.42 + wind + vec2<f32>(5.7, -morph + 3.1))
    ) - vec2<f32>(0.5, 0.5);
    let cumNoise = fbm4(p * 0.58 + wind + cumWarp * 0.42 + vec2<f32>(h * 0.18, -h * 0.14));
    // Higher altitudes shrink inward to form rounded 3D puff tops
    let cumThreshold = 0.44 + h * 0.24;
    cumMask = smoothstep(cumThreshold, cumThreshold + 0.24, cumNoise) * cumProfile;
  }

  // 2. Broad pillowy stratocumulus banks (lower, wide soft layers with sky breaks)
  let stratoProfile = smoothstep(0.0, 0.16, h) * (1.0 - smoothstep(0.32, 0.68, h));
  let stratoWeight = (1.0 - smoothstep(0.36, 0.64, regA)) * smoothstep(0.30, 0.60, regB);
  var stratoMask = 0.0;
  if (stratoProfile > 0.002 && stratoWeight > 0.002) {
    let stratoNoise = fbm3(p * 0.30 + wind * 0.78 + vec2<f32>(14.2, 6.8));
    stratoMask = smoothstep(0.43, 0.67, stratoNoise) * stratoProfile * 0.85;
  }

  // 3. Clustered altocumulus flocks (mid-high isotropic cotton puff clusters, never 1-axis strips)
  let altoProfile = smoothstep(0.34, 0.58, h) * (1.0 - smoothstep(0.76, 1.0, h));
  let altoWeight = smoothstep(0.46, 0.74, 1.0 - regB);
  var altoMask = 0.0;
  if (altoProfile > 0.002 && altoWeight > 0.002) {
    let altoEnvelope = smoothstep(0.42, 0.68, fbm3(p * 0.24 + wind * 1.15 + vec2<f32>(-9.3, 12.1)));
    if (altoEnvelope > 0.002) {
      let altoPuffs = fbm3(p * 1.38 + wind * 1.25 + vec2<f32>(morph * 0.6, -morph * 0.5));
      altoMask = smoothstep(0.47, 0.72, altoPuffs) * altoEnvelope * altoProfile * 0.82;
    }
  }

  let density = clamp(cumMask * cumWeight + stratoMask * stratoWeight + altoMask * altoWeight, 0.0, 1.0);
  // Return (density, puffinessFactor) so cumulus gets crisp bright dome lighting & strato stays softly diffused
  let puffiness = clamp(cumWeight * 0.85 + altoWeight * 0.45, 0.0, 1.0);
  return vec2<f32>(density, puffiness);
}

@fragment
fn fs_main(in: SkyOut) -> @location(0) vec4<f32> {
  let farWorld = frame.invViewProj * vec4<f32>(in.ndc, 1.0, 1.0);
  let rayDir = normalize(farWorld.xyz / farWorld.w - frame.cameraPos.xyz);

  // Underwater sky replacement when submerged (darkens seamlessly into abyssal & hadal depths)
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
  let eclipse = clamp(frame.sunDir.w, 0.0, 1.0);
  let elevation = clamp(rayDir.y, -0.2, 1.0);
  let sunHeight = sun.y;
  let dayFactor = smoothstep(-0.18, 0.28, sunHeight) * (1.0 - eclipse * 0.92);
  let twilight = exp(-abs(sunHeight) * 6.5) * (1.0 - eclipse * 0.55);

  // Smoothly harmonized zenith & horizon driven by temporally damped biome fogColor
  let baseZenithDay = vec3<f32>(0.14, 0.41, 0.78);
  let biomeZenithDay = mix(baseZenithDay, frame.fogColor.rgb * 0.82, 0.24);
  let zenithNight = vec3<f32>(0.018, 0.036, 0.10);
  let zenith = mix(mix(zenithNight, biomeZenithDay, dayFactor), vec3<f32>(0.06, 0.032, 0.028), eclipse * 0.75);

  let horizon = frame.fogColor.rgb + vec3<f32>(0.24, 0.11, 0.04) * twilight;
  let skyGrad = mix(horizon, zenith, pow(clamp(elevation, 0.0001, 1.0), 0.55));

  // Sun disc and corona (attenuated by nuclear ash eclipse without displacing sun direction)
  let sunAtten = 1.0 - eclipse * 0.88;
  let sunCos = max(dot(rayDir, sun), 0.0001);
  let corona = pow(sunCos, 10.0) * (0.28 + 0.35 * twilight) * sunAtten;
  let disc = smoothstep(0.9982, 0.9994, sunCos) * 2.2 * sunAtten;
  let sunCol = mix(vec3<f32>(1.0, 0.52, 0.25), vec3<f32>(1.0, 0.95, 0.84), dayFactor);

  // Multi-type 3D volumetric clouds + gradual drift + swirling isotropic high cirrus
  var cloudAlpha = 0.0;
  var cloudCol = vec3<f32>(0.0);
  if (rayDir.y > 0.012) {
    let horizonFade = smoothstep(0.012, 0.18, rayDir.y);
    let camScroll = frame.cameraPos.xz * 0.00055;
    let windSlow = vec2<f32>(t * 0.016, t * 0.007);
    let windJet = vec2<f32>(t * 0.028, -t * 0.011);
    let morph = t * 0.011;

    // Cloud palette across day, golden twilight, and moonlit night
    let shadowBase = mix(
      vec3<f32>(0.038, 0.055, 0.12),
      mix(vec3<f32>(0.42, 0.50, 0.64), vec3<f32>(0.46, 0.28, 0.36), twilight),
      dayFactor
    );
    let litBase = mix(
      vec3<f32>(0.11, 0.16, 0.28),
      mix(vec3<f32>(0.98, 0.99, 1.0), vec3<f32>(1.0, 0.67, 0.44), twilight),
      dayFactor
    );
    let silverLining = pow(sunCos, 7.0) * (0.32 + 0.58 * dayFactor);

    // 4-step volumetric raymarch through curved cloud slab (alt 1.55 -> 2.75) for true 3D thickness at every angle
    let altBase = 1.55;
    let altSpan = 1.20;
    // Evaluate height-independent weather regimes once at mid-slab instead of up to 8x per pixel
    let midDistShell = shellDist(rayDir.y, altBase + 0.5 * altSpan);
    let midP = camScroll + rayDir.xz * (midDistShell * 0.175);
    let regA = fbm3(midP * 0.13 + windSlow * 0.22);
    let regB = fbm3(midP * 0.15 + vec2<f32>(19.4, -8.7) + windSlow * 0.18);

    var accumCol = vec3<f32>(0.0);
    var transmittance = 1.0;

    for (var sIdx: i32 = 0; sIdx < 4; sIdx = sIdx + 1) {
      if (transmittance < 0.04) {
        break;
      }
      let h = (f32(sIdx) + 0.5) * 0.25;
      let distShell = shellDist(rayDir.y, altBase + h * altSpan);
      let p = camScroll + rayDir.xz * (distShell * 0.175);
      let cSample = sampleCloudSlab(p, h, windSlow, morph, regA, regB);
      let dens = cSample.x;

      if (dens > 0.004) {
        // One sunward self-shadow tap (shifted toward sun horizontally & slightly upward)
        let sunStepP = p + sun.xz * 0.24;
        let sunStepH = min(0.98, h + 0.22);
        let sunDens = sampleCloudSlab(sunStepP, sunStepH, windSlow, morph, regA, regB).x;

        let lightTrans = exp(-sunDens * (1.8 + cSample.y * 0.9));
        let topBounce = mix(0.28, 1.0, h);
        let directLit = clamp(lightTrans * 0.72 + topBounce * 0.36, 0.12, 1.0);
        let stepCol = mix(shadowBase, litBase, directLit) + sunCol * (silverLining * exp(-dens * 1.4) * 0.36);

        let stepAlpha = 1.0 - exp(-dens * 0.92);
        accumCol += transmittance * stepCol * stepAlpha;
        transmittance *= (1.0 - stepAlpha);
      }
    }

    let lowAlpha = clamp((1.0 - transmittance) * horizonFade, 0.0, 0.94);
    let lowCol = accumCol / max(0.0001, 1.0 - transmittance);

    // 4. High-altitude swirling cirrus plumes (isotropic domain-warped curl — never single-axis stretched!)
    let cirrusDist = shellDist(rayDir.y, 4.35);
    let highUv = frame.cameraPos.xz * 0.00028 + rayDir.xz * (cirrusDist * 0.13);
    let curl = vec2<f32>(
      fbm3(highUv * 0.45 + windJet * 0.35 + vec2<f32>(5.2, 1.3)),
      fbm3(highUv * 0.45 + windJet * 0.35 + vec2<f32>(1.7, 9.4))
    ) - vec2<f32>(0.5, 0.5);
    let cirrusField = fbm4(highUv * 0.95 + windJet + curl * 1.65);
    let cirrusPatches = smoothstep(0.36, 0.72, fbm3(highUv * 0.24 + windJet * 0.25 + vec2<f32>(9.4, -3.6)));
    let cirrusAlpha = smoothstep(0.54, 0.82, cirrusField) * cirrusPatches * horizonFade * 0.44 * (1.0 - lowAlpha * 0.72);
    let cirrusCol = mix(litBase, sunCol * (0.78 + 0.35 * dayFactor), 0.32 + twilight * 0.48);

    // Composite lower volumetric clouds in front of high cirrus
    cloudAlpha = clamp(lowAlpha + cirrusAlpha, 0.0, 0.95);
    cloudCol = (lowCol * lowAlpha + cirrusCol * cirrusAlpha) / max(0.0001, lowAlpha + cirrusAlpha);
    // Softly blend distant low-elevation clouds into horizon haze
    let cloudHaze = 1.0 - smoothstep(0.02, 0.26, rayDir.y);
    cloudCol = mix(cloudCol, horizon, cloudHaze * 0.42);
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
