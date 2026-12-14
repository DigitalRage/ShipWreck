struct GodRayUniforms {
  projection: mat4x4<f32>,
  modelView: mat4x4<f32>,
  normalMatrix: mat4x4<f32>,
  sunColor: vec4<f32>,
  effect: vec4<f32>,
}

@group(0) @binding(0) var<uniform> u: GodRayUniforms;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) normalView: vec3<f32>,
  @location(2) viewDirection: vec3<f32>,
}

fn smoothstepCompat(edge0: f32, edge1: f32, value: f32) -> f32 {
  let t = clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

@vertex
fn vsMain(
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
) -> VertexOutput {
  let viewPosition = u.modelView * vec4<f32>(position, 1.0);
  var output: VertexOutput;
  output.position = u.projection * viewPosition;
  output.uv = uv;
  output.normalView = normalize((u.normalMatrix * vec4<f32>(normal, 0.0)).xyz);
  output.viewDirection = normalize(-viewPosition.xyz);
  return output;
}

@fragment
fn fsMain(input: VertexOutput) -> @location(0) vec4<f32> {
  let edgeSoft = pow(abs(dot(input.normalView, input.viewDirection)), 1.6);
  let verticalFade = smoothstepCompat(0.0, 0.25, input.uv.y)
    * smoothstepCompat(1.0, 0.35, input.uv.y);
  let shimmer = 0.72 + 0.28 * sin(input.uv.x * 18.8495 + u.effect.x * 0.65);
  let alpha = edgeSoft * verticalFade * shimmer * u.effect.y;
  return vec4<f32>(u.sunColor.rgb, clamp(alpha, 0.0, 0.35));
}
