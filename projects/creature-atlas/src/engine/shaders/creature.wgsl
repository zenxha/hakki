struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
};

struct CreatureInstance {
  model: mat4x4<f32>,
  colorA: vec4<f32>,      // w = patternType (0..3)
  colorB: vec4<f32>,      // w = patternScale
  glowColor: vec4<f32>,   // w = scanHighlight (0..1)
  animParams: vec4<f32>,  // x = phase, y = speed, z = gait (0:slither,1:stride,2:hover,3:hop,4:swim), w = callPulse
  stateParams: vec4<f32>, // x = hitFlash, y = injury, z = enraged, w = iridescence
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> instances: array<CreatureInstance>;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) partInfo: vec2<f32>,
  @location(3) boneData: vec4<f32>,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) localPos: vec3<f32>,
  @location(3) partInfo: vec2<f32>,
  @location(4) @interpolate(flat) instIdx: u32,
  @location(5) boneData: vec4<f32>,
};

@vertex
fn vs_main(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
  let inst = instances[instIdx];
  let phase = inst.animParams.x;
  let speed = inst.animParams.y;
  let gait = inst.animParams.z;
  let callPulse = inst.animParams.w;
  let t = frame.cameraPos.w;

  var p = in.pos;
  var nrm = in.normal;
  let tag = in.partInfo.y;

  // Gentle breathing expansion + vocalizing puff (skip eyes so pupils don't wobble)
  if (tag < 2.95 || tag > 3.5) {
    let breath = sin(t * 2.3 + f32(instIdx) * 1.9) * 0.012;
    let puff = callPulse * 0.055 * sin(t * 22.0);
    p *= 1.0 + breath + puff;
  }

  if (tag < 0.15) {
    if (in.partInfo.x < -0.001) {
      // Articulated mammal/biped tail sway around rump pivot
      let tailFrac = clamp(-in.partInfo.x, 0.0, 1.0);
      let tailLen = max(0.2, in.boneData.w);
      let swayAmp = (0.14 + clamp(speed * 0.04, 0.0, 0.22)) * tailLen * tailFrac;
      p.x += sin(phase * 0.9 - tailFrac * 2.1 + f32(instIdx)) * swayAmp;
      p.y += cos(phase * 1.8 - tailFrac * 1.4) * swayAmp * 0.28;
    } else {
      let spineT = in.partInfo.x;
      let spineWave = sin(phase - spineT * 5.6);
      if (gait > 3.5) {
        // Aquatic swim propulsion: stronger lateral wave toward tail
        let tailMask = 1.15 - spineT * 0.75;
        p.x += spineWave * 0.24 * tailMask * clamp(0.4 + speed * 0.16, 0.3, 1.3);
      } else if (gait < 0.5) {
        // Serpentine slither
        p.x += spineWave * 0.22 * clamp(0.35 + speed * 0.2, 0.2, 1.3);
      } else if (gait > 1.5 && gait < 2.5) {
        // Hover / glider vertical float
        p.x += spineWave * 0.03 * clamp(speed * 0.15, 0.1, 0.8);
        p.y += sin(phase * 0.65) * 0.12;
      } else {
        // Terrestrial quadruped/mammal/biped gait suspension + head counter-stabilization
        let moveFactor = clamp(speed * 0.18, 0.0, 0.9);
        p.x += spineWave * 0.028 * moveFactor;
        let strideBounce = abs(sin(phase)) * 0.055 * moveFactor;
        let headMask = smoothstep(0.68, 0.92, spineT);
        p.y += mix(strideBounce, -strideBounce * 0.45, headMask);
        p.z += cos(phase * 2.0) * 0.025 * moveFactor * headMask;
      }
    }
  } else if (tag >= 0.18 && tag < 0.35) {
    // Subtle ear twitch/swivel around ear base pivot
    let pivot = in.boneData.xyz;
    let earSide = in.boneData.w;
    let flick = sin(t * 2.7 + f32(instIdx) * 3.1 + earSide * 1.2) * (0.045 + callPulse * 0.12);
    let rel = p - pivot;
    p.x = pivot.x + rel.x * cos(flick) - rel.y * sin(flick) * earSide;
    p.z = pivot.z + rel.z + abs(flick) * 0.08 * rel.y;
  } else if (tag >= 0.70 && tag < 0.98) {
    // Articulated shoulder-mounted arms swinging naturally out-of-phase with stride
    let sh = in.boneData.xyz;
    let armLen = max(0.15, in.boneData.w);
    let armFrac = smoothstep(0.72, 0.96, tag);
    let armPhase = phase + select(0.0, 3.14159, in.partInfo.x > 0.0);
    let swing = sin(armPhase) * clamp(0.14 + speed * 0.08, 0.08, 0.36);
    let rel = p - sh;
    let ca = cos(swing);
    let sa = sin(swing);
    p.y = sh.y + rel.y * ca - rel.z * sa;
    p.z = sh.z + rel.y * sa + rel.z * ca + armFrac * 0.05 * armLen * sin(t * 2.2 + in.partInfo.x);
  } else if (tag >= 1.0 && tag < 2.0) {
    // True rotational 2-bone / 3-segment leg kinematics around hip pivot (preserves bone lengths)
    let hip = in.boneData.xyz;
    let limbLen = max(0.15, in.boneData.w);
    let dropNorm = clamp((hip.y - p.y) / limbLen, 0.0, 1.05);
    let isHop = gait >= 2.5 && gait < 3.5;
    let u = select(phase + in.partInfo.x, phase + select(0.0, 1.9, hip.z > 0.0), isHop);
    let strideScale = clamp(speed * 0.095, 0.0, 0.34);

    // Swing phase lifts & folds knee/hock smoothly; stance phase plants foot flat onto ground plane
    let swingMask = max(0.0, cos(u));
    let hipAngle = sin(u) * strideScale * 1.18;
    let rel = p - hip;
    let ca = cos(hipAngle);
    let sa = sin(hipAngle);
    let rotY = rel.y * ca - rel.z * sa;
    let rotZ = rel.y * sa + rel.z * ca;

    // Articulated knee/hock flexion & lift during forward swing
    let midCurve = sin(clamp(dropNorm, 0.0, 1.0) * 3.14159);
    let lowerMask = smoothstep(0.32, 0.88, dropNorm);
    let liftY = pow(swingMask, 0.7) * strideScale * limbLen * 0.46;
    let kneeBendZ = swingMask * midCurve * strideScale * limbLen * 0.22;

    p.y = max(hip.y - limbLen * 1.01, hip.y + rotY + liftY * lowerMask);
    p.z = hip.z + rotZ + kneeBendZ;

    nrm = normalize(vec3<f32>(nrm.x, nrm.y * ca - nrm.z * sa, nrm.y * sa + nrm.z * ca));
  } else if (tag >= 2.0 && tag < 3.0) {
    // Wing / fin wave propulsion
    let span = tag - 2.0;
    let side = in.partInfo.x;
    let flap = sin(phase * 1.4 - span * 0.9);
    p.y += flap * span * 0.48;
    p.x -= side * abs(flap) * span * 0.1;
  }

  let world = inst.model * vec4<f32>(p, 1.0);
  let worldNormal = normalize((inst.model * vec4<f32>(nrm, 0.0)).xyz);

  var out: VertexOut;
  out.clipPos = frame.viewProj * world;
  out.worldPos = world.xyz;
  out.worldNormal = worldNormal;
  out.localPos = in.pos;
  out.partInfo = in.partInfo;
  out.instIdx = instIdx;
  out.boneData = in.boneData;
  return out;
}

