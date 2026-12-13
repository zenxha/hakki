struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>, // xyz = world pos, w = intensity
};

struct MicroAgent {
  pos: vec4<f32>,    // xyz = world pos, w = phase
  vel: vec4<f32>,    // xyz = velocity, w = sizeJitter
  traits: vec4<f32>, // x = speciesIdx, y = habitatVis, z = hopFrac, w = rngSeed
};

struct MicroSpecies {
  colorA: vec4<f32>,    // rgb = primary color, w = domain (0:air, 1:land, 2:water)
  colorB: vec4<f32>,    // rgb = accent color, w = sizeScale
  glowColor: vec4<f32>, // rgb = glow color, w = glowStrength
  bodyShape: vec4<f32>, // x = bodyWidth, y = bodyHeight, z = bodyLength, w = tailScale
  appendage: vec4<f32>, // x = span, y = chord, z = sweep, w = pairMode
  motion: vec4<f32>,    // x = baseSpeed, y = flapFreq, z = flapAmp, w = dartiness
  niche: vec4<f32>,     // x = activity, y = lanternAffinity, z = altPref, w = schooling
  rhythm: vec4<f32>,    // x = blinkFreq, y = hopHeight, z = undulateAmp, w = fleeRadius
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> agents: array<MicroAgent>;
@group(1) @binding(1) var<storage, read> speciesList: array<MicroSpecies>;

struct MicroOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) color: vec3<f32>,
  @location(2) emissive: vec3<f32>,
  @location(3) accentMask: f32,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> MicroOut {
  let a = agents[iid];
  let spCount = max(1u, arrayLength(&speciesList));
  let spIdx = min(u32(a.traits.x + 0.5), spCount - 1u);
  let sp = speciesList[spIdx];

  let domain = u32(sp.colorA.w + 0.5);
  let pairMode = u32(sp.appendage.w + 0.5);
  let habitatVis = a.traits.y;
  let hopFrac = a.traits.z;
  let rngSeed = a.traits.w;
  let phase = a.pos.w;
  let t = frame.cameraPos.w;

  let toAgent = a.pos.xyz - frame.cameraPos.xyz;
  let dist = length(toAgent);

  // Activity cycle visibility: diurnal species vanish completely at night; only rare glowing species appear at night
  let dayFactor = smoothstep(0.0, 0.24, frame.sunDir.y);
  let nightFactor = 1.0 - smoothstep(-0.04, 0.14, frame.sunDir.y);
  let act = sp.niche.x;
  var timeVis = 1.0;
  if (act > 0.5) {
    timeVis = dayFactor;
  } else if (act < -0.5) {
    if (domain == 2u) {
      // Nocturnal OR deep-sea glowing aquatic micro-fauna
      timeVis = max(nightFactor, smoothstep(-8.0, -18.0, a.pos.y));
    } else {
      timeVis = nightFactor;
    }
  }

  let distVis = smoothstep(0.45, 1.4, dist) * (1.0 - smoothstep(24.0, 36.0, dist));
  let visScale = habitatVis * timeVis * distVis;

  var out: MicroOut;
  if (visScale < 0.04) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.worldPos = a.pos.xyz;
    out.color = vec3<f32>(0.0);
    out.emissive = vec3<f32>(0.0);
    out.accentMask = 0.0;
    return out;
  }

  // Forward basis from velocity (land fauna stay horizontally oriented with jump pitch)
  var dirVec = a.vel.xyz;
  if (domain == 1u) {
    dirVec.y = hopFrac * 0.45;
  }
  let spd = length(dirVec);
  let fwd = select(vec3<f32>(0.0, 0.0, 1.0), dirVec / spd, spd > 0.02);
  let upHint = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(fwd.y) > 0.96);
  let right = normalize(cross(upHint, fwd));
  let up = cross(fwd, right);

  let bw = sp.bodyShape.x;
  let bh = sp.bodyShape.y;
  let bl = sp.bodyShape.z;
  let tailScale = sp.bodyShape.w;
  let span = sp.appendage.x;
  let chord = sp.appendage.y;
  let sweep = sp.appendage.z;
  let flapFreq = sp.motion.y;
  let flapAmp = sp.motion.z;
  let undul = sp.rhythm.z;

  // 8-triangle (24-vertex) fully procedural 3D micro-organism morphology:
  // 0..5: dorsal/carapace body | 6..11: fore appendages (wings/legs/fins)
  // 12..17: rear appendages (hindwings/hind-legs/pelvic fins) | 18..23: tail / crest / feelers / caudal fin
  var local = vec3<f32>(0.0);
  var side = 0.0;
  var partKind = 0u; // 0:body, 1:fore, 2:rear, 3:tail/crest
  var accentMask = 0.0;

  if (vid < 6u) {
    var bodyPts = array<vec3<f32>, 6>(
      vec3<f32>(0.0, 0.25, 0.95),
      vec3<f32>(-1.0, 0.55, 0.05),
      vec3<f32>(0.0, 0.10, -0.95),
      vec3<f32>(0.0, 0.25, 0.95),
      vec3<f32>(0.0, 0.10, -0.95),
      vec3<f32>(1.0, 0.55, 0.05)
    );
    let bp = bodyPts[vid];
    local = vec3<f32>(bp.x * bw, bp.y * bh, bp.z * bl);
    accentMask = select(0.15, 0.0, vid == 0u || vid == 3u);
  } else if (vid < 12u) {
    partKind = 1u;
    side = select(1.0, -1.0, vid < 9u);
    let sub = vid - 6u;
    if (domain == 1u) {
      // Terrestrial front articulated legs (or sensory palps for crawlers)
      var legF = array<vec3<f32>, 6>(
        vec3<f32>(-0.20, 0.20, 0.42),
        vec3<f32>(-1.05, -0.45, 0.65),
        vec3<f32>(-0.88, -0.45, 0.25),
        vec3<f32>(0.20, 0.20, 0.42),
        vec3<f32>(0.88, -0.45, 0.25),
        vec3<f32>(1.05, -0.45, 0.65)
      );
      let lp = legF[sub];
      let legScale = select(span, span * 0.45, pairMode == 0u);
      local = vec3<f32>(lp.x * (bw + legScale * 0.65), lp.y * bh * 1.4, lp.z * bl * 0.72);
      accentMask = select(0.85, 0.2, sub == 0u || sub == 3u);
    } else {
      // Aerial forewings / radial petals OR aquatic pectoral fins
      var wingF = array<vec3<f32>, 6>(
        vec3<f32>(-0.10, 0.22, 0.35),
        vec3<f32>(-1.05, 0.25, 0.65),
        vec3<f32>(-0.85, 0.15, -0.25),
        vec3<f32>(0.10, 0.22, 0.35),
        vec3<f32>(0.85, 0.15, -0.25),
        vec3<f32>(1.05, 0.25, 0.65)
      );
      let wp = wingF[sub];
      let tipZ = wp.z * chord + abs(wp.x) * sweep;
      local = vec3<f32>(wp.x * (bw * 0.4 + span), wp.y * bh, tipZ * bl);
      accentMask = select(1.0, 0.25, sub == 0u || sub == 3u);
    }
  } else if (vid < 18u) {
    partKind = 2u;
    side = select(1.0, -1.0, vid < 15u);
    let sub = vid - 12u;
    if (domain == 1u) {
      // Terrestrial rear legs (enlarged jumping haunches when pairMode == 1u)
      var legR = array<vec3<f32>, 6>(
        vec3<f32>(-0.22, 0.22, -0.18),
        vec3<f32>(-1.08, -0.45, -0.10),
        vec3<f32>(-0.92, -0.45, -0.68),
        vec3<f32>(0.22, 0.22, -0.18),
        vec3<f32>(0.92, -0.45, -0.68),
        vec3<f32>(1.08, -0.45, -0.10)
      );
      let lp = legR[sub];
      let rearMult = select(select(0.42, 1.35, pairMode == 1u), 1.0, pairMode == 2u);
      local = vec3<f32>(lp.x * (bw + span * 0.65 * rearMult), lp.y * bh * (1.35 + select(0.0, 0.45, pairMode == 1u)), lp.z * bl * 0.78);
      accentMask = select(0.9, 0.2, sub == 0u || sub == 3u);
    } else {
      // Aerial hindwings (present on pairMode != 1u) OR aquatic rear/pelvic fins
      let rearActive = select(0.75, 0.0, domain == 0u && pairMode == 1u);
      var wingR = array<vec3<f32>, 6>(
        vec3<f32>(-0.08, 0.18, -0.05),
        vec3<f32>(-0.85, 0.16, -0.18),
        vec3<f32>(-0.52, 0.10, -0.92),
        vec3<f32>(0.08, 0.18, -0.05),
        vec3<f32>(0.52, 0.10, -0.92),
        vec3<f32>(0.85, 0.16, -0.18)
      );
      let wp = wingR[sub];
      local = vec3<f32>(wp.x * (bw * 0.35 + span * rearActive), wp.y * bh, (wp.z * chord - abs(wp.x) * sweep * 0.4) * bl);
      accentMask = select(0.95, 0.2, sub == 0u || sub == 3u);
    }
  } else {
    partKind = 3u;
    let sub = vid - 18u;
    if (domain == 2u) {
      // Aquatic vertical caudal tail fin + dorsal ridge fin
      var aquaTail = array<vec3<f32>, 6>(
        vec3<f32>(0.0, 0.10, -0.68),
        vec3<f32>(0.0, 0.65, -1.55),
        vec3<f32>(0.0, -0.45, -1.50),
        vec3<f32>(0.0, 0.32, 0.30),
        vec3<f32>(0.0, 0.72, -0.35),
        vec3<f32>(0.0, 0.20, -0.62)
      );
      let tp = aquaTail[sub];
      local = vec3<f32>(tp.x, tp.y * bh * (0.9 + tailScale * 0.7), tp.z * bl * (0.75 + tailScale * 0.35));
      accentMask = 0.85;
    } else {
      // Dorsal carapace crest / trailing tail plume & forward antennae
      var crestTail = array<vec3<f32>, 6>(
        vec3<f32>(0.0, 0.45, 0.55),
        vec3<f32>(0.0, 0.92, -0.05),
        vec3<f32>(0.0, 0.25, -0.85),
        vec3<f32>(0.0, 0.18, -0.78),
        vec3<f32>(-0.22, 0.24, -1.55),
        vec3<f32>(0.22, 0.24, -1.55)
      );
      let tp = crestTail[sub];
      let tailMult = select(1.0, tailScale, sub >= 3u);
      local = vec3<f32>(tp.x * bw * tailMult, tp.y * bh * (0.75 + tailScale * 0.45), tp.z * bl * select(1.0, 0.6 + tailScale * 0.55, sub >= 3u));
      accentMask = 0.78;
    }
  }

  // Procedural animation per domain & species traits
  if (domain == 0u) {
    if (partKind == 1u || partKind == 2u) {
      let lag = select(0.0, 0.62, partKind == 2u);
      let ang = sin(t * flapFreq + phase * 2.2 - lag) * flapAmp + 0.14;
      let ca = cos(ang);
      let sa = sin(ang);
      let ax = abs(local.x);
      local.x = side * (ax * ca);
      local.y += ax * sa;
    } else if (pairMode == 0u) {
      // Drifting orb/spore-mite pulsing swell
      let swell = 1.0 + sin(t * flapFreq + phase) * 0.16;
      local *= swell;
    }
  } else if (domain == 1u) {
    // Land locomotion: sinuous body wave for crawlers, scuttling leg strides, spring tuck on hoppers
    if (undul > 0.05) {
      local.x += sin(phase * 3.8 + local.z * 3.2) * undul * bw;
    }
    if (partKind == 1u || partKind == 2u) {
      let legLag = select(0.0, 3.14159, partKind == 2u);
      let stride = sin(phase * (2.5 + flapFreq * 0.18) + legLag + side * 1.57) * flapAmp * 0.35;
      local.z += stride * bl * 0.5;
      if (pairMode == 1u && partKind == 2u) {
        // Spring legs extend backward during leap
        local.z -= hopFrac * bl * 0.55;
        local.y -= hopFrac * bh * 0.35;
      }
    }
  } else {
    // Aquatic locomotion: pulsing medusa bell (pairMode 0) or sinuous tail/body wave
    if (pairMode == 0u) {
      let pulse = sin(t * flapFreq + phase * 1.8) * 0.22;
      local.x *= 1.0 + pulse;
      local.y *= 1.0 + pulse * 0.5;
      local.z *= 1.0 - pulse * 0.65;
    } else {
      let tailMask = smoothstep(0.35 * bl, -1.45 * bl, local.z);
      local.x += sin(t * flapFreq + phase * 2.4 - local.z * 2.1) * undul * tailMask;
    }
  }

  let agentScale = sp.colorB.w * a.vel.w * visScale;
  let worldPos = a.pos.xyz + (right * local.x + up * local.y + fwd * local.z) * agentScale;

  // Procedural color & blinking/steady bioluminescence
  let baseCol = mix(sp.colorA.rgb, sp.colorB.rgb, accentMask);
  var glowMult = sp.glowColor.w;
  if (sp.rhythm.x > 0.1) {
    let blink = pow(0.5 + 0.5 * sin(t * sp.rhythm.x + phase * 2.6 + rngSeed * 6.283), 2.3);
    glowMult *= 0.25 + 1.15 * blink;
  }
  if (domain == 2u) {
    // Extra deep-water abyssal glow boost
    glowMult *= 1.0 + smoothstep(-8.0, -24.0, a.pos.y) * 1.35;
  }

  out.clipPos = frame.viewProj * vec4<f32>(worldPos, 1.0);
  out.worldPos = worldPos;
  out.color = baseCol;
  out.emissive = sp.glowColor.rgb * glowMult * (0.35 + 0.65 * accentMask);
  out.accentMask = accentMask;
  return out;
}

