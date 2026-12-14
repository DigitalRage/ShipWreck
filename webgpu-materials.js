function extractFunction(source, name) {
  const declaration = new RegExp(`\\bfn\\s+${name}\\s*\\(`);
  const match = declaration.exec(source);
  if (!match) throw new Error(`WGSL function "${name}" was not found.`);

  const bodyStart = source.indexOf('{', match.index);
  if (bodyStart < 0) throw new Error(`WGSL function "${name}" has no body.`);

  let depth = 0;
  for (let index = bodyStart; index < source.length; index++) {
    if (source[index] === '{') depth++;
    if (source[index] === '}' && --depth === 0) {
      return source.slice(match.index, index + 1);
    }
  }

  throw new Error(`WGSL function "${name}" has an unterminated body.`);
}

function getFunctionNames(source) {
  return Array.from(source.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g), (match) => match[1]);
}

function getNodeUniform(TSL, uniformRef) {
  if (!uniformRef.webgpuNode) {
    const node = TSL.uniform(uniformRef.value);
    Object.defineProperty(uniformRef, 'webgpuNode', { value: node });
    Object.defineProperty(uniformRef, 'value', {
      get: () => node.value,
      set: (value) => { node.value = value; },
    });
  }
  return uniformRef.webgpuNode;
}

export function createSkyNodeMaterial({ THREE, WebGPU, TSL, source, uniforms }) {
  const helperNames = getFunctionNames(source)
    .filter((name) => name !== 'computePhysicalSky' && name !== 'vsMain' && name !== 'fsMain');
  const helpers = helperNames.map((name) => TSL.wgslFn(extractFunction(source, name)));
  const computePhysicalSky = TSL.wgslFn(
    extractFunction(source, 'computePhysicalSky'),
    helpers,
  );
  const uniform = (name) => getNodeUniform(TSL, uniforms[name]);

  const material = new WebGPU.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
  });
  material.colorNode = computePhysicalSky(
    TSL.positionWorld.sub(TSL.cameraPosition),
    uniform('uSunDir'),
    uniform('uWindDir'),
    uniform('uZenithColor'),
    uniform('uHorizonColor'),
    uniform('uSunColor'),
    uniform('uMieColor'),
    uniform('uCloudLitColor'),
    uniform('uCloudShadowColor'),
    uniform('uCloudCover'),
    uniform('uTurbidity'),
    uniform('uSunRaysIntensity'),
    uniform('uLightningFlash'),
    uniform('uTime'),
    uniform('uNight'),
    TSL.bool(true),
  );
  return material;
}

