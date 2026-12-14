struct SkyUniforms {
  viewProjection: mat4x4<f32>,
  model: mat4x4<f32>,
  cameraPosition: vec4<f32>,
  sunDirection: vec4<f32>,
  windAndTime: vec4<f32>,
  zenithColor: vec4<f32>,
  horizonColor: vec4<f32>,
  sunColor: vec4<f32>,
  mieColor: vec4<f32>,
  cloudLitColor: vec4<f32>,
  cloudShadowColor: vec4<f32>,
  atmosphere: vec4<f32>,
  night: vec4<f32>,
}

@group(0) @binding(0) var<uniform> u: SkyUniforms;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) worldDirection: vec3<f32>,
}

fn smoothstepCompat(edge0: f32, edge1: f32, value: f32) -> f32 {
  let t = clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn skyHash1(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(41.3, 289.1))) * 17391.5453);
}

fn skyHash(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453123);
}

fn skyNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  let a = skyHash(i);
  let b = skyHash(i + vec2<f32>(1.0, 0.0));
  let c = skyHash(i + vec2<f32>(0.0, 1.0));
  let d = skyHash(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

fn skyFbm(initialPosition: vec2<f32>) -> f32 {
  var p = initialPosition;
  var value = 0.0;
  var amplitude = 0.5;
  for (var octave = 0; octave < 5; octave += 1) {
    value += amplitude * skyNoise(p);
    p = vec2<f32>(
      (0.80 * p.x - 0.60 * p.y) * 2.03 + 1.7,
      (0.60 * p.x + 0.80 * p.y) * 2.03 + 9.2
    );
    amplitude *= 0.5;
  }
  return value;
}

fn computePhysicalSky(
  direction: vec3<f32>,
  sunDirection: vec3<f32>,
  windDirection: vec2<f32>,
  zenithColor: vec3<f32>,
  horizonColor: vec3<f32>,
  sunColor: vec3<f32>,
  mieColor: vec3<f32>,
  cloudLitColor: vec3<f32>,
  cloudShadowColor: vec3<f32>,
  cloudCover: f32,
  turbidity: f32,
  sunRaysIntensity: f32,
  lightning: f32,
  time: f32,
  night: f32,
  drawSolarDisc: bool,
) -> vec3<f32> {
  let d = normalize(direction);
  let s = normalize(sunDirection);
  let h = clamp(d.y, 0.0, 1.0);
  let sunElevation = clamp(s.y, -0.15, 1.0);
  let lowSunFactor = 1.0 - smoothstepCompat(0.0, 0.42, sunElevation);

  var sky = mix(horizonColor, zenithColor, pow(h, 0.52));
  let sunCos = max(dot(d, s), 0.0);
  let mieBroad = pow(sunCos, 5.0) * (0.24 + 0.36 * lowSunFactor) * turbidity;
  let mieTight = pow(sunCos, 38.0) * (0.35 + 0.48 * lowSunFactor);
  let aureoleTint = mix(sunColor, mieColor, lowSunFactor * 0.75);
  sky += aureoleTint * (mieBroad + mieTight) * (1.0 - h * 0.32) * (1.0 - 0.7 * night);

  var cloudOcclusion = 0.0;
  if (d.y > 0.01) {
    let perspective = 1.0 / (d.y + 0.13);
    let baseUv = d.xz * perspective * 1.12;

    let cirrusUv = baseUv * vec2<f32>(0.65, 1.45) + windDirection * time * 0.008;
    let cirrus = skyFbm(cirrusUv + vec2<f32>(skyFbm(cirrusUv * 1.4) * 0.6));
    let cirrusMask = smoothstepCompat(0.56, 0.88, cirrus) * smoothstepCompat(0.02, 0.25, d.y);
    let cirrusTint = mix(cloudLitColor, mieColor, lowSunFactor * 0.55);
    sky = mix(sky, cirrusTint, cirrusMask * 0.30);

    let windDrift = windDirection * time * 0.014;
    let warp = vec2<f32>(
      skyFbm(baseUv * 0.85 + windDrift),
      skyFbm(baseUv * 0.85 - windDrift + vec2<f32>(4.2, 1.8))
    );
    let cloudUv = baseUv + warp * 0.42 + windDrift;
    let densityBase = skyFbm(cloudUv);
    let densityDetail = skyFbm(cloudUv * 2.4 - windDrift * 1.4);
    let rawCloud = densityBase * 0.74 + densityDetail * 0.26;
    let threshold = 1.0 - cloudCover;
    let cloudAlpha = smoothstepCompat(threshold, threshold + 0.32, rawCloud);

    let sunStep = normalize(s.xz + vec2<f32>(0.0001)) * 0.095;
    let towardSunDensity = skyFbm(cloudUv + sunStep) * 0.74 + densityDetail * 0.26;
    let thickness = clamp((towardSunDensity - rawCloud) * 3.8 + 0.52, 0.0, 1.0);
    let edgeThin = 1.0 - smoothstepCompat(threshold, threshold + 0.22, rawCloud);
    let silverLining = pow(sunCos, 8.0) * edgeThin * 0.9;

    let warmLit = mix(cloudLitColor, mieColor, lowSunFactor * 0.72);
    let shadedBase = mix(cloudShadowColor, horizonColor * 0.75, 0.35);
    var finalCloudColor = mix(warmLit, shadedBase, thickness * 0.84);
    finalCloudColor += aureoleTint * silverLining;

    if (lightning > 0.01) {
      let boltCell = skyNoise(baseUv * 1.8 + vec2<f32>(floor(time * 7.0)));
      finalCloudColor += vec3<f32>(0.68, 0.82, 1.0) * lightning
        * (0.4 + 1.4 * smoothstepCompat(0.45, 0.9, boltCell));
    }

    let horizonFade = smoothstepCompat(0.01, 0.19, d.y);
    cloudOcclusion = cloudAlpha * horizonFade;
    sky = mix(sky, finalCloudColor, cloudOcclusion * 0.88);
  }

  if (sunRaysIntensity > 0.01 && sunCos > 0.15) {
    let upReference = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(s.y) < 0.99);
    let sunRight = normalize(cross(upReference, s));
    let sunUp = cross(s, sunRight);
    let rayPlane = vec2<f32>(dot(d, sunRight), dot(d, sunUp));
    let rayAngle = atan2(rayPlane.y, rayPlane.x);
    let streak1 = skyNoise(vec2<f32>(rayAngle * 9.0 + time * 0.04, sunCos * 3.0));
    let streak2 = skyNoise(vec2<f32>(rayAngle * 21.0 - time * 0.03, sunCos * 5.0));
    let rayPattern = smoothstepCompat(0.35, 0.92, streak1 * 0.65 + streak2 * 0.35);
    let rayCone = pow(sunCos, 4.2) * (1.0 - smoothstepCompat(0.96, 1.0, sunCos));
    let rayVisibility = rayPattern * rayCone * (1.0 - cloudOcclusion * 0.45) * max(sunElevation + 0.15, 0.0);
    sky += aureoleTint * rayVisibility * sunRaysIntensity * 0.68;
  }

  if (drawSolarDisc) {
    let disc = smoothstepCompat(0.99915, 0.99985, sunCos);
    let corona = pow(sunCos, 240.0) * 1.1;
    let moonSurface = mix(1.0, 0.74 + 0.26 * skyFbm(d.xz * 700.0 + vec2<f32>(d.y * 300.0)), night);
    let moonBright = mix(4.2, 1.7, night);
    sky += sunColor * (disc * moonSurface * moonBright + corona * mix(1.0, 0.3, night))
      * (1.0 - cloudOcclusion * 0.72);
  }

  if (lightning > 0.01) {
    sky += vec3<f32>(0.45, 0.58, 0.85) * lightning * 0.55;
  }

  if (night > 0.01 && d.y > 0.0) {
    let starGrid = vec2<f32>(atan2(d.z, d.x), asin(clamp(d.y, 0.0, 1.0))) * 100.0;
    let starCell = floor(starGrid);
    let starLocal = fract(starGrid);
    let starRandom = skyHash1(starCell);
    var starLayer = 0.0;
    if (starRandom > 0.86) {
      let starPosition = vec2<f32>(
        skyHash1(starCell + vec2<f32>(3.7)),
        skyHash1(starCell + vec2<f32>(9.1))
      ) * 0.7 + 0.15;
      let starDistance = length(starLocal - starPosition);
      let starSize = 0.10 + 0.07 * skyHash1(starCell + vec2<f32>(5.3));
      let core = smoothstepCompat(starSize, 0.0, starDistance);
      let brightness = pow((starRandom - 0.86) / 0.14, 2.0) * 0.9 + 0.25;
      let twinkle = 0.78 + 0.22 * sin(time * (2.0 + skyHash1(starCell + vec2<f32>(1.9)) * 4.0) + starRandom * 60.0);
      starLayer = core * brightness * twinkle;
    }
    let starTint = mix(vec3<f32>(0.72, 0.84, 1.0), vec3<f32>(1.0, 0.90, 0.74), skyHash1(starCell + vec2<f32>(6.6)));
    let starVisibility = smoothstepCompat(0.02, 0.22, d.y) * (1.0 - cloudOcclusion)
      * (1.0 - smoothstepCompat(0.92, 0.998, sunCos));
    sky += starTint * starLayer * 1.5 * starVisibility * night;

    let milkyWayNormal = normalize(vec3<f32>(0.42, 0.62, 0.66));
    let milkyWayBand = exp(-pow(dot(d, milkyWayNormal) * 4.2, 2.0));
    let milkyWayDust = skyFbm(vec2<f32>(atan2(d.z, d.x) * 6.0, d.y * 9.0) + 3.0);
    sky += vec3<f32>(0.30, 0.36, 0.58) * milkyWayBand * (0.25 + 0.75 * milkyWayDust)
      * 0.16 * night * starVisibility;
  }

  let horizonHaze = pow(1.0 - h, 6.5);
  sky = mix(sky, horizonColor, horizonHaze * 0.72);
  return sky;
}

@vertex
fn vsMain(@location(0) localPosition: vec3<f32>) -> VertexOutput {
  let worldPosition = u.model * vec4<f32>(localPosition, 1.0);
  var output: VertexOutput;
  output.position = u.viewProjection * worldPosition;
  output.worldDirection = worldPosition.xyz - u.cameraPosition.xyz;
  return output;
}

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4<f32> {
  let skyColor = computePhysicalSky(
    input.worldDirection,
    u.sunDirection.xyz,
    u.windAndTime.xy,
    u.zenithColor.rgb,
    u.horizonColor.rgb,
    u.sunColor.rgb,
    u.mieColor.rgb,
    u.cloudLitColor.rgb,
    u.cloudShadowColor.rgb,
    u.atmosphere.x,
    u.atmosphere.y,
    u.atmosphere.z,
    u.atmosphere.w,
    u.windAndTime.z,
    u.night.x,
    true
  );
  return vec4<f32>(skyColor, 1.0);
}
