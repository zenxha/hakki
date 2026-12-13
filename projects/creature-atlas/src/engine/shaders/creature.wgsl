struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  lightViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
  lanternLight: vec4<f32>, // xyz = world pos, w = intensity
};

struct CreatureInstance {
  model: mat4x4<f32>,
  colorA: vec4<f32>,      // w = patternType (0..3)
  colorB: vec4<f32>,      // w = patternScale
  glowColor: vec4<f32>,   // w = scanHighlight (0..1)
  animParams: vec4<f32>,  // x = phase, y = speed, z = gait (0:slither,1:stride,2:hover,3:hop,4:swim), w = callPulse
  stateParams: vec4<f32>, // x = hitFlash, y = injury, z = enraged, w = iridescence
  poseParams: vec4<f32>,  // x = headYaw, y = headPitch, z = limbPose (-1:jelly, 0:ground, 1:tuck, 2:talon), w = injuredSide
  pivotParams: vec4<f32>, // x = neckPivotY, y = neckPivotZ, z = neckStartT, w = bodyKind (0:std, 1:jelly, 2:anomaly)
  extraParams: vec4<f32>, // x = turnBend, y = juvenileFactor (0..1), z = sleepAmt (0..1), w = unused
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> instances: array<CreatureInstance>;
@group(2) @binding(0) var shadowMap: texture_depth_2d;
@group(2) @binding(1) var shadowSampler: sampler_comparison;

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

struct CreatureWorldPos {
  worldPos: vec3<f32>,
  worldNormal: vec3<f32>,
};

fn computeCreatureWorld(in: VertexIn, instIdx: u32) -> CreatureWorldPos {
  let inst = instances[instIdx];
  let phase = inst.animParams.x;
  let speed = inst.animParams.y;
  let gait = inst.animParams.z;
  let callPulse = inst.animParams.w;
  let injury = inst.stateParams.y;
  let enraged = inst.stateParams.z;
  let headYaw = inst.poseParams.x;
  let headPitch = inst.poseParams.y;
  let limbPose = inst.poseParams.z;
  let injuredSide = inst.poseParams.w;
  let neckPivotY = inst.pivotParams.x;
  let neckPivotZ = inst.pivotParams.y;
  let neckStartT = inst.pivotParams.z;
  let bodyKind = inst.pivotParams.w;
  let turnBend = inst.extraParams.x;
  let juvenileFactor = inst.extraParams.y;
  let sleepAmt = inst.extraParams.z;
  let t = frame.cameraPos.w;

  var p = in.pos;
  var nrm = in.normal;
  let tag = in.partInfo.y;
  let isJelly = bodyKind > 0.5 && bodyKind < 1.5;

  // Gentle breathing expansion + vocalizing puff (slow deep breaths when asleep; faster labored breaths when injured)
  if (tag < 2.95 || tag > 3.5) {
    let breathRate = mix(2.3 + injury * 3.8, 1.05, sleepAmt);
    let breathAmp = mix(0.012 + injury * 0.014, 0.024, sleepAmt);
    let breath = sin(t * breathRate + f32(instIdx) * 1.9) * breathAmp;
    let puff = callPulse * 0.055 * sin(t * 22.0);
    p *= 1.0 + breath + puff;
  }

  if (tag < 0.15) {
    if (isJelly) {
      // Rhythmic jellyfish bell propulsion pulse (irregular & weakened when injured)
      let bellPulse = sin(phase * 0.85) * (0.11 - injury * 0.045);
      p.x *= 1.0 + bellPulse;
      p.z *= 1.0 + bellPulse;
      p.y *= 1.0 - bellPulse * 0.72;
      p.y += sin(phase * 0.85 - 0.6) * 0.06;
    } else if (in.partInfo.x < -0.001) {
      // Articulated mammal/biped tail sway around rump pivot (droops when injured)
      let tailFrac = clamp(-in.partInfo.x, 0.0, 1.0);
      let tailLen = max(0.2, in.boneData.w);
      let swayAmp = (0.14 + clamp(speed * 0.04, 0.0, 0.22)) * tailLen * tailFrac * (1.0 - injury * 0.45);
      p.x += sin(phase * 0.9 - tailFrac * 2.1 + f32(instIdx)) * swayAmp;
      p.y += cos(phase * 1.8 - tailFrac * 1.4) * swayAmp * 0.28 - injury * tailFrac * tailLen * 0.22;
    } else {
      let spineT = in.partInfo.x;
      let spineWave = sin(phase - spineT * 5.6);
      if (gait > 3.5) {
        // Aquatic swim propulsion: stronger lateral wave toward tail
        let tailMask = 1.15 - spineT * 0.75;
        p.x += spineWave * 0.24 * tailMask * clamp(0.4 + speed * 0.16, 0.3, 1.3) * (1.0 - injury * 0.32);
      } else if (gait < 0.5) {
        // Serpentine slither
        p.x += spineWave * 0.22 * clamp(0.35 + speed * 0.2, 0.2, 1.3) * (1.0 - injury * 0.35);
      } else if (gait > 1.5 && gait < 2.5) {
        // Hover / glider vertical float
        p.x += spineWave * 0.03 * clamp(speed * 0.15, 0.1, 0.8);
        p.y += sin(phase * 0.65) * 0.10;
      } else {
        // Terrestrial quadruped/mammal/biped gait suspension + head counter-stabilization
        let moveFactor = clamp(speed * 0.18, 0.0, 0.9);
        p.x += spineWave * 0.028 * moveFactor;
        let strideBounce = abs(sin(phase)) * 0.055 * moveFactor;
        let headMask = smoothstep(0.68, 0.92, spineT);
        p.y += mix(strideBounce, -strideBounce * 0.45, headMask);
        p.z += cos(phase * 2.0) * 0.025 * moveFactor * headMask;
      }
      // Injured hunched sag along spine
      if (injury > 0.2) {
        let sag = (injury - 0.2) * 0.11 * sin(clamp(spineT, 0.0, 1.0) * 3.14159);
        p.y -= sag;
      }
    }
  } else if (tag >= 0.18 && tag < 0.35) {
    // Subtle ear twitch/swivel around ear base pivot (ears droop backward/down when wounded)
    let pivot = in.boneData.xyz;
    let earSide = in.boneData.w;
    let droop = injury * 0.42;
    let flick = sin(t * 2.7 + f32(instIdx) * 3.1 + earSide * 1.2) * (0.045 + callPulse * 0.12) * (1.0 - injury * 0.5) - droop;
    let rel = p - pivot;
    p.x = pivot.x + rel.x * cos(flick) - rel.y * sin(flick) * earSide;
    p.y = pivot.y + rel.x * sin(flick) * earSide + rel.y * cos(flick);
    p.z = pivot.z + rel.z + abs(flick) * 0.08 * rel.y - droop * 0.12;
  } else if (tag >= 0.70 && tag < 0.98) {
    // Articulated shoulder-mounted arms swinging naturally out-of-phase with stride
    let sh = in.boneData.xyz;
    let armLen = max(0.15, in.boneData.w);
    let armFrac = smoothstep(0.72, 0.96, tag);
    let armPhase = phase + select(0.0, 3.14159, in.partInfo.x > 0.0);
    let swing = sin(armPhase) * clamp(0.14 + speed * 0.08, 0.08, 0.36) * (1.0 - injury * 0.45);
    let rel = p - sh;
    let ca = cos(swing);
    let sa = sin(swing);
    p.y = sh.y + rel.y * ca - rel.z * sa;
    p.z = sh.z + rel.y * sa + rel.z * ca + armFrac * 0.05 * armLen * sin(t * 2.2 + in.partInfo.x);
  } else if (tag >= 1.0 && tag < 2.0) {
    let hip = in.boneData.xyz;
    let limbLen = max(0.15, in.boneData.w);
    let dropNorm = clamp((hip.y - p.y) / limbLen, 0.0, 1.05);

    if (limbPose < -0.5 || isJelly) {
      // Flowing 3D waving jelly tentacles rooted at bell rim, trailing with movement speed
      let ang = in.partInfo.x;
      let flex = dropNorm * dropNorm;
      let waveSpeed = 0.95 + enraged * 0.55;
      let wavePhase = phase * waveSpeed - dropNorm * 3.6 + ang * 1.4 + f32(instIdx) * 0.7;
      let swayAmp = (0.14 + enraged * 0.11) * limbLen * flex;
      let radialX = cos(ang);
      let radialZ = sin(ang);
      let tangX = -radialZ;
      let tangZ = radialX;
      let radialWave = sin(wavePhase) * swayAmp + sin(phase * 0.85) * 0.06 * limbLen * dropNorm;
      let tangWave = cos(wavePhase * 0.72 + ang) * swayAmp * 0.78;
      let trailDrag = clamp(speed * 0.075, 0.0, 0.42) * limbLen * flex;
      p.x += radialX * radialWave + tangX * tangWave;
      p.z += radialZ * radialWave + tangZ * tangWave - trailDrag;
      p.y += sin(wavePhase * 0.55) * 0.045 * limbLen * dropNorm;
    } else if (limbPose > 0.01) {
      // Aerial winged-creature limbs: smoothly blend walking/perched -> streamlined tucked -> raptor talon-strike!
      let tuckAmt = clamp(limbPose, 0.0, 1.0);
      let strikeAmt = clamp(limbPose - 1.0, 0.0, 1.0);
      let rel = p - hip;

      // Grounded / landing stride component (fades completely to 0 once airborne & tucked)
      let u = phase + in.partInfo.x;
      let strideScale = clamp(speed * 0.095, 0.0, 0.34) * (1.0 - tuckAmt);
      let walkAngle = sin(u) * strideScale * 1.18;

      // Positive angle swings legs BACK (-Z) tucked snug under belly; negative swings FORWARD (+Z) talons out!
      let flutter = sin(phase * 1.1 + in.partInfo.x) * 0.045 * (1.0 - strikeAmt);
      let tuckAngle = 1.18 + flutter;
      let strikeAngle = -0.74 + sin(phase * 2.2) * 0.08;
      let aerialAngle = mix(tuckAngle, strikeAngle, strikeAmt);
      let hipAngle = mix(walkAngle, aerialAngle, tuckAmt);

      let ca = cos(hipAngle);
      let sa = sin(hipAngle);
      let rotY = rel.y * ca - rel.z * sa;
      let rotZ = rel.y * sa + rel.z * ca;

      // Extra knee-fold tuck into belly when streamlined, and splayed claws when talon-striking
      let lowerMask = smoothstep(0.32, 0.92, dropNorm);
      let bellyPullY = tuckAmt * (1.0 - strikeAmt) * lowerMask * limbLen * 0.24;
      let bellyPullZ = -tuckAmt * (1.0 - strikeAmt) * lowerMask * limbLen * 0.14;
      let talonSpreadX = select(-1.0, 1.0, hip.x >= 0.0) * strikeAmt * lowerMask * limbLen * 0.12;

      p.x = hip.x + rel.x + talonSpreadX;
      p.y = hip.y + rotY + bellyPullY;
      p.z = hip.z + rotZ + bellyPullZ;
      nrm = normalize(vec3<f32>(nrm.x, nrm.y * ca - nrm.z * sa, nrm.y * sa + nrm.z * ca));
    } else {
      // True rotational 2-bone / 3-segment leg kinematics around hip pivot (with asymmetric limp when injured)
      let isHop = gait >= 2.5 && gait < 3.5;
      let u = select(phase + in.partInfo.x, phase + select(0.0, 1.9, hip.z > 0.0), isHop);
      let isHurtLeg = (hip.x * injuredSide) > 0.0;
      let hurtFactor = select(0.0, injury, isHurtLeg);
      let strideScale = clamp(speed * 0.095, 0.0, 0.34) * (1.0 - hurtFactor * 0.55);

      // Swing phase lifts & folds knee/hock smoothly; stance phase plants foot flat onto ground plane
      let swingMask = max(0.0, cos(u));
      let hipAngle = sin(u) * strideScale * 1.18 + hurtFactor * 0.24;
      let rel = p - hip;
      let ca = cos(hipAngle);
      let sa = sin(hipAngle);
      let rotY = rel.y * ca - rel.z * sa;
      let rotZ = rel.y * sa + rel.z * ca;

      // Articulated knee/hock flexion & lift during forward swing (favors/lifts injured leg)
      let midCurve = sin(clamp(dropNorm, 0.0, 1.0) * 3.14159);
      let lowerMask = smoothstep(0.32, 0.88, dropNorm);
      let liftY = (pow(swingMask, 0.7) * strideScale * 0.46 + hurtFactor * 0.16) * limbLen;
      let kneeBendZ = swingMask * midCurve * strideScale * limbLen * 0.22;

      p.y = max(hip.y - limbLen * 1.01, hip.y + rotY + liftY * lowerMask);
      p.z = hip.z + rotZ + kneeBendZ;

      // Tuck legs neatly beneath belly when curled up sleeping
      if (sleepAmt > 0.01) {
        let tuckY = sleepAmt * dropNorm * limbLen * 0.58;
        let tuckX = -select(-1.0, 1.0, hip.x >= 0.0) * sleepAmt * lowerMask * limbLen * 0.16;
        p.y += tuckY;
        p.x += tuckX;
      }

      nrm = normalize(vec3<f32>(nrm.x, nrm.y * ca - nrm.z * sa, nrm.y * sa + nrm.z * ca));
    }
  } else if (tag >= 2.0 && tag < 3.0) {
    // Wing / fin wave propulsion (folds calmly when perched; droops & falters asymmetrically when injured!)
    let span = tag - 2.0;
    let side = in.partInfo.x;
    let isPerchedWing = gait > 1.5 && gait < 2.5 && speed < 0.25 && limbPose < 0.25;
    let isHurtWing = (side * injuredSide) > 0.0;
    let wingDamage = select(injury * 0.25, injury, isHurtWing);

    if (isPerchedWing) {
      // Gently folded wings at rest
      p.y -= span * 0.28;
      p.x -= side * span * 0.34;
      p.z -= span * 0.22;
    } else {
      let stutter = 1.0 - wingDamage * 0.48 * max(0.0, sin(t * 7.5 + f32(instIdx)));
      let flapAmp = 0.48 * (1.0 - wingDamage * 0.42) * stutter;
      let flap = sin(phase * 1.4 - span * 0.9);
      let droopY = -wingDamage * span * 0.32;
      p.y += flap * span * flapAmp + droopY;
      p.x -= side * abs(flap) * span * 0.10;
    }
  }

  // Cohesive independent Head & Neck rotation + Juvenile larger-head neoteny scaling around (0, neckPivotY, neckPivotZ)
  if (neckStartT < 1.5 && (abs(headYaw) > 0.001 || abs(headPitch) > 0.001 || juvenileFactor > 0.01)) {
    var headW = 0.0;
    if (tag < 0.15) {
      if (bodyKind > 1.5) {
        // Upright anomaly head/neck
        headW = smoothstep(neckPivotY - 0.05, neckPivotY + 0.04, in.pos.y);
      } else if (in.partInfo.x >= 0.0) {
        headW = smoothstep(neckStartT, min(0.92, neckStartT + 0.16), in.partInfo.x);
      }
    } else if ((tag >= 0.18 && tag < 0.35) || (tag >= 0.50 && tag < 0.62) || (tag >= 2.95 && tag < 3.5) || tag >= 4.1) {
      // Ears, mouth/beak/teeth/mandibles, eyes, and head-mounted horns rotate/scale rigidly with the cranium
      headW = 1.0;
    }

    if (headW > 0.001) {
      let piv = vec3<f32>(0.0, neckPivotY, neckPivotZ);
      var rel = p - piv;

      // Juveniles have proportionately larger heads & eyes relative to their compact bodies
      if (juvenileFactor > 0.01) {
        let headGrow = 1.0 + juvenileFactor * 0.44 * headW;
        rel *= headGrow;
      }

      let hYaw = headYaw * headW;
      let hPitch = headPitch * headW;

      // Apply local Rx(hPitch) then Ry(hYaw) matching world rotation conventions
      let cp = cos(hPitch);
      let sp = sin(hPitch);
      let py1 = rel.y * cp - rel.z * sp;
      let pz1 = rel.y * sp + rel.z * cp;
      let ny1 = nrm.y * cp - nrm.z * sp;
      let nz1 = nrm.y * sp + nrm.z * cp;

      let cy = cos(hYaw);
      let sy = sin(hYaw);
      let px2 = rel.x * cy + pz1 * sy;
      let pz2 = -rel.x * sy + pz1 * cy;
      let nx2 = nrm.x * cy + nz1 * sy;
      let nz2 = -nrm.x * sy + nz1 * cy;

      p = piv + vec3<f32>(px2, py1, pz2);
      nrm = normalize(vec3<f32>(nx2, ny1, nz2));
    }
  }

  // Smooth articulated spine turn-arc curvature (lets gargantuans & flyers flex organically into sweeping turns)
  if (!isJelly && bodyKind < 1.5 && abs(turnBend) > 0.005) {
    let refLen = max(0.55, abs(neckPivotZ) + 0.25);
    let zNorm = clamp(p.z / refLen, -1.5, 1.5);
    let curveX = turnBend * 0.26 * (zNorm * zNorm - 0.25) * refLen;
    p.x += curveX;
  }

  // Lower whole curled body gently toward the ground when asleep
  if (sleepAmt > 0.01 && !isJelly) {
    let dropRef = max(0.32, abs(neckPivotZ) * 0.42);
    p.y -= sleepAmt * dropRef * 0.65;
  }

  // Subtle physical tremor/shudder when critically injured
  if (injury > 0.60 && (tag < 2.95 || tag > 3.5)) {
    let tremor = (injury - 0.60) * 0.032;
    p.x += sin(t * 34.0 + in.pos.y * 9.0 + f32(instIdx)) * tremor;
    p.y += cos(t * 29.0 + in.pos.z * 8.0) * tremor * 0.6;
  }

  let world = inst.model * vec4<f32>(p, 1.0);
  let worldNormal = normalize((inst.model * vec4<f32>(nrm, 0.0)).xyz);
  return CreatureWorldPos(world.xyz, worldNormal);
}

@vertex
fn vs_main(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
  let cw = computeCreatureWorld(in, instIdx);
  var out: VertexOut;
  out.clipPos = frame.viewProj * vec4<f32>(cw.worldPos, 1.0);
  out.worldPos = cw.worldPos;
  out.worldNormal = cw.worldNormal;
  out.localPos = in.pos;
  out.partInfo = in.partInfo;
  out.instIdx = instIdx;
  out.boneData = in.boneData;
  return out;
}

@vertex
fn vs_shadow(in: VertexIn, @builtin(instance_index) instIdx: u32) -> @builtin(position) vec4<f32> {
  let cw = computeCreatureWorld(in, instIdx);
  return frame.lightViewProj * vec4<f32>(cw.worldPos, 1.0);
}

fn sampleCreatureShadow(worldPos: vec3<f32>, n: vec3<f32>, sun: vec3<f32>, dayFactor: f32) -> f32 {
  let biased = worldPos + n * 0.18 + sun * 0.12;
  let ls = frame.lightViewProj * vec4<f32>(biased, 1.0);
  let ndc = ls.xyz / max(0.0001, ls.w);
  let rawUv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let uv = clamp(rawUv, vec2<f32>(0.002), vec2<f32>(0.998));
  let depth = clamp(ndc.z - 0.0014, 0.0, 1.0);
  let t = 1.0 / 2048.0;

  var acc = textureSampleCompare(shadowMap, shadowSampler, uv, depth) * 0.28;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(t * 1.4, t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(-t * 1.4, t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(t * 1.4, -t * 1.4), depth) * 0.18;
  acc += textureSampleCompare(shadowMap, shadowSampler, uv + vec2<f32>(-t * 1.4, -t * 1.4), depth) * 0.18;

  let edgeDist = max(abs(ndc.x), abs(ndc.y));
  let inRange = (1.0 - smoothstep(0.84, 0.99, edgeDist)) * f32(ndc.z >= 0.0 && ndc.z <= 1.0) * f32(frame.fogColor.w > 0.0);
  return mix(1.0, acc, inRange * dayFactor);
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
  let sleepAmt = inst.extraParams.z;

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

  // Progressive physical wound indicators: bruising, dark crimson/ichor gashes, wet sheen & failing glow
  var woundMask = 0.0;
  var bruiseMask = 0.0;
  if (injury > 0.08 && (tag < 2.95 || tag > 3.5)) {
    let nBroad = noise3(in.localPos * 3.2 + vec3<f32>(f32(in.instIdx) * 1.7, 0.0, 0.0));
    let nSlash = 1.0 - abs(noise3(in.localPos * 7.4 + vec3<f32>(0.0, in.localPos.z * 2.5, 0.0)) - 0.5) * 2.0;
    let bruiseThresh = mix(0.76, 0.34, injury);
    bruiseMask = smoothstep(bruiseThresh, bruiseThresh + 0.18, nBroad) * smoothstep(0.08, 0.45, injury);
    let gashThresh = mix(0.88, 0.52, injury);
    woundMask = smoothstep(gashThresh, gashThresh + 0.10, nSlash * 0.68 + nBroad * 0.42) * smoothstep(0.18, 0.65, injury);

    // Dull/darken bruised hide and expose deep crimson tissue inside lacerations
    let lum = dot(albedo, vec3<f32>(0.299, 0.587, 0.114));
    albedo = mix(albedo, vec3<f32>(lum * 0.68, lum * 0.62, lum * 0.64), injury * 0.35);
    albedo = mix(albedo, vec3<f32>(0.24, 0.07, 0.09), bruiseMask * 0.72);
    albedo = mix(albedo, vec3<f32>(0.48, 0.04, 0.06), woundMask * 0.94);
  }

  let activeGlow = mix(inst.glowColor.rgb, vec3<f32>(1.0, 0.22, 0.14), enraged);
  // Failing bioluminescence flickers erratically at heavy injury
  let glowVitality = select(1.0, max(0.22, 1.0 - (injury - 0.42) * 0.95) * (0.72 + 0.28 * sin(t * 17.0 + f32(in.instIdx) * 4.3)), injury > 0.42);
  var emissive = vec3<f32>(0.0);
  var specBoost = woundMask * 1.25;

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
      // Bioluminescent slit/orb eye (dims softly when asleep)
      let pDist = select(length(uv), length(vec2<f32>(uv.x * 2.8, uv.y * 0.72)), isSlit);
      let slitCore = 1.0 - smoothstep(0.14, 0.26, pDist);
      albedo = vec3<f32>(0.04, 0.05, 0.08);
      specBoost = 1.1 * (1.0 - sleepAmt * 0.8);
      emissive = activeGlow * mix(0.65, 0.15, slitCore) * (1.0 - sleepAmt * 0.85);
    } else if (styleIdx == 4) {
      // Stark concentric ringed alien eye
      let ringDist = length(uv);
      let outerRing = smoothstep(0.45, 0.52, ringDist) * (1.0 - smoothstep(0.65, 0.72, ringDist));
      let coreDot = 1.0 - smoothstep(0.18, 0.24, ringDist);
      albedo = mix(inst.colorB.rgb * 0.9, vec3<f32>(0.02, 0.02, 0.03), coreDot);
      albedo = mix(albedo, activeGlow, outerRing * 0.7);
      specBoost = 1.4 * (1.0 - sleepAmt * 0.8);
      emissive = activeGlow * outerRing * 0.35 * (1.0 - sleepAmt * 0.85);
    } else {
      // Realistic spherical eye with sclera, striated iris, round/slit pupil, blink & closed eyelids when sleeping
      let blinkCycle = fract(t * 0.22 + f32(in.instIdx) * 0.37);
      let blinkClose = smoothstep(0.955, 0.978, blinkCycle) * (1.0 - smoothstep(0.982, 0.998, blinkCycle));
      let closeAmt = max(blinkClose, smoothstep(0.25, 0.85, sleepAmt));
      let lidLimit = mix(0.68, 0.0, closeAmt);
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
    emissive = activeGlow * (0.75 + inst.animParams.w * 0.55 + enraged * 0.65) * glowVitality;
  } else if (tag >= 3.9) {
    // Horns, antlers, dorsal crests: natural keratin / ivory bone tones
    albedo = mix(inst.colorB.rgb * 0.75, vec3<f32>(0.74, 0.68, 0.56), 0.62);
    specBoost = max(specBoost, 0.22);
    emissive = activeGlow * (enraged * 0.25) * glowVitality;
  } else if (pType == 3) {
    let deepBio = smoothstep(-6.0, -48.0, in.worldPos.y);
    emissive = activeGlow * patternMask * (0.28 + 0.38 * (1.0 - dayFactor) + inst.animParams.w * 0.35 + deepBio * 0.95) * glowVitality;
  } else {
    let deepBio = smoothstep(-6.0, -48.0, in.worldPos.y);
    emissive = activeGlow * (inst.animParams.w * 0.12 + enraged * 0.16 + patternMask * deepBio * 0.78) * glowVitality;
  }

  // Subtle crimson seeping rim inside deep wounds when near death
  if (woundMask > 0.1 && injury > 0.5) {
    emissive += vec3<f32>(0.22, 0.02, 0.03) * woundMask * (injury - 0.5) * 1.6;
  }

  // Wrap-diffuse lighting softens harsh polygon facets (true dark nights + tree/cliff shadows + lantern)
  let rawNdl = dot(n, sun);
  let wrapNdl = max(0.0, (rawNdl + 0.25) / 1.25);
  let hemi = 0.5 + 0.5 * n.y;
  let waterLightAtten = clamp(exp(min(0.0, in.worldPos.y) * 0.038), 0.14, 1.0);
  let shadow = sampleCreatureShadow(in.worldPos, n, sun, dayFactor);
  let ambient = mix(vec3<f32>(0.024, 0.034, 0.058), vec3<f32>(0.25, 0.30, 0.37), dayFactor) * hemi * waterLightAtten;
  let sunLight = mix(vec3<f32>(0.042, 0.062, 0.110), vec3<f32>(1.06, 0.99, 0.90), dayFactor) * wrapNdl * waterLightAtten * mix(1.0, shadow, dayFactor);
  let rim = pow(max(0.0001, 1.0 - max(dot(viewDir, n), 0.0)), 3.0);

  // Dynamic warm lantern light illuminates creatures in caves and dark nights
  var lanternContrib = vec3<f32>(0.0);
  if (frame.lanternLight.w > 0.01) {
    let toL = frame.lanternLight.xyz - in.worldPos;
    let dL = length(toL);
    let atten = frame.lanternLight.w / (1.0 + dL * dL * 0.0085 + dL * 0.035);
    let rangeFade = 1.0 - smoothstep(34.0, 62.0, dL);
    let lDir = toL / max(0.001, dL);
    let lWrap = clamp((dot(n, lDir) + 0.38) / 1.38, 0.0, 1.0);
    let flicker = 0.96 + 0.04 * sin(t * 9.5) * cos(t * 14.3);
    let rawL = atten * rangeFade * (0.30 + 0.70 * lWrap) * flicker * 1.65;
    lanternContrib = vec3<f32>(1.0, 0.78, 0.44) * min(2.4, rawL);
  }

  // Specular highlights (strong glossy catchlight on wet eyes/noses, gentle velvet fur sheen on mammals)
  let halfVec = normalize(sun + viewDir);
  let specPower = select(24.0, 56.0, specBoost > 1.0);
  let spec = pow(max(dot(n, halfVec), 0.0001), specPower) * specBoost * (0.12 + 0.88 * dayFactor * shadow);
  let furSheen = pow(max(0.0001, 1.0 - max(dot(viewDir, n), 0.0)), 2.2) * (1.0 - iridescence) * (0.04 + 0.12 * dayFactor);
  let iridShift = 0.5 + 0.5 * sin(vec3<f32>(0.0, 2.1, 4.2) + dot(viewDir, n) * 5.5 + in.localPos.z * 2.5);

  var col =
    albedo * (ambient + sunLight + lanternContrib + furSheen) +
    vec3<f32>(1.0, 0.98, 0.95) * spec +
    emissive +
    activeGlow * rim * (0.06 + enraged * 0.42 + smoothstep(-8.0, -52.0, in.worldPos.y) * 0.65) +
    iridShift * rim * iridescence * (0.12 + 0.38 * dayFactor);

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
