struct OceanUniforms {
  model: mat4x4<f32>,
  viewProjection: mat4x4<f32>,
  cameraPosition: vec4<f32>,
  windAndTime: vec4<f32>,
  sunDirection: vec4<f32>,
  waveParameters: vec4<f32>,
  shipPosition: vec4<f32>,
  hullParameters: vec4<f32>,
  hullOffset: vec4<f32>,
  wakeInfo: vec4<f32>,
  deepColor: vec4<f32>,
  shallowColor: vec4<f32>,
  subsurfaceColor: vec4<f32>,
  zenithColor: vec4<f32>,
  horizonColor: vec4<f32>,
  sunColor: vec4<f32>,
  mieColor: vec4<f32>,
  cloudLitColor: vec4<f32>,
  cloudShadowColor: vec4<f32>,
  fogColor: vec4<f32>,
  atmosphere: vec4<f32>,
  controls: vec4<f32>,
}

@group(0) @binding(0) var<uniform> u: OceanUniforms;
@group(1) @binding(0) var oceanSampler: sampler;
@group(1) @binding(1) var skyCube: texture_cube<f32>;
@group(1) @binding(2) var wakeMap: texture_2d<f32>;
@group(1) @binding(3) var planarReflectionMap: texture_2d<f32>;
@group(1) @binding(4) var normalMapA: texture_2d<f32>;
@group(1) @binding(5) var normalMapB: texture_2d<f32>;
@group(1) @binding(6) var foamMap: texture_2d<f32>;

struct OceanVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPosition: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) clipPosition: vec4<f32>,
  @location(3) crest: f32,
  @location(4) jacobian: f32,
  @location(5) bowWaveFoam: f32,
}

fn smoothstepCompat(edge0: f32, edge1: f32, value: f32) -> f32 {
  let t = clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn skyHash(position: vec2<f32>) -> f32 {
  return fract(sin(dot(position, vec2<f32>(127.1, 311.7))) * 43758.5453123);
}

fn skyNoise(position: vec2<f32>) -> f32 {
  let cell = floor(position);
  var local = fract(position);
  local = local * local * (3.0 - 2.0 * local);
  let a = skyHash(cell);
  let b = skyHash(cell + vec2<f32>(1.0, 0.0));
  let c = skyHash(cell + vec2<f32>(0.0, 1.0));
  let d = skyHash(cell + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, local.x), mix(c, d, local.x), local.y);
}

fn skyFbm(initialPosition: vec2<f32>) -> f32 {
  var position = initialPosition;
  var value = 0.0;
  var amplitude = 0.5;
  for (var octave = 0; octave < 5; octave += 1) {
    value += amplitude * skyNoise(position);
    position = vec2<f32>(
      (0.80 * position.x - 0.60 * position.y) * 2.03 + 1.7,
      (0.60 * position.x + 0.80 * position.y) * 2.03 + 9.2
    );
    amplitude *= 0.5;
  }
  return value;
}

fn worldDeltaToShipLocal(relative: vec2<f32>, heading: f32) -> vec2<f32> {
  let sine = sin(heading);
  let cosine = cos(heading);
  return vec2<f32>(
    relative.x * cosine - relative.y * sine,
    relative.x * sine + relative.y * cosine
  );
}