export function createFastSkyNodeMaterial({ THREE, WebGPU, TSL, uniforms, cloudTexture }) {
  const uniform = (name) => getNodeUniform(TSL, uniforms[name]);
  const direction = TSL.positionWorld.sub(TSL.cameraPosition).normalize();
  const sunDirection = uniform('uSunDir').normalize();
  const sunCosine = TSL.max(TSL.dot(direction, sunDirection), TSL.float(0.0));
  const height = TSL.clamp(direction.y, 0.0, 1.0);
  const night = uniform('uNight');
  const lowSun = TSL.float(1.0).sub(
    TSL.smoothstep(TSL.float(0.0), TSL.float(0.42), sunDirection.y),
  );
  const horizon = uniform('uHorizonColor');
  const zenith = uniform('uZenithColor');
  const sunColor = uniform('uSunColor');
  const mieColor = uniform('uMieColor');
  const aureole = TSL.mix(sunColor, mieColor, lowSun.mul(0.75));
  let sky = TSL.mix(
    horizon,
    zenith,
    TSL.pow(height, TSL.float(0.52)),
  );
  const mie = TSL.pow(sunCosine, TSL.float(5.0))
    .mul(TSL.float(0.24).add(lowSun.mul(0.36)))
    .mul(uniform('uTurbidity'))
    .add(
      TSL.pow(sunCosine, TSL.float(38.0))
        .mul(TSL.float(0.35).add(lowSun.mul(0.48))),
    );
  sky = sky.add(aureole.mul(mie).mul(TSL.float(1.0).sub(height.mul(0.32))));

  const perspective = TSL.float(1.0).div(direction.y.add(0.13));
  const baseUv = direction.xz.mul(perspective).mul(1.12);
  const windDrift = uniform('uWindDir').mul(uniform('uTime'));
  const cirrusNoise = TSL.texture(
    cloudTexture,
    baseUv.mul(TSL.vec2(0.65, 1.45)).add(windDrift.mul(0.008)),
  ).r;
  const cloudBase = TSL.texture(
    cloudTexture,
    baseUv.mul(0.85).add(windDrift.mul(0.014)),
  ).r;
  const cloudDetail = TSL.texture(
    cloudTexture,
    baseUv.mul(2.4).sub(windDrift.mul(0.02)).add(TSL.vec2(4.2, 1.8)),
  ).r;
  const rawCloud = cloudBase.mul(0.72).add(cloudDetail.mul(0.28));
  const threshold = TSL.float(0.74).sub(uniform('uCloudCover').mul(0.9));
  const cloudAlpha = TSL.smoothstep(
    threshold,
    threshold.add(0.26),
    rawCloud,
  ).mul(TSL.smoothstep(TSL.float(0.01), TSL.float(0.19), direction.y));
  const cloudShadow = TSL.smoothstep(
    TSL.float(0.25),
    TSL.float(0.68),
    TSL.float(1.0).sub(cloudDetail),
  );
  const cloudLit = TSL.mix(
    uniform('uCloudLitColor'),
    mieColor,
    lowSun.mul(0.5),
  );
  const cloudColor = TSL.mix(
    cloudLit,
    uniform('uCloudShadowColor'),
    cloudShadow.mul(0.82),
  ).add(
    aureole.mul(TSL.pow(sunCosine, TSL.float(9.0)).mul(0.12)),
  );
  sky = TSL.mix(sky, cloudColor, cloudAlpha.mul(0.88));

  const cirrusMask = TSL.smoothstep(TSL.float(0.48), TSL.float(0.82), cirrusNoise)
    .mul(TSL.smoothstep(TSL.float(0.02), TSL.float(0.25), direction.y))
    .mul(0.22);
  sky = TSL.mix(sky, cloudLit, cirrusMask);
  const sunDisc = TSL.smoothstep(TSL.float(0.99915), TSL.float(0.99985), sunCosine);
  const corona = TSL.pow(sunCosine, TSL.float(240.0)).mul(1.1);
  sky = sky.add(
    sunColor.mul(
      sunDisc.add(corona)
        .mul(TSL.float(1.0).sub(cloudAlpha.mul(0.72))),
    ),
  );
  sky = TSL.mix(
    sky,
    horizon,
    TSL.pow(TSL.float(1.0).sub(height), TSL.float(6.5)).mul(0.72),
  );
  sky = TSL.mix(
    sky,
    zenith.mul(0.025).add(horizon.mul(0.06)),
    night.mul(0.96),
  );
  sky = sky.add(
    TSL.vec3(0.45, 0.58, 0.85)
      .mul(uniform('uLightningFlash').mul(0.55)),
  );

  const material = new WebGPU.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
  });
  material.colorNode = sky;
  return material;
}

export function createGodRayNodeMaterial({ THREE, WebGPU, TSL, uniforms }) {
  const uniform = (name) => getNodeUniform(TSL, uniforms[name]);
  const uv = TSL.uv();
  const verticalFade = TSL.smoothstep(TSL.float(0.0), TSL.float(0.25), uv.y)
    .mul(TSL.smoothstep(TSL.float(1.0), TSL.float(0.35), uv.y));
  const shimmer = TSL.sin(uv.x.mul(18.8495).add(uniform('uTime').mul(0.65)))
    .mul(0.28)
    .add(0.72);
  const material = new WebGPU.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  material.colorNode = uniform('uSunColor');
  material.opacityNode = uniform('uIntensity').mul(verticalFade).mul(shimmer);
  return material;
}

