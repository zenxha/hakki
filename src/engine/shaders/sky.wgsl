struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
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

@fragment
fn fs_main(in: SkyOut) -> @location(0) vec4<f32> {
  let farWorld = frame.invViewProj * vec4<f32>(in.ndc, 1.0, 1.0);
  let rayDir = normalize(farWorld.xyz / farWorld.w - frame.cameraPos.xyz);

  // Underwater sky replacement when submerged
  if (frame.cameraPos.y < 0.0) {
    let up = clamp(rayDir.y, -1.0, 1.0);
    let abyss = vec3<f32>(0.01, 0.09, 0.15);
    let surfaceTint = vec3<f32>(0.05, 0.34, 0.42);
    let rays = pow(max(0.0001, up), 2.5) * (0.35 + 0.25 * sin(rayDir.x * 9.0 + frame.cameraPos.w * 1.4));
    return vec4<f32>(mix(abyss, surfaceTint, up * 0.5 + 0.5) + vec3<f32>(0.18, 0.65, 0.72) * rays, 1.0);
  }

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

  // Procedural starfield at dusk/night
  let starGrid = floor(rayDir * 240.0);
  let starHash = hash3(starGrid);
  let nightMask = (1.0 - dayFactor) * smoothstep(0.02, 0.35, rayDir.y);
  let star = select(0.0, pow((starHash - 0.993) / 0.007, 2.0), starHash > 0.993) * nightMask;

  // Subtle aurora bands in night sky
  let auroraWave = sin(rayDir.x * 7.0 + frame.cameraPos.w * 0.25 + sin(rayDir.z * 5.0));
  let aurora = smoothstep(0.2, 0.8, auroraWave) * smoothstep(0.1, 0.5, rayDir.y) * smoothstep(0.85, 0.25, rayDir.y) * (1.0 - dayFactor) * 0.16;
  let auroraCol = vec3<f32>(0.15, 0.85, 0.72) * aurora;

  let color = skyGrad + sunCol * (corona + disc) + vec3<f32>(star) + auroraCol;
  return vec4<f32>(color, 1.0);
}
