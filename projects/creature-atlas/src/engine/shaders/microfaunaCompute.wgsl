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

struct HeightGrid {
  origin: vec4<f32>, // x = minX, y = minZ, z = invCellSize, w = gridSize
  heights: array<f32>,
};

struct SimParams {
  dt: f32,
  time: f32,
  boxRadius: f32,
  speciesCount: f32,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(1) @binding(0) var<storage, read_write> agents: array<MicroAgent>;
@group(1) @binding(1) var<uniform> sim: SimParams;
@group(1) @binding(2) var<storage, read> speciesList: array<MicroSpecies>;
@group(1) @binding(3) var<storage, read> heightGrid: HeightGrid;

fn sampleGroundHeight(wx: f32, wz: f32) -> f32 {
  let n = u32(heightGrid.origin.w + 0.5);
  let maxF = f32(n - 1u);
  let gx = clamp((wx - heightGrid.origin.x) * heightGrid.origin.z, 0.0, maxF - 0.001);
  let gz = clamp((wz - heightGrid.origin.y) * heightGrid.origin.z, 0.0, maxF - 0.001);
  let ix = u32(floor(gx));
  let iz = u32(floor(gz));
  let fx = gx - f32(ix);
  let fz = gz - f32(iz);
  let ix1 = min(ix + 1u, n - 1u);
  let iz1 = min(iz + 1u, n - 1u);
  let h00 = heightGrid.heights[iz * n + ix];
  let h10 = heightGrid.heights[iz * n + ix1];
  let h01 = heightGrid.heights[iz1 * n + ix];
  let h11 = heightGrid.heights[iz1 * n + ix1];
  let hx0 = mix(h00, h10, fx);
  let hx1 = mix(h01, h11, fx);
  return mix(hx0, hx1, fz);
}

@compute @workgroup_size(64)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= arrayLength(&agents)) {
    return;
  }

  var a = agents[idx];
  let dt = clamp(sim.dt, 0.001, 0.05);
  let t = sim.time;
  let phase = a.pos.w;
  let spMax = max(1u, u32(sim.speciesCount + 0.5));
  let spIdx = min(u32(a.traits.x + 0.5), spMax - 1u);
  let sp = speciesList[spIdx];
  let domain = u32(sp.colorA.w + 0.5);
  let pairMode = u32(sp.appendage.w + 0.5);
  let rngSeed = a.traits.w;
  let cam = frame.cameraPos.xyz;

  let baseSpeed = sp.motion.x;
  let dartiness = sp.motion.w;
  let lanternAff = sp.niche.y;
  let altPref = sp.niche.z;
  let schooling = sp.niche.w;
  let fleeRad = sp.rhythm.w;

  let toAgent = a.pos.xyz - cam;
  let camDist = length(toAgent);

  // Shared local schooling flow angle vs individual meander angle
  let cellAng = sin(t * 0.72 + floor(a.pos.x * 0.09) * 1.37 + floor(a.pos.z * 0.09) * 1.91) * 2.4;
  let indivAng = sin(t * (0.45 + dartiness * 0.65) + rngSeed * 6.283) * 2.6 + cos(a.pos.x * 0.11 - a.pos.z * 0.09 + rngSeed * 4.1) * 1.4;
  let flowAng = mix(indivAng, cellAng, schooling * 0.72);

  // Procedural burst-and-pause rhythm controlled by dartiness
  let burstWave = smoothstep(-0.25, 0.6, sin(t * (1.2 + dartiness * 1.6) + rngSeed * 13.7));
  let curSpeed = baseSpeed * mix(1.0, mix(0.18, 1.55, burstWave), dartiness);

  var desiredVel = vec3<f32>(cos(flowAng) * curSpeed, 0.0, sin(flowAng) * curSpeed);
  var hopFrac = 0.0;

  if (domain == 0u) {
    // Aerial procedural micro-fauna
    let bobY = sin(t * (2.5 + sp.motion.y * 0.18) + phase) * (0.28 + (1.0 - dartiness) * 0.35);
    desiredVel.y = bobY;

    // Lantern attraction driven by procedural lanternAffinity
    if (frame.lanternLight.w > 0.1 && lanternAff > 0.12) {
      let toLantern = frame.lanternLight.xyz - a.pos.xyz;
      let lDist = length(toLantern);
      if (lDist < 32.0 && lDist > 0.05) {
        let dirL = toLantern / lDist;
        let orbitR = 1.2 + fract(rngSeed * 5.7) * 2.5;
        let pull = clamp((lDist - orbitR) * 0.5, -1.6, 2.5);
        let tangent = normalize(vec3<f32>(-dirL.z, 0.0, dirL.x) + vec3<f32>(0.001, 0.0, 0.0));
        let swirlSign = select(-1.0, 1.0, fract(rngSeed * 9.3) > 0.5);
        let influence = (1.0 - smoothstep(14.0, 32.0, lDist)) * lanternAff;
        desiredVel = mix(
          desiredVel,
          dirL * pull + tangent * (1.6 * swirlSign) + vec3<f32>(0.0, sin(t * 2.4 + phase) * 0.45, 0.0),
          influence * 0.85
        );
      }
    }

    if (camDist < fleeRad && camDist > 0.05) {
      let away = normalize(toAgent);
      let flee = 1.0 - camDist / fleeRad;
      desiredVel += vec3<f32>(away.x, 0.5 + away.y * 0.35, away.z) * (4.8 * flee);
    }
  } else if (domain == 1u) {
    // Terrestrial (land) procedural micro-fauna: crawlers, spring-hoppers, and scuttlers
    let hHere = sampleGroundHeight(a.pos.x, a.pos.z);
    let hPx = sampleGroundHeight(a.pos.x + 1.5, a.pos.z);
    let hPz = sampleGroundHeight(a.pos.x, a.pos.z + 1.5);

    // Steer gently uphill away from water edges so land fauna stay on dry shorelines
    if (hHere < 0.75) {
      let grad = vec2<f32>(hPx - hHere, hPz - hHere);
      let gLen = length(grad);
      if (gLen > 0.01) {
        let upDir = grad / gLen;
        desiredVel.x = mix(desiredVel.x, upDir.x * baseSpeed * 1.4, 0.78);
        desiredVel.z = mix(desiredVel.z, upDir.y * baseSpeed * 1.4, 0.78);
      }
    }

    // Lantern curiosity for nocturnal ground fauna
    if (frame.lanternLight.w > 0.1 && lanternAff > 0.18) {
      let toL = vec2<f32>(frame.lanternLight.x - a.pos.x, frame.lanternLight.z - a.pos.z);
      let lDist = length(toL);
      if (lDist < 22.0 && lDist > 1.8) {
        let dirL = toL / lDist;
        let inf = (1.0 - smoothstep(10.0, 22.0, lDist)) * lanternAff * 0.55;
        desiredVel.x = mix(desiredVel.x, dirL.x * baseSpeed, inf);
        desiredVel.z = mix(desiredVel.z, dirL.y * baseSpeed, inf);
      }
    }

    // Scatter away from approaching footsteps
    let horizTo = vec2<f32>(a.pos.x - cam.x, a.pos.z - cam.z);
    let horizDist = length(horizTo);
    var fleeBoost = 0.0;
    if (horizDist < fleeRad && horizDist > 0.05) {
      let away2 = horizTo / horizDist;
      fleeBoost = 1.0 - horizDist / fleeRad;
      desiredVel.x += away2.x * (baseSpeed * 2.2 * fleeBoost);
      desiredVel.z += away2.y * (baseSpeed * 2.2 * fleeBoost);
    }

    // Hopping cadence for spring-legged land fauna (pairMode == 1u)
    if (pairMode == 1u && sp.rhythm.y > 0.05) {
      let hopCycle = sin(t * sp.motion.y + rngSeed * 19.3);
      let activeHop = max(0.0, hopCycle);
      hopFrac = pow(activeHop, 0.75);
      // Move forward primarily while airborne in a leap!
      let hopDrive = select(0.15 + hopFrac * 1.45, 1.35, fleeBoost > 0.15);
      desiredVel.x *= hopDrive;
      desiredVel.z *= hopDrive;
    }
    desiredVel.y = 0.0;
  } else {
    // Aquatic procedural micro-fauna
    let depthWave = sin(t * 1.7 + phase + a.pos.x * 0.14) * 0.30;
    desiredVel.y = depthWave;

    if (camDist < fleeRad && camDist > 0.05) {
      let away = normalize(toAgent);
      let flee = 1.0 - camDist / fleeRad;
      desiredVel += vec3<f32>(away.x, clamp(away.y, -0.35, 0.25), away.z) * (6.2 * flee);
    }
  }

  let turnRate = 3.4 + dartiness * 2.8;
  a.vel = vec4<f32>(mix(a.vel.xyz, desiredVel, clamp(dt * turnRate, 0.0, 1.0)), a.vel.w);
  let stepPos = a.pos.xyz + a.vel.xyz * dt;
  var nextPos = stepPos;

  // Seamless toroidal wrap around camera XZ
  let r = sim.boxRadius;
  let span = r * 2.0;
  if (nextPos.x - cam.x > r) { nextPos.x -= span; }
  if (nextPos.x - cam.x < -r) { nextPos.x += span; }
  if (nextPos.z - cam.z > r) { nextPos.z -= span; }
  if (nextPos.z - cam.z < -r) { nextPos.z += span; }

  // Exact local terrain heightfield grounding, hill-clearance & water bounds
  let groundY = sampleGroundHeight(nextPos.x, nextPos.z);
  var habitatVis = 1.0;

  if (domain == 1u) {
    // Grounded strictly on terrain + parabolic hop arc
    let bodyLift = sp.bodyShape.y * sp.colorB.w * a.vel.w * 0.75;
    nextPos.y = groundY + bodyLift + hopFrac * sp.rhythm.y;
    habitatVis = smoothstep(0.06, 0.38, groundY);
  } else if (domain == 0u) {
    // Aerial band floats cleanly above actual hills & water
    let floorY = max(0.55, groundY + 0.55);
    let desiredBandY = floorY + altPref * (0.45 + fract(rngSeed * 3.7) * 0.95);
    nextPos.y += (desiredBandY - nextPos.y) * clamp(dt * 0.95, 0.0, 1.0);
    if (nextPos.y < floorY) {
      nextPos.y = floorY + 0.12;
      a.vel.y = abs(a.vel.y) + 0.35;
    }
    habitatVis = 1.0;
  } else {
    // Aquatic micro-fauna strictly between seabed and surface
    let maxSubY = -0.35;
    let minSubY = min(maxSubY - 0.1, groundY + 0.32);
    let desiredSubY = clamp(-altPref * (0.4 + fract(rngSeed * 5.1) * 0.8), minSubY, maxSubY);
    nextPos.y += (desiredSubY - nextPos.y) * clamp(dt * 1.1, 0.0, 1.0);
    nextPos.y = clamp(nextPos.y, minSubY, maxSubY);
    habitatVis = smoothstep(-0.32, -0.85, groundY);
  }

  let speedMag = length(a.vel.xz);
  let phaseStep = select(1.2, 0.6 + speedMag * 1.6, domain == 1u);
  a.pos = vec4<f32>(nextPos, phase + dt * phaseStep);
  a.traits = vec4<f32>(a.traits.x, habitatVis, hopFrac, rngSeed);
  agents[idx] = a;
}