@fragment
fn fs_main(in: MicroOut) -> @location(0) vec4<f32> {
  let dayFactor = smoothstep(-0.14, 0.24, frame.sunDir.y);
  let sunLit = 0.20 + 0.90 * dayFactor;

  var lanternAdd = vec3<f32>(0.0);
  if (frame.lanternLight.w > 0.01) {
    let toL = frame.lanternLight.xyz - in.worldPos;
    let lDist = length(toL);
    let atten = frame.lanternLight.w / (1.0 + lDist * lDist * 0.018);
    lanternAdd = vec3<f32>(1.0, 0.78, 0.40) * atten * 0.9;
  }

  var col = in.color * (sunLit + lanternAdd) + in.emissive;

  let dist = length(in.worldPos - frame.cameraPos.xyz);
  let underwaterCam = frame.cameraPos.y < 0.0;
  let abyssDepth = clamp(-frame.cameraPos.y / 36.0, 0.0, 1.0);
  let hadalDepth = clamp((-frame.cameraPos.y - 26.0) / 36.0, 0.0, 1.0);
  let uwFogCol = mix(
    mix(vec3<f32>(0.03, 0.23, 0.31), vec3<f32>(0.008, 0.055, 0.12), abyssDepth),
    vec3<f32>(0.004, 0.015, 0.048),
    hadalDepth
  );
  let fogCol = select(frame.fogColor.rgb, uwFogCol, underwaterCam);
  let fogDensity = select(frame.fogColor.w, mix(0.027, 0.022, hadalDepth), underwaterCam);
  let fog = 1.0 - exp(-dist * fogDensity);
  col = mix(col, fogCol, clamp(fog, 0.0, 1.0));

  return vec4<f32>(col, 1.0);
}