export function createOceanNodeMaterial({ WebGPU, TSL, source, uniforms }) {
  const smoothstep = TSL.wgslFn(extractFunction(source, 'smoothstepCompat'));
  const waveOffset = TSL.wgslFn(extractFunction(source, 'oceanWaveOffset'), [smoothstep]);
  const displacement = TSL.wgslFn(
    extractFunction(source, 'computeOceanDisplacement'),
    [smoothstep, waveOffset],
  );
  const uniform = (name) => getNodeUniform(TSL, uniforms[name]);
  const shipPosition = uniform('uShipPos');
  const displacementXZ = TSL.positionLocal.xz.add(shipPosition.xy);
  const waveOffsetNode = displacement(
    displacementXZ,
    uniform('uWindDir'),
    uniform('uTime'),
    uniform('uWindSpeedNorm'),
    uniform('uSwellScale'),
    shipPosition.xy,
    uniform('uChopWaveCount'),
  );
  const material = new WebGPU.MeshPhysicalNodeMaterial({
    roughness: 0.16,
    metalness: 0.04,
    clearcoat: 0.82,
    clearcoatRoughness: 0.08,
  });
  material.positionNode = TSL.positionLocal.add(waveOffsetNode);

  const worldPosition = TSL.positionWorld;
  const worldXZ = worldPosition.xz;
  const time = uniform('uTime');
  const wind = uniform('uWindDir');
  const drift = wind.mul(time);
  const normalA = TSL.texture(
    uniforms.uNormalMapA.value,
    worldXZ.mul(0.036).add(drift.mul(0.026)),
  ).rgb.mul(2.0).sub(1.0);
  const normalB = TSL.texture(
    uniforms.uNormalMapB.value,
    worldXZ.mul(0.088).add(drift.mul(0.034)),
  ).rgb.mul(2.0).sub(1.0);
  const microNormal = TSL.vec3(
    normalA.x.mul(0.42).add(normalB.x.mul(0.36)),
    TSL.float(1.0),
    normalA.y.mul(0.42).add(normalB.y.mul(0.36)),
  ).normalize();
  const viewDirection = TSL.cameraPosition.sub(worldPosition).normalize();
  const sunDirection = uniform('uSunDir').normalize();
  const halfDirection = sunDirection.add(viewDirection).normalize();
  const nDotV = TSL.max(TSL.dot(microNormal, viewDirection), TSL.float(0.0));
  const fresnel = TSL.float(0.02).add(
    TSL.pow(TSL.float(1.0).sub(nDotV), TSL.float(5.0)).mul(0.98),
  );
  const wavePattern = TSL.sin(
    worldPosition.x.mul(0.042)
      .add(worldPosition.z.mul(0.026))
      .add(time.mul(0.6)),
  ).mul(0.5).add(0.5);
  const depthColor = TSL.mix(
    uniform('uDeepColor'),
    uniform('uShallowColor'),
    TSL.smoothstep(TSL.float(0.12), TSL.float(0.92), wavePattern),
  );
  const lightFacing = TSL.max(TSL.dot(microNormal, sunDirection), TSL.float(0.0));
  const backLight = TSL.pow(
    TSL.clamp(TSL.dot(viewDirection, sunDirection.negate().add(microNormal.mul(0.58))), 0.0, 1.0),
    TSL.float(2.8),
  );
  const subsurface = uniform('uSubsurfaceColor')
    .mul(backLight.mul(TSL.smoothstep(TSL.float(0.08), TSL.float(0.94), wavePattern)).mul(0.42))
    .add(uniform('uShallowColor').mul(lightFacing.mul(0.14)));
  const waterColor = depthColor.add(subsurface);

  const foamA = TSL.texture(
    uniforms.uFoamMap.value,
    worldXZ.mul(0.14).add(drift.mul(0.018)),
  ).r;
  const foamB = TSL.texture(
    uniforms.uFoamMap.value,
    worldXZ.mul(0.38).add(drift.mul(-0.024)),
  ).r;
  const organicFoam = foamA.mul(0.62).add(foamB.mul(0.38));
  const whitecaps = TSL.smoothstep(
    TSL.float(0.61),
    TSL.float(0.83),
    organicFoam.add(wavePattern.mul(0.2)),
  ).mul(TSL.clamp(uniform('uWindSpeedNorm').mul(1.4), 0.0, 1.0));

  const sunGlint = TSL.pow(
    TSL.max(TSL.dot(microNormal, halfDirection), TSL.float(0.0)),
    TSL.float(180.0),
  ).mul(3.2);
  const broadGlint = TSL.pow(
    TSL.max(TSL.dot(microNormal, halfDirection), TSL.float(0.0)),
    TSL.float(34.0),
  ).mul(0.24);
  const specular = uniform('uSunColor').mul(sunGlint.add(broadGlint));
  const foamColor = TSL.mix(
    uniform('uHorizonColor').mul(0.82),
    TSL.vec3(0.98, 0.99, 1.0),
    lightFacing.mul(0.4).add(0.55),
  );
  const scatteredColor = waterColor.add(
    uniform('uSubsurfaceColor').mul(fresnel.mul(0.12)),
  );

  material.colorNode = TSL.mix(
    scatteredColor.add(specular),
    foamColor,
    whitecaps.mul(0.78),
  );
  return material;
}

export function createPostNodeMaterial({ WebGPU, TSL, texture }) {
  const material = new WebGPU.MeshBasicNodeMaterial({
    depthTest: false,
    depthWrite: false,
  });
  material.colorNode = TSL.texture(texture, TSL.uv());
  material.toneMapped = false;
  return material;
}
