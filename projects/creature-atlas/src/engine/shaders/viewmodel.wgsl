struct ViewmodelUniforms {
  mvp: mat4x4<f32>,
  sunDir: vec4<f32>,    // w = underwaterFlag (1.0 if submerged)
  tint: vec4<f32>,      // rgb = muzzle/hit flash, w = flashAmount
  reelState: vec4<f32>, // x = scrollProgress [0..1], y = shakeX, z = shakeY, w = time
  reelRect: vec4<f32>,  // x, y, w, h = normalized 0..1 top-left viewport for 3D creature texture
};

@group(0) @binding(0) var<uniform> vm: ViewmodelUniforms;
@group(0) @binding(1) var phoneSampler: sampler;
@group(0) @binding(2) var phoneAtlasTex: texture_2d<f32>;
@group(0) @binding(3) var phoneCreatureTex: texture_2d<f32>;

struct VertexIn {
  @location(0) pos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
  @location(3) emissive: f32,
};

struct VertexOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) color: vec3<f32>,
  @location(2) emissive: f32,
};

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  var out: VertexOut;
  out.clipPos = vm.mvp * vec4<f32>(in.pos, 1.0);
  out.normal = in.normal;
  out.color = in.color;
  out.emissive = in.emissive;
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
  if (in.emissive > 1.5) {
    let rawUv = clamp(in.color.xy, vec2<f32>(0.0), vec2<f32>(1.0));
    let scrollRaw = clamp(vm.reelState.x, 0.0, 1.0);
    let scroll = scrollRaw * scrollRaw * (3.0 - 2.0 * scrollRaw);

    // Slide new reel smoothly up from bottom on scroll swipe
    let shiftV = clamp(rawUv.y + (1.0 - scroll), 0.0, 1.0);
    let atlasULeft = rawUv.x * 0.5;
    let atlasURight = 0.5 + rawUv.x * 0.5;
    let atlasV = 1.0 - shiftV;

    let bgCol = textureSampleLevel(phoneAtlasTex, phoneSampler, vec2<f32>(atlasULeft, atlasV), 0.0);
    let uiCol = textureSampleLevel(phoneAtlasTex, phoneSampler, vec2<f32>(atlasURight, atlasV), 0.0);

    // Map screen pixel into featured 3D creature viewport (handles top-half split-screen vs full-screen)
    let vpX = vm.reelRect.x + vm.reelState.y;
    let vpY = vm.reelRect.y + vm.reelState.z;
    let vpW = max(0.05, vm.reelRect.z);
    let vpH = max(0.05, vm.reelRect.w);
    let cU = (rawUv.x - vpX) / vpW;
    let cV = (atlasV - vpY) / vpH;
    let cSample = textureSampleLevel(phoneCreatureTex, phoneSampler, clamp(vec2<f32>(cU, cV), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
    let insideVp = f32(cU >= 0.0 && cU <= 1.0 && cV >= 0.0 && cV <= 1.0);
    let cAlpha = clamp(cSample.a, 0.0, 1.0) * insideVp;

    var col = mix(bgCol.rgb, cSample.rgb, cAlpha);
    col = mix(col, uiCol.rgb, clamp(uiCol.a, 0.0, 1.0));

    // Crisp dark divider seam during vertical scroll transition
    if (scroll > 0.005 && scroll < 0.995 && rawUv.y > scroll) {
      col *= 0.14;
    }
    if (scroll > 0.005 && scroll < 0.995 && abs(rawUv.y - scroll) < 0.015) {
      col = vec3<f32>(0.02, 0.02, 0.03);
    }

    // Subtle glass screen reflection
    let glass = smoothstep(0.18, 0.0, abs((rawUv.x * 0.8 + rawUv.y * 0.5) - 0.65)) * 0.09;
    col += vec3<f32>(0.75, 0.88, 1.0) * glass;
    return vec4<f32>(col, 1.0);
  }

  let n = normalize(in.normal);
  let lightDir = normalize(vec3<f32>(0.45, 0.82, 0.35));
  let ndl = max(dot(n, lightDir), 0.0);
  let hemi = 0.5 + 0.5 * n.y;
  let lit = in.color * (0.28 + 0.25 * hemi + 0.72 * ndl) + in.color * in.emissive * 0.85;
  var col = lit + vm.tint.rgb * vm.tint.w * 0.45;
  if (vm.sunDir.w > 0.5) {
    col = mix(col, vec3<f32>(0.05, 0.30, 0.38), 0.28);
  }
  return vec4<f32>(col, 1.0);
}