fn asymmetricStokesWave(
  position: vec2<f32>,
  angleOffset: f32,
  steepness: f32,
  wavelength: f32,
  speed: f32,
  phaseSeed: f32,
  tangent: ptr<function, vec3<f32>>,
  binormal: ptr<function, vec3<f32>>,
  jacobian: ptr<function, f32>,
) -> vec3<f32> {
  let windAngle = atan2(u.windAndTime.y, u.windAndTime.x) + angleOffset;
  let direction = vec2<f32>(cos(windAngle), sin(windAngle));
  let waveNumber = 6.283185307 / wavelength;
  let phaseSpeed = sqrt(9.81 / waveNumber) * speed;
  let phaseWarp = sin(position.x * 0.021 + position.y * 0.017 + phaseSeed) * 0.85
    + cos(position.x * 0.013 - position.y * 0.024 - phaseSeed * 0.7) * 0.55;
  let phase = waveNumber * (dot(direction, position) - phaseSpeed * u.windAndTime.z) + phaseWarp;
  let amplitude = steepness / waveNumber;
  let sine = sin(phase);
  let cosine = cos(phase);
  let sineDouble = sin(2.0 * phase);
  let cosineDouble = cos(2.0 * phase);
  let stokesY = amplitude * (sine + 0.24 * sineDouble);
  let derivativeY = steepness * (cosine + 0.48 * cosineDouble);
  let horizontalDisplacement = amplitude * (cosine + 0.18 * cosineDouble);
  let leanShift = u.windAndTime.xy * max(stokesY, 0.0) * 0.28 * u.windAndTime.w;

  (*tangent) += vec3<f32>(
    -direction.x * direction.x * (steepness * sine),
    direction.x * derivativeY,
    -direction.x * direction.y * (steepness * sine)
  );
  (*binormal) += vec3<f32>(
    -direction.x * direction.y * (steepness * sine),
    direction.y * derivativeY,
    -direction.y * direction.y * (steepness * sine)
  );
  (*jacobian) += steepness * (sine + 0.35 * sineDouble);

  return vec3<f32>(
    direction.x * horizontalDisplacement + leanShift.x,
    stokesY,
    direction.y * horizontalDisplacement + leanShift.y
  );
}

fn oceanWaveOffset(
  position: vec2<f32>,
  angleOffset: f32,
  steepness: f32,
  wavelength: f32,
  speed: f32,
  phaseSeed: f32,
  windDirection: vec2<f32>,
  time: f32,
  windSpeedNorm: f32,
) -> vec3<f32> {
  let windAngle = atan2(windDirection.y, windDirection.x) + angleOffset;
  let direction = vec2<f32>(cos(windAngle), sin(windAngle));
  let waveNumber = 6.283185307 / wavelength;
  let phaseSpeed = sqrt(9.81 / waveNumber) * speed;
  let phaseWarp = sin(position.x * 0.021 + position.y * 0.017 + phaseSeed) * 0.85
    + cos(position.x * 0.013 - position.y * 0.024 - phaseSeed * 0.7) * 0.55;
  let phase = waveNumber * (dot(direction, position) - phaseSpeed * time) + phaseWarp;
  let amplitude = steepness / waveNumber;
  let sine = sin(phase);
  let cosine = cos(phase);
  let sineDouble = sin(2.0 * phase);
  let cosineDouble = cos(2.0 * phase);
  let height = amplitude * (sine + 0.24 * sineDouble);
  let horizontal = amplitude * (cosine + 0.18 * cosineDouble);
  let leanShift = windDirection * max(height, 0.0) * 0.28 * windSpeedNorm;
  return vec3<f32>(
    direction.x * horizontal + leanShift.x,
    height,
    direction.y * horizontal + leanShift.y
  );
}