fn hash3(p: vec3<f32>) -> f32 {
  return fract(sin(dot(p, vec3<f32>(12.9898, 78.233, 37.719))) * 43758.5453);
}

fn noise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let n000 = hash3(i + vec3<f32>(0.0, 0.0, 0.0));
  let n100 = hash3(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = hash3(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = hash3(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = hash3(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = hash3(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = hash3(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = hash3(i + vec3<f32>(1.0, 1.0, 1.0));

  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  let inst = instances[in.instIdx];
  let n = normalize(in.worldNormal);
  let viewDir = normalize(frame.cameraPos.xyz - in.worldPos);
  let sun = normalize(frame.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.28, sun.y);
  let t = frame.cameraPos.w;

  let pType = i32(inst.colorA.w + 0.5);
  let pScale = inst.colorB.w;
  let tag = in.partInfo.y;
  let hitFlash = inst.stateParams.x;
  let injury = inst.stateParams.y;
  let enraged = inst.stateParams.z;
  let iridescence = inst.stateParams.w;

  var patternMask = 0.0;
  if (pType == 0) {
    patternMask = smoothstep(0.1, 0.5, sin(in.localPos.z * pScale + noise3(in.localPos * 2.0) * 1.4));
  } else if (pType == 1) {
    patternMask = smoothstep(0.58, 0.72, noise3(in.localPos * pScale));
  } else if (pType == 2) {
    patternMask = smoothstep(-0.1, 0.35, in.localPos.y) * 0.85;
  } else {
    patternMask = smoothstep(0.75, 0.92, abs(sin(in.localPos.z * pScale * 0.9)));
  }

  var albedo = mix(inst.colorA.rgb, inst.colorB.rgb, patternMask);

  // Wildlife dorsal/ventral countershading & soft belly contrast
  if (tag < 2.0) {
    let bellyFade = smoothstep(0.05, -0.35, n.y);
    albedo = mix(albedo, mix(inst.colorB.rgb, vec3<f32>(0.90, 0.86, 0.78), 0.35), bellyFade * 0.45);
    let dorsalBand = smoothstep(0.45, 0.9, n.y) * exp(-abs(in.localPos.x) * 3.2);
    albedo *= 1.0 - dorsalBand * 0.24;
  }

  // Subtle injury bruising/scarring
  if (injury > 0.05) {
    let scar = smoothstep(0.55, 0.75, noise3(in.localPos * 4.5));
    albedo = mix(albedo, vec3<f32>(0.42, 0.09, 0.12), injury * scar * 0.65);
  }

  let activeGlow = mix(inst.glowColor.rgb, vec3<f32>(1.0, 0.22, 0.14), enraged);
  var emissive = vec3<f32>(0.0);
  var specBoost = 0.0;

  if (tag >= 2.95 && tag < 3.5) {
    // 5 procedural eye archetypes encoded via partInfo.x:
    // 0 = realistic (sclera/iris/pupil), 1 = glossy beady, 2 = faceted compound, 3 = glowing, 4 = ringed
    let eyeRel = in.localPos - in.boneData.xyz;
    let eyeN = normalize(select(vec3<f32>(0.0, 0.0, 1.0), eyeRel, length(eyeRel) > 0.0001));
    let sideSign = select(-1.0, 1.0, in.boneData.x >= 0.0);
    let fwdBias = clamp(in.boneData.w, 0.15, 0.92);
    let forwardAim = normalize(vec3<f32>(sideSign * (1.0 - fwdBias), 0.06, fwdBias));
    let radialAim = normalize(vec3<f32>(in.boneData.x, 0.06, in.boneData.z) + vec3<f32>(0.0001, 0.0, 0.0001));
    let aimDir = select(forwardAim, radialAim, in.boneData.w < 0.0);
    let refUp = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(aimDir.y) > 0.95);
    let eyeRight = normalize(cross(refUp, aimDir));
    let eyeUp = cross(aimDir, eyeRight);
    let uv = vec2<f32>(dot(eyeN, eyeRight), dot(eyeN, eyeUp));
    let gazeCos = dot(eyeN, aimDir);

    let styleIdx = i32(floor(in.partInfo.x + 0.05));
    let isSlit = (in.partInfo.x - floor(in.partInfo.x + 0.05)) > 0.25;

    if (styleIdx == 1) {
      // Glossy dark beady eye (onyx / deep amber obsidian) with bright crisp highlight
      albedo = mix(vec3<f32>(0.03, 0.025, 0.03), inst.glowColor.rgb * 0.16, 0.35);
      specBoost = 2.1;
      emissive = vec3<f32>(0.0);
    } else if (styleIdx == 2) {
      // Fine faceted iridescent compound eye lattice
      let hx = uv.x * 46.0;
      let hy = uv.y * 46.0 + step(0.5, fract(uv.x * 23.0)) * 0.5;
      let facet = sin(hx) * cos(hy);
      let cellHi = smoothstep(0.15, 0.85, facet);
      let eyeIrid = 0.5 + 0.5 * sin(vec3<f32>(0.0, 2.0, 4.0) + gazeCos * 6.0);
      albedo = mix(inst.colorA.rgb * 0.25, mix(inst.glowColor.rgb, eyeIrid, 0.45), 0.35 + cellHi * 0.55);
      specBoost = 1.6;
      emissive = inst.glowColor.rgb * cellHi * (0.12 + enraged * 0.35);
    } else if (styleIdx == 3) {
      // Bioluminescent slit/orb eye
      let pDist = select(length(uv), length(vec2<f32>(uv.x * 2.8, uv.y * 0.72)), isSlit);
      let slitCore = 1.0 - smoothstep(0.14, 0.26, pDist);
      albedo = vec3<f32>(0.04, 0.05, 0.08);
      specBoost = 1.1;
      emissive = activeGlow * mix(0.65, 0.15, slitCore);
    } else if (styleIdx == 4) {
      // Stark concentric ringed alien eye
      let ringDist = length(uv);
      let outerRing = smoothstep(0.45, 0.52, ringDist) * (1.0 - smoothstep(0.65, 0.72, ringDist));
      let coreDot = 1.0 - smoothstep(0.18, 0.24, ringDist);
      albedo = mix(inst.colorB.rgb * 0.9, vec3<f32>(0.02, 0.02, 0.03), coreDot);
      albedo = mix(albedo, activeGlow, outerRing * 0.7);
      specBoost = 1.4;
      emissive = activeGlow * outerRing * 0.35;
    } else {
      // Realistic spherical eye with sclera, striated iris, round/slit pupil & blink
      let blinkCycle = fract(t * 0.22 + f32(in.instIdx) * 0.37);
      let blinkClose = smoothstep(0.955, 0.978, blinkCycle) * (1.0 - smoothstep(0.982, 0.998, blinkCycle));
      let lidLimit = mix(0.68, 0.02, blinkClose);
      let inLid = abs(uv.y) > lidLimit || gazeCos < 0.38;

      if (inLid) {
        albedo = inst.colorA.rgb * 0.68;
        emissive = vec3<f32>(0.0);
      } else {
        let irisEdge = smoothstep(0.79, 0.83, gazeCos);
        let irisFiber = 0.82 + 0.18 * sin(atan2(uv.y, uv.x) * 16.0);
        let irisBase = mix(inst.glowColor.rgb * 0.72, vec3<f32>(0.88, 0.64, 0.22), 0.35);
        let irisCol = mix(irisBase * 0.55, irisBase * irisFiber, smoothstep(0.80, 0.95, gazeCos));

        let pDist = select(length(uv), length(vec2<f32>(uv.x * 2.5, uv.y * 0.78)), isSlit);
        let pupilRadius = select(0.19, 0.23, enraged > 0.5);
        let pupilMask = 1.0 - smoothstep(pupilRadius - 0.035, pupilRadius + 0.025, pDist);

        let sclera = vec3<f32>(0.90, 0.88, 0.84) * smoothstep(0.28, 0.65, gazeCos);
        var eyeSurf = mix(sclera, irisCol, irisEdge);
        eyeSurf = mix(eyeSurf, vec3<f32>(0.015, 0.018, 0.025), pupilMask);
        if (enraged > 0.5) {
          eyeSurf += vec3<f32>(0.35, 0.04, 0.02) * irisEdge * (1.0 - pupilMask);
        }

        albedo = eyeSurf;
        specBoost = 1.65;
        emissive = activeGlow * irisEdge * (0.12 + enraged * 0.35) * (1.0 - pupilMask);
      }
    }
  } else if (tag >= 0.25 && tag < 0.34) {
    // Warm recessed inner pinna tissue
    albedo = mix(inst.colorB.rgb, vec3<f32>(0.76, 0.48, 0.46), 0.45);
  } else if (tag >= 0.50 && tag < 0.54) {
    // Beak / mandible keratin
    albedo = mix(vec3<f32>(0.16, 0.14, 0.13), inst.colorB.rgb * 0.38, 0.32);
    specBoost = 0.48;
  } else if (tag >= 0.54 && tag < 0.57) {
    // Dark recessed oral cavity
    albedo = vec3<f32>(0.05, 0.02, 0.028);
    emissive = vec3<f32>(0.0);
  } else if (tag >= 0.57 && tag < 0.62) {
    // Ivory teeth / fangs
    albedo = vec3<f32>(0.90, 0.87, 0.78);
    specBoost = 0.55;
  } else if (tag >= 3.5 && tag < 3.85) {
    // Bioluminescent inner core (e.g. jellyfish)
    albedo = inst.colorB.rgb;
    emissive = activeGlow * (0.75 + inst.animParams.w * 0.55 + enraged * 0.65);
  } else if (tag >= 3.9) {
    // Horns, antlers, dorsal crests: natural keratin / ivory bone tones
    albedo = mix(inst.colorB.rgb * 0.75, vec3<f32>(0.74, 0.68, 0.56), 0.62);
    specBoost = 0.22;
    emissive = activeGlow * (enraged * 0.25);
  } else if (pType == 3) {
    let deepBio = smoothstep(-6.0, -48.0, in.worldPos.y);
    emissive = activeGlow * patternMask * (0.28 + 0.38 * (1.0 - dayFactor) + inst.animParams.w * 0.35 + deepBio * 0.95);
  } else {
    let deepBio = smoothstep(-6.0, -48.0, in.worldPos.y);
    emissive = activeGlow * (inst.animParams.w * 0.12 + enraged * 0.16 + patternMask * deepBio * 0.78);
  }

  // Wrap-diffuse lighting softens harsh polygon facets for fur & organic hide
  let rawNdl = dot(n, sun);
  let wrapNdl = max(0.0, (rawNdl + 0.25) / 1.25);
  let hemi = 0.5 + 0.5 * n.y;
  let waterLightAtten = clamp(exp(min(0.0, in.worldPos.y) * 0.038), 0.14, 1.0);
  let ambient = mix(vec3<f32>(0.14, 0.18, 0.27), vec3<f32>(0.36, 0.41, 0.48), dayFactor) * hemi * waterLightAtten;
  let sunLight = mix(vec3<f32>(0.25, 0.34, 0.55), vec3<f32>(1.0, 0.95, 0.88), dayFactor) * wrapNdl * waterLightAtten;
  let rim = pow(max(0.0001, 1.0 - max(dot(viewDir, n), 0.0)), 3.0);

  // Specular highlights (strong glossy catchlight on wet eyes/noses, gentle velvet fur sheen on mammals)
  let halfVec = normalize(sun + viewDir);
  let specPower = select(24.0, 56.0, specBoost > 1.0);
  let spec = pow(max(dot(n, halfVec), 0.0001), specPower) * specBoost * (0.4 + 0.6 * dayFactor);
  let furSheen = pow(max(0.0001, 1.0 - max(dot(viewDir, n), 0.0)), 2.2) * (1.0 - iridescence) * 0.14;
  let iridShift = 0.5 + 0.5 * sin(vec3<f32>(0.0, 2.1, 4.2) + dot(viewDir, n) * 5.5 + in.localPos.z * 2.5);

  var col =
    albedo * (ambient + sunLight + furSheen) +
    vec3<f32>(1.0, 0.98, 0.95) * spec +
    emissive +
    activeGlow * rim * (0.14 + enraged * 0.42 + smoothstep(-8.0, -52.0, in.worldPos.y) * 0.65) +
    iridShift * rim * iridescence * 0.48;

  // Underwater caustics on submerged creatures
  if (in.worldPos.y < 0.0 && frame.fogColor.w > 0.0) {
    let caustic = pow(0.5 + 0.5 * sin(in.worldPos.x * 1.4 + t * 2.2) * cos(in.worldPos.z * 1.4 - t * 1.8), 3.0);
    col += vec3<f32>(0.14, 0.55, 0.62) * caustic * max(n.y, 0.0) * 0.45;
  }

  // Hit flash on weapon impact
  col = mix(col, vec3<f32>(1.0, 0.88, 0.72), hitFlash * 0.75);

  // Scanner reticle target highlight (restrained rim so faces remain crisp)
  let scanHighlight = inst.glowColor.w;
  if (scanHighlight > 0.01) {
    let scanWave = 0.5 + 0.5 * sin(in.worldPos.y * 10.0 - t * 8.0);
    col += vec3<f32>(0.18, 0.88, 0.82) * scanHighlight * (0.08 + 0.18 * scanWave + rim * 0.62);
  }

  if (frame.fogColor.w > 0.0) {
    let dist = length(in.worldPos - frame.cameraPos.xyz);
    let underwaterCam = frame.cameraPos.y < 0.0;
    let abyssDepth = clamp(-frame.cameraPos.y / 36.0, 0.0, 1.0);
    let hadalDepth = clamp((-frame.cameraPos.y - 26.0) / 36.0, 0.0, 1.0);
    let uwFogCol = mix(mix(vec3<f32>(0.03, 0.23, 0.31), vec3<f32>(0.008, 0.055, 0.12), abyssDepth), vec3<f32>(0.004, 0.015, 0.048), hadalDepth);
    let fogCol = select(frame.fogColor.rgb, uwFogCol, underwaterCam);
    let fogDensity = select(frame.fogColor.w, mix(0.027, 0.022, hadalDepth), underwaterCam);
    let fog = 1.0 - exp(-dist * fogDensity);
    col = mix(col, fogCol, clamp(fog, 0.0, 1.0));
  }

  return vec4<f32>(col, 1.0);
}
