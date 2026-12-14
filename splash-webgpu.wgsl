struct SplashUniforms {
  projection: mat4x4<f32>,
  modelView: mat4x4<f32>,
  viewportAndInverseResolution: vec4<f32>,
  color: vec4<f32>,
}

@group(0) @binding(0) var<uniform> u: SplashUniforms;
@group(0) @binding(1) var uTex: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) alpha: f32,
}

@vertex
fn vsMain(
  @builtin(vertex_index) vertexIndex: u32,
  @location(0) center: vec3<f32>,
  @location(1) size: f32,
  @location(2) alpha: f32,
) -> VertexOutput {
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(1.0, 1.0)
  );
  let corner = corners[vertexIndex];
  let viewPosition = u.modelView * vec4<f32>(center, 1.0);
  let pointSize = clamp(size * (340.0 / max(-viewPosition.z, 0.5)), 2.0, 95.0);
  var clipPosition = u.projection * viewPosition;
  clipPosition = vec4<f32>(
    clipPosition.xy + corner * pointSize * u.viewportAndInverseResolution.zw * clipPosition.w,
    clipPosition.zw
  );

  var output: VertexOutput;
  output.position = clipPosition;
  output.uv = corner * 0.5 + 0.5;
  output.alpha = alpha;
  return output;
}

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4<f32> {
  let texel = textureSample(uTex, uSampler, input.uv);
  let alpha = texel.a * input.alpha;
  if (alpha < 0.01) {
    discard;
  }
  return vec4<f32>(u.color.rgb, alpha);
}
