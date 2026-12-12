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
  animParams: vec4<f32>,  // x = phase, y = speed, z = gait (0:slither,1:stride,2:hover,3:hop), w = callPulse
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read> instances: array<CreatureInstance>;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) partInfo: vec2<f32>,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) localPos: vec3<f32>,
  @location(3) partInfo: vec2<f32>,
  @location(4) @interpolate(flat) instIdx: u32,
};

@vertex
fn vs_main(in: VertexIn, @builtin(instance_index) instIdx: u32) -> VertexOut {
  let inst = instances[instIdx];
  let phase = inst.animParams.x;
  let speed = inst.animParams.y;
  let gait = inst.animParams.z;
  let callPulse = inst.animParams.w;

  var p = in.pos;
  let tag = in.partInfo.y;

  // Breathing / vocalizing puff
  p *= 1.0 + callPulse * 0.08 * sin(frame.cameraPos.w * 24.0);

  if (tag < 0.5) {
    // Spine / torso undulation
    let spineWave = sin(phase - in.partInfo.x * 5.2);
    let amp = select(0.05, 0.22, gait < 0.5) * clamp(0.35 + speed * 0.2, 0.2, 1.3);
    p.x += spineWave * amp;
    if (gait > 1.5 && gait < 2.5) {
      // Hover float
      p.y += sin(phase * 0.65) * 0.12;
    } else if (gait >= 2.5) {
      // Hop bounce
      p.y += abs(sin(phase * 0.8)) * 0.18 * clamp(speed * 0.25, 0.1, 1.0);
    }
  } else if (tag < 2.0) {
    // Limb swing anchored at drop = 0
    let drop = tag - 1.0;
    let legPhase = phase + in.partInfo.x;
    let strideAmp = clamp(0.15 + speed * 0.12, 0.12, 0.55);
    p.z += sin(legPhase) * drop * strideAmp;
    p.y += max(0.0, cos(legPhase)) * drop * strideAmp * 0.45;
  } else if (tag < 3.0) {
    // Wing / fin flap anchored at root (span = 0)
    let span = tag - 2.0;
    let side = in.partInfo.x;
    let flap = sin(phase * 1.4 - span * 0.9);
    p.y += flap * span * 0.48;
    p.x -= side * abs(flap) * span * 0.1;
  }

  let world = inst.model * vec4<f32>(p, 1.0);
  let worldNormal = normalize((inst.model * vec4<f32>(in.normal, 0.0)).xyz);

  var out: VertexOut;
  out.clipPos = frame.viewProj * world;
  out.worldPos = world.xyz;
  out.worldNormal = worldNormal;
  out.localPos = in.pos;
  out.partInfo = in.partInfo;
  out.instIdx = instIdx;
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

  let pType = i32(inst.colorA.w + 0.5);
  let pScale = inst.colorB.w;
  let tag = in.partInfo.y;

  var patternMask = 0.0;
  if (pType == 0) {
    // Transverse stripes
    patternMask = smoothstep(0.1, 0.5, sin(in.localPos.z * pScale + noise3(in.localPos * 2.0) * 1.4));
  } else if (pType == 1) {
    // Organic spots
    patternMask = smoothstep(0.58, 0.72, noise3(in.localPos * pScale));
  } else if (pType == 2) {
    // Dorsal saddle bands
    patternMask = smoothstep(-0.1, 0.35, in.localPos.y) * 0.85;
  } else {
    // Bioluminescent rings
    patternMask = smoothstep(0.75, 0.92, abs(sin(in.localPos.z * pScale * 0.9)));
  }

  var albedo = mix(inst.colorA.rgb, inst.colorB.rgb, patternMask);
  var emissive = vec3<f32>(0.0);

  if (tag >= 2.9 && tag < 3.5) {
    // Eyes
    albedo = vec3<f32>(0.05, 0.06, 0.09);
    emissive = inst.glowColor.rgb * (0.9 + inst.animParams.w * 0.8);
  } else if (tag >= 3.9) {
    // Horns / crests
    albedo = inst.colorB.rgb * 1.15;
    emissive = inst.glowColor.rgb * (0.28 + inst.animParams.w * 0.9);
  } else if (pType == 3) {
    emissive = inst.glowColor.rgb * patternMask * (0.45 + 0.45 * (1.0 - dayFactor) + inst.animParams.w * 0.7);
  } else {
    emissive = inst.glowColor.rgb * inst.animParams.w * 0.45;
  }

  let ndl = max(dot(n, sun), 0.0);
  let hemi = 0.5 + 0.5 * n.y;
  let ambient = mix(vec3<f32>(0.12, 0.16, 0.25), vec3<f32>(0.32, 0.38, 0.46), dayFactor) * hemi;
  let sunLight = mix(vec3<f32>(0.25, 0.34, 0.55), vec3<f32>(1.0, 0.95, 0.88), dayFactor) * ndl;
  let rim = pow(1.0 - max(dot(viewDir, n), 0.0), 3.2);

  var col = albedo * (ambient + sunLight) + emissive + inst.glowColor.rgb * rim * 0.28;

  // Scanner reticle target highlight
  let scanHighlight = inst.glowColor.w;
  if (scanHighlight > 0.01) {
    let scanWave = 0.5 + 0.5 * sin(in.worldPos.y * 12.0 - frame.cameraPos.w * 9.0);
    col += vec3<f32>(0.22, 0.95, 0.88) * scanHighlight * (0.25 + 0.45 * scanWave + rim * 0.6);
  }

  // Distance fog (disabled if fogDensity == 0, e.g. Field Guide 3D preview)
  if (frame.fogColor.w > 0.0) {
    let dist = length(in.worldPos - frame.cameraPos.xyz);
    let fog = 1.0 - exp(-dist * frame.fogColor.w);
    col = mix(col, frame.fogColor.rgb, clamp(fog, 0.0, 1.0));
  }

  return vec4<f32>(col, 1.0);
}
