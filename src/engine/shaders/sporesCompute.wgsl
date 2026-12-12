struct FrameUniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  sunDir: vec4<f32>,
  fogColor: vec4<f32>,
};

struct SporeParticle {
  pos: vec4<f32>, // xyz = world pos, w = phase
  vel: vec4<f32>, // xyz = velocity, w = size
};

struct SimParams {
  dt: f32,
  time: f32,
  boxRadius: f32,
  unused: f32,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read_write> particles: array<SporeParticle>;
@group(1) @binding(1) var<uniform> sim: SimParams;

@compute @workgroup_size(64)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= arrayLength(&particles)) {
    return;
  }

  var p = particles[idx];
  let t = sim.time;
  let phase = p.pos.w;

  let swirlX = sin(p.pos.z * 0.08 + t * 0.6 + phase) * 0.65;
  let swirlY = cos(p.pos.x * 0.09 + t * 0.9 + phase * 1.7) * 0.35 + 0.15;
  let swirlZ = cos(p.pos.x * 0.08 - t * 0.55 + phase) * 0.65;

  p.pos.x += (p.vel.x + swirlX) * sim.dt;
  p.pos.y += (p.vel.y + swirlY) * sim.dt;
  p.pos.z += (p.vel.z + swirlZ) * sim.dt;

  let cam = frame.cameraPos.xyz;
  let r = sim.boxRadius;
  let span = r * 2.0;

  if (p.pos.x - cam.x > r) { p.pos.x -= span; }
  if (p.pos.x - cam.x < -r) { p.pos.x += span; }
  if (p.pos.z - cam.z > r) { p.pos.z -= span; }
  if (p.pos.z - cam.z < -r) { p.pos.z += span; }
  if (p.pos.y - cam.y > 22.0) { p.pos.y -= 32.0; }
  if (p.pos.y - cam.y < -10.0) { p.pos.y += 32.0; }

  particles[idx] = p;
}