fn computeOceanDisplacement(
  position: vec2<f32>,
  windDirection: vec2<f32>,
  time: f32,
  windSpeedNorm: f32,
  swellScale: f32,
  shipPosition: vec2<f32>,
  chopWaveCount: f32,
) -> vec3<f32> {
  let distanceFromShip = length(position - shipPosition);
  let swellAttenuation = (1.0 - smoothstepCompat(220.0, 1200.0, distanceFromShip)) * swellScale;
  let chopAttenuation = (1.0 - smoothstepCompat(55.0, 340.0, distanceFromShip))
    * (0.45 + 0.95 * windSpeedNorm) * max(swellScale, 0.25);
  var offset = vec3<f32>(0.0);
  offset += oceanWaveOffset(position, 0.00, 0.145 * swellAttenuation, 37.3, 0.94, 0.0, windDirection, time, windSpeedNorm);
  offset += oceanWaveOffset(position, 0.43, 0.115 * swellAttenuation, 23.7, 1.03, 1.7, windDirection, time, windSpeedNorm);
  offset += oceanWaveOffset(position, -0.51, 0.095 * swellAttenuation, 15.9, 1.11, 3.4, windDirection, time, windSpeedNorm);
  offset += oceanWaveOffset(position, 0.89, 0.075 * swellAttenuation, 10.4, 1.19, 5.1, windDirection, time, windSpeedNorm);
  offset += oceanWaveOffset(position, -1.18, 0.055 * swellAttenuation, 6.8, 1.26, 6.8, windDirection, time, windSpeedNorm);
  if (chopWaveCount >= 1.0) { offset += oceanWaveOffset(position, 0.22, 0.048 * chopAttenuation, 4.91, 1.32, 8.2, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 2.0) { offset += oceanWaveOffset(position, -0.34, 0.041 * chopAttenuation, 3.67, 1.38, 9.5, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 3.0) { offset += oceanWaveOffset(position, 0.64, 0.034 * chopAttenuation, 2.73, 1.44, 11.1, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 4.0) { offset += oceanWaveOffset(position, -0.79, 0.028 * chopAttenuation, 2.09, 1.50, 12.7, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 5.0) { offset += oceanWaveOffset(position, 1.05, 0.023 * chopAttenuation, 1.57, 1.56, 14.3, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 6.0) { offset += oceanWaveOffset(position, -1.32, 0.019 * chopAttenuation, 1.19, 1.62, 15.9, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 7.0) { offset += oceanWaveOffset(position, 1.58, 0.015 * chopAttenuation, 0.91, 1.68, 17.4, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 8.0) { offset += oceanWaveOffset(position, -1.75, 0.012 * chopAttenuation, 0.71, 1.74, 19.0, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 9.0) { offset += oceanWaveOffset(position, 2.10, 0.010 * chopAttenuation, 0.56, 1.80, 20.6, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 10.0) { offset += oceanWaveOffset(position, -2.35, 0.008 * chopAttenuation, 0.44, 1.86, 22.1, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 11.0) { offset += oceanWaveOffset(position, 2.72, 0.006 * chopAttenuation, 0.35, 1.92, 23.8, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 12.0) { offset += oceanWaveOffset(position, -2.95, 0.005 * chopAttenuation, 0.27, 1.98, 25.4, windDirection, time, windSpeedNorm); }
  if (chopWaveCount >= 13.0) { offset += oceanWaveOffset(position, 3.10, 0.004 * chopAttenuation, 0.21, 2.04, 27.0, windDirection, time, windSpeedNorm); }
  return offset;
}

@vertex
fn vsMain(@location(0) position: vec3<f32>) -> OceanVertexOutput {
  var worldBase = u.model * vec4<f32>(position, 1.0);
  let xz = worldBase.xz;
  let distanceFromShip = length(xz - u.shipPosition.xy);
  let swellAttenuation = (1.0 - smoothstepCompat(220.0, 1200.0, distanceFromShip)) * u.waveParameters.x;
  let chopAttenuation = (1.0 - smoothstepCompat(55.0, 340.0, distanceFromShip))
    * (0.45 + 0.95 * u.windAndTime.w) * max(u.waveParameters.x, 0.25);

  var tangent = vec3<f32>(1.0, 0.0, 0.0);
  var binormal = vec3<f32>(0.0, 0.0, 1.0);
  var offset = vec3<f32>(0.0);
  var jacobian = 0.0;

  if (swellAttenuation > 0.002) {
    offset += asymmetricStokesWave(xz, 0.00, 0.145 * swellAttenuation, 37.3, 0.94, 0.0, &tangent, &binormal, &jacobian);
    offset += asymmetricStokesWave(xz, 0.43, 0.115 * swellAttenuation, 23.7, 1.03, 1.7, &tangent, &binormal, &jacobian);
    offset += asymmetricStokesWave(xz, -0.51, 0.095 * swellAttenuation, 15.9, 1.11, 3.4, &tangent, &binormal, &jacobian);
    offset += asymmetricStokesWave(xz, 0.89, 0.075 * swellAttenuation, 10.4, 1.19, 5.1, &tangent, &binormal, &jacobian);
    offset += asymmetricStokesWave(xz, -1.18, 0.055 * swellAttenuation, 6.8, 1.26, 6.8, &tangent, &binormal, &jacobian);
  }

  if (chopAttenuation > 0.002) {
    if (u.waveParameters.y >= 1.0) { offset += asymmetricStokesWave(xz, 0.22, 0.048 * chopAttenuation, 4.91, 1.32, 8.2, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 2.0) { offset += asymmetricStokesWave(xz, -0.34, 0.041 * chopAttenuation, 3.67, 1.38, 9.5, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 3.0) { offset += asymmetricStokesWave(xz, 0.64, 0.034 * chopAttenuation, 2.73, 1.44, 11.1, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 4.0) { offset += asymmetricStokesWave(xz, -0.79, 0.028 * chopAttenuation, 2.09, 1.50, 12.7, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 5.0) { offset += asymmetricStokesWave(xz, 1.05, 0.023 * chopAttenuation, 1.57, 1.56, 14.3, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 6.0) { offset += asymmetricStokesWave(xz, -1.32, 0.019 * chopAttenuation, 1.19, 1.62, 15.9, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 7.0) { offset += asymmetricStokesWave(xz, 1.58, 0.015 * chopAttenuation, 0.91, 1.68, 17.4, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 8.0) { offset += asymmetricStokesWave(xz, -1.75, 0.012 * chopAttenuation, 0.71, 1.74, 19.0, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 9.0) { offset += asymmetricStokesWave(xz, 2.10, 0.010 * chopAttenuation, 0.56, 1.80, 20.6, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 10.0) { offset += asymmetricStokesWave(xz, -2.35, 0.008 * chopAttenuation, 0.44, 1.86, 22.1, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 11.0) { offset += asymmetricStokesWave(xz, 2.72, 0.006 * chopAttenuation, 0.35, 1.92, 23.8, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 12.0) { offset += asymmetricStokesWave(xz, -2.95, 0.005 * chopAttenuation, 0.27, 1.98, 25.4, &tangent, &binormal, &jacobian); }
    if (u.waveParameters.y >= 13.0) { offset += asymmetricStokesWave(xz, 3.10, 0.004 * chopAttenuation, 0.21, 2.04, 27.0, &tangent, &binormal, &jacobian); }
  }

  if (u.wakeInfo.w > 0.5) {
    let wakeFade = 1.0 - smoothstepCompat(0.30, 0.46,
      max(abs(xz.x - u.shipPosition.x), abs(xz.y - u.shipPosition.y)) * u.wakeInfo.x);
    if (wakeFade > 0.001) {
      let wakeHeight = textureSampleLevel(wakeMap, oceanSampler, xz * u.wakeInfo.x, 0.0).r;
      offset = vec3<f32>(
        offset.x,
        offset.y + (wakeHeight - 0.50196) * 2.0 * u.wakeInfo.z * wakeFade,
        offset.z
      );
    }
  }

  var bowWaveFoam = 0.0;
  let presence = u.hullParameters.w;
  if (presence > 0.02 && distanceFromShip < 110.0) {
    let relative = xz - u.shipPosition.xy;
    let localXZ = worldDeltaToShipLocal(relative, u.shipPosition.z) - u.hullOffset.xy;
    let halfWidth = max(u.hullParameters.x, 0.65);
    let halfLength = max(u.hullParameters.y, 1.4);
    let speedFactor = clamp(u.shipPosition.w / 12.0, 0.0, 1.5);
    let bowDistanceZ = localXZ.y - halfLength * 0.92;
    let sideDistanceX = abs(localXZ.x);
    let vArmLine = max(-bowDistanceZ, 0.0) * 0.43 + halfWidth * 0.36;
    let onBowArm = exp(-pow((sideDistanceX - vArmLine) / (halfWidth * 0.72), 2.0))
      * smoothstepCompat(halfLength * 0.48, -halfLength * 0.08, bowDistanceZ)
      * smoothstepCompat(-halfLength * 4.2, -halfLength * 0.35, bowDistanceZ);
    let prowBulge = exp(-pow(bowDistanceZ / (halfLength * 0.26), 2.0))
      * exp(-pow(sideDistanceX / (halfWidth * 0.85), 2.0));
    let midHullMask = exp(-pow(localXZ.x / (halfWidth * 0.95), 2.0))
      * smoothstepCompat(halfLength * 1.05, halfLength * 0.5, abs(localXZ.y));
    let sternBoil = exp(-pow((localXZ.y + halfLength * 1.12) / (halfLength * 0.45), 2.0))
      * exp(-pow(sideDistanceX / (halfWidth * 0.9), 2.0));
    let bowLift = (prowBulge * 0.64 + onBowArm * 0.50 - midHullMask * 0.20 + sternBoil * 0.26)
      * speedFactor * presence;
    offset = vec3<f32>(offset.x, offset.y + bowLift * 0.55, offset.z);
    bowWaveFoam = clamp((prowBulge * 1.25 + onBowArm + sternBoil * 0.75) * speedFactor * presence, 0.0, 1.5);
  }

  worldBase = vec4<f32>(worldBase.xyz + offset, worldBase.w);
  let clipPosition = u.viewProjection * worldBase;
  var output: OceanVertexOutput;
  output.position = clipPosition;
  output.worldPosition = worldBase.xyz;
  output.worldNormal = normalize(cross(binormal, tangent));
  output.clipPosition = clipPosition;
  output.crest = offset.y;
  output.jacobian = jacobian;
  output.bowWaveFoam = bowWaveFoam;
  return output;
}

fn rotate2D(value: vec2<f32>, angle: f32) -> vec2<f32> {
  let sine = sin(angle);
  let cosine = cos(angle);
  return vec2<f32>(cosine * value.x - sine * value.y, sine * value.x + cosine * value.y);
}

fn unpackNormalA(uv: vec2<f32>, scale: f32) -> vec3<f32> {
  var normal = textureSampleLevel(normalMapA, oceanSampler, uv, 0.0).xyz * 2.0 - 1.0;
  normal = vec3<f32>(normal.xy * scale, normal.z);
  return normalize(normal);
}

fn unpackNormalB(uv: vec2<f32>, scale: f32) -> vec3<f32> {
  var normal = textureSampleLevel(normalMapB, oceanSampler, uv, 0.0).xyz * 2.0 - 1.0;
  normal = vec3<f32>(normal.xy * scale, normal.z);
  return normalize(normal);
}

@fragment
fn fsMain(input: OceanVertexOutput) -> @location(0) vec4<f32> {
  let viewVector = u.cameraPosition.xyz - input.worldPosition;
  let viewDistance = length(viewVector);
  let viewDirection = viewVector / max(viewDistance, 0.0001);
  let fogDensity = u.controls.z;
  let earlyFog = 1.0 - exp(-fogDensity * fogDensity * viewDistance * viewDistance);
  if (earlyFog > 0.997) {
    return vec4<f32>(u.fogColor.rgb, 1.0);
  }

  let microDetail = 1.0 - smoothstepCompat(8.0, 75.0, viewDistance);
  let nearDetail = 1.0 - smoothstepCompat(24.0, 190.0, viewDistance);
  let midDetail = 1.0 - smoothstepCompat(75.0, 560.0, viewDistance);
  let chopAmplitude = 0.35 + 1.15 * u.windAndTime.w;
  let position = input.worldPosition.xz;
  let drift = u.windAndTime.xy * u.windAndTime.z;
  let uv1 = position * 0.036 + drift * 0.026;
  let uv2 = rotate2D(position, 0.54) * 0.088 + rotate2D(drift, 0.54) * 0.034;
  var microPerturbation = vec3<f32>(0.0);

  if (midDetail > 0.004) {
    let n1 = unpackNormalA(uv1, 0.42 * chopAmplitude * midDetail);
    let n2 = unpackNormalB(uv2, 0.36 * chopAmplitude * midDetail);
    microPerturbation = vec3<f32>(n1.x + n2.x, 0.0, n1.y + n2.y);
  }
  if (u.waveParameters.z >= 3.0 && nearDetail > 0.004) {
    let uv3 = rotate2D(position, -0.78) * 0.23 + rotate2D(drift, -0.78) * 0.048;
    let n3 = unpackNormalA(uv3, 0.28 * chopAmplitude * nearDetail);
    microPerturbation += vec3<f32>(n3.x, 0.0, n3.y);
  }
  if (u.waveParameters.z >= 4.0 && nearDetail > 0.004) {
    let uv4 = rotate2D(position, 1.15) * 0.62 + rotate2D(drift, 1.15) * 0.068;
    let n4 = unpackNormalB(uv4, 0.22 * chopAmplitude * nearDetail);
    microPerturbation += vec3<f32>(n4.x, 0.0, n4.y);
  }
  if (u.waveParameters.z >= 5.0 && microDetail > 0.004) {
    let uv5 = rotate2D(position, -1.42) * 1.55 + rotate2D(drift, -1.42) * 0.095;
    let n5 = unpackNormalA(uv5, 0.16 * chopAmplitude * microDetail);
    microPerturbation += vec3<f32>(n5.x, 0.0, n5.y);
  }
  if (u.waveParameters.z >= 6.0 && microDetail > 0.004) {
    let uv6 = rotate2D(position, 2.05) * 3.40 + rotate2D(drift, 2.05) * 0.130;
    let n6 = unpackNormalB(uv6, 0.12 * chopAmplitude * microDetail);
    microPerturbation += vec3<f32>(n6.x, 0.0, n6.y);
  }

  var normal = normalize(input.worldNormal + microPerturbation);
  var simulatedFoam = 0.0;
  if (u.wakeInfo.w > 0.5) {
    let wakeFade = 1.0 - smoothstepCompat(0.30, 0.46,
      max(abs(position.x - u.shipPosition.x), abs(position.y - u.shipPosition.y)) * u.wakeInfo.x);
    if (wakeFade > 0.001) {
      let wakeUv = position * u.wakeInfo.x;
      let wakeOffset = u.wakeInfo.y * u.wakeInfo.x;
      let wakeRight = textureSampleLevel(wakeMap, oceanSampler, wakeUv + vec2<f32>(wakeOffset, 0.0), 0.0).r;
      let wakeLeft = textureSampleLevel(wakeMap, oceanSampler, wakeUv - vec2<f32>(wakeOffset, 0.0), 0.0).r;
      let wakeUp = textureSampleLevel(wakeMap, oceanSampler, wakeUv + vec2<f32>(0.0, wakeOffset), 0.0).r;
      let wakeDown = textureSampleLevel(wakeMap, oceanSampler, wakeUv - vec2<f32>(0.0, wakeOffset), 0.0).r;
      let wakeGradient = vec2<f32>(wakeRight - wakeLeft, wakeUp - wakeDown)
        * (u.wakeInfo.z / u.wakeInfo.y) * wakeFade;
      normal = normalize(normal + vec3<f32>(-wakeGradient.x, 0.0, -wakeGradient.y) * 1.25);
      simulatedFoam = textureSampleLevel(wakeMap, oceanSampler, wakeUv, 0.0).g * wakeFade;
    }
  }

  var hullFoam = input.bowWaveFoam;
  var hullOcclusion = 1.0;
  let presence = u.hullParameters.w;
  if (presence > 0.02 && viewDistance < 280.0) {
    let relative = position - u.shipPosition.xy;
    let localXZ = worldDeltaToShipLocal(relative, u.shipPosition.z) - u.hullOffset.xy;
    let halfWidth = max(u.hullParameters.x, 0.65);
    let halfLength = max(u.hullParameters.y, 1.4);
    let speedFactor = clamp(u.shipPosition.w / 10.0, 0.0, 1.5);
    let zNorm = clamp(localXZ.y / halfLength, -1.15, 1.15);
    let bowTaper = mix(0.92, 0.28, smoothstepCompat(0.0, 1.02, zNorm));
    let effectiveHalfWidth = max(halfWidth * bowTaper, 0.32);
    let hullDistance = length(vec2<f32>(localXZ.x / effectiveHalfWidth, localXZ.y / halfLength));
    hullOcclusion = mix(1.0, 0.52, smoothstepCompat(1.18, 0.72, hullDistance) * presence);
    let collarOuter = smoothstepCompat(1.38, 0.96, hullDistance);
    let collarInner = smoothstepCompat(0.55, 0.94, hullDistance);
    let collar = collarOuter * collarInner;
    let impactBoost = 1.0 + u.hullParameters.z * 1.45;
    let pulse = 0.86 + 0.14 * sin(u.windAndTime.z * 3.2 - hullDistance * 12.0);
    hullFoam += collar * pulse * 1.05 * impactBoost * presence;
  }
  hullFoam += simulatedFoam * 0.8;

  let lightDirection = normalize(u.sunDirection.xyz);
  let halfVector = normalize(lightDirection + viewDirection);
  let nDotV = max(dot(normal, viewDirection), 0.0);
  let fresnel = clamp(0.0204 + 0.9796 * pow(1.0 - nDotV, 5.0), 0.02, 0.97);
  let waveHeight = clamp(input.crest * 0.52 + 0.5, 0.0, 1.0);
  let absorptionColor = mix(u.deepColor.rgb, u.shallowColor.rgb, pow(waveHeight, 1.35) * 0.78);
  let backLight = pow(clamp(dot(viewDirection, -lightDirection + normal * 0.58), 0.0, 1.0), 2.8);
  let crestThickness = smoothstepCompat(-0.10, 0.88, input.crest);
  let sssFactor = backLight * crestThickness * (0.48 + 0.55 * clamp(u.waveParameters.x, 0.0, 1.8));
  var waterScatter = absorptionColor + u.subsurfaceColor.rgb * sssFactor * 0.82;
  waterScatter += u.shallowColor.rgb * max(dot(normal, lightDirection), 0.0) * 0.20;

  if (u.waveParameters.w > 0.5) {
    let causticUv = position * 0.16 + normal.xz * 0.35 + drift * 0.015;
    let c1 = textureSampleLevel(foamMap, oceanSampler, causticUv, 0.0).r;
    let c2 = textureSampleLevel(foamMap, oceanSampler, rotate2D(causticUv, 1.1) * 1.45 - drift * 0.02, 0.0).r;
    let causticNetwork = pow(clamp(1.0 - abs(c1 - c2) * 3.2, 0.0, 1.0), 3.0);
    let sunElevationFade = clamp(lightDirection.y * 2.2, 0.0, 1.0);
    waterScatter += u.subsurfaceColor.rgb * causticNetwork * 0.24 * sunElevationFade * midDetail;
    let cloudShadowField = skyFbm(position * 0.0022 + u.windAndTime.xy * u.windAndTime.z * 0.014);
    let cloudShade = mix(1.0, 0.68,
      smoothstepCompat(1.0 - u.atmosphere.x, 1.15 - u.atmosphere.x, cloudShadowField) * 0.75);
    waterScatter *= cloudShade;
  }
  waterScatter *= hullOcclusion;

  let reflectionDirection = reflect(-viewDirection, normal);
  let skyReflection = textureSampleLevel(
    skyCube, oceanSampler, vec3<f32>(-reflectionDirection.x, max(reflectionDirection.y, 0.002), reflectionDirection.z), 0.0
  ).rgb;
  var combinedReflection = skyReflection;
  if (u.controls.x > 0.01 && viewDistance < 160.0) {
    let screenUv = input.clipPosition.xy / max(input.clipPosition.w, 0.0001) * 0.5 + 0.5;
    let reflectionDistort = normal.xz * (0.044 / (1.0 + viewDistance * 0.024));
    let reflectionUv = clamp(screenUv + reflectionDistort, vec2<f32>(0.002), vec2<f32>(0.998));
    let planarSample = textureSampleLevel(planarReflectionMap, oceanSampler, reflectionUv, 0.0);
    let reflectionBlend = clamp(
      u.controls.x * (1.0 - smoothstepCompat(35.0, 160.0, viewDistance)), 0.0, 1.0
    ) * planarSample.a;
    combinedReflection = mix(skyReflection, planarSample.rgb / max(planarSample.a, 0.001), reflectionBlend);
  }
  var color = mix(waterScatter, combinedReflection, fresnel);

  let nDotH = max(dot(normal, halfVector), 0.0);
  let specularBroad = pow(nDotH, 64.0) * 0.30;
  let specularMid = pow(nDotH, 310.0) * 1.25;
  let specularGlint = pow(nDotH, 1300.0) * 5.8 * (0.35 + 0.65 * midDetail);
  color += u.sunColor.rgb * (specularBroad + specularMid + specularGlint);

  let foamTextureA = textureSampleLevel(foamMap, oceanSampler, position * 0.14 + drift * 0.018, 0.0).r;
  let foamTextureB = textureSampleLevel(foamMap, oceanSampler, rotate2D(position, 0.65) * 0.38 - drift * 0.024, 0.0).r;
  let organicFoam = foamTextureA * 0.62 + foamTextureB * 0.38;
  let whitecapThreshold = mix(0.46, 0.24, u.windAndTime.w);
  let crestSignal = smoothstepCompat(whitecapThreshold, 0.86, input.jacobian * 0.95 + input.crest * 0.32);
  let whitecapMask = smoothstepCompat(0.38, 0.75, crestSignal + (organicFoam - 0.48) * 0.68) * midDetail;
  let wakeFoamMask = smoothstepCompat(0.14, 0.64, hullFoam * (0.48 + organicFoam * 0.90));
  let totalFoam = clamp(whitecapMask * (0.55 + 0.55 * u.windAndTime.w) + wakeFoamMask, 0.0, 0.97);
  color += u.subsurfaceColor.rgb * clamp(simulatedFoam, 0.0, 1.0) * (1.0 - totalFoam)
    * 0.30 * (0.4 + 0.6 * max(dot(normal, lightDirection), 0.0));
  var litFoamColor = mix(u.horizonColor.rgb * 0.85, vec3<f32>(0.99, 0.995, 1.0),
    0.60 + 0.40 * max(dot(normal, lightDirection), 0.0));
  litFoamColor = mix(litFoamColor, vec3<f32>(0.20, 0.27, 0.38)
    * (0.6 + 0.4 * max(dot(normal, lightDirection), 0.0)), u.controls.w);
  color = mix(color, litFoamColor, totalFoam);

  let fogFactor = 1.0 - exp(-fogDensity * fogDensity * viewDistance * viewDistance);
  color = mix(color, u.fogColor.rgb, clamp(fogFactor, 0.0, 1.0));
  return vec4<f32>(color, 1.0);
}
