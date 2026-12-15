// Custom GLSL shaders:
// - Terrain shader uses ONLY 7 sampler2D units (well below WebGL's minimum 16!)
//   by packing wear/deposit/flow/ao into uErosionMap RGBA and all 6 PBR tiles into 3x2 atlases.
// - Water shader uses Beer-Lambert optical absorption, Fresnel sky reflections & shoreline foam.
// - Sky dome uses procedural Rayleigh/Mie atmospheric gradient.

export const TERRAIN_VERTEX_SHADER = /* glsl */ `
  uniform sampler2D uHeightMap;
  uniform float uHeightScale;
  uniform float uHeightTexSize;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vHeight;

  // Extension-free bilinear height sampling (works even without OES_texture_float_linear)
  float sampleHeightBilinear(vec2 uv) {
    vec2 size = vec2(uHeightTexSize);
    vec2 f = uv * size - 0.5;
    vec2 i = floor(f);
    vec2 t = fract(f);
    vec2 inv = 1.0 / size;
    float h00 = texture2D(uHeightMap, clamp((i + vec2(0.5, 0.5)) * inv, 0.0, 1.0)).r;
    float h10 = texture2D(uHeightMap, clamp((i + vec2(1.5, 0.5)) * inv, 0.0, 1.0)).r;
    float h01 = texture2D(uHeightMap, clamp((i + vec2(0.5, 1.5)) * inv, 0.0, 1.0)).r;
    float h11 = texture2D(uHeightMap, clamp((i + vec2(1.5, 1.5)) * inv, 0.0, 1.0)).r;
    return mix(mix(h00, h10, t.x), mix(h01, h11, t.x), t.y);
  }

  void main() {
    vUv = uv;
    float h = sampleHeightBilinear(uv);
    vHeight = h;

    vec3 pos = position;
    pos.y = h * uHeightScale;

    vec4 world = modelMatrix * vec4(pos, 1.0);
    vWorldPos = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  // Only 7 texture units total!
  uniform sampler2D uHeightMap;      // unit 0 (float red height)
  uniform sampler2D uNormalMap;      // unit 1 (baked post-erosion normal)
  uniform sampler2D uSatelliteMap;   // unit 2 (shadow-free satellite albedo)
  uniform sampler2D uWaterMaskMap;   // unit 3 (water mask)
  uniform sampler2D uErosionMap;     // unit 4 (R=wear, G=deposit, B=flow, A=ao)
  uniform sampler2D uMatAlbedoAtlas; // unit 5 (3x2 atlas: snow, cliff, rock / forest, grass, sand)
  uniform sampler2D uMatNormalAtlas; // unit 6 (3x2 atlas matching albedo)

  uniform float uHeightTexSize;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uExposure;

  uniform float uHeightScale;
  uniform float uWaterLevel;
  uniform float uNormalStrength;
  uniform float uSatelliteTint;
  uniform float uRockSlope;
  uniform float uSnowLevel;
  uniform float uSnowSoftness;
  uniform float uSize;
  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vHeight;

  // Safe wrapped atlas UV with half-texel inset per 256px tile (768x512 atlas)
  vec2 atlasUv(vec2 uv, float slot) {
    float col = mod(slot, 3.0);
    float row = floor(slot / 3.0);
    vec2 tile = fract(uv);
    tile = tile * (254.0 / 256.0) + (1.0 / 256.0);
    return vec2((col + tile.x) / 3.0, (row + tile.y) / 2.0);
  }

  vec3 sampleAtlasAlbedo(vec2 uv, float slot, float s1, float s2) {
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    vec3 c1 = texture2D(uMatAlbedoAtlas, atlasUv(uv * s1, slot)).rgb;
    vec3 c2 = texture2D(uMatAlbedoAtlas, atlasUv((rot * uv) * s2 + vec2(0.37, 0.19), slot)).rgb;
    return mix(c1, c2, 0.42);
  }

  vec3 sampleAtlasNormal(vec2 uv, float slot, float s1, float s2) {
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    vec3 n1 = texture2D(uMatNormalAtlas, atlasUv(uv * s1, slot)).xyz * 2.0 - 1.0;
    vec3 n2 = texture2D(uMatNormalAtlas, atlasUv((rot * uv) * s2 + vec2(0.37, 0.19), slot)).xyz * 2.0 - 1.0;
    return normalize(vec3(n1.xy + n2.xy * 0.7, max(0.2, n1.z)));
  }

  float sampleHeightBilinear(vec2 uv) {
    vec2 size = vec2(uHeightTexSize);
    vec2 f = uv * size - 0.5;
    vec2 i = floor(f);
    vec2 t = fract(f);
    vec2 inv = 1.0 / size;
    float h00 = texture2D(uHeightMap, clamp((i + vec2(0.5, 0.5)) * inv, 0.0, 1.0)).r;
    float h10 = texture2D(uHeightMap, clamp((i + vec2(1.5, 0.5)) * inv, 0.0, 1.0)).r;
    float h01 = texture2D(uHeightMap, clamp((i + vec2(0.5, 1.5)) * inv, 0.0, 1.0)).r;
    float h11 = texture2D(uHeightMap, clamp((i + vec2(1.5, 1.5)) * inv, 0.0, 1.0)).r;
    return mix(mix(h00, h10, t.x), mix(h01, h11, t.x), t.y);
  }

  vec3 acesToneMap(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    float eps = 1.0 / max(128.0, uHeightTexSize);

    float hL = sampleHeightBilinear(vUv + vec2(-eps, 0.0));
    float hR = sampleHeightBilinear(vUv + vec2(eps, 0.0));
    float hD = sampleHeightBilinear(vUv + vec2(0.0, -eps));
    float hU = sampleHeightBilinear(vUv + vec2(0.0, eps));

    float cellWorld = uSize * eps;
    vec3 geomN = normalize(vec3(
      (hL - hR) * uHeightScale / (2.0 * cellWorld),
      1.0,
      (hU - hD) * uHeightScale / (2.0 * cellWorld)
    ));

    vec3 bakedN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
    vec3 macroN = normalize(geomN + vec3(bakedN.x, 0.0, -bakedN.y) * 0.42 * uNormalStrength);

    float slope = 1.0 - clamp(macroN.y, 0.0, 1.0);
    float hRel = vHeight - uWaterLevel;
    float hNorm = clamp(vHeight, 0.0, 1.0);

    // Unpack erosion maps from single RGBA texture
    vec4 er = texture2D(uErosionMap, vUv);
    float wear = er.r;
    float deposit = er.g;
    float flow = er.b;
    float ao = er.a;

    float wMask = texture2D(uWaterMaskMap, vUv).r;
    vec3 satCol = texture2D(uSatelliteMap, vUv).rgb;

    // Atlas slots: 0=snow, 1=cliff, 2=rock, 3=forest, 4=grass, 5=sand
    vec3 snowAlb   = sampleAtlasAlbedo(vUv, 0.0, 11.0, 4.2);
    vec3 cliffAlb  = sampleAtlasAlbedo(vUv, 1.0, 10.0, 3.9);
    vec3 rockAlb   = sampleAtlasAlbedo(vUv, 2.0, 13.0, 4.8);
    vec3 forestAlb = sampleAtlasAlbedo(vUv, 3.0, 16.0, 6.1);
    vec3 grassAlb  = sampleAtlasAlbedo(vUv, 4.0, 12.0, 4.7);
    vec3 sandAlb   = sampleAtlasAlbedo(vUv, 5.0, 14.0, 5.2);

    vec3 snowN   = sampleAtlasNormal(vUv, 0.0, 11.0, 4.2);
    vec3 cliffN  = sampleAtlasNormal(vUv, 1.0, 10.0, 3.9);
    vec3 rockN   = sampleAtlasNormal(vUv, 2.0, 13.0, 4.8);
    vec3 forestN = sampleAtlasNormal(vUv, 3.0, 16.0, 6.1);
    vec3 grassN  = sampleAtlasNormal(vUv, 4.0, 12.0, 4.7);
    vec3 sandN   = sampleAtlasNormal(vUv, 5.0, 14.0, 5.2);

    float rockThreshold = mix(0.08, 0.36, 1.0 - uRockSlope);
    float wCliff = smoothstep(rockThreshold - 0.06, rockThreshold + 0.14, slope + wear * 0.16);
    float wRock = smoothstep(0.32, 0.62, hNorm + wear * 0.18 - deposit * 0.25) * (1.0 - wCliff * 0.55);
    float wSand = clamp((1.0 - smoothstep(-0.02, 0.09, hRel)) + deposit * 0.36 * (1.0 - wCliff), 0.0, 1.0);

    float satGreen = clamp((satCol.g - max(satCol.r, satCol.b) * 0.78) * 3.0, 0.0, 1.0);
    float satWarm = clamp((satCol.r - satCol.b) * 1.9, 0.0, 1.0);

    float wForest = smoothstep(0.04, 0.22, hRel) * (1.0 - smoothstep(0.45, 0.68, hNorm)) * (1.0 - wCliff) * satGreen;
    float wGrass = (1.0 - wCliff * 0.9) * (1.0 - wRock * 0.7) * (1.0 - satWarm * 0.65) * 0.65;

    float snowEdge = uSnowLevel - uSnowSoftness * 0.5 + (1.0 - slope) * 0.08 - wear * 0.07;
    float wSnow = uSnowLevel >= 0.98
      ? 0.0
      : smoothstep(snowEdge - uSnowSoftness, snowEdge + uSnowSoftness, hNorm)
        * (1.0 - smoothstep(0.28, 0.52, slope));

    vec3 pbrAlb = grassAlb * max(0.02, wGrass);
    vec3 pbrDetN = grassN * max(0.02, wGrass);
    float pbrW = max(0.02, wGrass);

    pbrAlb += forestAlb * wForest; pbrDetN += forestN * wForest; pbrW += wForest;
    pbrAlb += sandAlb * wSand;     pbrDetN += sandN * wSand;     pbrW += wSand;
    pbrAlb += rockAlb * wRock;     pbrDetN += rockN * wRock;     pbrW += wRock;
    pbrAlb += cliffAlb * wCliff;   pbrDetN += cliffN * wCliff;   pbrW += wCliff;
    pbrAlb += snowAlb * wSnow;     pbrDetN += snowN * wSnow;     pbrW += wSnow;

    pbrAlb /= pbrW;
    vec3 detN = normalize(pbrDetN / pbrW);

    vec3 pbrLumaRatio = pbrAlb / max(vec3(0.08), vec3(dot(pbrAlb, vec3(0.299, 0.587, 0.114))));
    vec3 tintedSat = clamp(satCol * mix(vec3(1.0), pbrLumaRatio, 0.52), 0.0, 1.0);
    vec3 albedo = mix(pbrAlb, tintedSat, uSatelliteTint);

    albedo = mix(albedo, mix(snowAlb, vec3(0.95, 0.97, 1.0), 0.35), wSnow * 0.72);
    albedo = mix(albedo, albedo * vec3(0.76, 0.74, 0.72) + vec3(0.06, 0.055, 0.05), wear * 0.42 * (1.0 - wSnow));
    albedo = mix(albedo, albedo * vec3(1.06, 0.98, 0.86), deposit * 0.25 * (1.0 - wSnow));

    float wetness = clamp(smoothstep(0.45, 0.92, flow) * 0.55 + (1.0 - smoothstep(-0.01, 0.045, hRel)) * 0.65, 0.0, 1.0);
    albedo *= mix(1.0, 0.64, wetness * (1.0 - wSnow * 0.7));

    float lavaMask = smoothstep(0.45, 0.78, satCol.r - satCol.b) * smoothstep(0.32, 0.65, satCol.r) * (1.0 - smoothstep(0.48, 0.85, satCol.g));
    float lavaPulse = 0.88 + 0.12 * sin(uTime * 1.8 + vWorldPos.x * 1.4 + vWorldPos.z * 1.1);
    vec3 emissive = vec3(1.9, 0.42, 0.06) * lavaMask * lavaPulse * (1.0 - wMask);

    vec3 tangentRef = abs(macroN.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
    vec3 T = normalize(tangentRef - macroN * dot(tangentRef, macroN));
    vec3 B = normalize(cross(macroN, T));
    float detScale = (0.38 + wCliff * 0.35 + wRock * 0.22) * uNormalStrength;
    vec3 N = normalize(macroN + (T * detN.x + B * detN.y) * detScale);

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(V + L);

    float roughness = clamp(0.86 - wSnow * 0.26 - wetness * 0.42 + wCliff * 0.08, 0.2, 0.98);
    float ndl = max(dot(N, L), 0.0);
    float ndh = max(dot(N, H), 0.0);

    float a2 = pow(roughness, 4.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159 * denom * denom + 1e-4);
    float F = 0.04 + (1.0 - 0.04) * pow(clamp(1.0 - dot(H, V), 0.0, 1.0), 5.0);
    float specStrength = (D * F) * 0.16 * (1.0 + wetness * 0.65 + wSnow * 0.45);

    float shOff = 0.025;
    vec2 sunXZ = length(L.xz) > 0.001 ? normalize(L.xz) : vec2(1.0, 0.0);
    float hSun1 = sampleHeightBilinear(clamp(vUv + sunXZ * shOff, 0.0, 1.0));
    float hSun2 = sampleHeightBilinear(clamp(vUv + sunXZ * shOff * 2.2, 0.0, 1.0));
    float sunSlope = L.y / max(0.08, length(L.xz));
    float occ1 = max(0.0, (hSun1 - vHeight) * uHeightScale / (uSize * shOff) - sunSlope);
    float occ2 = max(0.0, (hSun2 - vHeight) * uHeightScale / (uSize * shOff * 2.2) - sunSlope);
    float shadow = 1.0 - clamp((occ1 * 2.2 + occ2 * 1.4), 0.0, 0.72);

    float hemi = macroN.y * 0.5 + 0.5;
    vec3 ambient = mix(uGroundColor, uSkyColor, hemi) * (0.42 + ao * 0.58) * 0.78;
    vec3 direct = uSunColor * ndl * mix(0.28, 1.0, shadow);
    vec3 spec = uSunColor * specStrength * ndl * shadow;
    vec3 sss = vec3(0.18, 0.28, 0.42) * wSnow * (0.4 + 0.6 * hemi) * 0.18;

    vec3 color = albedo * (ambient + direct) + spec + sss * albedo + emissive;

    float dist = length(vWorldPos - cameraPosition);
    float fogAmt = 1.0 - exp(-pow(max(0.0, dist * uFogDensity), 1.55));
    color = mix(color, uFogColor, clamp(fogAmt, 0.0, 0.85));

    color = acesToneMap(color * uExposure);
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(color, 1.0);
  }
`;

