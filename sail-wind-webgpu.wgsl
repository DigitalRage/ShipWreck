struct SailWindUniforms {
  inverseModel: mat4x4<f32>,
  windAndParameters: vec4<f32>,
  worldWindDirection: vec4<f32>,
  mode: vec4<f32>,
}

fn applySailWind(
  position: vec3<f32>,
  uv: vec2<f32>,
  u: SailWindUniforms,
) -> vec3<f32> {
  let time = u.windAndParameters.x;
  let windFactor = clamp(u.windAndParameters.y / 22.0, 0.0, 2.0);
  let sailTrim = u.windAndParameters.z;
  let luffing = u.windAndParameters.w;
  let worldWind3 = vec3<f32>(u.worldWindDirection.x, 0.0, u.worldWindDirection.y);
  let localWind = normalize((u.inverseModel * vec4<f32>(worldWind3, 0.0)).xyz + vec3<f32>(0.0001));
  var transformed = position;

  if (u.mode.x > 0.5) {
    let distanceFromMast = clamp(transformed.x, 0.0, 2.5);
    let wave = sin(distanceFromMast * 5.5 - time * (6.0 + windFactor * 8.0))
      * 0.16 * distanceFromMast * windFactor;
    transformed.z += wave;
  } else {
    let pinMask = sin(clamp(uv.x, 0.0, 1.0) * 3.14159265)
      * sin(clamp(1.0 - uv.y, 0.0, 1.0) * 2.55);
    let belly = pinMask * windFactor * (0.35 + 0.65 * sailTrim) * 0.72;
    let luffFlutter = sin(uv.y * 14.0 + uv.x * 9.0 - time * (9.0 + windFactor * 10.0))
      * pinMask * (0.04 + luffing * 0.24) * windFactor;
    transformed += localWind * (belly + luffFlutter);
  }
  return transformed;
}
