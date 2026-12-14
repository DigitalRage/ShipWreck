(function () {
  const shaderCode = `
    struct Params {
      count: u32,
      landCenterX: f32,
      landRadius: f32,
      padding: f32,
    }

    @group(0) @binding(0) var<uniform> params: Params;
    @group(0) @binding(1) var<storage, read> positions: array<vec2<f32>>;
    @group(0) @binding(2) var<storage, read_write> heights: array<f32>;

    fn hashNoise(x: f32, z: f32, seed: f32) -> f32 {
      let value = sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453;
      return fract(value) * 2.0 - 1.0;
    }

    fn terrainNoise(x: f32, z: f32, seed: f32) -> f32 {
      let ix = floor(x);
      let iz = floor(z);
      let tx0 = x - ix;
      let tz0 = z - iz;
      let tx = tx0 * tx0 * (3.0 - 2.0 * tx0);
      let tz = tz0 * tz0 * (3.0 - 2.0 * tz0);
      let north = mix(hashNoise(ix, iz, seed), hashNoise(ix + 1.0, iz, seed), tx);
      let south = mix(hashNoise(ix, iz + 1.0, seed), hashNoise(ix + 1.0, iz + 1.0, seed), tx);
      return mix(north, south, tz);
    }

    @compute @workgroup_size(64)
    fn computeHeight(@builtin(global_invocation_id) id: vec3<u32>) {
      let index = id.x;
      if (index >= params.count) {
        return;
      }

      let x = positions[index].x;
      let z = positions[index].y;
      let nx = (x - params.landCenterX) / params.landRadius;
      let nz = z / params.landRadius;
      let radius = length(vec2<f32>(nx, nz));
      let angle = atan2(nz, nx);
      let edge = 0.94
        + 0.035 * sin(angle * 3.0 + 0.7)
        + 0.025 * sin(angle * 7.0 - 1.4)
        + terrainNoise(nx * 4.2 + 8.0, nz * 4.2 - 3.0, 5.0) * 0.025;
      let inland = 1.0 - radius / edge;
      if (inland <= 0.0) {
        heights[index] = -20.0;
        return;
      }

      let ridgeNorth = max(0.0, 1.0 - length(vec2<f32>((x - params.landCenterX - 18.0) / 138.0, (z + 104.0) / 112.0)));
      let ridgeEast = max(0.0, 1.0 - length(vec2<f32>((x - params.landCenterX - 98.0) / 94.0, (z - 76.0) / 82.0)));
      let broadNoise = terrainNoise(x / 68.0, z / 68.0, 11.0);
      let detailNoise = terrainNoise(x / 24.0, z / 24.0, 19.0);
      let ridgeNoise = 1.0 - abs(terrainNoise(x / 43.0, z / 43.0, 29.0));
      heights[index] = max(
        0.8,
        1.8
          + 14.0 * pow(inland, 0.5)
          + 32.0 * pow(ridgeNorth, 1.55)
          + 21.0 * pow(ridgeEast, 1.7)
          + broadNoise * 3.4
          + detailNoise * 1.25
          + ridgeNoise * 1.6
      );
    }
  `;

  let devicePromise = null;
  let pipelinePromise = null;

  async function getPipeline() {
    if (typeof navigator === 'undefined' || !navigator.gpu) return null;
    if (!devicePromise) {
      devicePromise = (async () => {
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        return adapter ? adapter.requestDevice() : null;
      })();
    }
    const device = await devicePromise;
    if (!device) return null;
    if (!pipelinePromise) {
      const module = device.createShaderModule({ code: shaderCode });
      pipelinePromise = device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint: 'computeHeight' },
      });
    }
    return { device, pipeline: await pipelinePromise };
  }

  async function computeLandHeights(coordinates, landCenterX, landRadius) {
    if (!(coordinates instanceof Float32Array) || coordinates.length % 2 !== 0) {
      throw new TypeError('Terrain coordinates must be an interleaved Float32Array of x/z pairs.');
    }
    if (!coordinates.length) return new Float32Array(0);

    let buffers = [];
    try {
      const gpu = await getPipeline();
      if (!gpu) return null;
      const { device, pipeline } = gpu;
      const count = coordinates.length / 2;
      const input = device.createBuffer({
        size: coordinates.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      const output = device.createBuffer({
        size: count * Float32Array.BYTES_PER_ELEMENT,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      const readback = device.createBuffer({
        size: count * Float32Array.BYTES_PER_ELEMENT,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      const params = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      buffers = [input, output, readback, params];
      device.queue.writeBuffer(input, 0, coordinates);
      const parameterBytes = new ArrayBuffer(16);
      const parameterView = new DataView(parameterBytes);
      parameterView.setUint32(0, count, true);
      parameterView.setFloat32(4, landCenterX, true);
      parameterView.setFloat32(8, landRadius, true);
      device.queue.writeBuffer(params, 0, parameterBytes);
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: params } },
          { binding: 1, resource: { buffer: input } },
          { binding: 2, resource: { buffer: output } },
        ],
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
      pass.end();
      encoder.copyBufferToBuffer(output, 0, readback, 0, count * Float32Array.BYTES_PER_ELEMENT);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const heights = new Float32Array(readback.getMappedRange().slice(0));
      readback.unmap();
      return heights;
    } catch (error) {
      console.warn('WebGPU terrain compute failed; using CPU terrain generation.', error);
      devicePromise = null;
      pipelinePromise = null;
      return null;
    } finally {
      buffers.forEach((buffer) => buffer.destroy());
    }
  }

  window.TerrainWebGPU = { computeLandHeights };
})();
