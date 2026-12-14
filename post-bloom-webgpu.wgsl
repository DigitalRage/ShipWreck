struct PostUniforms {
  resolutionAndInverse: vec4<f32>,
  effects: vec4<f32>,
  sunScreen: vec4<f32>,
}

@group(0) @binding(0) var<uniform> u: PostUniforms;
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var diffuseSampler: sampler;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}

fn smoothstepCompat(edge0: f32, edge1: f32, value: f32) -> f32 {
  let t = clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}

fn sampleColor(uv: vec2<f32>) -> vec3<f32> {
  return textureSampleLevel(tDiffuse, diffuseSampler, clamp(uv, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).rgb;
}

@vertex
fn vsMain(@location(0) position: vec3<f32>, @location(1) uv: vec2<f32>) -> VertexOutput {
  var output: VertexOutput;
  output.position = vec4<f32>(position.xy, 0.0, 1.0);
  output.uv = uv;
  return output;
}

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4<f32> {
  let texel = u.resolutionAndInverse.zw;
  let center = input.uv * 2.0 - 1.0;
  let radiusSquared = dot(center, center);
  let caOffset = center * radiusSquared * 0.0042 * u.effects.z;
  var base = vec3<f32>(
    sampleColor(input.uv - caOffset).r,
    textureSampleLevel(tDiffuse, diffuseSampler, input.uv, 0.0).g,
    sampleColor(input.uv + caOffset).b
  );

  var bloom = vec3<f32>(0.0);
  let luminanceWeights = vec3<f32>(0.2126, 0.7152, 0.0722);
  let probeStep = texel * 6.4;
  var probe = dot(base, luminanceWeights);
  probe = max(probe, dot(sampleColor(input.uv + vec2<f32>(probeStep.x, 0.0)), luminanceWeights));
  probe = max(probe, dot(sampleColor(input.uv - vec2<f32>(probeStep.x, 0.0)), luminanceWeights));
  probe = max(probe, dot(sampleColor(input.uv + vec2<f32>(0.0, probeStep.y)), luminanceWeights));
  probe = max(probe, dot(sampleColor(input.uv - vec2<f32>(0.0, probeStep.y)), luminanceWeights));
  probe = max(probe, dot(sampleColor(input.uv + probeStep * 0.7), luminanceWeights));
  probe = max(probe, dot(sampleColor(input.uv - probeStep * 0.7), luminanceWeights));
  probe = max(probe, dot(sampleColor(input.uv + vec2<f32>(probeStep.x, -probeStep.y) * 0.7), luminanceWeights));
  probe = max(probe, dot(sampleColor(input.uv + vec2<f32>(-probeStep.x, probeStep.y) * 0.7), luminanceWeights));

  if (probe > 0.6) {
    var totalWeight = 0.0;
    for (var x: i32 = -2; x <= 2; x += 1) {
      for (var y: i32 = -2; y <= 2; y += 1) {
        let offset = vec2<f32>(f32(x), f32(y)) * texel * 3.2;
        let sample = sampleColor(input.uv + offset);
        let luminance = dot(sample, luminanceWeights);
        let bright = smoothstepCompat(0.76, 1.25, luminance);
        let weight = exp(-f32(x * x + y * y) * 0.22);
        bloom += sample * bright * weight;
        totalWeight += weight;
      }
    }
    bloom /= max(totalWeight, 0.001);
  }

  var shafts = vec3<f32>(0.0);
  var streak = 0.0;
  if (u.sunScreen.z > 0.5 && u.effects.z > 0.4) {
    let delta = (u.sunScreen.xy - input.uv) * (0.85 / 16.0);
    var sampleUv = input.uv;
    var decay = 1.0;
    for (var i = 0; i < 16; i += 1) {
      sampleUv += delta;
      let sample = sampleColor(sampleUv);
      let luminance = dot(sample, luminanceWeights);
      shafts += sample * smoothstepCompat(0.85, 1.6, luminance) * decay;
      decay *= 0.94;
    }
    shafts /= 16.0;
    let deltaY = abs(input.uv.y - u.sunScreen.y);
    let deltaX = abs(input.uv.x - u.sunScreen.x);
    streak = exp(-deltaY * 90.0) * exp(-deltaX * 2.2) * 0.12;
  }

  var color = base + bloom * u.effects.x + shafts * 0.65 * u.effects.z;
  color += vec3<f32>(1.0, 0.92, 0.78) * streak * u.effects.z * (1.0 - 0.8 * u.effects.w);
  let luminance = dot(color, luminanceWeights);
  color = mix(vec3<f32>(luminance), color, 1.0 + 0.12 * u.effects.z);
  color += vec3<f32>(-0.004, 0.003, 0.010)
    * (1.0 - smoothstepCompat(0.0, 0.35, luminance)) * u.effects.z;
  color += vec3<f32>(0.010, 0.004, -0.006)
    * smoothstepCompat(0.6, 1.2, luminance) * u.effects.z;

  let vignette = 1.0 - radiusSquared * (0.11 + 0.14 * u.effects.z);
  color *= vignette;
  let grain = hash12(input.uv * u.resolutionAndInverse.xy + fract(u.effects.y * 7.31) * 173.0) - 0.5;
  color += grain * 0.035 * u.effects.z;
  return vec4<f32>(color, 1.0);
}