export const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaveHeight;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    float w1 = sin(world.x * 1.8 + uTime * 1.15) * 0.5 + 0.5;
    float w2 = cos(world.z * 2.3 - uTime * 0.92 + world.x * 0.8) * 0.5 + 0.5;
    world.y += ((w1 + w2) * 0.5 - 0.5) * 0.008 * uWaveHeight;
    vWorldPos = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const WATER_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uHeightMap;
  uniform float uHeightTexSize;
  uniform float uHeightScale;
  uniform float uWaterLevel;
  uniform float uTime;
  uniform float uWaveHeight;
  uniform float uClarity;
  uniform float uFoamAmount;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uExposure;
  uniform float uSize;
  uniform float uInfinite;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  float sampleHeightBilinear(vec2 uv) {
    vec2 size = vec2(uHeightTexSize);
    vec2 f = uv * size - 0.5;
    vec2 i = floor(f);
    vec2 t = fract(f);
    vec2 inv = 1.0 / size;
    float h00 = texture2D(uHeightMap, clamp((i + vec2(0.5, 0.5)) * inv, 0.0, 1.0)).r;
    float h10 = texture2D(uHeightMap, clamp((i + vec2(1.5, 0.5)) * inv, 0.0, 1.0)).r;
    float h01 = texture2D(uHeightMap, clamp((i + vec2(0.5, 1.5)) * inv, 0.0, 1.0)).r;
    float h11 = texture2D(uHeightMap, clamp((i + vec2(1.5, 1.5)) * inv, 0.0, 1.0)).r;
    return mix(mix(h00, h10, t.x), mix(h01, h11, t.x), t.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = fract(sin(dot(i, vec2(12.9898, 78.233))) * 43758.5453);
    float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(12.9898, 78.233))) * 43758.5453);
    float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(12.9898, 78.233))) * 43758.5453);
    float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(12.9898, 78.233))) * 43758.5453);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float waveHeightFn(vec2 p, float t) {
    float n = 0.0;
    n += vnoise(p * 1.4 + vec2(t * 0.35, t * 0.22)) * 0.5;
    n += vnoise(p * 3.1 - vec2(t * 0.45, -t * 0.28)) * 0.32;
    n += vnoise(p * 6.8 + vec2(-t * 0.62, t * 0.54)) * 0.18;
    return n;
  }

  vec3 acesToneMap(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec2 tUv = (vWorldPos.xz / uSize) + 0.5;
    bool inside = tUv.x >= 0.0 && tUv.x <= 1.0 && tUv.y >= 0.0 && tUv.y <= 1.0;

    float depth = 0.5;
    if (inside) {
      float terrainH = sampleHeightBilinear(vec2(tUv.x, 1.0 - tUv.y));
      depth = uWaterLevel - terrainH;
    } else if (uInfinite < 0.5) {
      discard;
    }

    if (depth <= 0.0005 && inside) discard;

    vec2 wp = vWorldPos.xz * 1.65;
    float eps = 0.08;
    float h0 = waveHeightFn(wp, uTime);
    float hx = waveHeightFn(wp + vec2(eps, 0.0), uTime);
    float hz = waveHeightFn(wp + vec2(0.0, eps), uTime);
    float amp = 0.18 + uWaveHeight * 0.62;
    vec3 N = normalize(vec3((h0 - hx) * amp / eps, 1.0, (h0 - hz) * amp / eps));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(V + L);

    float fresnel = 0.03 + 0.97 * pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 4.2);

    float depthMeters = max(0.0, depth * 12.0 * (1.15 - uClarity * 0.55));
    vec3 shallowCol = vec3(0.07, 0.42, 0.48);
    vec3 deepCol = vec3(0.015, 0.068, 0.145);
    vec3 waterBody = mix(shallowCol, deepCol, 1.0 - exp(-depthMeters * 0.92));

    vec3 R = reflect(-V, N);
    vec3 reflSky = mix(uFogColor * 0.85, uSkyColor * 1.12, clamp(R.y * 1.2 + 0.1, 0.0, 1.0));
    float sunSpec = pow(max(dot(N, H), 0.0), 220.0) * 3.8 + pow(max(dot(N, H), 0.0), 32.0) * 0.16;

    vec3 col = mix(waterBody, reflSky, clamp(fresnel * 0.82, 0.08, 0.9));
    col += uSunColor * sunSpec;

    float foamNoise = vnoise(vWorldPos.xz * 6.5 + vec2(uTime * 0.35, -uTime * 0.2));
    float shoreBand = inside ? (1.0 - smoothstep(0.0, 0.048, depth)) : 0.0;
    float foam = smoothstep(0.32, 0.72, shoreBand * 0.92 + foamNoise * 0.36 - 0.12) * uFoamAmount;
    col = mix(col, vec3(0.86, 0.91, 0.94) * (0.55 + 0.45 * max(L.y, 0.1)), clamp(foam * 0.75, 0.0, 0.88));

    float alpha = inside ? clamp(0.42 + (1.0 - exp(-depth * 32.0)) * 0.52 + foam * 0.35, 0.0, 0.96) : 0.94;
    alpha *= inside ? smoothstep(0.0, 0.008, depth) : 1.0;

    float dist = length(vWorldPos - cameraPosition);
    float fogAmt = 1.0 - exp(-pow(max(0.0, dist * uFogDensity), 1.55));
    col = mix(col, uFogColor, clamp(fogAmt, 0.0, 0.88));

    col = acesToneMap(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, alpha);
  }
`;

export const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SKY_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunColor;
  uniform float uExposure;

  varying vec3 vDir;

  vec3 acesToneMap(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec3 dir = normalize(vDir);
    float up = clamp(dir.y, 0.0, 1.0);
    float down = clamp(-dir.y, 0.0, 1.0);

    vec3 col = mix(uHorizonColor, uZenithColor, pow(up, 0.52));
    col = mix(col, uGroundColor, pow(down, 0.45));

    float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
    col += uSunColor * pow(sunAmt, 12.0) * 0.24;
    col += uSunColor * pow(sunAmt, 240.0) * 1.4;

    col = acesToneMap(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }
`;
