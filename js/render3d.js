// İKİ İTEMLİ OYUN — Studio-Grade 3D Maritime Renderer v7.0
// Real Kenney CC0 .glb 3D models, PBR RoomEnvironment IBL, Fresnel + Caustics Ocean Shader,
// Per-Map Sky Dome, 3-Tier Live Graphics Quality (Performans / Dengeli / Ultra),
// Waving 3D Ship Flags & Lanterns, Dynamic Explosion PointLight, Signature Item VFX
// (Grapple Rope, 3D Whirlpool, Electric Arcs, Crystal Mirror Dome), Floating Wreckage & Speed FOV!

import * as THREE from '../vendor/three.module.min.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { WORLD_W, WORLD_H, CHAR_MAP, ALL_ITEMS, POWERUP_MAP, BOAT_SKIN_MAP, SEA_MAPS, FLIGHT, WHIRL } from './data.js?v=15.0';
import { hasLineOfSight } from './sim.js?v=15.0';

import { localStore } from './storage.js?v=15.0';

// 🎥 Gerçek 3D (TPS) kamera mesafe modları
// 💰 Sandık Baskını takım renkleri (lobideki Takım A ALTIN / Takım B TURKUAZ ile aynı)
const RAID_TEAM_HEX = { A: '#ffb703', B: '#06d6a0' };
function roleHexFor(p, mode) {
  if (mode === 'raid') return RAID_TEAM_HEX[p.team] || '#ffd166';
  return p.role === 'hunter' ? '#ffb703' : (p.role === 'ffa' ? '#ff6b6b' : '#06d6a0');
}

const TPS_DIST_MODES = {
  yakin: { dist: 0.84, fov: -2, lift: -4 },
  normal: { dist: 1.0, fov: 0, lift: 0 },
  genis: { dist: 1.34, fov: 6, lift: 20 }
};

function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

// ============================================================
// 🧍 KENNEY MINI CHARACTERS (CC0) — kemikli + animasyonlu GLB çar gövdeleri
// model: vendor/models/characters/<model>.glb · suitCells: kostüm rengine boyanan palet hücreleri [sütun, satır]
// Listede olmayan çarlar eski prosedürel gövdeyle çizilir.
// ============================================================
const CHAR_GLB = {
  kaptan: { model: 'character-male-g', suitCells: [[4, 3], [5, 3]] },
  kopekbaligi: { model: 'character-male-f', suitCells: [[9, 2]] },
  hayalet: { model: 'character-male-d', suitCells: [[7, 3]] }, // göz de aynı hücrede → hayalet gözleri parlar
  fenerci: { model: 'character-worker', suitCells: [[1, 1]], defaultSuit: '#eab308' }, // sarı yağmurluk
  ahtapot: { model: 'character-female-b', suitCells: [[1, 3], [5, 1]] },
  dalgabinici: { model: 'character-female-c', suitCells: [[1, 1]] }
};
const CHAR_GLB_HEIGHT = 36; // dünya birimi (eski prosedürel çar ≈ 33 + şapka)
const FLY_HEIGHT = 52; // 🚀 Büyük Hazine uçuşunda gövdenin sudan yüksekliği

// SkeletonUtils.clone eşdeğeri: SkinnedMesh'leri kopyanın kendi kemiklerine bağlar
function cloneSkinned(source) {
  const srcLookup = new Map();
  const cloneLookup = new Map();
  const clone = source.clone();
  const walk = (a, b) => {
    srcLookup.set(b, a);
    cloneLookup.set(a, b);
    for (let i = 0; i < a.children.length; i++) walk(a.children[i], b.children[i]);
  };
  walk(source, clone);
  clone.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    const src = srcLookup.get(node);
    node.skeleton = src.skeleton.clone();
    node.bindMatrix.copy(src.bindMatrix);
    node.skeleton.bones = src.skeleton.bones.map(b => cloneLookup.get(b));
    node.bind(node.skeleton, node.bindMatrix);
  });
  return clone;
}

// ============================================================
// 🌊 NEXT-GEN GERSTNER + DUAL-NORMAL-MAP + TRUE SKY REFLECTION OCEAN SHADER
// ============================================================
const OCEAN_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uWaveScale;
  varying vec3 vWorldPos;
  varying vec3 vWaveNormal;
  varying float vElev;
  varying float vFoamCrest;

  // True 3D Gerstner Wave (sharp organic crests, broad troughs, horizontal orbital surge!)
  void addGerstner(vec2 p, float t, vec2 dir, float amp, float freq, float speed, float steep, inout vec3 disp, inout vec3 tang, inout vec3 bitang) {
    float ph = dot(dir, p) * freq + t * speed;
    float s = sin(ph);
    float c = cos(ph);
    float a = amp * uWaveScale;
    float q = steep / max(0.001, freq * a * 4.0);
    q = min(q, 0.42);
    disp.x += dir.x * (q * a * c);
    disp.y += a * s;
    disp.z += dir.y * (q * a * c);

    float wa = freq * a;
    tang   += vec3(-q * dir.x * dir.x * wa * s, dir.x * wa * c, -q * dir.x * dir.y * wa * s);
    bitang += vec3(-q * dir.x * dir.y * wa * s, dir.y * wa * c, -q * dir.y * dir.y * wa * s);
  }

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 disp = vec3(0.0);
    vec3 tang = vec3(1.0, 0.0, 0.0);
    vec3 bitang = vec3(0.0, 0.0, 1.0);

    addGerstner(wp.xz, uTime, normalize(vec2( 0.86,  0.51)), 2.55, 0.0155, 1.55, 0.58, disp, tang, bitang);
    addGerstner(wp.xz, uTime, normalize(vec2(-0.42,  0.91)), 1.95, 0.0215, 1.32, 0.52, disp, tang, bitang);
    addGerstner(wp.xz, uTime, normalize(vec2( 0.72, -0.69)), 1.15, 0.0320, 1.92, 0.45, disp, tang, bitang);
    addGerstner(wp.xz, uTime, normalize(vec2(-0.92, -0.39)), 0.68, 0.0470, 2.35, 0.36, disp, tang, bitang);

    wp.xyz += disp;
    vec3 n = normalize(cross(bitang, tang));
    if (n.y < 0.0) n = -n;

    vElev = disp.y;
    vFoamCrest = smoothstep(2.1, 4.9, disp.y) + clamp(1.0 - n.y, 0.0, 1.0) * 1.45;
    vWaveNormal = n;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OCEAN_FRAG = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNormalMap;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyColor;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec2 uWorldCenter;
  uniform float uCaustics;
  uniform float uWaterDetail;
  uniform float uAurora;
  uniform float uBeachY;

  varying vec3 vWorldPos;
  varying vec3 vWaveNormal;
  varying float vElev;
  varying float vFoamCrest;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  // Decode tangent-space water normal map sample to XZ slope
  vec2 sampleSlope(vec2 uv) {
    vec3 m = texture2D(uNormalMap, uv).xyz * 2.0 - 1.0;
    return m.xy;
  }

  // True procedural sky + sun + cloud + Aurora reflection along R!
  vec3 evalSkyReflection(vec3 R, vec3 L) {
    float ry = clamp(R.y, 0.0, 1.0);
    vec3 sky = mix(uSkyHorizon, uSkyTop, pow(ry, 0.52));
    // Soft sun halo reflection on water
    float sunR = max(0.0, dot(R, L));
    sky += uSunColor * (pow(sunR, 12.0) * 0.34 + pow(sunR, 90.0) * 0.65);
    // Subtle drifting cloud reflection on Medium/Ultra
    if (uWaterDetail > 0.35 && ry > 0.02) {
      vec2 cuv = R.xz / (ry + 0.32) * 1.45 + vec2(uTime * 0.014, uTime * 0.008);
      float cl = smoothstep(0.48, 0.84, noise(cuv) * 0.65 + noise(cuv * 2.2) * 0.35);
      sky = mix(sky, mix(uSkyHorizon, vec3(1.0), 0.42), cl * 0.28);
    }
    // 🌌 Shimmering Aurora Borealis reflection on Buzul Boğazı!
    if (uAurora > 0.5) {
      float band = sin(R.x * 5.2 + uTime * 0.65 + sin(R.z * 3.4 - uTime * 0.35) * 1.6);
      float aMask = smoothstep(-0.15, 0.85, band) * smoothstep(0.02, 0.38, ry) * (1.0 - smoothstep(0.55, 0.95, ry));
      vec3 aCol = mix(vec3(0.18, 0.92, 0.64), vec3(0.72, 0.42, 0.98), 0.5 + 0.5 * sin(R.x * 3.1 - uTime * 0.4));
      sky += aCol * aMask * 0.52;
    }
    return sky;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float distCam = length(cameraPosition - vWorldPos);
    // Fade micro-ripples cleanly with distance so horizon stays silky with zero aliasing!
    float nearFade = 1.0 - smoothstep(420.0, 1750.0, distCam);

    // 3-Layer Hardware-Filtered Scrolling Normal Map (Crisp liquid micro-ripples up close!)
    vec2 slope = sampleSlope(p * 0.0048 + vec2( uTime * 0.028,  uTime * 0.019)) * 0.68;
    slope     += sampleSlope(p * 0.0115 + vec2(-uTime * 0.036,  uTime * 0.027)) * (0.48 * nearFade);
    if (uWaterDetail > 0.7) {
      slope   += sampleSlope(p * 0.0260 + vec2( uTime * 0.044, -uTime * 0.041)) * (0.28 * nearFade);
    }

    vec3 N = normalize(vWaveNormal + vec3(slope.x, 0.0, slope.y) * (0.58 + uWaterDetail * 0.22));
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Rich marine depth gradient + sunlit beach lagoon transition!
    vec2 rel = (p - uWorldCenter) / vec2(980.0, 700.0);
    float dEdge = clamp(length(rel), 0.0, 1.0);
    float beachShallow = uBeachY > 1.0 ? (1.0 - smoothstep(uBeachY - 40.0, uBeachY + 260.0, p.y)) : 0.0;
    float depthFactor = clamp(dEdge - beachShallow * 0.72, 0.0, 1.0);
    vec3 waterCol = mix(uShallowColor, uDeepColor, smoothstep(0.0, 1.0, depthFactor));

    // Turquoise-emerald lagoon glow near shallow sand!
    if (beachShallow > 0.01) {
      waterCol = mix(waterCol, vec3(0.14, 0.78, 0.84), beachShallow * 0.42);
    }

    // Dual-layer animated underwater Caustics shimmer (crisp sunlit seafloor refraction!)
    if (uCaustics > 0.01) {
      vec2 refrP = p + N.xz * 26.0;
      float c1 = noise(refrP * 0.046 + vec2(uTime * 0.36, uTime * 0.22));
      float c2 = noise(refrP * 0.068 - vec2(uTime * 0.30, -uTime * 0.34));
      float caust = pow(smoothstep(0.54, 0.94, 1.0 - abs(c1 - c2) * 2.2), 1.6);
      float shallowMask = clamp((1.0 - smoothstep(0.12, 0.96, depthFactor)) + beachShallow * 0.6, 0.0, 1.0);
      waterCol += mix(uShallowColor, vec3(0.65, 0.96, 1.0), 0.45) * caust * shallowMask * uCaustics * 0.48 * nearFade;
    }

    // 💎 Sea-of-Thieves Subsurface Scattering: sunlit emerald-cyan glow piercing through wave crests!
    float crest = smoothstep(-0.6, 4.4, vElev);
    float backLight = pow(max(0.0, dot(V, normalize(-L + N * 0.65))), 3.2);
    float sss = (backLight * 0.55 + crest * 0.34) * (0.55 + 0.45 * max(0.0, dot(N, L)));
    vec3 sssTint = mix(uShallowColor, vec3(0.08, 0.86, 0.78), 0.52);
    waterCol += sssTint * sss * (0.48 + uWaterDetail * 0.24);

    // Subtle diffuse shading across sculpted swells
    float ndl = max(0.0, dot(N, L));
    waterCol *= (0.70 + ndl * 0.44);

    // 🪞 Physically-inspired Schlick Fresnel + True Sky/Sun/Aurora Mirror Reflection!
    float ndv = max(0.0, dot(N, V));
    float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.2);
    vec3 R = reflect(-V, N);
    R.y = max(0.02, R.y);
    vec3 skyRefl = evalSkyReflection(R, L);
    waterCol = mix(waterCol, skyRefl, clamp(fresnel * (0.72 + uWaterDetail * 0.16), 0.0, 0.86));

    // ✨ Dual-Scale Sun Specular Glints (broad warm sheen + crisp diamond yakamoz!)
    vec3 H = normalize(L + V);
    float ndh = max(0.0, dot(N, H));
    float specBroad = pow(ndh, 32.0) * 0.26;
    float specDiamond = pow(ndh, 290.0) * (1.25 + uWaterDetail * 0.65);
    waterCol += uSunColor * (specBroad + specDiamond);

    // 🫧 Organic Lace Whitecap Foam on steep Gerstner ridges & shallow surf!
    float fN1 = noise(p * 0.044 + N.xz * 2.4 + vec2(uTime * 0.32, -uTime * 0.22));
    float fN2 = noise(p * 0.115 - vec2(uTime * 0.24, uTime * 0.29));
    float lace = smoothstep(0.46, 0.82, fN1 * 0.62 + fN2 * 0.38);
    float ridgeFoam = smoothstep(0.55, 1.55, vFoamCrest) * lace;
    float surfFoam = beachShallow > 0.45 ? smoothstep(0.58, 0.92, beachShallow) * lace * (0.55 + 0.45 * sin(p.y * 0.08 - uTime * 2.8)) : 0.0;
    float totalFoam = clamp(ridgeFoam * 0.56 + surfFoam * 0.72, 0.0, 0.82);
    waterCol = mix(waterCol, vec3(0.94, 0.985, 1.0), totalFoam);

    // Smooth atmospheric horizon fog
    float fogAmt = 1.0 - exp(-pow(distCam * uFogDensity, 2.0));
    waterCol = mix(waterCol, uFogColor, clamp(fogAmt, 0.0, 0.88));

    gl_FragColor = vec4(waterCol, 1.0);
  }
`;

// ============================================================
// ☀️ PER-MAP GRADIENT 3D SKY DOME SHADER (Horizon Glow, Sun/Moon & Soft Clouds!)
// ============================================================
const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunCol;
  uniform float uTime;
  uniform float uAurora;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y * 1.45, 0.0, 1.0);
    vec3 col = mix(uSkyHorizon, uSkyTop, pow(h, 0.55));
    // Soft sun / moon halo in sky
    float sunAmt = max(0.0, dot(d, normalize(uSunDir)));
    col += uSunCol * (pow(sunAmt, 14.0) * 0.35 + pow(sunAmt, 180.0) * 0.95);
    // Gentle horizon cloud wisps
    if (d.y > 0.02) {
      vec2 uv = d.xz / (d.y + 0.25) * 1.6 + vec2(uTime * 0.015, uTime * 0.008);
      float cl = smoothstep(0.48, 0.82, noise(uv) * 0.65 + noise(uv * 2.3) * 0.35);
      col = mix(col, mix(uSkyHorizon, vec3(1.0), 0.38), cl * smoothstep(0.02, 0.28, d.y) * 0.32);
    }
    // 🌌 Organic Waving Aurora Borealis Curtains directly in Sky Dome (ZERO hard polygon edges!)
    if (uAurora > 0.5 && d.y > 0.03) {
      vec2 auv = d.xz / (d.y + 0.42);
      float wave1 = sin(auv.x * 2.6 + uTime * 0.45 + sin(auv.y * 1.8 - uTime * 0.28) * 1.9);
      float wave2 = sin(auv.x * 4.8 - uTime * 0.32 + cos(auv.y * 2.4 + uTime * 0.22) * 1.4);
      float curtain = smoothstep(0.25, 0.95, (wave1 * 0.6 + wave2 * 0.4) * 0.5 + 0.5);
      float verticalRay = 0.55 + 0.45 * noise(vec2(auv.x * 7.5 + uTime * 0.22, d.y * 3.0));
      float heightMask = smoothstep(0.05, 0.24, d.y) * (1.0 - smoothstep(0.45, 0.88, d.y));
      vec3 aCol = mix(vec3(0.12, 0.94, 0.62), vec3(0.68, 0.38, 0.98), smoothstep(0.16, 0.52, d.y));
      aCol = mix(aCol, vec3(0.18, 0.86, 0.98), 0.35 * (0.5 + 0.5 * sin(auv.x * 2.2 - uTime * 0.35)));
      col += aCol * curtain * verticalRay * heightMask * 0.68;
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

// ============================================================
// 🎨 SOFT PROCEDURAL TEXTURES (Zero Hard Plastic Edges!)
// ============================================================
function createOceanNormalTexture() {
  // Seamless tileable 256x256 liquid wave normal map (periodic multi-octave harmonics -> zero seams!)
  const S = 256;
  const h = new Float32Array(S * S);
  const TAU = Math.PI * 2;
  const waves = [
    [ 1,  2, 0.34, 0.4], [-2,  1, 0.30, 1.7], [ 3, -2, 0.22, 2.9], [-3, -3, 0.18, 0.9],
    [ 5,  3, 0.14, 4.1], [-4,  6, 0.12, 2.2], [ 7, -5, 0.09, 5.0], [-8,  3, 0.075, 1.1],
    [11,  7, 0.055, 3.3], [-9, -11, 0.045, 0.6], [15, -8, 0.035, 2.7], [-13, 14, 0.03, 4.8]
  ];
  for (let y = 0; y < S; y++) {
    const ny = (y / S) * TAU;
    for (let x = 0; x < S; x++) {
      const nx = (x / S) * TAU;
      let val = 0;
      for (let k = 0; k < waves.length; k++) {
        const w = waves[k];
        val += Math.sin(nx * w[0] + ny * w[1] + w[3]) * w[2];
      }
      h[y * S + x] = val;
    }
  }
  const data = new Uint8Array(S * S * 4);
  const strength = 2.15;
  for (let y = 0; y < S; y++) {
    const ym = (y - 1 + S) % S;
    const yp = (y + 1) % S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S;
      const xp = (x + 1) % S;
      const dx = (h[y * S + xp] - h[y * S + xm]) * strength;
      const dy = (h[yp * S + x] - h[ym * S + x]) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * S + x) * 4;
      data[idx]     = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((inv) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// 🌀 Girdap sarmalı: şeffaf zeminde içe kıvrılan köpük kolları (ortası boş — göz ayrı çizilir)
function createWhirlTexture(arms = 5, inner = 0.2) {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const h = s / 2;
  ctx.lineCap = 'round';
  for (let a = 0; a < arms; a++) {
    const base = (a / arms) * Math.PI * 2;
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      for (let i = 0; i <= 80; i++) {
        const t = i / 80; // 0 = dış, 1 = iç
        const r = h * (0.98 - t * (0.98 - inner));
        const ang = base + t * 2.6 + pass * 0.12;
        const x = h + Math.cos(ang) * r;
        const y = h + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = pass === 0 ? 'rgba(204, 251, 241, 0.55)' : 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = pass === 0 ? 13 : 5;
      ctx.stroke();
    }
  }
  // Kenarlara doğru sön (dış halka yumuşak), göze doğru koyulaş
  ctx.globalCompositeOperation = 'destination-in';
  const g = ctx.createRadialGradient(h, h, h * inner, h, h, h);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.85)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// 🌀 Girdap çukuru: ortası koyu, dışa doğru şeffaflaşan kase gölgesi
function createWhirlBowlTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(1, 14, 18, 0.95)');
  g.addColorStop(0.22, 'rgba(2, 30, 34, 0.8)');
  g.addColorStop(0.55, 'rgba(4, 52, 56, 0.38)');
  g.addColorStop(1, 'rgba(4, 52, 56, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// 🌀 Girdabın gözü: ortası dipsiz karanlık, kenara doğru koyu turkuaz (düz siyah disk gibi durmasın)
function createWhirlEyeTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(0, 4, 6, 1)');
  g.addColorStop(0.45, 'rgba(2, 18, 22, 0.97)');
  g.addColorStop(0.8, 'rgba(6, 60, 62, 0.85)');
  g.addColorStop(1, 'rgba(20, 110, 105, 0.55)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  // İçe kıvrılan ince köpük çizgileri (dönüşle birlikte okunur)
  ctx.strokeStyle = 'rgba(153, 246, 228, 0.25)';
  ctx.lineWidth = 3;
  for (let a = 0; a < 4; a++) {
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const r = 124 * (1 - t * 0.85);
      const ang = (a / 4) * Math.PI * 2 + t * 3.2;
      const x = 128 + Math.cos(ang) * r;
      const y = 128 + Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createSoftMistTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  // Soft layered billowing cloud puffs with completely feathered alpha edges
  const puffs = [
    [128, 128, 118, 0.34],
    [92, 110, 82, 0.28],
    [164, 118, 86, 0.28],
    [124, 160, 80, 0.25],
    [138, 92, 74, 0.26]
  ];
  for (const [x, y, r, a] of puffs) {
    const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
    g.addColorStop(0, `rgba(226, 244, 255, ${a})`);
    g.addColorStop(0.55, `rgba(200, 232, 250, ${a * 0.45})`);
    g.addColorStop(1, 'rgba(200, 232, 250, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createSoftLagoonTexture(hexCol = '#2dd4bf', foamHex = '#e0f7ff') {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const col = new THREE.Color(hexCol);
  const fcol = new THREE.Color(foamHex);
  const r1 = Math.round(col.r * 255), g1 = Math.round(col.g * 255), b1 = Math.round(col.b * 255);
  const r2 = Math.round(fcol.r * 255), g2 = Math.round(fcol.g * 255), b2 = Math.round(fcol.b * 255);

  const grad = ctx.createRadialGradient(128, 128, 42, 128, 128, 126);
  grad.addColorStop(0.0, `rgba(${r2}, ${g2}, ${b2}, 0.55)`);
  grad.addColorStop(0.45, `rgba(${r2}, ${g2}, ${b2}, 0.36)`);
  grad.addColorStop(0.62, `rgba(${r1}, ${g1}, ${b1}, 0.34)`);
  grad.addColorStop(0.84, `rgba(${r1}, ${g1}, ${b1}, 0.12)`);
  grad.addColorStop(1.0, `rgba(${r1}, ${g1}, ${b1}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Soft radial additive glow texture (lightweight zero-FPS-cost "Bloom" for shots, beacons & chests!)
function createGlowTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s; c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.28, 'rgba(255, 255, 255, 0.55)');
  g.addColorStop(0.65, 'rgba(255, 255, 255, 0.14)');
  g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Soft underwater contact blob shadow so boats, barrels & chests sit solidly in the ocean
function createContactShadowTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s; c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0.0, 'rgba(1, 10, 22, 0.56)');
  g.addColorStop(0.55, 'rgba(1, 10, 22, 0.24)');
  g.addColorStop(1.0, 'rgba(1, 10, 22, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Animated organic shoreline foam ring texture (breaks gently around every island rock!)
function createShoreFoamTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s; c.height = s;
  const ctx = c.getContext('2d');
  ctx.translate(128, 128);
  for (let pass = 0; pass < 2; pass++) {
    ctx.beginPath();
    const baseR = pass === 0 ? 86 : 98;
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const wobble = Math.sin(a * 7 + pass * 2.1) * 5 + Math.cos(a * 11 - pass) * 3;
      const r = baseR + wobble;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = pass === 0 ? 'rgba(232, 250, 255, 0.72)' : 'rgba(186, 236, 255, 0.32)';
    ctx.lineWidth = pass === 0 ? 7.5 : 13;
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Sleek feathered directional wake streak texture for crisp V-wakes & bow spray
function createWakeStreakTexture() {
  const w = 128, h = 64;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(w * 0.55, h * 0.5, 4, w * 0.5, h * 0.5, w * 0.48);
  g.addColorStop(0.0, 'rgba(240, 252, 255, 0.85)');
  g.addColorStop(0.42, 'rgba(205, 242, 255, 0.44)');
  g.addColorStop(1.0, 'rgba(180, 235, 255, 0.0)');
  ctx.save();
  ctx.scale(1.0, 0.46);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 1.08, w * 0.46, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

// Sleek glowing tactical dashed-arrow aim sight texture
function createAimSightTexture() {
  const w = 256, h = 32;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  grad.addColorStop(0.15, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.82, 'rgba(255, 255, 255, 0.88)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  // Crisp tapered dashes
  for (let x = 18; x < w - 34; x += 26) {
    ctx.beginPath();
    ctx.roundRect(x, 12.5, 15, 7, 3.5);
    ctx.fill();
  }
  // Sleek arrowhead at tip
  ctx.beginPath();
  ctx.moveTo(w - 28, 6);
  ctx.lineTo(w - 6, 16);
  ctx.lineTo(w - 28, 26);
  ctx.lineTo(w - 21, 16);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createCurrentFlowTexture() {
  const w = 256, h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  // Soft translucent aqua flow streaks + sleek directional water chevrons (NO zebra crossing!)
  for (let i = 0; i < 6; i++) {
    const y = 16 + i * 19;
    const g = ctx.createLinearGradient(0, y, w, y);
    g.addColorStop(0, 'rgba(125, 245, 255, 0)');
    g.addColorStop(0.45, 'rgba(165, 248, 255, 0.42)');
    g.addColorStop(0.75, 'rgba(224, 252, 255, 0.55)');
    g.addColorStop(1, 'rgba(125, 245, 255, 0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = i % 2 === 0 ? 3.5 : 2.2;
    ctx.beginPath();
    ctx.moveTo(10, y);
    ctx.quadraticCurveTo(w * 0.5, y + (i % 2 === 0 ? 6 : -6), w - 10, y);
    ctx.stroke();
  }
  // Subtle sleek glowing chevron in center
  ctx.strokeStyle = 'rgba(224, 252, 255, 0.58)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(108, 36);
  ctx.lineTo(148, 64);
  ctx.lineTo(108, 92);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Procedural weathered sea-cliff stone albedo + bump texture (replaces flat 1-pixel clay!)
function createStoneTextures() {
  const s = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = s; colCanvas.height = s;
  const cctx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = s; bumpCanvas.height = s;
  const bctx = bumpCanvas.getContext('2d');

  // Base warm neutral stone canvas (tinted via vertexColors per map/height!)
  cctx.fillStyle = '#dcd7cc';
  cctx.fillRect(0, 0, s, s);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, s, s);

  // Horizontal weathered geological strata bands
  for (let y = 0; y < s; y += 14) {
    const shade = 205 + ((y * 37) % 38);
    cctx.fillStyle = `rgba(${shade}, ${shade - 4}, ${shade - 10}, 0.28)`;
    cctx.fillRect(0, y, s, 6 + (y % 5));
    const bShade = 100 + ((y * 53) % 60);
    bctx.fillStyle = `rgba(${bShade}, ${bShade}, ${bShade}, 0.35)`;
    bctx.fillRect(0, y, s, 5 + (y % 4));
  }

  // Organic mineral speckles, pockmarks & micro-cracks
  let seed = 1337;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let i = 0; i < 480; i++) {
    const x = rand() * s;
    const y = rand() * s;
    const rx = 2 + rand() * 8;
    const ry = 1.5 + rand() * 5;
    const dark = rand() < 0.55;
    cctx.fillStyle = dark ? 'rgba(62, 58, 52, 0.16)' : 'rgba(255, 250, 240, 0.18)';
    cctx.beginPath();
    cctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    cctx.fill();

    bctx.fillStyle = dark ? 'rgba(40, 40, 40, 0.35)' : 'rgba(220, 220, 220, 0.32)';
    bctx.beginPath();
    bctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    bctx.fill();
  }

  // Subtle dark rock crevices / fractures
  cctx.strokeStyle = 'rgba(45, 42, 38, 0.24)';
  bctx.strokeStyle = 'rgba(20, 20, 20, 0.65)';
  cctx.lineWidth = 1.5;
  bctx.lineWidth = 2.0;
  for (let i = 0; i < 22; i++) {
    let cx = rand() * s;
    let cy = rand() * s;
    cctx.beginPath(); bctx.beginPath();
    cctx.moveTo(cx, cy); bctx.moveTo(cx, cy);
    for (let k = 0; k < 4; k++) {
      cx += (rand() - 0.5) * 34;
      cy += (rand() - 0.5) * 20;
      cctx.lineTo(cx, cy); bctx.lineTo(cx, cy);
    }
    cctx.stroke(); bctx.stroke();
  }

  const mapTex = new THREE.CanvasTexture(colCanvas);
  mapTex.wrapS = THREE.RepeatWrapping;
  mapTex.wrapT = THREE.RepeatWrapping;
  mapTex.colorSpace = THREE.SRGBColorSpace;

  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;

  return { mapTex, bumpTex };
}

// Smooth sculpted shark & octopus for non-ship marine creatures
function createSmoothSharkGeometry() {
  const pts = [
    new THREE.Vector2(0.01, -21),
    new THREE.Vector2(3.2, -14),
    new THREE.Vector2(6.8, -5),
    new THREE.Vector2(10.5, 4),
    new THREE.Vector2(10.8, 11),
    new THREE.Vector2(7.6, 18),
    new THREE.Vector2(3.2, 23),
    new THREE.Vector2(0.01, 26)
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.rotateZ(-Math.PI / 2);
  geo.scale(1.0, 0.78, 0.92);
  geo.computeVertexNormals();
  return geo;
}

function createSmoothTentacleGeometry(length = 26, baseR = 3.5) {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-length * 0.38, -2.2, 2.5),
    new THREE.Vector3(-length * 0.74, 2.2, -1.8),
    new THREE.Vector3(-length, -1.0, 1.2)
  ]);
  return new THREE.TubeGeometry(curve, 12, baseR * 0.62, 10, false);
}

// Distinct per-map lighting, sun angle, sky dome, caustics & ocean palettes!
const MAP_PALETTES = {
  firtina_bogazi: {
    sunCol: '#cfe9ff', sunInt: 1.95, hemiSky: '#93c5fd', hemiGround: '#0a3352',
    deep: '#0a2b4a', shallow: '#155e8a', sky: '#528db8', bg: '#09233d', lagoon: '#38bdf8',
    sunDir: [0.35, 0.72, 0.55], fogDens: 0.00036, skyTop: '#0b1e36', skyHorizon: '#234a6b', caustics: 0.25
  },
  korsan_enkazi: {
    sunCol: '#ffd89b', sunInt: 2.45, hemiSky: '#fde68a', hemiGround: '#16425b',
    deep: '#0d314d', shallow: '#1b6d8f', sky: '#d4956a', bg: '#162d42', lagoon: '#5eead4',
    sunDir: [0.68, 0.45, -0.35], fogDens: 0.00028, skyTop: '#1c2b4a', skyHorizon: '#c97b52', caustics: 0.48
  },
  akinti_koyu: {
    sunCol: '#fffbeb', sunInt: 2.4, hemiSky: '#bae6fd', hemiGround: '#0e6178',
    deep: '#07405e', shallow: '#1298b3', sky: '#86dcf5', bg: '#0a3b54', lagoon: '#2dd4bf',
    sunDir: [0.45, 0.85, 0.3], fogDens: 0.00025, skyTop: '#16659e', skyHorizon: '#67d2eb', caustics: 0.82
  },
  mercan_plaji: {
    sunCol: '#fff7d6', sunInt: 2.7, hemiSky: '#e0fbff', hemiGround: '#168a91',
    deep: '#0b5878', shallow: '#19bdd1', sky: '#9beaf7', bg: '#0f5675', lagoon: '#67f5e0',
    sunDir: [0.3, 0.92, 0.25], fogDens: 0.00022, skyTop: '#1e88c9', skyHorizon: '#8be9f5', caustics: 1.0
  },
  volkanik_resif: {
    sunCol: '#ffad66', sunInt: 2.35, hemiSky: '#fdba74', hemiGround: '#541b14',
    deep: '#210e15', shallow: '#6b221e', sky: '#cc5b33', bg: '#1c0d12', lagoon: '#fb923c',
    sunDir: [-0.55, 0.48, 0.45], fogDens: 0.00034, skyTop: '#240c14', skyHorizon: '#9c341d', caustics: 0.15
  },
  hayalet_sis: {
    sunCol: '#a7f3d0', sunInt: 1.85, hemiSky: '#6ee7b7', hemiGround: '#072e2d',
    deep: '#051f22', shallow: '#0e5955', sky: '#358c85', bg: '#061c1f', lagoon: '#2dd4bf',
    sunDir: [-0.4, 0.58, -0.5], fogDens: 0.00042, skyTop: '#05191c', skyHorizon: '#1d5452', caustics: 0.28
  },
  buzul_bogazi: {
    sunCol: '#e0f2fe', sunInt: 2.35, hemiSky: '#bae6fd', hemiGround: '#082f49',
    deep: '#051a33', shallow: '#0f5c8a', sky: '#0ea5e9', bg: '#05152b', lagoon: '#38bdf8',
    sunDir: [0.35, 0.72, -0.4], fogDens: 0.00024, skyTop: '#041024', skyHorizon: '#22d3ee', caustics: 0.78
  },
  girdap_gozu: {
    sunCol: '#d5fbf3', sunInt: 2.2, hemiSky: '#99f6e4', hemiGround: '#06302f',
    deep: '#042a2e', shallow: '#0f766e', sky: '#2f8f8a', bg: '#062226', lagoon: '#2dd4bf',
    sunDir: [0.5, 0.66, 0.35], fogDens: 0.0003, skyTop: '#07242a', skyHorizon: '#3fb6a8', caustics: 0.55
  },
  korsan_limani: {
    sunCol: '#ffd89b', sunInt: 2.55, hemiSky: '#fde68a', hemiGround: '#1e3a5f',
    deep: '#0a263b', shallow: '#155e75', sky: '#fb923c', bg: '#13283d', lagoon: '#22d3ee',
    sunDir: [0.62, 0.52, -0.45], fogDens: 0.00023, skyTop: '#162847', skyHorizon: '#f59e0b', caustics: 0.62
  }
};

export class SeaRenderer3D {
  constructor(webglCanvas, overlayCanvas) {
    this.canvas = webglCanvas;
    this.overlayCanvas = overlayCanvas;
    this.octx = overlayCanvas.getContext('2d');

    this.camX = WORLD_W / 2;
    this.camY = WORLD_H / 2;
    this.camMode = localStore.getItem('derinav_cam3d') === 'sinematik' ? 'sinematik' : 'taktik';
    const savedQ = localStore.getItem('derinav_gfx_quality');
    this.quality = (savedQ === 'low' || savedQ === 'medium' || savedQ === 'ultra')
      ? savedQ
      : (window.innerWidth < 760 ? 'medium' : 'ultra');
    this._curFov = 42;
    this.maxParticles = 200;
    this._curCamH = this.camMode === 'sinematik' ? 305 : 465;
    this._curCamB = this.camMode === 'sinematik' ? 405 : 335;
    this._tpsCamPos = new THREE.Vector3();
    this._tpsLookAt = new THREE.Vector3();
    this._tpsReady = false;
    this._tpsSubBlend = 0;
    this._tpsCfg = null;
    this.viewW = 0;
    this.viewH = 0;
    this.time = 0;
    this.shake = 0;
    this.lightningAlpha = 0;
    this.nextLightning = 6.5;
    this.lastRoundSeen = -1;
    this.currentMapId = null;

    this.smoothPos = new Map();
    this.smoothProj = new Map();
    this.hitFlash = new Map();
    this.prevHpTotal = new Map();
    this.prevSubmerged = new Map();
    this.prevAlive = new Map();
    this.seenPulses = new Set();
    this.seenSinks = new Set();
    this.sinkingRigs = [];

    // Loaded CC0 Kenney .glb templates
    this.models = {};
    this.modelAnims = {};
    this.homeModelsReady = false;
    this.modelsReady = false;
    this._needsMapRebuild = false;

    // Three.js WebGLRenderer with rich PBR tone mapping
    this.renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false; // gölge güncellemesi _tickShadowMap'te (2 karede bir)
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c2f4a');
    this.scene.fog = new THREE.FogExp2('#0c2f4a', 0.00032);

    // Studio PBR Image-Based Lighting (RoomEnvironment) — makes every GLB wood/metal/sail glow naturally!
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this._envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = this._envRT.texture;
      this.scene.environmentIntensity = 0.65;
      pmrem.dispose();
    } catch (_) {}

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 6, 4200);
    this._raycaster = new THREE.Raycaster();
    this._waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._tmpVec = new THREE.Vector3();
    this._tmpNdc = new THREE.Vector2();

    // Warm Maritime Lighting
    this.hemiLight = new THREE.HemisphereLight('#e0f2fe', '#0e4f6e', 1.35);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff8e6', 2.2);
    this.sunLight.position.set(WORLD_W * 0.5 + 380, 760, WORLD_H * 0.5 + 260);
    this.sunLight.castShadow = true;
    const shSize = window.innerWidth < 720 ? 512 : 1024;
    this.sunLight.shadow.mapSize.set(shSize, shSize);
    this.sunLight.shadow.camera.near = 100;
    this.sunLight.shadow.camera.far = 2200;
    const shExtent = 780;
    this.sunLight.shadow.camera.left = -shExtent;
    this.sunLight.shadow.camera.right = shExtent;
    this.sunLight.shadow.camera.top = shExtent;
    this.sunLight.shadow.camera.bottom = -shExtent;
    this.sunLight.shadow.bias = -0.0006;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Groups
    this.mapGroup = new THREE.Group();
    this.ultraDecorGroup = new THREE.Group();
    this.dynamicGroup = new THREE.Group();
    this.fxGroup = new THREE.Group();
    this.scene.add(this.mapGroup);
    this.scene.add(this.ultraDecorGroup);
    this.scene.add(this.dynamicGroup);
    this.scene.add(this.fxGroup);

    // ☀️ Per-Map 3D Sky Dome
    this.skyUniforms = {
      uSkyTop: { value: new THREE.Color('#16659e') },
      uSkyHorizon: { value: new THREE.Color('#67d2eb') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.35).normalize() },
      uSunCol: { value: new THREE.Color('#fff4cc') },
      uTime: { value: 0 },
      uAurora: { value: 0.0 }
    };
    this.skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(2600, 24, 14),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: this.skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false
      })
    );
    this.scene.add(this.skyDome);

    // 💥 Dynamic Explosion PointLight (illuminates surrounding water, rocks & hulls for 0.38s!)
    this.blastLight = new THREE.PointLight('#ff8c38', 0, 340, 1.5);
    this.blastLight.position.set(WORLD_W / 2, 26, WORLD_H / 2);
    this.scene.add(this.blastLight);
    this.blastLightTimer = 0;

    // Soft procedural textures (zero hard plastic rings/blocks!)
    this.mistTex = createSoftMistTexture();
    this.currentTex = createCurrentFlowTexture();
    this.stoneTex = createStoneTextures();
    this.glowTex = createGlowTexture();
    this.shadowTex = createContactShadowTexture();
    this.shoreFoamTex = createShoreFoamTexture();
    this.wakeTex = createWakeStreakTexture();
    this.aimTex = createAimSightTexture();
    this.lagoonTexCache = new Map();
    this._baseSunInt = 2.2;
    this._baseFogDens = 0.00032;
    this._mapCaustics = 0.6;
    this.shorelineRings = [];
    this.horizonBirds = [];
    this.islandFires = [];
    this.debrisPlanks = [];
    this.hookRopes = [];
    this.deepShadow = null;
    this.prevAim = new Map();
    this.shipRecoil = new Map();

    // Next-Gen Gerstner + Dual-Normal-Map + True Sky/Aurora Reflection Ocean Shader!
    this.oceanNormalTex = createOceanNormalTexture();
    this.oceanUniforms = {
      uTime: { value: 0 },
      uWaveScale: { value: 1.0 },
      uNormalMap: { value: this.oceanNormalTex },
      uDeepColor: { value: new THREE.Color('#0c3554') },
      uShallowColor: { value: new THREE.Color('#18759e') },
      uSkyColor: { value: new THREE.Color('#6cb4dc') },
      uSkyTop: { value: new THREE.Color('#1a699c') },
      uSkyHorizon: { value: new THREE.Color('#9dd6f2') },
      uSunColor: { value: new THREE.Color('#fff4cc') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.78, 0.35).normalize() },
      uFogColor: { value: new THREE.Color('#0e324d') },
      uFogDensity: { value: 0.00032 },
      uWorldCenter: { value: new THREE.Vector2(WORLD_W / 2, WORLD_H / 2) },
      uCaustics: { value: 0.6 },
      uWaterDetail: { value: 1.0 },
      uAurora: { value: 0.0 },
      uBeachY: { value: 0.0 }
    };
    this.oceanMat = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERT,
      fragmentShader: OCEAN_FRAG,
      uniforms: this.oceanUniforms
    });

    // 🤿 Translucent Underwater Snell-Window Surface Ceiling (visible only when diving in Gerçek 3D!)
    this.underwaterCeiling = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W + 900, WORLD_H + 900),
      new THREE.MeshBasicMaterial({
        map: this.oceanNormalTex,
        color: '#38bdf8',
        transparent: true,
        opacity: 0.32,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.underwaterCeiling.rotation.x = -Math.PI / 2;
    this.underwaterCeiling.position.set(WORLD_W / 2, -0.4, WORLD_H / 2);
    this.underwaterCeiling.visible = false;
    this.scene.add(this.underwaterCeiling);

    this.oceanMesh = null;
    this.beachSurfMesh = null;
    this.currentPlanes = [];
    this.fogGroups = [];
    this.ambientSprites = [];
    this.lighthouseRig = null;
    this.whirlRig = null; // 🌀

    // Entity pools
    this.playerRigs = new Map();
    this.decoyRigs = new Map();
    this.projMeshes = new Map();
    this.barrelMeshes = new Map();
    this.powerupMeshes = new Map();
    this.breakableMeshes = new Map();
    this.trapMeshes = new Map();
    this.zoneMeshes = new Map();
    this.buoyMeshes = new Map();
    this.geyserMeshes = new Map();
    this.edgeTentMeshes = new Map();
    this.meleeSwingMeshes = new Map();
    this.tsunamiRig = null;
    this.lobbyArenaRig = null;
    this._tsunamiSprayCd = 0;
    this._bolts = []; // ⚡ Ekranda çizilen şimşek çakmaları { x, y, t, seed }
    this._lightningFlash = 0;
    this.krakenRig = null;
    this.crownRig = null;
    this.megaChestRig = null;
    this.stormRing = null;
    this.aimGuideMesh = null;
    this.diveRingMesh = null;

    this.particles = [];
    this._fxPool = {}; // efekt türü → gizli, yeniden kullanılmaya hazır mesh'ler
    this._projCache = new Map(); // mermi geometri/materyalleri (paylaşılan, silinmez)
    this.frameStats = { calls: 0, tris: 0, geos: 0, texs: 0, progs: 0, particles: 0, shadow: false, cpuMs: 0 };
    this._sharedGeo = {
      sphere: new THREE.SphereGeometry(1, 10, 8),
      plane: new THREE.PlaneGeometry(1, 1),
      ring: new THREE.RingGeometry(0.8, 1, 32),
      box: new THREE.BoxGeometry(1, 1, 1),
      cyl: new THREE.CylinderGeometry(1, 1, 1, 12),
      cone: new THREE.ConeGeometry(1, 1, 8),
      sharkBody: createSmoothSharkGeometry(),
      tentacle: createSmoothTentacleGeometry(25, 3.5)
    };
    this._sharedGeo.ring.rotateX(-Math.PI / 2);
    this._sharedGeo.plane.rotateX(-Math.PI / 2);
    for (const g of Object.values(this._sharedGeo)) g.userData.shared = true;

    this._initPersistentHelpers();
    this.setQuality(this.quality, true);
    this.resize();
    // Mercan Plajı menü sahnesinin kullandığı modeller.
    this._homeModels = this._loadModelBatch([
      ['shipWreck', './vendor/models/pirate/ship-wreck.glb'],
      ['rocksA', './vendor/models/pirate/rocks-a.glb'],
      ['rocksB', './vendor/models/pirate/rocks-b.glb'],
      ['rocksSand', './vendor/models/pirate/rocks-sand.glb'],
      ['palm', './vendor/models/pirate/palm.glb'],
      ['grassPatch', './vendor/models/pirate/grass-patch.glb'],
      ['dock', './vendor/models/pirate/dock.glb'],
      ['buoy', './vendor/models/watercraft/buoy.glb']
    ]).then(() => {
      this.homeModelsReady = true;
      this._needsMapRebuild = true;
    });
  }

  // ============================================================
  // 🎚️ LIVE 3-TIER GRAPHICS QUALITY (Performans / Dengeli / Ultra)
  // ============================================================
  setQuality(level, silent = false) {
    const q = (level === 'low' || level === 'medium' || level === 'ultra') ? level : 'ultra';
    this.quality = q;
    if (!silent) {
      localStore.setItem('derinav_gfx_quality', q);
    }
    const dpr = window.devicePixelRatio || 1;
    if (q === 'low') {
      this.renderer.setPixelRatio(1.0);
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      this.maxParticles = 64;
      this.skyDome.visible = false;
      this.ultraDecorGroup.visible = false;
      this.oceanUniforms.uCaustics.value = 0;
      this.oceanUniforms.uWaterDetail.value = 0.0;
      this.oceanUniforms.uWaveScale.value = 0.65;
    } else if (q === 'medium') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.3));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.maxParticles = 135;
      this.skyDome.visible = true;
      this.ultraDecorGroup.visible = true;
      this.oceanUniforms.uCaustics.value = (this._mapCaustics || 0.5) * 0.72;
      this.oceanUniforms.uWaterDetail.value = 0.55;
      this.oceanUniforms.uWaveScale.value = 0.92;
    } else {
      // 1.85 → 1.5: ölçümde 1.85'te GPU süresi %37 daha uzundu; yüksek DPI ekranda fark gözle zor seçilir (MSAA da açık)
      this.renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.maxParticles = 220;
      this.skyDome.visible = true;
      this.ultraDecorGroup.visible = true;
      this.oceanUniforms.uCaustics.value = this._mapCaustics || 0.75;
      this.oceanUniforms.uWaterDetail.value = 1.0;
      this.oceanUniforms.uWaveScale.value = 1.08;
    }
    this.renderer.shadowMap.needsUpdate = true;
    if (this.viewW > 0 && this.viewH > 0) {
      this.renderer.setSize(this.viewW, this.viewH, false);
    }
    return q;
  }

  // ============================================================
  // 📦 PARALLEL ASYNC KENNEY CC0 GLB MODEL LOADER
  // ============================================================
  loadGameplayModels() {
    if (this._gameplayModels) return this._gameplayModels;
    const manifest = [
      ['shipPirate', './vendor/models/pirate/ship-pirate.glb'],
      ['shipGhost', './vendor/models/pirate/ship-ghost.glb'],
      ['boatSpeed', './vendor/models/watercraft/boat-speed.glb'],
      ['boatTug', './vendor/models/watercraft/boat-tug.glb'],
      ['chest', './vendor/models/pirate/chest.glb?v=15.0'],
      ['barrel', './vendor/models/pirate/barrel.glb?v=15.0'],
      ['barricade', './vendor/models/pirate/crate.glb?v=15.0']
    ];
    for (const [charId, cfg] of Object.entries(CHAR_GLB)) {
      manifest.push(['char_' + charId, `./vendor/models/characters/${cfg.model}.glb`]);
    }
    this._gameplayModels = Promise.all([this._homeModels, this._loadModelBatch(manifest)]).then(() => {
      this.modelsReady = true;
      if (this.currentMapId !== SEA_MAPS[3].id) this._needsMapRebuild = true;
      for (const mapPool of [this.playerRigs, this.barrelMeshes, this.powerupMeshes, this.breakableMeshes, this.buoyMeshes]) {
        for (const v of mapPool.values()) this._removeFrom(this.dynamicGroup, v.root || v);
        mapPool.clear();
      }
    });
    return this._gameplayModels;
  }

  _loadModelBatch(manifest) {
    const loader = new GLTFLoader();
    return Promise.all(manifest.map(([key, url]) => new Promise((resolve) => {
      loader.load(url, (gltf) => {
        const root = gltf.scene;
        if (gltf.animations?.length) this.modelAnims[key] = gltf.animations;
        root.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
            // Şablon kaynakları tüm klonlarca paylaşılır — asla dispose edilmez
            if (o.geometry) o.geometry.userData.shared = true;
            if (o.material) o.material.userData.shared = true;
            if (o.material) {
              o.material.roughness = Math.min(0.85, (o.material.roughness ?? 0.7));
              o.material.envMapIntensity = 0.85;
            }
          }
        });
        this.models[key] = root;
        resolve();
      }, undefined, () => resolve());
    })));
  }

  // Clone & normalize a Kenney GLB model to exact target world size and facing!
  _cloneGLB(key, targetMaxDim, yOffset = 0, rotY = 0, tintHex = null) {
    const src = this.models[key];
    if (!src) return null;
    const wrapper = new THREE.Group();
    const clone = src.clone(true);

    // Clone materials if tinting so we never mutate the template
    if (tintHex) {
      const tintCol = new THREE.Color(tintHex);
      clone.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = o.material.clone();
          o.material.userData.shared = false;
          // Gently blend skin color into bright sail/hull accents
          o.material.color.lerp(tintCol, 0.35);
        }
      });
    }

    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxD = Math.max(size.x, size.y, size.z, 0.001);
    const s = targetMaxDim / maxD;
    clone.scale.setScalar(s);
    clone.position.set(-center.x * s, -box.min.y * s + yOffset, -center.z * s);

    const rotWrap = new THREE.Group();
    rotWrap.rotation.y = rotY;
    rotWrap.add(clone);
    wrapper.add(rotWrap);
    return wrapper;
  }

  // Apply real weathered stone bump texture + height/slope vertex coloring (wet tide base + stone cliff + moss/sand top!)
  _styleTexturedRock(group, mapId) {
    const palettes = {
      firtina_bogazi: { wet: '#2a3942', mid: '#7d8a96', light: '#b3bdc4', top: '#4b7352', rough: 0.86 },
      korsan_enkazi:  { wet: '#364147', mid: '#9e9788', light: '#d1c8b6', top: '#57854d', rough: 0.84 },
      akinti_koyu:    { wet: '#2c474d', mid: '#a89f8e', light: '#ded5c3', top: '#599153', rough: 0.82 },
      mercan_plaji:   { wet: '#4c6664', mid: '#c4b89f', light: '#eae0ca', top: '#e2c483', rough: 0.8 },
      volkanik_resif: { wet: '#4a1b12', mid: '#3a2a2e', light: '#5c4347', top: '#2b2024', rough: 0.9 },
      hayalet_sis:    { wet: '#1c3333', mid: '#566e6d', light: '#8ea8a4', top: '#3c6e63', rough: 0.88 },
      buzul_bogazi:   { wet: '#0c4a6e', mid: '#7dd3fc', light: '#e0f2fe', top: '#ffffff', rough: 0.32 },
      korsan_limani:  { wet: '#2a3744', mid: '#6e655b', light: '#9c8f7d', top: '#57534e', rough: 0.86 }
    };
    const p = palettes[mapId] || palettes.korsan_enkazi;
    const cWet = new THREE.Color(p.wet);
    const cMid = new THREE.Color(p.mid);
    const cLight = new THREE.Color(p.light);
    const cTop = new THREE.Color(p.top);
    const tmp = new THREE.Color();

    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const minY = box.min.y;
    const spanY = Math.max(0.01, box.max.y - minY);

    group.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const geo = o.geometry.clone();
      // BufferGeometry.clone userData'yı referansla paylaşır: klonun kendi (paylaşılmayan) userData'sı olsun
      geo.userData = {};
      geo.computeVertexNormals();
      const pos = geo.attributes.position;
      const norm = geo.attributes.normal;
      const count = pos.count;

      // Box-projected world-ish UVs so the weathered stone texture wraps cleanly without stretching!
      const uvs = new Float32Array(count * 2);
      const colors = new Float32Array(count * 3);
      const wp = new THREE.Vector3();
      const wn = new THREE.Vector3();
      const normalMat = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);

      for (let i = 0; i < count; i++) {
        wp.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        wn.fromBufferAttribute(norm, i).applyMatrix3(normalMat).normalize();

        const ax = Math.abs(wn.x), ay = Math.abs(wn.y), az = Math.abs(wn.z);
        if (ay >= ax && ay >= az) {
          uvs[i * 2] = wp.x * 0.025;
          uvs[i * 2 + 1] = wp.z * 0.025;
        } else if (ax >= az) {
          uvs[i * 2] = wp.z * 0.025;
          uvs[i * 2 + 1] = wp.y * 0.025;
        } else {
          uvs[i * 2] = wp.x * 0.025;
          uvs[i * 2 + 1] = wp.y * 0.025;
        }

        const h = Math.max(0, Math.min(1, (wp.y - minY) / spanY));
        // Subtle organic strata & rock variation
        const strata = Math.sin(wp.y * 0.24 + wp.x * 0.05) * 0.08;
        if (h < 0.24) {
          // Wet dark tide line where ocean waves hit the base!
          tmp.copy(cWet).lerp(cMid, h / 0.24);
        } else {
          const t = Math.min(1, (h - 0.24) / 0.76 + strata);
          tmp.copy(cMid).lerp(cLight, Math.max(0, t));
        }
        // Upward-facing ledges get natural coastal moss / grass / sand cap!
        if (wn.y > 0.62 && h > 0.32) {
          const capBlend = Math.min(1, (wn.y - 0.62) / 0.28) * Math.min(1, (h - 0.32) / 0.35);
          tmp.lerp(cTop, capBlend * 0.78);
        }
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }

      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      o.geometry = geo;
      o.material = new THREE.MeshStandardMaterial({
        map: this.stoneTex.mapTex,
        bumpMap: this.stoneTex.bumpTex,
        bumpScale: 1.8,
        vertexColors: true,
        roughness: p.rough,
        metalness: 0.04,
        envMapIntensity: 0.55
      });
    });
  }

  _getLagoonTex(hexCol) {
    if (!this.lagoonTexCache.has(hexCol)) {
      this.lagoonTexCache.set(hexCol, createSoftLagoonTexture(hexCol, '#e8fbff'));
    }
    return this.lagoonTexCache.get(hexCol);
  }

  _makeGlowSprite(color = '#ffd166', size = 42, opacity = 0.72) {
    const mat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(size, size, 1);
    return sp;
  }

  // Mermi parıltısı: _makeGlowSprite ile aynı görünüm, ama materyal renk+opaklığa göre paylaşılır
  _projGlow(color, size, opacity) {
    const mat = this._sharedMat(`glow:${color}:${opacity}`, () => new THREE.SpriteMaterial({
      map: this.glowTex,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    }));
    const sp = new THREE.Sprite(mat);
    sp.scale.set(size, size, 1);
    return sp;
  }

  _makeContactShadow(radius = 28, opacity = 0.65) {
    const m = new THREE.Mesh(
      this._sharedGeo.plane,
      new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        opacity,
        depthWrite: false
      })
    );
    m.scale.setScalar(radius * 2);
    m.position.y = 1.75;
    return m;
  }

  toggleCameraMode() {
    this.camMode = this.camMode === 'sinematik' ? 'taktik' : 'sinematik';
    localStore.setItem('derinav_cam3d', this.camMode);
    return this.camMode;
  }

  _initPersistentHelpers() {
    const aimGeo = new THREE.PlaneGeometry(1, 13);
    aimGeo.rotateX(-Math.PI / 2);
    aimGeo.translate(0.5, 0, 0);
    this.aimGuideMesh = new THREE.Mesh(
      aimGeo,
      new THREE.MeshBasicMaterial({
        map: this.aimTex,
        color: '#ffd166',
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.aimGuideMesh.position.y = 3.2;
    this.aimGuideMesh.visible = false;
    this.fxGroup.add(this.aimGuideMesh);

    // 🚀 Uçuş nişan konisi: mermi saçılması (bloom) büyüdükçe açılır
    const coneGeo = new THREE.BufferGeometry();
    coneGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0.5, 1, 0, -0.5], 3));
    this.flyConeMesh = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({
      color: '#fde047', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    this.flyConeMesh.visible = false;
    this.fxGroup.add(this.flyConeMesh);

    const diveRingGeo = new THREE.RingGeometry(67, 71, 40);
    diveRingGeo.rotateX(-Math.PI / 2);
    this.diveRingMesh = new THREE.Mesh(
      diveRingGeo,
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
    );
    this.diveRingMesh.position.y = 2.6;
    this.diveRingMesh.visible = false;
    this.fxGroup.add(this.diveRingMesh);

    const stormGeo = new THREE.CylinderGeometry(1, 1, 130, 56, 1, true);
    this.stormRing = new THREE.Mesh(
      stormGeo,
      new THREE.MeshBasicMaterial({
        color: '#ef476f',
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.stormRing.position.y = 62;
    this.stormRing.visible = false;
    this.fxGroup.add(this.stormRing);

    // 🎓 Öğretici hedef halkası: su yüzünde altın halka + uzaktan görünen ışık sütunu
    const tut = new THREE.Group();
    const tutRing = new THREE.Mesh(
      new THREE.RingGeometry(0.86, 1, 48),
      new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
    );
    tutRing.rotation.x = -Math.PI / 2;
    tutRing.position.y = 3.2;
    tut.add(tutRing);
    const tutBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 24, 1, true),
      new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    tut.add(tutBeam);
    tut.visible = false;
    this.fxGroup.add(tut);
    this.tutorialRig = { group: tut, ring: tutRing, beam: tutBeam };
  }

  _syncTutorialMarker(m) {
    const rig = this.tutorialRig;
    if (!rig) return;
    rig.group.visible = Boolean(m);
    if (!m) return;
    const r = (m.r || 52) * (1 + Math.sin(this.time * 4.5) * 0.07);
    rig.group.position.set(m.x, 0, m.y);
    rig.ring.scale.set(r, r, 1);
    const beamR = m.kind === 'target' ? r * 0.18 : r * 0.55;
    const beamH = 260;
    rig.beam.scale.set(beamR, beamH, beamR);
    rig.beam.position.y = beamH / 2;
    rig.beam.material.opacity = 0.12 + 0.06 * Math.sin(this.time * 3);
  }

  triggerShake(amount = 8) {
    this.shake = Math.max(this.shake, amount);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w === this.viewW && h === this.viewH) return;
    this.viewW = w;
    this.viewH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.overlayCanvas.width = Math.floor(w * dpr);
    this.overlayCanvas.height = Math.floor(h * dpr);
    this.octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  screenToWorld(sx, sy) {
    const nx = (sx / Math.max(1, this.viewW)) * 2 - 1;
    const ny = -(sy / Math.max(1, this.viewH)) * 2 + 1;
    this._tmpNdc.set(nx, ny);
    this._raycaster.setFromCamera(this._tmpNdc, this.camera);
    const hit = this._raycaster.ray.intersectPlane(this._waterPlane, this._tmpVec);
    if (hit) return { x: hit.x, y: hit.z };
    return { x: this.camX, y: this.camY };
  }

  _worldToScreen(wx, wy, wz) {
    this._tmpVec.set(wx, wy, wz);
    this._tmpVec.project(this.camera);
    return {
      x: (this._tmpVec.x * 0.5 + 0.5) * this.viewW,
      y: (-this._tmpVec.y * 0.5 + 0.5) * this.viewH,
      inFront: this._tmpVec.z < 1
    };
  }

  // ============================================================
  // 🏝️ MAP BUILDER (GLB Rocks, Wrecks, Palms, Soft Lagoons, Soft Mist!)
  // ============================================================
  _clearGroup(group) {
    while (group.children.length > 0) {
      this._removeFrom(group, group.children[0]);
    }
  }

  // ♻️ Sahneden çıkarılan nesnenin GPU belleğini serbest bırak.
  // Paylaşılan geometri (_sharedGeo), GLB şablonları ve Sprite'ın dahili geometrisi atlanır.
  // Dokular varsayılan olarak paylaşılan önbellektir; sadece userData.owned işaretli olanlar silinir.
  _disposeObject(obj) {
    if (!obj) return;
    obj.traverse((o) => {
      if (o.geometry && !o.isSprite && !o.geometry.userData?.shared) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        if (m.map?.userData?.owned) m.map.dispose();
        if (!m.userData?.shared) m.dispose();
      }
    });
  }

  _removeFrom(group, obj) {
    if (!obj) return;
    group.remove(obj);
    this._disposeObject(obj);
  }

  _buildMap(map) {
    this.currentMapId = map.id;
    this._needsMapRebuild = false;
    this._clearGroup(this.mapGroup);
    this._clearGroup(this.ultraDecorGroup);
    this.currentPlanes = [];
    this.fogGroups = [];
    this.ambientSprites = [];
    this.shorelineRings = [];
    this.horizonBirds = [];
    this.islandFires = [];
    this.deepShadow = null;
    this.beachSurfMesh = null;
    this.lighthouseRig = null;
    this.whirlRig = null; // 🌀

    const pal = MAP_PALETTES[map.id] || MAP_PALETTES.korsan_enkazi;
    this._baseSunInt = pal.sunInt;
    this._baseFogDens = pal.fogDens || 0.00032;
    this._mapCaustics = pal.caustics ?? 0.5;
    this.sunLight.color.set(pal.sunCol);
    this.sunLight.intensity = pal.sunInt;
    this.hemiLight.color.set(pal.hemiSky);
    this.hemiLight.groundColor.set(pal.hemiGround);
    this.scene.background.set(pal.bg);
    this.scene.fog.color.set(pal.bg);

    this.oceanUniforms.uDeepColor.value.set(pal.deep);
    this.oceanUniforms.uShallowColor.value.set(pal.shallow);
    this.oceanUniforms.uSkyColor.value.set(pal.sky);
    this.oceanUniforms.uSkyTop.value.set(pal.skyTop || pal.bg);
    this.oceanUniforms.uSkyHorizon.value.set(pal.skyHorizon || pal.sky);
    this.oceanUniforms.uSunColor.value.set(pal.sunCol);
    const sd = pal.sunDir || [0.45, 0.78, 0.35];
    this.oceanUniforms.uSunDir.value.set(sd[0], sd[1], sd[2]).normalize();
    this.oceanUniforms.uFogColor.value.set(pal.bg);
    this.oceanUniforms.uCaustics.value = this.quality === 'low' ? 0 : (this.quality === 'medium' ? this._mapCaustics * 0.72 : this._mapCaustics);
    this.oceanUniforms.uAurora.value = map.arctic ? 1.0 : 0.0;
    this.oceanUniforms.uBeachY.value = map.beach ? map.beach.sandY : 0.0;

    // Sync Per-Map 3D Sky Dome
    this.skyUniforms.uSkyTop.value.set(pal.skyTop || pal.bg);
    this.skyUniforms.uSkyHorizon.value.set(pal.skyHorizon || pal.sky);
    this.skyUniforms.uSunDir.value.set(sd[0], sd[1], sd[2]).normalize();
    this.skyUniforms.uSunCol.value.set(pal.sunCol);
    this.skyUniforms.uAurora.value = map.arctic ? 1.0 : 0.0;

    // 1. High-Subdivision Sculpted 3D Gerstner Ocean Mesh
    const segX = this.quality === 'low' ? 48 : 112;
    const segZ = this.quality === 'low' ? 34 : 78;
    const oceanGeo = new THREE.PlaneGeometry(WORLD_W + 1100, WORLD_H + 1100, segX, segZ);
    oceanGeo.rotateX(-Math.PI / 2);
    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    this.oceanMesh.position.set(WORLD_W / 2, 0, WORLD_H / 2);
    this.mapGroup.add(this.oceanMesh);

    // Subtle soft shadow catcher on water surface
    const shadowCatcher = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W + 200, WORLD_H + 200),
      new THREE.ShadowMaterial({ opacity: 0.24 })
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.set(WORLD_W / 2, 1.5, WORLD_H / 2);
    shadowCatcher.receiveShadow = true;
    this.mapGroup.add(shadowCatcher);

    // Clean nautical dashed sea boundary + 4 corner sea buoys (NO stray floating yellow pills!)
    const dashTex = (() => {
      const c = document.createElement('canvas');
      c.width = 64; c.height = 8;
      const g = c.getContext('2d');
      g.fillStyle = 'rgba(255, 209, 102, 0.55)';
      g.fillRect(4, 1, 30, 6);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      return t;
    })();
    const addEdge = (bx, bz, len, horiz) => {
      const t = dashTex.clone();
      t.userData.owned = true; // bu haritaya ait — harita temizlenirken dispose edilir
      t.needsUpdate = true;
      t.repeat.set(Math.round(len / 44), 1);
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(len, 4.5),
        new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.42, depthWrite: false })
      );
      m.rotation.x = -Math.PI / 2;
      if (!horiz) m.rotation.z = Math.PI / 2;
      m.position.set(bx, 3.0, bz);
      this.mapGroup.add(m);
    };
    addEdge(WORLD_W / 2, 10, WORLD_W - 20, true);
    addEdge(WORLD_W / 2, WORLD_H - 10, WORLD_W - 20, true);
    addEdge(10, WORLD_H / 2, WORLD_H - 20, false);
    addEdge(WORLD_W - 10, WORLD_H / 2, WORLD_H - 20, false);

    // 4 real maritime buoys at arena corners
    for (const [cx, cz] of [[24, 24], [WORLD_W - 24, 24], [24, WORLD_H - 24], [WORLD_W - 24, WORLD_H - 24]]) {
      const cb = this._cloneGLB('buoy', 32, -2, 0);
      if (cb) {
        cb.position.set(cx, 0, cz);
        this.mapGroup.add(cb);
      }
    }

    // 2. Mercan Plajı Beach + Feathered Lagoon + Real GLB Palm Trees!
    if (map.beach) {
      const b = map.beach;
      const sand = new THREE.Mesh(
        new THREE.BoxGeometry(WORLD_W + 500, 14, b.sandY + 300),
        new THREE.MeshStandardMaterial({ color: '#efd397', roughness: 0.88 })
      );
      sand.position.set(WORLD_W / 2, 2.0, (b.sandY - 300) / 2);
      sand.receiveShadow = true;
      this.mapGroup.add(sand);

      // Soft white surf strip
      const surfGeo = new THREE.PlaneGeometry(WORLD_W + 200, 22);
      surfGeo.rotateX(-Math.PI / 2);
      const surf = new THREE.Mesh(
        surfGeo,
        new THREE.MeshBasicMaterial({ color: '#f0fdff', transparent: true, opacity: 0.48, depthWrite: false })
      );
      surf.position.set(WORLD_W / 2, 1.9, b.sandY + 9);
      this.mapGroup.add(surf);
      this.beachSurfMesh = { mesh: surf, baseZ: b.sandY + 9 };

      // Feathered turquoise shallow water band
      const lagGeo = new THREE.PlaneGeometry(WORLD_W, b.shallowY - b.sandY);
      lagGeo.rotateX(-Math.PI / 2);
      const lag = new THREE.Mesh(
        lagGeo,
        new THREE.MeshBasicMaterial({ color: '#5eead4', transparent: true, opacity: 0.24, depthWrite: false })
      );
      lag.position.set(WORLD_W / 2, 1.6, (b.sandY + b.shallowY) / 2);
      this.mapGroup.add(lag);

      for (const palm of b.palms || []) {
        const pm = this._cloneGLB('palm', 86, 8.2, (palm.x * 0.03) % 6.28);
        if (pm) {
          pm.position.set(palm.x, 0, palm.y);
          this.mapGroup.add(pm);
        }
      }
    }

    // 3. Real GLB Rocks, Islands, Shipwrecks & Wooden Docks!
    const lagoonTex = this._getLagoonTex(pal.lagoon);
    const lagoonMat = new THREE.MeshBasicMaterial({
      map: lagoonTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    });

    let rockIdx = 0;
    for (const obs of map.rocks || []) {
      if (obs.type === 'rock') {
        rockIdx++;
        const rg = new THREE.Group();
        rg.position.set(obs.x, 0, obs.y);

        // Soft feathered lagoon + animated breathing shoreline foam ring under every island!
        const shPlane = new THREE.Mesh(new THREE.PlaneGeometry(obs.r * 3.1, obs.r * 3.1), lagoonMat);
        shPlane.rotation.x = -Math.PI / 2;
        shPlane.position.y = 1.65;
        rg.add(shPlane);

        const foamRing = new THREE.Mesh(
          new THREE.PlaneGeometry(obs.r * 2.55, obs.r * 2.55),
          new THREE.MeshBasicMaterial({
            map: this.shoreFoamTex,
            color: map.id === 'volkanik_resif' ? '#fdba74' : '#e6fbff',
            transparent: true,
            opacity: 0.42,
            depthWrite: false
          })
        );
        foamRing.rotation.x = -Math.PI / 2;
        foamRing.rotation.z = rockIdx * 1.1;
        foamRing.position.y = 2.05;
        rg.add(foamRing);
        this.shorelineRings.push({ mesh: foamRing, phase: rockIdx * 1.35 });

        const rockKey = (map.id === 'mercan_plaji' || rockIdx % 3 === 0) ? 'rocksSand' : (rockIdx % 2 === 0 ? 'rocksA' : 'rocksB');
        const glbRock = this._cloneGLB(rockKey, obs.r * 2.15, -4, (obs.x * 0.017 + obs.y * 0.011) % 6.28, null);

        if (glbRock) {
          // Gerçek aşınmış deniz taşı dokusu + ıslak kıyı tabanı + doğal yosun/kum tepe geçişi!
          this._styleTexturedRock(glbRock, map.id);
          rg.add(glbRock);
          // Büyük kayaların tepesine haritaya uygun proplar (tropik palmiye, kıyı çimi veya kutup buz kristali!)
          if (map.id === 'buzul_bogazi') {
            if (obs.r >= 44) {
              const spireMat = new THREE.MeshStandardMaterial({ color: '#bae6fd', emissive: '#0284c7', emissiveIntensity: 0.35, roughness: 0.12, metalness: 0.25 });
              const spire = new THREE.Mesh(new THREE.ConeGeometry(obs.r * 0.28, obs.r * 0.85, 6), spireMat);
              spire.position.set(0, obs.r * 0.95, 0);
              rg.add(spire);
            }
          } else if (obs.r >= 44 && rockIdx % 2 === 0 && map.id !== 'volkanik_resif' && map.id !== 'hayalet_sis') {
            const islandPalm = this._cloneGLB('palm', 58, obs.r * 0.72, rockIdx * 1.4);
            if (islandPalm) rg.add(islandPalm);
          } else if (obs.r >= 38 && map.id !== 'volkanik_resif') {
            const tuft = this._cloneGLB('grassPatch', 26, obs.r * 0.72, rockIdx * 2.1);
            if (tuft) rg.add(tuft);
          }
          // 🌋 Volkanik Resif: Parlayan sıcak lav damarı parıltısı!
          if (map.id === 'volkanik_resif') {
            const lavaGlow = this._makeGlowSprite('#ff4d00', obs.r * 2.1, 0.44);
            lavaGlow.position.set(0, obs.r * 0.35, 0);
            this.ultraDecorGroup.add(lavaGlow);
            lavaGlow.position.set(obs.x, obs.r * 0.35, obs.y);
          }
          // 🔥 Korsan Enkazı & Fırtına Boğazı: Büyük adalarda titreyen sıcak kamp ateşi / meşale!
          if ((map.id === 'korsan_enkazi' || map.id === 'firtina_bogazi') && obs.r >= 42 && this.islandFires.length < 3) {
            const fg = new THREE.Group();
            fg.position.set(obs.x + obs.r * 0.22, obs.r * 0.76, obs.y - obs.r * 0.14);
            const flame = new THREE.Mesh(
              new THREE.ConeGeometry(4.5, 13, 6),
              new THREE.MeshBasicMaterial({ color: '#fb923c' })
            );
            flame.position.y = 6.5;
            fg.add(flame);
            const core = new THREE.Mesh(
              new THREE.ConeGeometry(2.4, 8, 6),
              new THREE.MeshBasicMaterial({ color: '#fef08a' })
            );
            core.position.y = 4.5;
            fg.add(core);
            const fireGlow = this._makeGlowSprite('#ff8c38', 48, 0.65);
            fireGlow.position.y = 8;
            fg.add(fireGlow);
            this.ultraDecorGroup.add(fg);
            this.islandFires.push({ group: fg, flame, core, glow: fireGlow, phase: rockIdx * 1.9 });
          }
        } else {
          // Clean smooth fallback while GLB loads (~100ms)
          const fallback = new THREE.Mesh(
            new THREE.DodecahedronGeometry(obs.r * 0.9, 1),
            new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.85 })
          );
          fallback.scale.set(1, 0.7, 1);
          fallback.position.y = obs.r * 0.3;
          rg.add(fallback);
        }
        this.mapGroup.add(rg);
      } else if (obs.type === 'pier') {
        // Real GLB Wooden Docks tiled cleanly along the pier length!
        const pg = new THREE.Group();
        const tiles = Math.max(1, Math.round(obs.h / Math.max(24, obs.w)));
        for (let t = 0; t < tiles; t++) {
          const tileH = obs.h / tiles;
          const dock = this._cloneGLB('dock', Math.max(obs.w, tileH) * 1.08, -2, 0);
          if (dock) {
            dock.position.set(obs.x + obs.w / 2, 0, obs.y + tileH * (t + 0.5));
            pg.add(dock);
          }
        }
        if (pg.children.length === 0) {
          const fb = new THREE.Mesh(
            new THREE.BoxGeometry(obs.w, 6, obs.h),
            new THREE.MeshStandardMaterial({ color: '#7c4a21', roughness: 0.85 })
          );
          fb.position.set(obs.x + obs.w / 2, 9, obs.y + obs.h / 2);
          pg.add(fb);
        }
        this.mapGroup.add(pg);
      } else if (obs.kind === 'harbor_house') {
        // 🏘️ Pirate Harbor Watchtower / Stone Market Pavilion!
        const hg = new THREE.Group();
        hg.position.set(obs.x + obs.w / 2, 0, obs.y + obs.h / 2);
        const wallH = obs.label === 'PAZAR' ? 42 : 54;
        const wallMat = new THREE.MeshStandardMaterial({ color: '#d6c7b2', roughness: 0.85 });
        const woodTrimMat = new THREE.MeshStandardMaterial({ color: '#6b3e1d', roughness: 0.82 });
        const roofMat = new THREE.MeshStandardMaterial({ color: obs.label === 'PAZAR' ? '#b45309' : '#991b1b', roughness: 0.72 });
        const base = new THREE.Mesh(new THREE.BoxGeometry(obs.w * 0.94, wallH, obs.h * 0.94), wallMat);
        base.position.y = 8 + wallH / 2;
        base.castShadow = true;
        base.receiveShadow = true;
        hg.add(base);
        // Timber support beams + overhanging cornice
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(obs.w * 1.04, 5, obs.h * 1.04), woodTrimMat);
        cornice.position.y = 8 + wallH;
        hg.add(cornice);
        // Pitched terracotta pirate roof
        const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(obs.w, obs.h) * 0.74, 28, 4), roofMat);
        roof.rotation.y = Math.PI / 4;
        roof.position.y = 8 + wallH + 15;
        roof.castShadow = true;
        hg.add(roof);
        // Warm glowing harbor windows on all 4 sides
        const winMat = new THREE.MeshBasicMaterial({ color: '#fde047' });
        for (const sx of [-1, 1]) {
          const w1 = new THREE.Mesh(new THREE.BoxGeometry(2.5, 11, 10), winMat);
          w1.position.set(sx * obs.w * 0.48, 8 + wallH * 0.56, 0);
          hg.add(w1);
        }
        for (const sz of [-1, 1]) {
          const w2 = new THREE.Mesh(new THREE.BoxGeometry(10, 11, 2.5), winMat);
          w2.position.set(0, 8 + wallH * 0.56, sz * obs.h * 0.48);
          hg.add(w2);
        }
        const hGlow = this._makeGlowSprite('#fbbf24', 58, 0.45);
        hGlow.position.set(0, 8 + wallH * 0.6, 0);
        hg.add(hGlow);
        this.mapGroup.add(hg);
      } else {
        // Real GLB Shattered Pirate Shipwreck!
        const sg = new THREE.Group();
        sg.position.set(obs.x + obs.w / 2, 0, obs.y + obs.h / 2);

        const shPlane = new THREE.Mesh(new THREE.PlaneGeometry(obs.w * 1.55, obs.h * 2.1), lagoonMat);
        shPlane.rotation.x = -Math.PI / 2;
        shPlane.position.y = 1.65;
        sg.add(shPlane);

        const wreckKey = obs.label === 'HAYALET' ? 'shipGhost' : 'shipWreck';
        const rot = obs.w >= obs.h ? Math.PI / 2 : 0;
        const glbWreck = this._cloneGLB(wreckKey, Math.max(obs.w, obs.h) * 1.05, -8, rot);
        if (glbWreck) {
          glbWreck.rotation.z = 0.08;
          sg.add(glbWreck);
        }
        this.mapGroup.add(sg);
      }
    }

    // 3b. 🏝️ Walkable Stone Harbor Plazas, Wooden Pier Bridges & Islands (Amphibious Ground!)
    if (map.lands && map.lands.length) {
      const stoneTopMat = new THREE.MeshStandardMaterial({ color: '#9a8f80', roughness: 0.88, metalness: 0.04 });
      const stoneWallMat = new THREE.MeshStandardMaterial({ color: '#575049', roughness: 0.92 });
      const woodDeckMat = new THREE.MeshStandardMaterial({ color: '#8b5a2b', roughness: 0.82 });
      const woodBeamMat = new THREE.MeshStandardMaterial({ color: '#4a2e14', roughness: 0.88 });
      const lanternMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });

      for (let li = 0; li < map.lands.length; li++) {
        const ln = map.lands[li];
        const lg = new THREE.Group();
        if (ln.type === 'circle') {
          const disc = new THREE.Mesh(new THREE.CylinderGeometry(ln.r, ln.r * 1.05, 11, 24), stoneTopMat);
          disc.position.set(ln.x, 2.2, ln.y);
          disc.receiveShadow = true;
          lg.add(disc);
        } else if (ln.kind === 'pier') {
          const cx = ln.x + ln.w / 2;
          const cz = ln.y + ln.h / 2;
          const deck = new THREE.Mesh(new THREE.BoxGeometry(ln.w, 4.2, ln.h), woodDeckMat);
          deck.position.set(cx, 5.4, cz);
          deck.receiveShadow = true;
          deck.castShadow = true;
          lg.add(deck);
          // Wooden plank cross-slats for crisp visual texture
          const horiz = ln.w >= ln.h;
          const span = horiz ? ln.w : ln.h;
          const steps = Math.min(22, Math.max(4, Math.floor(span / 38)));
          for (let s = 0; s < steps; s++) {
            const frac = (s + 0.5) / steps - 0.5;
            const slat = new THREE.Mesh(
              new THREE.BoxGeometry(horiz ? 3.5 : ln.w - 4, 0.8, horiz ? ln.h - 4 : 3.5),
              woodBeamMat
            );
            slat.position.set(horiz ? cx + frac * ln.w : cx, 7.65, horiz ? cz : cz + frac * ln.h);
            lg.add(slat);
          }
          // Corner timber pilings & harbor lantern posts
          const corners = [
            [ln.x + 12, ln.y + 10],
            [ln.x + ln.w - 12, ln.y + 10],
            [ln.x + 12, ln.y + ln.h - 10],
            [ln.x + ln.w - 12, ln.y + ln.h - 10]
          ];
          for (let ci = 0; ci < corners.length; ci++) {
            const [px, pz] = corners[ci];
            const post = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.8, 22, 8), woodBeamMat);
            post.position.set(px, 2, pz);
            lg.add(post);
            if (ci % 2 === 0 && map.id === 'korsan_limani') {
              const lamp = new THREE.Mesh(new THREE.SphereGeometry(3.4, 8, 6), lanternMat);
              lamp.position.set(px, 14.5, pz);
              lg.add(lamp);
            }
          }
        } else {
          // Stone harbor plaza with raised masonry foundation + trim curb!
          const cx = ln.x + ln.w / 2;
          const cz = ln.y + ln.h / 2;
          const base = new THREE.Mesh(new THREE.BoxGeometry(ln.w, 13, ln.h), stoneWallMat);
          base.position.set(cx, 1.0, cz);
          base.receiveShadow = true;
          lg.add(base);
          const top = new THREE.Mesh(new THREE.BoxGeometry(ln.w - 8, 1.6, ln.h - 8), stoneTopMat);
          top.position.set(cx, 7.8, cz);
          top.receiveShadow = true;
          lg.add(top);
          // Corner harbor lantern pillars
          const posts = [
            [ln.x + 18, ln.y + 18],
            [ln.x + ln.w - 18, ln.y + 18],
            [ln.x + 18, ln.y + ln.h - 18],
            [ln.x + ln.w - 18, ln.y + ln.h - 18]
          ];
          for (const [px, pz] of posts) {
            const pole = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.5, 26, 8), woodBeamMat);
            pole.position.set(px, 20, pz);
            lg.add(pole);
            const lamp = new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 8), lanternMat);
            lamp.position.set(px, 34, pz);
            lg.add(lamp);
            const lglow = this._makeGlowSprite('#fbbf24', 44, 0.42);
            lglow.position.set(px, 34, pz);
            lg.add(lglow);
          }
        }
        this.mapGroup.add(lg);
      }
    }

    // 4. Flowing Translucent Aqua Sea Currents (NO MORE ZEBRA CROSSING!)
    for (const cur of map.currents || []) {
      const horizontal = Math.abs(cur.dirX) >= Math.abs(cur.dirY);
      const tex = this.currentTex.clone();
      tex.userData.owned = true; // bu haritaya ait — harita temizlenirken dispose edilir
      tex.needsUpdate = true;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      const len = horizontal ? cur.w : cur.h;
      const wid = horizontal ? cur.h : cur.w;
      tex.repeat.set(Math.max(1.5, len / 150), 1);

      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(len, wid),
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.55,
          depthWrite: false
        })
      );
      plane.rotation.x = -Math.PI / 2;
      if (!horizontal) plane.rotation.z = cur.dirY > 0 ? -Math.PI / 2 : Math.PI / 2;
      else if (cur.dirX < 0) plane.rotation.z = Math.PI;
      plane.position.set(cur.x + cur.w / 2, 1.85, cur.y + cur.h / 2);
      this.mapGroup.add(plane);
      this.currentPlanes.push({ tex, speed: 0.72, plane, baseRotZ: plane.rotation.z, sign: 1 });
    }

    // 4b. 🌀 Girdap Gözü: kase gölgesi + iki dönen sarmal katman + koyu göz + köpük kenarı + dönen enkaz
    if (map.whirlpool) this._buildWhirl(map.whirlpool);

    // 5. Feathered Soft Sea Mist Clouds (NO MORE HARD GREY BALLOONS!)
    for (const fg of map.fogs || []) {
      const fGroup = new THREE.Group();
      fGroup.position.set(fg.x, 0, fg.y);

      for (let k = 0; k < 3; k++) {
        const mistMat = new THREE.MeshBasicMaterial({
          map: this.mistTex,
          color: map.id === 'hayalet_sis' ? '#99f6e4' : '#cbd5e1',
          transparent: true,
          opacity: 0.34 - k * 0.06,
          depthWrite: false
        });
        const layer = new THREE.Mesh(new THREE.PlaneGeometry(fg.r * (2.35 - k * 0.25), fg.r * (2.35 - k * 0.25)), mistMat);
        layer.rotation.x = -Math.PI / 2;
        layer.rotation.z = k * 2.1;
        layer.position.y = 8 + k * 9;
        fGroup.add(layer);
      }
      this.mapGroup.add(fGroup);
      this.fogGroups.push(fGroup);
    }

    // 6. Rotating Lighthouse Tower
    if (map.lighthouse) {
      const lh = map.lighthouse;
      const lg = new THREE.Group();
      lg.position.set(lh.x, 0, lh.y);

      const tower = new THREE.Mesh(
        new THREE.CylinderGeometry(11, 16, 78, 16),
        new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.55 })
      );
      tower.position.y = 39;
      tower.castShadow = true;
      lg.add(tower);

      const stripe = new THREE.Mesh(
        new THREE.CylinderGeometry(12.8, 14.5, 22, 16),
        new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.55 })
      );
      stripe.position.y = 42;
      lg.add(stripe);

      const lantern = new THREE.Mesh(
        new THREE.CylinderGeometry(10, 10, 14, 14),
        new THREE.MeshBasicMaterial({ color: '#fde047' })
      );
      lantern.position.y = 84;
      lg.add(lantern);

      const lanternGlow = this._makeGlowSprite('#fef08a', 76, 0.72);
      lanternGlow.position.y = 84;
      lg.add(lanternGlow);

      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(14, 17, 16),
        new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.5 })
      );
      roof.position.y = 99;
      lg.add(roof);

      const beamGroup = new THREE.Group();
      beamGroup.position.y = 4.5;
      const beamGeo = new THREE.CircleGeometry(lh.range, 24, -lh.halfAngle, lh.halfAngle * 2);
      beamGeo.rotateX(-Math.PI / 2);
      const beam = new THREE.Mesh(
        beamGeo,
        new THREE.MeshBasicMaterial({
          color: '#fef08a',
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          depthWrite: false
        })
      );
      beamGroup.add(beam);
      lg.add(beamGroup);

      this.mapGroup.add(lg);
      this.lighthouseRig = { group: lg, beamGroup };
    }

    // 7. Ambient Embers / Ghost Wisps (clean glowing orbs — NO ugly matchstick birds!)
    if (map.id === 'volkanik_resif') {
      const emberMat = new THREE.MeshBasicMaterial({ color: '#fb923c' });
      for (let i = 0; i < 18; i++) {
        const m = new THREE.Mesh(this._sharedGeo.sphere, emberMat);
        m.scale.setScalar(2.0 + (i % 2));
        const bx = 220 + ((i * 197) % (WORLD_W - 440));
        const bz = 140 + ((i * 131) % (WORLD_H - 280));
        m.position.set(bx, 10 + (i * 19) % 120, bz);
        this.mapGroup.add(m);
        this.ambientSprites.push({ kind: 'ember', mesh: m, bx, bz, phase: i * 0.7 });
      }
    } else if (map.id === 'hayalet_sis') {
      const wispMat = new THREE.MeshBasicMaterial({ color: '#5eead4', transparent: true, opacity: 0.72 });
      for (let i = 0; i < 14; i++) {
        const m = new THREE.Mesh(this._sharedGeo.sphere, wispMat);
        m.scale.setScalar(2.8);
        const bx = 200 + ((i * 211) % (WORLD_W - 400));
        const bz = 150 + ((i * 157) % (WORLD_H - 300));
        m.position.set(bx, 28, bz);
        this.mapGroup.add(m);
        this.ambientSprites.push({ kind: 'wisp', mesh: m, bx, bz, phase: i * 1.1 });
      }
    } else if (map.id === 'buzul_bogazi') {
      // ❄️ Gentle falling Arctic Snowflakes!
      const snowMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 });
      for (let i = 0; i < 32; i++) {
        const m = new THREE.Mesh(this._sharedGeo.sphere, snowMat);
        m.scale.setScalar(1.9 + (i % 2) * 0.9);
        const bx = 120 + ((i * 173) % (WORLD_W - 240));
        const bz = 100 + ((i * 139) % (WORLD_H - 200));
        m.position.set(bx, 20 + (i * 23) % 190, bz);
        this.mapGroup.add(m);
        this.ambientSprites.push({ kind: 'snow', mesh: m, bx, bz, phase: i * 0.8 });
      }

      // ⛸️ Slippery Floating Drift Ice Sheets on water surface!
      for (const sh of map.iceSheets || []) {
        const grp = new THREE.Group();
        grp.position.set(sh.x, 1.4, sh.y);
        const floeMat = new THREE.MeshStandardMaterial({
          color: '#e0f2fe',
          emissive: '#0284c7',
          emissiveIntensity: 0.24,
          roughness: 0.09,
          metalness: 0.22,
          transparent: true,
          opacity: 0.86
        });
        const floe = new THREE.Mesh(new THREE.CylinderGeometry(sh.r, sh.r * 1.04, 3.0, 24), floeMat);
        floe.receiveShadow = true;
        grp.add(floe);
        const rim = new THREE.Mesh(
          new THREE.RingGeometry(sh.r - 4.5, sh.r + 3.5, 28),
          new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false })
        );
        rim.rotation.x = -Math.PI / 2;
        rim.position.y = 1.85;
        grp.add(rim);
        const innerRing = new THREE.Mesh(
          new THREE.RingGeometry(sh.r * 0.48, sh.r * 0.53, 18),
          new THREE.MeshBasicMaterial({ color: '#7dd3fc', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
        );
        innerRing.rotation.x = -Math.PI / 2;
        innerRing.position.y = 1.9;
        grp.add(innerRing);
        this.mapGroup.add(grp);
      }

      // 💎 Glowing blue crystal beacons atop the main glaciers! (Aurora now rendered seamlessly inside SKY_FRAG!)
      for (const rk of map.rocks || []) {
        if (!rk.ice) continue;
        const glow = this._makeGlowSprite('#38bdf8', rk.r * 2.4, 0.42);
        glow.position.set(rk.x, 42, rk.y);
        this.mapGroup.add(glow);
      }
    }

    // 7b. 🐠 Living Underwater Marine Life (Tropical Fish Schools & Bioluminescent Jellyfish!)
    const fishCols = map.id === 'volkanik_resif'
      ? [0xfb923c, 0xfef08a, 0xf43f5e]
      : map.id === 'hayalet_sis'
        ? [0x5eead4, 0x38bdf8, 0xc084fc]
        : [0xfbbf24, 0xfb7185, 0x38bdf8, 0x34d399];
    const fishGeo = new THREE.ConeGeometry(2.6, 11, 5);
    fishGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 18; i++) {
      const fMat = new THREE.MeshBasicMaterial({
        color: fishCols[i % fishCols.length],
        transparent: true,
        opacity: 0.72
      });
      const fish = new THREE.Mesh(fishGeo, fMat);
      const schoolIdx = Math.floor(i / 6);
      const cx = 360 + schoolIdx * 430;
      const cz = (map.beach ? 440 : 340) + (schoolIdx % 2) * 260;
      const orbitR = 90 + (i % 6) * 22;
      fish.position.set(cx + orbitR, -8 - (i % 4) * 1.5, cz);
      this.ultraDecorGroup.add(fish);
      this.ambientSprites.push({
        kind: 'fish',
        mesh: fish,
        bx: cx,
        bz: cz,
        orbitR,
        spd: 0.34 + (schoolIdx * 0.08),
        phase: (i % 6) * 0.45 + schoolIdx * 2.1
      });
    }
    if (map.id === 'hayalet_sis' || map.id === 'firtina_bogazi' || map.id === 'korsan_enkazi') {
      const jMat = new THREE.MeshBasicMaterial({ color: 0xa5f3fc, transparent: true, opacity: 0.56 });
      for (let j = 0; j < 7; j++) {
        const jell = new THREE.Mesh(this._sharedGeo.sphere, jMat);
        jell.scale.set(5.5, 3.6, 5.5);
        const bx = 260 + ((j * 223) % (WORLD_W - 520));
        const bz = 200 + ((j * 173) % (WORLD_H - 400));
        jell.position.set(bx, -5.5, bz);
        this.ultraDecorGroup.add(jell);
        this.ambientSprites.push({ kind: 'jelly', mesh: jell, bx, bz, phase: j * 1.3 });
      }
    }

    // 8. 🏝️ Living Horizon Outside Arena (distant rocky islets fading into fog — zero gameplay interference!)
    const distantSpots = [
      [-230, 180, 150], [-270, WORLD_H - 220, 175],
      [WORLD_W + 240, 210, 165], [WORLD_W + 260, WORLD_H - 190, 145],
      [WORLD_W * 0.25, -240, 160], [WORLD_W * 0.78, -230, 180],
      [WORLD_W * 0.35, WORLD_H + 260, 155], [WORLD_W * 0.72, WORLD_H + 240, 170]
    ];
    for (let i = 0; i < distantSpots.length; i++) {
      const [dx, dz, sz] = distantSpots[i];
      if (map.beach && dz < 0) continue; // Keep Mercan Plajı sandy beach clean
      const rk = this._cloneGLB(i % 2 === 0 ? 'rocksA' : 'rocksB', sz, -8, i * 1.7);
      if (rk) {
        this._styleTexturedRock(rk, map.id);
        rk.position.set(dx, 0, dz);
        this.ultraDecorGroup.add(rk);
      }
    }

    // 🪸 Mercan Plajı: Colorful translucent underwater coral reef patches peeking through crystal water!
    if (map.id === 'mercan_plaji') {
      const coralCols = ['#fb7185', '#fb923c', '#c084fc', '#2dd4bf', '#f472b6'];
      for (let i = 0; i < 16; i++) {
        const cx = 130 + ((i * 239) % (WORLD_W - 260));
        const cz = (map.beach ? map.beach.sandY + 55 : 140) + ((i * 157) % 340);
        const cm = new THREE.Mesh(
          this._sharedGeo.plane,
          new THREE.MeshBasicMaterial({
            map: this.mistTex,
            color: coralCols[i % coralCols.length],
            transparent: true,
            opacity: 0.34,
            depthWrite: false
          })
        );
        cm.scale.setScalar(42 + (i % 3) * 18);
        cm.position.set(cx, 1.52, cz);
        this.ultraDecorGroup.add(cm);
      }
    }

    // 9. 🕊️ Circling Coastal Seabirds high above sunny/breezy arenas (clean curved V-wings!)
    if (map.id !== 'volkanik_resif' && map.id !== 'hayalet_sis') {
      const wingMat = new THREE.MeshBasicMaterial({ color: '#f8fafc', side: THREE.DoubleSide });
      const wingGeo = new THREE.PlaneGeometry(11, 3.2);
      wingGeo.rotateX(-Math.PI / 2);
      for (let b = 0; b < 4; b++) {
        const bg = new THREE.Group();
        const lw = new THREE.Mesh(wingGeo, wingMat);
        lw.position.x = -5.2;
        const rw = new THREE.Mesh(wingGeo, wingMat);
        rw.position.x = 5.2;
        bg.add(lw);
        bg.add(rw);
        this.ultraDecorGroup.add(bg);
        this.horizonBirds.push({
          group: bg,
          lw,
          rw,
          cx: WORLD_W * (0.25 + (b % 2) * 0.5),
          cz: WORLD_H * (0.28 + Math.floor(b / 2) * 0.44),
          rx: 260 + b * 65,
          rz: 170 + b * 45,
          alt: 125 + b * 18,
          speed: (b % 2 === 0 ? 1 : -1) * (0.22 + b * 0.04),
          phase: b * 1.9
        });
      }
    }

    // 10. 🐋 Deep Underwater Leviathan Silhouette gliding slowly beneath the waves
    const levTex = (() => {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 128;
      const ctx = c.getContext('2d');
      ctx.fillStyle = 'rgba(2, 14, 28, 0.34)';
      ctx.beginPath();
      ctx.ellipse(135, 64, 72, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(64, 64);
      ctx.lineTo(18, 36);
      ctx.lineTo(34, 64);
      ctx.lineTo(18, 92);
      ctx.closePath();
      ctx.fill();
      // Pectoral fins
      ctx.beginPath();
      ctx.ellipse(152, 34, 14, 26, -0.45, 0, Math.PI * 2);
      ctx.ellipse(152, 94, 14, 26, 0.45, 0, Math.PI * 2);
      ctx.fill();
      const t = new THREE.CanvasTexture(c);
      t.needsUpdate = true;
      t.userData.owned = true; // bu haritaya ait — harita temizlenirken dispose edilir
      return t;
    })();
    const levMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(170, 85),
      new THREE.MeshBasicMaterial({ map: levTex, transparent: true, opacity: 0.42, depthWrite: false })
    );
    levMesh.rotation.x = -Math.PI / 2;
    levMesh.position.set(WORLD_W * 0.5, 1.45, WORLD_H * 0.5);
    this.ultraDecorGroup.add(levMesh);
    this.deepShadow = { mesh: levMesh, angle: 0.4 };
  }

  // ============================================================
  // 🏊‍♂️ 6 DISTINCT 3D SWIMMING HUMANS HOLDING THEIR REAL 2 ITEMS!
  // ============================================================
  _createHandheldItem3D(itemId) {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: '#7c3f17', roughness: 0.72 });
    const steel = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.28, metalness: 0.72 });
    const darkIron = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.38, metalness: 0.65 });
    const gold = new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.25, metalness: 0.8 });

    switch (itemId) {
      case 'harpoon_cannon': {
        // 🎯 Zıpkın Topu: Uzun çelik zıpkın + parlayan mızrak ucu!
        const stock = new THREE.Mesh(new THREE.BoxGeometry(10, 3.2, 3.2), wood);
        stock.position.x = 3;
        g.add(stock);
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, 22, 8), steel);
        rail.rotation.z = -Math.PI / 2;
        rail.position.x = 13;
        g.add(rail);
        const tip = new THREE.Mesh(new THREE.ConeGeometry(3.6, 8, 6), new THREE.MeshBasicMaterial({ color: '#38bdf8' }));
        tip.rotation.z = -Math.PI / 2;
        tip.position.x = 26;
        g.add(tip);
        break;
      }
      case 'blunderbuss': {
        // 💥 Gemi Pompalısı: Geniş ağızlı pirinç korsan pompalısı!
        const stock = new THREE.Mesh(new THREE.BoxGeometry(10, 3.8, 3.5), wood);
        stock.position.x = 3;
        g.add(stock);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 2.2, 16, 10), gold);
        barrel.rotation.z = -Math.PI / 2;
        barrel.position.x = 13;
        g.add(barrel);
        break;
      }
      case 'flare_gun': {
        // 🔥 İşaret Tabancası: Parlak kırmızı kalın fişek tabancası!
        const red = new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.4 });
        const grip = new THREE.Mesh(new THREE.BoxGeometry(3.5, 6.5, 3), darkIron);
        grip.position.set(2, -2, 0);
        g.add(grip);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.4, 13, 10), red);
        barrel.rotation.z = -Math.PI / 2;
        barrel.position.set(8, 1.2, 0);
        g.add(barrel);
        const tip = new THREE.Mesh(new THREE.SphereGeometry(2.4, 8, 8), new THREE.MeshBasicMaterial({ color: '#fde047' }));
        tip.position.set(15, 1.2, 0);
        g.add(tip);
        break;
      }
      case 'flintlock': {
        // 🔫 Korsan Tabancası: Klasik ahşap + altın şeritli çakmaklı tabanca!
        const grip = new THREE.Mesh(new THREE.BoxGeometry(5, 4.5, 2.6), wood);
        grip.position.set(2, -1.2, 0);
        g.add(grip);
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.0, 15, 8), steel);
        barrel.rotation.z = -Math.PI / 2;
        barrel.position.set(9.5, 1, 0);
        g.add(barrel);
        const band = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 2.5, 8), gold);
        band.rotation.z = -Math.PI / 2;
        band.position.set(13, 1, 0);
        g.add(band);
        break;
      }
      case 'hand_cannon': {
        // 💣 Kısa Namlu Top: İri demir el topu + parlayan fitil!
        const body = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 3.6, 15, 10), darkIron);
        body.rotation.z = -Math.PI / 2;
        body.position.x = 9;
        g.add(body);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(4.3, 0.9, 6, 12), gold);
        ring.rotation.y = Math.PI / 2;
        ring.position.x = 15.5;
        g.add(ring);
        const spark = new THREE.Mesh(new THREE.SphereGeometry(2.0, 8, 8), new THREE.MeshBasicMaterial({ color: '#fb923c' }));
        spark.position.set(3, 5.2, 0);
        g.add(spark);
        break;
      }
      case 'grapple_hook': {
        // 🪝 Çekiş Kancası: 3 çengelli çelik fırlatma kancası!
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.5, 16, 8), steel);
        shaft.rotation.z = -Math.PI / 2;
        shaft.position.x = 9;
        g.add(shaft);
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2;
          const prong = new THREE.Mesh(new THREE.ConeGeometry(1.8, 8.5, 6), gold);
          prong.position.set(15, Math.sin(a) * 4.2, Math.cos(a) * 4.2);
          prong.rotation.z = 0.85;
          prong.rotation.x = a;
          g.add(prong);
        }
        break;
      }
      case 'sonar': {
        // 📡 Denizaltı Sonarı: Parlayan mavi radar çanağı!
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 9, 8), darkIron);
        handle.rotation.z = -Math.PI / 2;
        handle.position.x = 4;
        g.add(handle);
        const dish = new THREE.Mesh(new THREE.ConeGeometry(6.5, 5, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#38bdf8', side: THREE.DoubleSide }));
        dish.rotation.z = Math.PI / 2;
        dish.position.x = 10;
        g.add(dish);
        const core = new THREE.Mesh(new THREE.SphereGeometry(2.5, 8, 8), new THREE.MeshBasicMaterial({ color: '#e0f2fe' }));
        core.position.x = 11.5;
        g.add(core);
        break;
      }
      case 'net_launcher':
      case 'electric_net': {
        // 🕸️/⚡ Ağ Fırlatıcı / Elektrik Ağı: Geniş namlulu ağ tüfeği!
        const col = itemId === 'electric_net' ? '#38bdf8' : '#2dd4bf';
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 2.2, 15, 10), darkIron);
        tube.rotation.z = -Math.PI / 2;
        tube.position.x = 9;
        g.add(tube);
        const coil = new THREE.Mesh(new THREE.TorusGeometry(4.2, 1.0, 8, 12), new THREE.MeshBasicMaterial({ color: col }));
        coil.rotation.y = Math.PI / 2;
        coil.position.x = 15.5;
        g.add(coil);
        break;
      }
      case 'anchor_trap': {
        // ⚓ Ağır Çapa: Çelik gemi çapası!
        const shank = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 17, 8), darkIron);
        shank.rotation.z = -Math.PI / 2;
        shank.position.x = 9;
        g.add(shank);
        const fluke = new THREE.Mesh(new THREE.TorusGeometry(6.5, 1.8, 8, 12, Math.PI), steel);
        fluke.rotation.z = -Math.PI / 2;
        fluke.position.x = 16;
        g.add(fluke);
        break;
      }
      case 'storm_surge': {
        // ⚡ Fırtına Hızı: Şimşekli enerji asası / şişesi!
        const bolt = new THREE.Mesh(new THREE.OctahedronGeometry(5.2, 0), new THREE.MeshBasicMaterial({ color: '#fde047' }));
        bolt.scale.set(1.6, 0.85, 0.85);
        bolt.position.x = 9;
        g.add(bolt);
        const glow = this._makeGlowSprite('#38bdf8', 22, 0.65);
        glow.position.x = 9;
        g.add(glow);
        break;
      }
      case 'gravity_bomb': {
        // 🌀 Çekim Bombası: Parlayan mor girdap küresi!
        const orb = new THREE.Mesh(new THREE.SphereGeometry(5.2, 10, 8), new THREE.MeshBasicMaterial({ color: '#c084fc' }));
        orb.position.x = 8;
        g.add(orb);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.9, 6, 14), new THREE.MeshBasicMaterial({ color: '#e879f9' }));
        ring.rotation.x = Math.PI / 3;
        ring.position.x = 8;
        g.add(ring);
        break;
      }
      case 'ink_cloud': {
        // 🦑 Mürekkep Bulutu: Mor mürekkep şişesi!
        const flask = new THREE.Mesh(new THREE.SphereGeometry(5.2, 10, 8), new THREE.MeshStandardMaterial({ color: '#4c1d95', roughness: 0.25 }));
        flask.position.x = 7.5;
        g.add(flask);
        const neck = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.2, 4.5, 8), new THREE.MeshBasicMaterial({ color: '#c084fc' }));
        neck.position.set(7.5, 5.5, 0);
        g.add(neck);
        break;
      }
      case 'flash_flare': {
        // ✨ Kör Edici Fişek: Parlayan parlak sarı-beyaz flaş çubuğu!
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 14, 8), new THREE.MeshBasicMaterial({ color: '#fef08a' }));
        stick.rotation.z = -Math.PI / 2;
        stick.position.x = 9;
        g.add(stick);
        const gl = this._makeGlowSprite('#ffffff', 22, 0.72);
        gl.position.x = 15;
        g.add(gl);
        break;
      }
      case 'decoy_buoy': {
        // 🛟 Sahte Şamandıra: Turuncu-beyaz can simidi / şamandıra!
        const torus = new THREE.Mesh(new THREE.TorusGeometry(5.5, 2.1, 8, 14), new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.4 }));
        torus.rotation.x = Math.PI / 2;
        torus.position.x = 8;
        g.add(torus);
        break;
      }
      case 'jet_stream': {
        // 🚀 Jet Akıntısı: Parlak su altı jet motoru!
        const jet = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.8, 15, 10), new THREE.MeshStandardMaterial({ color: '#06d6a0', roughness: 0.3, metalness: 0.4 }));
        jet.rotation.z = -Math.PI / 2;
        jet.position.x = 9;
        g.add(jet);
        const noz = new THREE.Mesh(new THREE.ConeGeometry(3.4, 6, 8), new THREE.MeshBasicMaterial({ color: '#7dd3fc' }));
        noz.rotation.z = Math.PI / 2;
        noz.position.x = 1;
        g.add(noz);
        break;
      }
      case 'sea_mine': {
        // 💣 Su Altı Mayını: Dikenli kızıl deniz mayını!
        const mine = new THREE.Mesh(new THREE.OctahedronGeometry(5.8, 0), new THREE.MeshStandardMaterial({ color: '#e11d48', roughness: 0.35, metalness: 0.4 }));
        mine.position.x = 8;
        g.add(mine);
        break;
      }
      case 'buoyancy_kit': {
        // 🩹 Can Yeleği Kiti: Zümrüt yeşil ilk yardım çantası!
        const box = new THREE.Mesh(new THREE.BoxGeometry(9, 7, 5), new THREE.MeshStandardMaterial({ color: '#10b981', roughness: 0.4 }));
        box.position.x = 7.5;
        g.add(box);
        const cross1 = new THREE.Mesh(new THREE.BoxGeometry(5, 1.8, 5.4), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
        cross1.position.x = 7.5;
        g.add(cross1);
        const cross2 = new THREE.Mesh(new THREE.BoxGeometry(1.8, 5, 5.4), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
        cross2.position.x = 7.5;
        g.add(cross2);
        break;
      }
      case 'cutlass': {
        // ⚔️ Korsan Palası: Altın koruma kabzalı parlak çelik korsan palası!
        const hilt = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 5.5, 8), wood);
        hilt.position.set(2, -1, 0);
        g.add(hilt);
        const guard = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.7, 6, 10, Math.PI), gold);
        guard.rotation.z = -Math.PI / 2;
        guard.position.set(4.5, 0, 0);
        g.add(guard);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(20, 2.8, 0.9), steel);
        blade.position.set(14.5, 0.8, 0);
        blade.rotation.z = 0.08;
        g.add(blade);
        const tip = new THREE.Mesh(new THREE.ConeGeometry(1.6, 5, 4), steel);
        tip.rotation.z = -Math.PI / 2 + 0.14;
        tip.position.set(25.5, 1.8, 0);
        g.add(tip);
        break;
      }
      case 'trident': {
        // 🔱 Poseidon Mızrağı: Uzun altın sap + 3 parlayan turkuaz mızrak ucu!
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 26, 8), gold);
        shaft.rotation.z = -Math.PI / 2;
        shaft.position.x = 11;
        g.add(shaft);
        const aquaGlow = new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0284c7', emissiveIntensity: 0.65, metalness: 0.6, roughness: 0.2 });
        const cross = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 10), gold);
        cross.position.x = 23;
        g.add(cross);
        for (const pz of [-4.2, 0, 4.2]) {
          const prong = new THREE.Mesh(new THREE.ConeGeometry(1.45, pz === 0 ? 10 : 7.5, 6), aquaGlow);
          prong.rotation.z = -Math.PI / 2;
          prong.position.set(pz === 0 ? 28.5 : 27, 0, pz);
          g.add(prong);
        }
        break;
      }
      case 'heavy_oar': {
        // 🪵 Dev Kürek: Kalın ahşap sap + demir şeritli geniş kürek palası!
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 18, 8), wood);
        pole.rotation.z = -Math.PI / 2;
        pole.position.x = 7;
        g.add(pole);
        const paddle = new THREE.Mesh(new THREE.BoxGeometry(14, 1.8, 7.6), new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.65 }));
        paddle.position.x = 21;
        g.add(paddle);
        const band = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 8.0), darkIron);
        band.position.x = 15.5;
        g.add(band);
        break;
      }
      case 'coral_dagger': {
        // 🗡️ Dalgıç Hançeri: Mercan kabzalı parlayan turkuaz dalgıç bıçağı!
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 5, 8), new THREE.MeshStandardMaterial({ color: '#f43f5e', roughness: 0.5 }));
        grip.rotation.z = -Math.PI / 2;
        grip.position.x = 3;
        g.add(grip);
        const blade = new THREE.Mesh(
          new THREE.ConeGeometry(2.2, 14, 4),
          new THREE.MeshStandardMaterial({ color: '#5eead4', emissive: '#14b8a6', emissiveIntensity: 0.55, metalness: 0.7, roughness: 0.2 })
        );
        blade.rotation.z = -Math.PI / 2;
        blade.position.x = 12;
        g.add(blade);
        break;
      }
      case 'mirror_shield': {
        // 🪞 Ayna Kalkanı: Parlayan altıgen ayna kalkan!
        const sh = new THREE.Mesh(
          new THREE.CylinderGeometry(8.5, 8.5, 2.2, 6),
          new THREE.MeshStandardMaterial({ color: '#e0f2fe', emissive: '#38bdf8', emissiveIntensity: 0.35, metalness: 0.9, roughness: 0.12 })
        );
        sh.rotation.z = Math.PI / 2;
        sh.position.x = 9;
        g.add(sh);
        break;
      }
      case 'kelp_trail': {
        // 🌿 Yosun İzi: Parlak yeşil deniz yosunu demeti!
        const kelpMat = new THREE.MeshStandardMaterial({ color: '#22c55e', roughness: 0.65 });
        for (let k = -1; k <= 1; k++) {
          const leaf = new THREE.Mesh(new THREE.ConeGeometry(2.6, 13, 6), kelpMat);
          leaf.rotation.z = -Math.PI / 2 + k * 0.25;
          leaf.position.set(9, k * 2, k * 2.5);
          g.add(leaf);
        }
        break;
      }
      default: {
        const orb = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 8), gold);
        orb.position.x = 8;
        g.add(orb);
      }
    }
    return g;
  }

  _syncHandheldItems(rig, p) {
    const items = p.items || [];
    const slots = [
      { idx: 0, hand: rig.rightHand, key: 'handItem0' },
      { idx: 1, hand: rig.leftHand, key: 'handItem1' }
    ];
    for (const s of slots) {
      const it = items[s.idx];
      const wantId = it ? it.id : null;
      if (rig[s.key]?.id !== wantId) {
        while (s.hand.children.length > 0) this._removeFrom(s.hand, s.hand.children[0]);
        if (wantId) {
          const mesh = this._createHandheldItem3D(wantId);
          s.hand.add(mesh);
          rig[s.key] = { id: wantId, mesh };
        } else {
          rig[s.key] = null;
        }
      }
      if (rig[s.key]?.mesh) {
        rig[s.key].mesh.visible = Boolean(it && it.usesLeft > 0 && !(it.longCd && it.cd > 0));
      }
    }
  }

  _createCharRig(charId, hullHex, roleHex, hasCustomSkin = false) {
    const root = new THREE.Group();

    // Soft underwater contact shadow + lively white swimming ripple collar
    const shadow = this._makeContactShadow(27, 0.56);
    root.add(shadow);

    const swimCollar = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 54),
      new THREE.MeshBasicMaterial({ map: this.shoreFoamTex, color: '#e6fbff', transparent: true, opacity: 0.44, depthWrite: false })
    );
    swimCollar.rotation.x = -Math.PI / 2;
    swimCollar.position.y = 2.05;
    root.add(swimCollar);

    // Subtle crisp role ring right above wave crests for instant team readability
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(21, 24.2, 32),
      new THREE.MeshBasicMaterial({ color: roleHex, transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 3.5;
    root.add(ring);

    const shield = new THREE.Mesh(
      new THREE.SphereGeometry(28, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.24, depthWrite: false })
    );
    shield.position.y = 14;
    shield.visible = false;
    root.add(shield);

    const mirrorDome = new THREE.Mesh(
      new THREE.IcosahedronGeometry(30, 1),
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', wireframe: true, transparent: true, opacity: 0.78, depthWrite: false })
    );
    mirrorDome.position.y = 14;
    mirrorDome.visible = false;
    root.add(mirrorDome);

    const shockCage = new THREE.Mesh(
      new THREE.IcosahedronGeometry(26, 0),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', wireframe: true, transparent: true, opacity: 0.85, depthWrite: false })
    );
    shockCage.position.y = 14;
    shockCage.visible = false;
    root.add(shockCage);

    const aura = new THREE.Mesh(
      new THREE.RingGeometry(27, 32, 32),
      new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
    );
    aura.rotation.x = -Math.PI / 2;
    aura.position.y = 3.8;
    aura.visible = false;
    root.add(aura);

    const body = new THREE.Group();
    root.add(body);

    if (CHAR_GLB[charId] && this.models['char_' + charId]) {
      return this._finishGlbCharRig({ root, body, ring, shield, mirrorDome, shockCage, aura, swimCollar, charId, hullHex, roleHex, hasCustomSkin });
    }

    const suitColor = hasCustomSkin ? hullHex : (charId === 'fenerci' ? '#eab308' : hullHex);
    const suitMat = new THREE.MeshStandardMaterial({ color: suitColor, roughness: 0.45, metalness: 0.08 });
    const skinTone = charId === 'hayalet' ? '#a5f3fc' : '#f6c39b';
    const skinMat = new THREE.MeshStandardMaterial({
      color: skinTone,
      roughness: 0.55,
      emissive: charId === 'hayalet' ? '#0891b2' : '#000000',
      emissiveIntensity: charId === 'hayalet' ? 0.35 : 0
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5 });

    // 🏊‍♂️ Swimmer Upper Torso & Broad Shoulders (treading/swimming naturally in water!)
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(9.8, 8.8, 15, 14), suitMat);
    torso.scale.set(0.84, 1, 1.28);
    torso.position.set(0, 6.2, 0);
    torso.castShadow = true;
    body.add(torso);

    // Life-vest / Wetsuit chest collar (clean contoured shoulders, no boxy slab!)
    const vest = new THREE.Mesh(
      new THREE.CylinderGeometry(10.4, 9.6, 7.5, 14),
      new THREE.MeshStandardMaterial({ color: roleHex, roughness: 0.42 })
    );
    vest.scale.set(0.88, 1, 1.32);
    vest.position.set(0.3, 8.2, 0);
    body.add(vest);

    // Expressive Stylized Head (facing +X!)
    const headGroup = new THREE.Group();
    headGroup.position.set(2, 21.5, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(9.2, 16, 14), skinMat);
    head.castShadow = true;
    headGroup.add(head);

    // Expressive Cartoon Eyes with white sclera + crisp pupils facing +X
    const scleraMat = new THREE.MeshBasicMaterial({ color: charId === 'hayalet' ? '#67e8f9' : '#ffffff' });
    const pupilMat = new THREE.MeshBasicMaterial({ color: '#0f172a' });
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8), scleraMat);
      eye.position.set(8.0, 1.2, s * 3.4);
      headGroup.add(eye);
      if (charId !== 'hayalet') {
        const pup = new THREE.Mesh(new THREE.SphereGeometry(1.15, 8, 8), pupilMat);
        pup.position.set(9.5, 1.2, s * 3.4);
        headGroup.add(pup);
      }
    }

    // Snorkel tube (pops upright when diving underwater!)
    const snorkel = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.1, 16, 8),
      new THREE.MeshBasicMaterial({ color: '#38bdf8' })
    );
    snorkel.position.set(1, 10, -7.2);
    snorkel.visible = false;
    headGroup.add(snorkel);

    const animParts = { swimCollar, snorkel };

    // 🎭 6 ICONIC SWIMMER COSTUMES & HEADPIECES!
    if (charId === 'kaptan') {
      // ⚓ Kaptan Kara: Şık geniş kenarlı korsan şapkası + kırmızı bandana + altın kurdele + gür sakal!
      const hatMat = new THREE.MeshStandardMaterial({ color: '#1c1917', roughness: 0.6 });
      const goldTrim = new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.3, metalness: 0.65 });
      const band = new THREE.Mesh(new THREE.TorusGeometry(9.1, 1.7, 8, 16), new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.5 }));
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 5.5, 0);
      headGroup.add(band);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(13.8, 14.4, 2.2, 16), hatMat);
      brim.scale.set(1.05, 1, 1.25);
      brim.position.set(-0.5, 7.6, 0);
      brim.castShadow = true;
      headGroup.add(brim);
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(7.8, 9.6, 6.8, 14), hatMat);
      crown.position.set(-0.5, 11.4, 0);
      headGroup.add(crown);
      const ribbon = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.6, 1.8, 14), goldTrim);
      ribbon.position.set(-0.5, 9.2, 0);
      headGroup.add(ribbon);
      const beard = new THREE.Mesh(new THREE.SphereGeometry(6.2, 10, 8), hatMat);
      beard.scale.set(0.75, 0.85, 1.08);
      beard.position.set(5.4, -4.8, 0);
      headGroup.add(beard);
      // Altın apoletler (yukarıdan bakınca omuzlarda iki parlak altın disk — anında "Kaptan" okunur)
      for (const s of [-1, 1]) {
        const ep = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.2, 1.6, 12), goldTrim);
        ep.position.set(0.8, 13.4, s * 11.2);
        body.add(ep);
        for (let f = 0; f < 4; f++) {
          const fringe = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 2.6, 4), goldTrim);
          fringe.position.set(-2.4 + f * 1.6, 11.9, s * 14.6);
          body.add(fringe);
        }
      }
      // Arkada dalgalanan uzun kaptan paltosu kuyruğu
      const coatTail = new THREE.Group();
      coatTail.position.set(-7.5, 9.5, 0);
      const coatGeo = new THREE.BoxGeometry(13, 1.4, 15);
      coatGeo.translate(-6.5, 0, 0);
      const coat = new THREE.Mesh(coatGeo, new THREE.MeshStandardMaterial({ color: '#7f1d1d', roughness: 0.6 }));
      coat.rotation.z = 0.35;
      coatTail.add(coat);
      body.add(coatTail);
      animParts.coatTail = coatTail;
    } else if (charId === 'kopekbaligi') {
      // 🦈 Köpekbalığı: Köpekbalığı kapüşonu + sırt yüzgeci!
      const hoodMat = new THREE.MeshStandardMaterial({ color: hasCustomSkin ? hullHex : '#2563eb', roughness: 0.35 });
      const hood = new THREE.Mesh(new THREE.SphereGeometry(10.3, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.68), hoodMat);
      hood.rotation.z = 0.25;
      headGroup.add(hood);
      const dorsal = new THREE.Mesh(new THREE.ConeGeometry(4.2, 14, 8), hoodMat);
      dorsal.position.set(-4.5, 12.5, 0);
      dorsal.rotation.z = 0.45;
      dorsal.scale.set(1.2, 1, 0.36);
      headGroup.add(dorsal);
      const tailFin = new THREE.Mesh(new THREE.ConeGeometry(4.5, 13, 8), hoodMat);
      tailFin.position.set(-12, 4.5, 0);
      tailFin.rotation.z = 1.2;
      tailFin.scale.set(0.8, 1, 0.35);
      body.add(tailFin);
      animParts.tail = tailFin;
      // Sırtta büyük köpekbalığı yüzgeci (yukarıdan net üçgen siluet) + beyaz karın şeridi
      const backFin = new THREE.Mesh(new THREE.ConeGeometry(6.2, 17, 4), hoodMat);
      backFin.scale.set(1.35, 1, 0.3);
      backFin.rotation.z = 0.5;
      backFin.position.set(-6.5, 16, 0);
      backFin.castShadow = true;
      body.add(backFin);
      animParts.backFin = backFin;
      const belly = new THREE.Mesh(
        new THREE.CylinderGeometry(6.2, 5.6, 12, 10),
        new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.5 })
      );
      belly.scale.set(0.5, 1, 1.1);
      belly.position.set(6.4, 6, 0);
      body.add(belly);
    } else if (charId === 'hayalet') {
      // 👻 Sis Hayaleti: Gizemli hayalet dalgıç kapüşonu + parlayan gözler!
      const cloakMat = new THREE.MeshStandardMaterial({ color: hasCustomSkin ? hullHex : '#0f766e', roughness: 0.5, transparent: true, opacity: 0.9 });
      const hood = new THREE.Mesh(new THREE.ConeGeometry(12.2, 16, 10), cloakMat);
      hood.position.set(-1.5, 9.5, 0);
      hood.rotation.z = 0.28;
      headGroup.add(hood);
      const gHalo = this._makeGlowSprite('#67e8f9', 26, 0.55);
      gHalo.position.set(7, 2, 0);
      headGroup.add(gHalo);
      // Yarı saydam, titreşen hayalet beden + arkada süzülen sis kuyruğu
      suitMat.transparent = true;
      suitMat.opacity = 0.62;
      skinMat.transparent = true;
      skinMat.opacity = 0.8;
      animParts.ghostMats = [suitMat, skinMat, cloakMat];
      animParts.wisps = [];
      for (let w = 0; w < 4; w++) {
        const wisp = this._makeGlowSprite(w % 2 ? '#caf0f8' : '#67e8f9', 30 - w * 4, 0.7 - w * 0.1);
        wisp.position.set(-12 - w * 7.5, 7 - w * 1.2, 0);
        body.add(wisp);
        animParts.wisps.push(wisp);
      }
    } else if (charId === 'fenerci') {
      // 🔦 Fenerci: Sarı yağmurluk şapkası + alında parlayan kafa feneri!
      const rainMat = new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.38 });
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 14.5, 2.4, 14), rainMat);
      brim.position.set(-0.5, 7.5, 0);
      headGroup.add(brim);
      const top = new THREE.Mesh(new THREE.SphereGeometry(9.2, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), rainMat);
      top.position.set(0, 7.8, 0);
      headGroup.add(top);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(3.4, 10, 8), new THREE.MeshBasicMaterial({ color: '#fef08a' }));
      lamp.position.set(9.5, 5.5, 0);
      headGroup.add(lamp);
      const lampGlow = this._makeGlowSprite('#fde047', 34, 0.8);
      lampGlow.position.set(11, 5.5, 0);
      headGroup.add(lampGlow);
      animParts.lamp = lamp;
      animParts.lampGlow = lampGlow;
      // Suya düşen ileri fener ışık konisi (geniş görüş pasifini görselleştirir)
      const beamGeo = new THREE.CircleGeometry(115, 20, -0.3, 0.6);
      beamGeo.rotateX(-Math.PI / 2);
      const beam = new THREE.Mesh(
        beamGeo,
        new THREE.MeshBasicMaterial({ map: this.glowTex, color: '#fde68a', transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      beam.position.set(0, 2.6, 0);
      root.add(beam);
      animParts.beam = beam;
    } else if (charId === 'ahtapot') {
      // 🐙 Ahtapot: Mor ahtapot şapkası + sırtta sallanan 4 dokunaç!
      const octoMat = new THREE.MeshStandardMaterial({ color: hasCustomSkin ? hullHex : '#9333ea', roughness: 0.32 });
      const cap = new THREE.Mesh(new THREE.SphereGeometry(10.8, 14, 12), octoMat);
      cap.scale.set(1.05, 0.85, 1.05);
      cap.position.set(-0.5, 8.2, 0);
      headGroup.add(cap);
      for (const s of [-1, 1]) {
        const ce = new THREE.Mesh(new THREE.SphereGeometry(2.1, 8, 8), new THREE.MeshBasicMaterial({ color: '#fef08a' }));
        ce.position.set(8.5, 9.2, s * 4.2);
        headGroup.add(ce);
      }
      animParts.tentacles = [];
      // 6 dokunaç, arkada geniş bir yelpaze açar (yukarıdan net "ahtapot" siluet)
      for (let k = 0; k < 6; k++) {
        const a = ((k - 2.5) / 5) * 1.9;
        const tg = new THREE.Group();
        tg.position.set(-7, 6, 0);
        tg.rotation.y = a;
        const arm = new THREE.Mesh(this._sharedGeo.tentacle, octoMat);
        arm.scale.setScalar(k === 0 || k === 5 ? 0.6 : 0.72);
        tg.add(arm);
        body.add(tg);
        animParts.tentacles.push({ group: tg, baseA: a, idx: k });
      }
    } else {
      // 🌊 Dalga Binicisi: Sörf gözlüğü + dalgalanan bandana!
      const bandMat = new THREE.MeshBasicMaterial({ color: hasCustomSkin ? hullHex : '#06d6a0' });
      const band = new THREE.Mesh(new THREE.TorusGeometry(9.2, 1.9, 8, 16), bandMat);
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 4.5, 0);
      headGroup.add(band);
      const goggles = new THREE.Mesh(new THREE.BoxGeometry(4.5, 4.2, 12.5), new THREE.MeshBasicMaterial({ color: '#38bdf8' }));
      goggles.position.set(8.2, 4.2, 0);
      headGroup.add(goggles);
      // 🏄 Sörf tahtası: yavaşken üstünde kürek çeker, hızlanınca ayağa kalkıp dalga sürer
      const board = new THREE.Group();
      const boardMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.35 });
      const deck = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 1.8, 18), boardMat);
      deck.scale.set(3.4, 1, 1);
      board.add(deck);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(46, 2, 2.6), new THREE.MeshBasicMaterial({ color: hasCustomSkin ? hullHex : '#06d6a0' }));
      board.add(stripe);
      const fin = new THREE.Mesh(new THREE.ConeGeometry(2.4, 5, 4), darkMat);
      fin.position.set(-20, -2.6, 0);
      fin.rotation.x = Math.PI;
      fin.scale.set(1, 1, 0.3);
      board.add(fin);
      board.position.set(-1, 3.6, 0);
      root.add(board);
      animParts.board = board;
    }
    body.add(headGroup);

    // ⭐ Sersemleme yıldızları (başın üstünde döner) — tüm çarlarda ortak
    const stunStars = new THREE.Group();
    stunStars.position.set(2, 36, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: '#fde047' });
    for (let k = 0; k < 3; k++) {
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(2.6, 0), starMat);
      const a = (k / 3) * Math.PI * 2;
      star.position.set(Math.cos(a) * 11, 0, Math.sin(a) * 11);
      stunStars.add(star);
    }
    stunStars.visible = false;
    root.add(stunStars);
    animParts.stunStars = stunStars;

    // 💪 Natural Bent RIGHT & LEFT ARMS (angled comfortably inward holding Slot 0 & Slot 1!)
    const makeArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(1.5, 10.5, side * 12.5);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(3.6, 8, 8), suitMat);
      shoulder.add(cap);
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 2.7, 9.5, 8), skinMat);
      upper.rotation.z = -Math.PI / 2;
      upper.position.set(4.5, -0.5, side * 1.2);
      upper.rotation.y = -side * 0.22;
      upper.castShadow = true;
      shoulder.add(upper);
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.4, 8.5, 8), skinMat);
      fore.rotation.z = -Math.PI / 2;
      fore.position.set(11, -0.2, side * 0.4);
      fore.rotation.y = side * 0.18;
      shoulder.add(fore);
      const fist = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 8), skinMat);
      fist.position.set(14.5, 0, -side * 0.6);
      shoulder.add(fist);
      const handSocket = new THREE.Group();
      handSocket.position.set(15, 0, -side * 0.8);
      shoulder.add(handSocket);
      body.add(shoulder);
      return { shoulder, handSocket };
    };
    const rArm = makeArm(1);
    const lArm = makeArm(-1);

    // 🦵 Underwater kicking legs angled DOWN into the sea (never floating/planking in mid-air!)
    const makeLeg = (side) => {
      const hip = new THREE.Group();
      hip.position.set(-4, -2.5, side * 4.6);
      hip.rotation.z = 0.55; // angled downward into the water!
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.0, 11, 8), suitMat);
      leg.rotation.z = Math.PI / 2;
      leg.position.x = -5.5;
      hip.add(leg);
      const flipper = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.2, 4.2), darkMat);
      flipper.position.set(-12, 0, 0);
      hip.add(flipper);
      body.add(hip);
      return hip;
    };
    const rightLeg = makeLeg(1);
    const leftLeg = makeLeg(-1);

    // 🚩 Mini Waving Role/Crown Pennant Flag behind shoulder for clear team ID!
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.7, 15, 6),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4 })
    );
    pole.position.set(-9, 22, -7);
    body.add(pole);
    const flagGeo = new THREE.PlaneGeometry(13, 6.2, 4, 1);
    flagGeo.translate(-6.5, 0, 0);
    const flagMesh = new THREE.Mesh(flagGeo, new THREE.MeshBasicMaterial({ color: roleHex, side: THREE.DoubleSide }));
    flagMesh.position.set(-9, 28, -7);
    body.add(flagMesh);
    animParts.flag = flagMesh;
    animParts.rightArm = rArm.shoulder;
    animParts.leftArm = lArm.shoulder;
    animParts.rightLeg = rightLeg;
    animParts.leftLeg = leftLeg;
    animParts.head = headGroup;

    // Malzemelerin kendi parıltısını sakla (vuruş parlaması bitince buna geri dönülür)
    body.traverse((obj) => {
      if (obj.isMesh && obj.material?.emissive && obj.material.userData.baseE === undefined) {
        obj.material.userData.baseE = obj.material.emissive.getHex();
        obj.material.userData.baseEI = obj.material.emissiveIntensity;
      }
    });

    return {
      root,
      body,
      ring,
      shield,
      mirrorDome,
      shockCage,
      aura,
      rightHand: rArm.handSocket,
      leftHand: lArm.handSocket,
      handItem0: null,
      handItem1: null,
      animParts,
      charId,
      hullHex,
      roleHex,
      hasCustomSkin,
      modelsReady: this.modelsReady,
      diveY: 0,
      bankAngle: 0
    };
  }

  // ============================================================
  // 🧍 GLB ÇAR GÖVDESİ (Kenney Mini Characters) — kemik + AnimationMixer
  // Eski rig ile aynı arayüz: root/body/ring/shield/... + rightHand/leftHand soketleri.
  // ============================================================
  // Palet dokusunda kostüm hücrelerini kostüm rengine boyar (gradyan/ışık korunur). Doku önbelleklenir, asla dispose edilmez.
  _charSuitTexture(srcMap, cells, hex) {
    if (!srcMap?.image || !cells?.length) return srcMap;
    this._suitTexCache = this._suitTexCache || new Map();
    const key = srcMap.uuid + '|' + cells.join(';') + '|' + hex;
    const hit = this._suitTexCache.get(key);
    if (hit) return hit;
    try {
      const img = srcMap.image;
      const W = img.width;
      const H = img.height;
      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const tint = new THREE.Color(hex);
      const tr = tint.r * 255;
      const tg = tint.g * 255;
      const tb = tint.b * 255;
      const cw = W / 16;
      const chh = H / 4;
      for (const [cx, cy] of cells) {
        const data = ctx.getImageData(cx * cw, cy * chh, cw, chh);
        const px = data.data;
        let sum = 0;
        for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
        const avg = Math.max(1, sum / (px.length / 4));
        for (let i = 0; i < px.length; i += 4) {
          const l = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) / avg;
          const k = Math.max(0.55, Math.min(1.35, l));
          px[i] = Math.min(255, tr * k);
          px[i + 1] = Math.min(255, tg * k);
          px[i + 2] = Math.min(255, tb * k);
        }
        ctx.putImageData(data, cx * cw, cy * chh);
      }
      const tex = new THREE.CanvasTexture(cv);
      tex.flipY = srcMap.flipY;
      tex.colorSpace = srcMap.colorSpace;
      tex.magFilter = srcMap.magFilter;
      tex.minFilter = srcMap.minFilter;
      tex.wrapS = srcMap.wrapS;
      tex.wrapT = srcMap.wrapT;
      tex.anisotropy = srcMap.anisotropy;
      this._suitTexCache.set(key, tex);
      return tex;
    } catch (e) {
      return srcMap;
    }
  }

  // filter: 'full' | 'noarms' (kollar üst katmandan gelir) | 'arms' (sadece kollar)
  _glbClip(modelKey, name, filter = 'full') {
    this._glbClipCache = this._glbClipCache || {};
    const ck = modelKey + '|' + name + '|' + filter;
    if (this._glbClipCache[ck] !== undefined) return this._glbClipCache[ck];
    const src = (this.modelAnims?.[modelKey] || []).find(c => c.name === name) || null;
    let clip = src;
    if (src && filter !== 'full') {
      const isArm = (t) => /^arm-(left|right)\./.test(t.name);
      const tracks = src.tracks.filter(t => (filter === 'arms' ? isArm(t) : !isArm(t)));
      clip = new THREE.AnimationClip(src.name + '|' + filter, src.duration, tracks);
    }
    this._glbClipCache[ck] = clip;
    return clip;
  }

  // Katman başına tek aktif klip; değişince yumuşak geçiş. name=null → katmanı söndür.
  _glbPlay(rig, layer, name, filter, timeScale = 1, fade = 0.2) {
    const g = rig.glb;
    const cur = g.layers[layer];
    const id = name ? name + '|' + filter : null;
    if (cur && cur.id === id) {
      cur.action.timeScale = timeScale;
      return;
    }
    if (cur) cur.action.fadeOut(fade);
    if (!name) {
      g.layers[layer] = null;
      return;
    }
    const clip = this._glbClip(g.modelKey, name, filter);
    if (!clip) {
      g.layers[layer] = null;
      return;
    }
    const action = g.mixer.clipAction(clip);
    action.reset();
    action.enabled = true;
    action.setEffectiveTimeScale(timeScale);
    action.setEffectiveWeight(1);
    if (cur) action.fadeIn(fade);
    action.play();
    g.layers[layer] = { id, action };
  }

  _finishGlbCharRig({ root, body, ring, shield, mirrorDome, shockCage, aura, swimCollar, charId, hullHex, roleHex, hasCustomSkin }) {
    const cfg = CHAR_GLB[charId];
    const modelKey = 'char_' + charId;
    const tmpl = this.models[modelKey];
    // Tüm Mini Characters aynı gövde ölçüsünde (baş üstü ≈ 0.67); saç/şapka yüksekliğine göre ölçeklenmesin
    const s = CHAR_GLB_HEIGHT / 0.67;
    const model = cloneSkinned(tmpl);
    model.scale.setScalar(s);

    // Rig başına tek malzeme (vuruş parlaması diğer oyunculara sızmasın) + kostüm rengi dokusu
    let rigMat = null;
    model.traverse((o) => {
      if (!o.isMesh) return;
      if (!rigMat) {
        rigMat = o.material.clone();
        rigMat.userData = {};
        const suitHex = (cfg.defaultSuit && !hasCustomSkin) ? cfg.defaultSuit : hullHex;
        rigMat.map = this._charSuitTexture(o.material.map, cfg.suitCells, suitHex);
        rigMat.roughness = 0.62;
        rigMat.metalness = 0;
        rigMat.envMapIntensity = 0.75;
      }
      o.material = rigMat;
      o.castShadow = true;
      o.receiveShadow = false;
      o.frustumCulled = false;
    });

    // Kenney modelleri +Z'ye bakar; eski rig +X'e bakıyordu → 90° çevir. Ayaklar gövde orijininin 13.2 altında
    // (karada ayak = zemin, suda bel hizası suyun içinde kalır).
    const wrap = new THREE.Group();
    wrap.rotation.y = Math.PI / 2;
    wrap.position.y = -13.2;
    wrap.add(model);
    body.add(wrap);

    const bones = {};
    model.traverse((o) => { if (o.isBone) bones[o.name] = o; });

    const animParts = { swimCollar };
    if (bones.head && bones.torso) {
      this._glbCharAccessories({ charId, bones, body, root, animParts, hullHex, hasCustomSkin, rigMat });
    }

    // Eşya soketleri gövde uzayında durur (eşyalar +X'e bakacak şekilde modellenmiş); her kare el kemiğine taşınır
    const rightHand = new THREE.Group();
    const leftHand = new THREE.Group();
    body.add(rightHand, leftHand);

    // ⭐ Sersemleme yıldızları
    const stunStars = new THREE.Group();
    stunStars.position.set(2, 36, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: '#fde047' });
    for (let k = 0; k < 3; k++) {
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(2.6, 0), starMat);
      const a = (k / 3) * Math.PI * 2;
      star.position.set(Math.cos(a) * 11, 0, Math.sin(a) * 11);
      stunStars.add(star);
    }
    stunStars.visible = false;
    root.add(stunStars);
    animParts.stunStars = stunStars;

    // 🚩 Takım flaması (omuz arkası)
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.7, 15, 6),
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4 })
    );
    pole.position.set(-9, 22, -7);
    body.add(pole);
    const flagGeo = new THREE.PlaneGeometry(13, 6.2, 4, 1);
    flagGeo.translate(-6.5, 0, 0);
    const flagMesh = new THREE.Mesh(flagGeo, new THREE.MeshBasicMaterial({ color: roleHex, side: THREE.DoubleSide }));
    flagMesh.position.set(-9, 28, -7);
    body.add(flagMesh);
    animParts.flag = flagMesh;

    body.traverse((obj) => {
      if (obj.isMesh && obj.material?.emissive && obj.material.userData.baseE === undefined) {
        obj.material.userData.baseE = obj.material.emissive.getHex();
        obj.material.userData.baseEI = obj.material.emissiveIntensity;
      }
    });

    const rig = {
      root,
      body,
      ring,
      shield,
      mirrorDome,
      shockCage,
      aura,
      rightHand,
      leftHand,
      handItem0: null,
      handItem1: null,
      animParts,
      charId,
      hullHex,
      roleHex,
      hasCustomSkin,
      modelsReady: this.modelsReady,
      diveY: 0,
      bankAngle: 0,
      glb: { modelKey, model, wrap, bones, mixer: new THREE.AnimationMixer(model), layers: { base: null, arms: null } }
    };
    // Başlangıç pozu (statik kopyalar / batan çar T-pozunda kalmasın)
    this._glbPlay(rig, 'base', 'idle', 'full', 1, 0);
    rig.glb.mixer.update(0.01);
    this._glbSyncHands(rig);
    return rig;
  }

  // 🎭 Çara özel aksesuarlar. Kemiğe takılanlar model biriminde (baş üstü ≈ 0.33, ön = +Z),
  // gövdeye takılanlar (parıltı sprite'ları, dokunaçlar) dünya biriminde (ön = +X, ayak = -13.2).
  _glbCharAccessories({ charId, bones, body, root, animParts, hullHex, hasCustomSkin, rigMat }) {
    const head = bones.head;
    const torso = bones.torso;
    const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, ...extra });

    if (charId === 'kaptan') {
      // ⚓ Üç köşeli korsan şapkası (yukarıdan bakınca net üçgen) + altın şerit + altın apoletler
      const hatMat = std('#1c1917', { roughness: 0.6 });
      const goldMat = std('#fbbf24', { roughness: 0.3, metalness: 0.65 });
      const hat = new THREE.Group();
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.05, 3), hatMat);
      brim.castShadow = true;
      hat.add(brim);
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.215, 0.15, 16), hatMat);
      crown.position.y = 0.09;
      hat.add(crown);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.218, 0.222, 0.035, 16), goldMat);
      band.position.y = 0.035;
      hat.add(band);
      const badge = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), std('#f8fafc', { roughness: 0.4 }));
      badge.scale.set(1, 1, 0.5);
      badge.position.set(0, 0.09, 0.2);
      hat.add(badge);
      // Kostüm renginde tüy: yukarıdan bakınca şapka gövdeyi örtse de çarın rengi okunur
      const plume = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), std(hullHex, { roughness: 0.55 }));
      plume.scale.set(0.75, 0.55, 2.3);
      plume.position.set(0.15, 0.17, -0.1);
      plume.rotation.set(0.35, 0.25, -0.25);
      hat.add(plume);
      hat.position.set(0, 0.29, -0.01);
      hat.rotation.x = -0.08;
      head.add(hat);
      for (const sd of [-1, 1]) {
        const ep = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.068, 0.025, 12), goldMat);
        ep.position.set(sd * 0.115, 0.195, -0.005);
        torso.add(ep);
      }
    } else if (charId === 'kopekbaligi') {
      // 🦈 Köpekbalığı kapüşonu + kapüşon yüzgeci + sırt yüzgeci + kuyruk + beyaz karın
      const hoodMat = std(hasCustomSkin ? hullHex : '#2563eb', { roughness: 0.35 });
      const hood = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), hoodMat);
      hood.scale.set(0.275, 0.25, 0.27);
      hood.position.set(0, 0.17, -0.05);
      hood.rotation.x = -0.32;
      hood.castShadow = true;
      head.add(hood);
      const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.28, 4), hoodMat);
      dorsal.scale.set(0.35, 1, 1.2);
      dorsal.position.set(0, 0.47, -0.07);
      dorsal.rotation.x = -0.4;
      head.add(dorsal);
      const backFin = new THREE.Group();
      backFin.position.set(0, 0.12, -0.15);
      const bf = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 4), hoodMat);
      bf.scale.set(0.32, 1, 1.3);
      bf.rotation.x = -0.75;
      bf.position.set(0, 0.1, -0.06);
      bf.castShadow = true;
      backFin.add(bf);
      torso.add(backFin);
      animParts.backFin = backFin;
      const tail = new THREE.Group();
      tail.position.set(0, -0.06, -0.15);
      const tf = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.26, 4), hoodMat);
      tf.scale.set(0.3, 1, 1.1);
      tf.rotation.x = -1.9;
      tf.position.set(0, -0.03, -0.11);
      tail.add(tf);
      torso.add(tail);
      animParts.tail = tail;
      const belly = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.13, 0.02), std('#e2e8f0'));
      belly.position.set(0, 0.07, 0.145);
      torso.add(belly);
    } else if (charId === 'hayalet') {
      // 👻 Yarı saydam, mavi ışıltılı beden + sivri pelerin kapüşonu + yüz halesi + arkada sis kuyruğu
      const cloakMat = std(hasCustomSkin ? hullHex : '#0f766e', { transparent: true, opacity: 0.9 });
      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.44, 14), cloakMat);
      hood.position.set(0, 0.42, -0.05);
      hood.rotation.x = -0.3;
      hood.castShadow = true;
      head.add(hood);
      rigMat.transparent = true;
      rigMat.opacity = 0.62;
      rigMat.emissive = new THREE.Color('#0891b2');
      rigMat.emissiveIntensity = 0.18;
      const gHalo = this._makeGlowSprite('#67e8f9', 30, 0.28);
      gHalo.position.set(4, 14, 0);
      body.add(gHalo);
      animParts.ghostMats = [rigMat, rigMat, cloakMat];
      animParts.wisps = [];
      for (let w = 0; w < 4; w++) {
        const wisp = this._makeGlowSprite(w % 2 ? '#caf0f8' : '#67e8f9', 30 - w * 4, 0.7 - w * 0.1);
        wisp.position.set(-12 - w * 7.5, 7 - w * 1.2, 0);
        body.add(wisp);
        animParts.wisps.push(wisp);
      }
    } else if (charId === 'fenerci') {
      // 🔦 Baret üstünde kafa feneri + suya düşen ileri ışık konisi
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshBasicMaterial({ color: '#fef08a' }));
      lamp.position.set(0, 0.36, 0.24);
      head.add(lamp);
      const lampGlow = this._makeGlowSprite('#fde047', 34, 0.8);
      lampGlow.position.set(14.5, 24.4, 0);
      body.add(lampGlow);
      animParts.lamp = lamp;
      animParts.lampGlow = lampGlow;
      const beamGeo = new THREE.CircleGeometry(115, 20, -0.3, 0.6);
      beamGeo.rotateX(-Math.PI / 2);
      const beam = new THREE.Mesh(
        beamGeo,
        new THREE.MeshBasicMaterial({ map: this.glowTex, color: '#fde68a', transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      beam.position.set(0, 2.6, 0);
      root.add(beam);
      animParts.beam = beam;
    } else if (charId === 'ahtapot') {
      // 🐙 Ahtapot başlığı (sarı gözlü) + arkada yelpaze açan 6 dokunaç
      const octoMat = std(hasCustomSkin ? hullHex : '#9333ea', { roughness: 0.32 });
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), octoMat);
      cap.scale.set(0.34, 0.29, 0.32);
      cap.position.set(0, 0.24, -0.02);
      cap.castShadow = true;
      head.add(cap);
      const eyeMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });
      const pupMat = new THREE.MeshBasicMaterial({ color: '#1e1b4b' });
      for (const sd of [-1, 1]) {
        const ce = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), eyeMat);
        ce.position.set(sd * 0.11, 0.38, 0.26);
        head.add(ce);
        const pp = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), pupMat);
        pp.position.set(sd * 0.11, 0.38, 0.305);
        head.add(pp);
      }
      animParts.tentacles = [];
      for (let k = 0; k < 6; k++) {
        const a = ((k - 2.5) / 5) * 1.9;
        const tg = new THREE.Group();
        tg.position.set(-8, 2, 0);
        tg.rotation.y = a;
        const arm = new THREE.Mesh(this._sharedGeo.tentacle, octoMat);
        arm.scale.setScalar(k === 0 || k === 5 ? 0.6 : 0.72);
        tg.add(arm);
        body.add(tg);
        animParts.tentacles.push({ group: tg, baseA: a, idx: k });
      }
    } else if (charId === 'dalgabinici') {
      // 🌊 Sörf gözlüğü + kafa bandı + sörf tahtası (hızlanınca üstüne çıkıp dalga sürer)
      const bandCol = hasCustomSkin ? hullHex : '#06d6a0';
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.04, 0.42), new THREE.MeshBasicMaterial({ color: bandCol }));
      strap.position.set(0, 0.2, 0);
      head.add(strap);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.05), new THREE.MeshBasicMaterial({ color: '#38bdf8' }));
      lens.position.set(0, 0.2, 0.215);
      head.add(lens);
      const board = new THREE.Group();
      const boardMat = std('#f8fafc', { roughness: 0.35 });
      const deck = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 1.8, 18), boardMat);
      deck.scale.set(3.4, 1, 1);
      board.add(deck);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(46, 2, 2.6), new THREE.MeshBasicMaterial({ color: bandCol }));
      board.add(stripe);
      const fin = new THREE.Mesh(new THREE.ConeGeometry(2.4, 5, 4), std('#1e293b'));
      fin.position.set(-20, -2.6, 0);
      fin.rotation.x = Math.PI;
      fin.scale.set(1, 1, 0.3);
      board.add(fin);
      board.position.set(-1, 3.6, 0);
      root.add(board);
      animParts.board = board;
    }
  }

  // 🚀 Uçuş görselleri: sırtta barut fıçısı roketi + alev, suya düşen gölge, elde uçuş tabancası.
  // İlk uçuşta tembel kurulur; uçmuyorken gizlenir. Uçarken item modelleri gizlenir (itemler kilitli).
  _syncFlightRig(rig, flying) {
    if (!flying && !rig.flight) return;
    if (!rig.flight) {
      const group = new THREE.Group();
      let barrel = this.modelsReady ? this._cloneGLB('barrel', 16, 0, 0, '#8b5a2b') : null;
      if (!barrel) {
        barrel = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 15, 12), new THREE.MeshStandardMaterial({ color: '#8b5a2b', roughness: 0.7 }));
        barrel.position.y = 7.5;
      }
      const holder = new THREE.Group();
      holder.position.set(-11, -7, 0);
      holder.add(barrel);
      group.add(holder);
      const flameMat = new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(4, 14, 10), flameMat);
      flame.rotation.z = Math.PI;
      flame.position.set(-11, -14.5, 0);
      group.add(flame);
      const flameGlow = this._makeGlowSprite('#fb923c', 30, 0.85);
      flameGlow.position.set(-11, -12, 0);
      group.add(flameGlow);
      rig.body.add(group);

      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(24, 24),
        new THREE.MeshBasicMaterial({ color: '#000814', transparent: true, opacity: 0.32, depthWrite: false })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 1.4;
      rig.root.add(shadow);

      const gun = this._createHandheldItem3D('flintlock');
      rig.rightHand.add(gun);
      rig.flight = { group, flame, flameGlow, shadow, gun };
    }
    const f = rig.flight;
    f.group.visible = flying;
    f.shadow.visible = flying;
    f.gun.visible = flying;
    if (!flying) return;
    if (rig.handItem0?.mesh) rig.handItem0.mesh.visible = false;
    if (rig.handItem1?.mesh) rig.handItem1.mesh.visible = false;
    if (rig.animParts?.swimCollar) rig.animParts.swimCollar.visible = false;
    const fl = 0.8 + Math.random() * 0.4;
    f.flame.scale.set(fl, 0.85 + Math.random() * 0.45, fl);
    f.flameGlow.scale.setScalar(30 * fl);
    // Yükseldikçe gölge küçülür ve soluklaşır
    const h = Math.max(0, Math.min(1, rig.diveY / FLY_HEIGHT));
    f.shadow.scale.setScalar(1.15 - h * 0.35);
    f.shadow.material.opacity = 0.34 + (1 - h) * 0.14;
  }

  // El soketlerini (gövde uzayı) kol kemiklerinin uç noktasına taşı
  _glbSyncHands(rig) {
    const g = rig.glb;
    const armR = g.bones['arm-right'];
    const armL = g.bones['arm-left'];
    if (!armR || !armL) return;
    rig.body.updateMatrixWorld(true);
    this._tmpInv = this._tmpInv || new THREE.Matrix4();
    this._tmpV = this._tmpV || new THREE.Vector3();
    this._tmpInv.copy(rig.body.matrixWorld).invert();
    this._tmpV.set(-0.24, -0.02, 0.02).applyMatrix4(armR.matrixWorld).applyMatrix4(this._tmpInv);
    rig.rightHand.position.copy(this._tmpV);
    this._tmpV.set(0.24, -0.02, 0.02).applyMatrix4(armL.matrixWorld).applyMatrix4(this._tmpInv);
    rig.leftHand.position.copy(this._tmpV);
  }

  // Durum → klip seçimi (alt gövde + kollar ayrı katman), mixer adımı, eşya savurma ve el soketleri
  _updateGlbCharPose(rig, st, dt) {
    const g = rig.glb;
    const has0 = Boolean(rig.handItem0?.mesh?.visible);
    const has1 = Boolean(rig.handItem1?.mesh?.visible);
    let base = 'idle';
    let ts = 1;
    let fullBody = false;
    if (st.flying) {
      // 🚀 Roketle süzülme: bacaklar sarkık, iki el silahta
      this._glbPlay(rig, 'base', 'fall', 'noarms', 0.6);
      this._glbPlay(rig, 'arms', 'holding-both', 'arms', 1);
      g.mixer.update(dt);
      g.wrap.position.y += (-13.2 - g.wrap.position.y) * Math.min(1, dt * 10);
      this._glbSyncHands(rig);
      return;
    }
    if (st.stunned) { base = 'emote-no'; ts = 0.7; fullBody = true; }
    else if (st.rooted) { base = 'sprint'; ts = 1.9; fullBody = true; }
    else if (st.blind) { base = 'crouch'; fullBody = true; }
    else if (st.riding) { base = 'idle'; ts = 0.8; }
    else if (st.dashing) { base = 'sprint'; ts = 1.35; }
    else if (st.onLand) {
      if (st.spd > 230) { base = 'sprint'; ts = Math.min(1.5, st.spd / 260); }
      else if (st.spd > 28) { base = 'walk'; ts = Math.max(0.7, Math.min(1.6, st.spd / 110)); }
    } else if (st.spd > 35) {
      base = 'walk';
      ts = Math.max(0.6, Math.min(1.4, st.spd / 130));
    }
    let arms = null;
    if (!fullBody && !st.dashing) {
      if (has0 && has1) arms = 'holding-both';
      else if (has0) arms = 'holding-right';
      else if (has1) arms = 'holding-left';
    }
    this._glbPlay(rig, 'base', base, arms ? 'noarms' : 'full', ts);
    this._glbPlay(rig, 'arms', arms, 'arms', 1);
    g.mixer.update(dt);
    // Sörfte tahtanın üstüne çık (ayak ≈ tahta yüzeyi), yoksa bele kadar suda
    const wrapY = st.riding ? 1 : -13.2;
    g.wrap.position.y += (wrapY - g.wrap.position.y) * Math.min(1, dt * 10);

    // İtem kullanımı: o eldeki kol yukarı savrulur (rakip hangi itemi kullandığını görür)
    const c0 = st.castT[0] / 0.3;
    const c1 = st.castT[1] / 0.3;
    if (c0 > 0 && g.bones['arm-right']) g.bones['arm-right'].rotateZ(-Math.sin(c0 * Math.PI) * 0.9);
    if (c1 > 0 && g.bones['arm-left']) g.bones['arm-left'].rotateZ(Math.sin(c1 * Math.PI) * 0.9);
    if (st.knock > 0 && g.bones.torso) g.bones.torso.rotateX(-st.knock * 0.35);
    this._glbSyncHands(rig);
  }

  _createKrakenRig() {
    const g = new THREE.Group();

    // 🌀 Abyssal dark spinning whirlpool + churning seafoam base
    const vortex = new THREE.Mesh(
      new THREE.PlaneGeometry(175, 175),
      new THREE.MeshBasicMaterial({ map: this.mistTex, color: '#4c1d95', transparent: true, opacity: 0.72, depthWrite: false })
    );
    vortex.rotation.x = -Math.PI / 2;
    vortex.position.y = 1.8;
    g.add(vortex);

    const foamRing = new THREE.Mesh(
      new THREE.PlaneGeometry(145, 145),
      new THREE.MeshBasicMaterial({ map: this.shoreFoamTex, color: '#e879f9', transparent: true, opacity: 0.55, depthWrite: false })
    );
    foamRing.rotation.x = -Math.PI / 2;
    foamRing.position.y = 2.15;
    g.add(foamRing);

    // ⚠️ 3D Slam Telegraph Danger Ring + Expanding Red-Magenta Fill Disc!
    const warnOuter = new THREE.Mesh(
      new THREE.RingGeometry(143, 151, 48),
      new THREE.MeshBasicMaterial({ color: '#f0abfc', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
    );
    warnOuter.rotation.x = -Math.PI / 2;
    warnOuter.position.y = 2.9;
    warnOuter.visible = false;
    g.add(warnOuter);

    const warnFill = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40),
      new THREE.MeshBasicMaterial({ color: '#f43f5e', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
    );
    warnFill.rotation.x = -Math.PI / 2;
    warnFill.position.y = 2.7;
    warnFill.visible = false;
    g.add(warnFill);

    // 🔥 Enraged Vortex Pull Boundary Ring (245px)
    const rageRing = new THREE.Mesh(
      new THREE.RingGeometry(239, 245, 52),
      new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false })
    );
    rageRing.rotation.x = -Math.PI / 2;
    rageRing.position.y = 2.35;
    rageRing.visible = false;
    g.add(rageRing);

    // 🐙 Sculpted Armored Kraken Head Group (rotates toward nearest ship!)
    const headGroup = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: '#581c87', roughness: 0.28, metalness: 0.18 });
    const ridgeMat = new THREE.MeshStandardMaterial({ color: '#86198f', roughness: 0.32, metalness: 0.22 });
    const suckerMat = new THREE.MeshStandardMaterial({ color: '#f5d0fe', roughness: 0.4, emissive: '#a21caf', emissiveIntensity: 0.25 });

    // Lower bulbous head + upper towering ridged mantle crown
    const mainHead = new THREE.Mesh(new THREE.SphereGeometry(32, 18, 14), skinMat);
    mainHead.scale.set(1.06, 0.88, 1.08);
    mainHead.position.y = 22;
    mainHead.castShadow = true;
    headGroup.add(mainHead);

    const mantle = new THREE.Mesh(new THREE.SphereGeometry(26, 16, 12), ridgeMat);
    mantle.scale.set(0.92, 1.35, 1.18);
    mantle.position.set(-7, 42, 0);
    mantle.rotation.z = 0.28;
    mantle.castShadow = true;
    headGroup.add(mantle);

    // Lateral armored ear-fins & dorsal spikes
    for (const s of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.ConeGeometry(12, 34, 8), ridgeMat);
      fin.position.set(-6, 42, s * 22);
      fin.rotation.x = s * 0.72;
      fin.rotation.z = 0.35;
      fin.scale.set(0.65, 1, 0.35);
      headGroup.add(fin);
    }
    for (let k = 0; k < 4; k++) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(4.5 - k * 0.5, 14 - k * 1.2, 6), suckerMat);
      sp.position.set(-14 - k * 5, 58 - k * 6, 0);
      sp.rotation.z = 0.5 + k * 0.18;
      headGroup.add(sp);
    }

    // Fierce glowing boss eyes + dark angled brow ridges + additive eye halos!
    const eyeMat = new THREE.MeshBasicMaterial({ color: '#fde047' });
    const browMat = new THREE.MeshStandardMaterial({ color: '#3b0764', roughness: 0.4 });
    const eyeGlows = [];
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(6.8, 12, 10), eyeMat);
      eye.scale.set(0.75, 0.9, 1.15);
      eye.position.set(25, 29, s * 13);
      headGroup.add(eye);

      const pupil = new THREE.Mesh(new THREE.BoxGeometry(2.4, 7.5, 2.2), new THREE.MeshBasicMaterial({ color: '#180526' }));
      pupil.position.set(29.8, 29, s * 13);
      headGroup.add(pupil);

      const brow = new THREE.Mesh(new THREE.BoxGeometry(11, 3.6, 13), browMat);
      brow.position.set(25, 35.5, s * 13.5);
      brow.rotation.x = -s * 0.34;
      brow.rotation.y = s * 0.18;
      headGroup.add(brow);

      const eg = this._makeGlowSprite('#fde047', 32, 0.78);
      eg.position.set(28, 29, s * 13.5);
      headGroup.add(eg);
      eyeGlows.push(eg);
    }
    g.add(headGroup);

    // 🐙 8 Sculpted S-Curved Giant Tentacles with Glowing Suction Cups!
    const tentCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(24, 2, 0),
      new THREE.Vector3(46, 30, 5),
      new THREE.Vector3(64, 48, -6),
      new THREE.Vector3(78, 30, 4),
      new THREE.Vector3(88, 12, -2)
    ]);
    const tentGeo = new THREE.TubeGeometry(tentCurve, 18, 5.4, 10, false);
    // Taper radius cleanly toward the tip!
    const tPos = tentGeo.attributes.position;
    for (let vi = 0; vi < tPos.count; vi++) {
      const vx = tPos.getX(vi);
      const frac = Math.max(0, Math.min(1, (vx - 24) / 64));
      const center = tentCurve.getPoint(frac);
      const taper = 1.25 - frac * 0.92;
      tPos.setXYZ(
        vi,
        center.x + (tPos.getX(vi) - center.x) * taper,
        center.y + (tPos.getY(vi) - center.y) * taper,
        center.z + (tPos.getZ(vi) - center.z) * taper
      );
    }
    tentGeo.computeVertexNormals();

    const tentacles = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const tg = new THREE.Group();
      tg.rotation.y = a;

      const armGroup = new THREE.Group();
      const arm = new THREE.Mesh(tentGeo, i % 2 === 0 ? skinMat : ridgeMat);
      arm.castShadow = true;
      armGroup.add(arm);

      // 3 glowing suction cups along the curved underside
      for (const f of [0.28, 0.52, 0.74]) {
        const pt = tentCurve.getPoint(f);
        const cup = new THREE.Mesh(this._sharedGeo.sphere, suckerMat);
        cup.scale.setScalar(3.4 - f * 1.6);
        cup.position.set(pt.x, pt.y - 3.5, pt.z);
        armGroup.add(cup);
      }

      tg.add(armGroup);
      g.add(tg);
      tentacles.push({ group: tg, arm: armGroup, baseA: a, idx: i });
    }

    this.dynamicGroup.add(g);
    return { group: g, head: headGroup, vortex, foamRing, warnOuter, warnFill, rageRing, eyeMat, eyeGlows, tentacles, wasWarn: false };
  }

  _createCrownRig() {
    const g = new THREE.Group();
    const goldMat = new THREE.MeshStandardMaterial({
      color: '#ffd166',
      emissive: '#f59e0b',
      emissiveIntensity: 0.5,
      metalness: 0.85,
      roughness: 0.18
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(14, 12, 10, 14), goldMat);
    base.position.y = 23;
    g.add(base);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(4, 13, 8), goldMat);
      spike.position.set(Math.cos(a) * 11, 32, Math.sin(a) * 11);
      g.add(spike);
    }
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(12, 22, 145, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
    );
    beam.position.y = 72;
    g.add(beam);
    const crownGlow = this._makeGlowSprite('#ffd166', 68, 0.75);
    crownGlow.position.y = 26;
    g.add(crownGlow);
    this.dynamicGroup.add(g);
    return g;
  }

  // ============================================================
  // 🎯 TPS NİŞAN YARDIMI: Bakış yönüne yakın, görünür en uygun rakibi bulur.
  // Sadece ekranda gördüğün (görüş kuralına uyan) rakipleri seçer — 2.5D'ye göre bilgi avantajı vermez.
  // ============================================================
  findAimAssistTarget(state, myId, yaw, maxRange = 720) {
    const players = state?.players || [];
    const me = players.find(p => p.id === myId);
    if (!me || !me.alive || !Number.isFinite(yaw)) return null;
    const map = SEA_MAPS[(state.mapIndex || 0) % SEA_MAPS.length];
    const myPos = this.smoothPos.get(me.id) || me;
    const cands = [];
    for (const p of players) {
      if (!p.alive || p.id === me.id || p.team === me.team || p.submerged) continue;
      if (!this._canViewerSee(me, p, map, state.roundEvent)) continue;
      const tp = this.smoothPos.get(p.id) || p;
      cands.push({ id: p.id, x: tp.x, y: tp.y });
    }
    // Lobide hedef kuklası ile de denenebilsin
    if (state.phase === 'lobby' && state.lobbyDummy) {
      cands.push({ id: 'dummy', x: state.lobbyDummy.x, y: state.lobbyDummy.y });
    }
    let best = null;
    let bestScore = Infinity;
    for (const c of cands) {
      const dx = c.x - myPos.x;
      const dy = c.y - myPos.y;
      const d = Math.hypot(dx, dy);
      if (d < 1 || d > maxRange) continue;
      const ang = Math.atan2(dy, dx);
      let da = ang - yaw;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      // Tolerans: en az ~7°, yakındaki hedefte ~40 birimlik yanal pay, en fazla ~14°
      const tol = Math.min(0.245, Math.max(0.122, Math.atan2(40, d)));
      if (Math.abs(da) > tol) continue;
      const score = Math.abs(da) / tol + (d / maxRange) * 0.35;
      if (score < bestScore) {
        bestScore = score;
        best = { id: c.id, angle: ang, dist: d };
      }
    }
    return best;
  }

  // ============================================================
  // 👁️ VISIBILITY LOGIC (100% Parity with 2D!)
  // ============================================================
  _canViewerSee(me, target, map, roundEvent = null) {
    if (!me || !me.alive) return true;
    if (me.id === target.id) return true;
    if (target.team === me.team) return true;
    if (target.revealTimer && target.revealTimer > 0) return true;
    if (target.hasCrown || target.bounty || target.hasGold) return true;
    const ch = CHAR_MAP[me.charId];
    const tch = CHAR_MAP[target.charId];
    const myPos = this.smoothPos.get(me.id) || me;
    const tPos = this.smoothPos.get(target.id) || target;
    const d = dist(myPos.x, myPos.y, tPos.x, tPos.y);
    if (target.submerged) return false;
    if (target.inInk && d > 75) return false;
    if (target.inFog) {
      const fogDetect = tch?.stealthBonus ? 88 : 138;
      if (d > fogDetect) return false;
    }
    const visMult = roundEvent === 'gece_sisi' ? 0.7 : 1.0;
    if (d > (ch?.vision || 390) * visMult) return false;
    return hasLineOfSight(map, myPos.x, myPos.y, tPos.x, tPos.y);
  }

  // ============================================================
  // 🎆 3D PARTICLES: V-WAKES, MUZZLE SMOKE, SPLASHES & SINKING SHIPS!
  // ============================================================
  // ♻️ Efekt havuzu: partikül mesh'i + materyali ölünce saklanır, sonraki efektte yeniden kullanılır.
  // Eskiden her kıvılcım/duman yeni bir materyal yaratıp ömrü bitince dispose ediyordu (çatışmada ~50/sn):
  // bu hem çöp toplama takılması yapıyor hem de bir türün son materyali silinince shader'ı GPU'dan
  // atıp sonraki patlamada yeniden derletiyordu.
  _fxAcquire(key, geo, matOpts, color, opacity) {
    const pool = this._fxPool[key] || (this._fxPool[key] = []);
    let m = pool.pop();
    if (!m) {
      m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, ...matOpts }));
      m.userData.fxKey = key;
      this.fxGroup.add(m);
    }
    m.visible = true;
    m.material.color.set(color);
    m.material.opacity = opacity;
    m.rotation.set(0, 0, 0);
    m.scale.set(1, 1, 1);
    return m;
  }

  // Paylaşılan geometri/materyal önbelleği (mermiler, enkaz): bir kez yaratılır, _disposeObject onları atlar
  _sharedAsset(key, make) {
    let v = this._projCache.get(key);
    if (!v) {
      v = make();
      v.userData.shared = true;
      this._projCache.set(key, v);
    }
    return v;
  }

  _sharedMat(key, make) { return this._sharedAsset('m:' + key, make); }
  _sharedGeom(key, make) { return this._sharedAsset('g:' + key, make); }

  _fxRelease(m) {
    const pool = this._fxPool[m.userData.fxKey];
    if (pool && pool.length < 160) {
      m.visible = false;
      pool.push(m);
    } else {
      this.fxGroup.remove(m);
      m.material.dispose();
    }
  }

  _spawnBurst(x, z, color, count = 8, spread = 90, upBoost = 65) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.maxParticles) break;
      const a = Math.random() * Math.PI * 2;
      const spd = spread * (0.35 + Math.random() * 0.85);
      const m = this._fxAcquire('spark', this._sharedGeo.sphere, {}, color, 0.9);
      const sz = 2.4 + Math.random() * 3.4;
      m.scale.setScalar(sz);
      m.position.set(x, 7 + Math.random() * 6, z);
      this.particles.push({
        mesh: m,
        vx: Math.cos(a) * spd,
        vy: upBoost + Math.random() * 70,
        vz: Math.sin(a) * spd,
        gravity: 240,
        life: 0.44 + Math.random() * 0.25,
        maxLife: 0.68,
        kind: 'spark'
      });
    }
  }

  _spawnSmoke(x, z, count = 5) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= this.maxParticles) break;
      const a = Math.random() * Math.PI * 2;
      const m = this._fxAcquire('smoke', this._sharedGeo.sphere, { depthWrite: false }, '#f1f5f9', 0.55);
      m.scale.setScalar(5 + Math.random() * 4);
      m.position.set(x + Math.cos(a) * 6, 12, z + Math.sin(a) * 6);
      this.particles.push({
        mesh: m,
        vx: Math.cos(a) * 26,
        vy: 34 + Math.random() * 24,
        vz: Math.sin(a) * 26,
        gravity: -12,
        life: 0.62,
        maxLife: 0.62,
        kind: 'smoke'
      });
    }
  }

  _spawnShockRing(x, z, color = '#ffffff', startR = 12, endR = 95, dur = 0.5) {
    if (this.particles.length >= this.maxParticles) return;
    const m = this._fxAcquire('shock', this._sharedGeo.ring, { side: THREE.DoubleSide, depthWrite: false }, color, 0.78);
    m.position.set(x, 2.2, z);
    m.scale.setScalar(startR);
    this.particles.push({
      mesh: m,
      startR,
      endR,
      life: dur,
      maxLife: dur,
      kind: 'shock'
    });
  }

  _spawnVWake(x, z, aim, spd = 160) {
    if (this.particles.length >= this.maxParticles) return;
    // Sleek elongated V-wake foam ribbons oriented cleanly along the stern trails!
    const fast = Math.min(1.45, Math.max(0.75, spd / 185));
    for (const side of [-1, 1]) {
      const a = aim + Math.PI + side * 0.36;
      const m = this._fxAcquire('foam', this._sharedGeo.plane, { map: this.wakeTex, depthWrite: false }, '#e8fbff', 0.48);
      m.rotation.y = -a;
      m.scale.set(22 * fast, 1, 11 * fast);
      m.position.set(x - Math.cos(aim) * 19 + Math.cos(a) * 6, 1.9, z - Math.sin(aim) * 19 + Math.sin(a) * 6);
      this.particles.push({
        mesh: m,
        vx: Math.cos(a) * 28,
        vy: 0,
        vz: Math.sin(a) * 28,
        gravity: 0,
        baseSx: 22 * fast,
        baseSz: 11 * fast,
        life: 0.62,
        maxLife: 0.62,
        kind: 'foam'
      });
    }
  }

  _spawnDamageSmoke(x, z, critical = false) {
    if (this.particles.length >= this.maxParticles) return;
    const m = this._fxAcquire('smoke', this._sharedGeo.sphere, { depthWrite: false },
      critical ? '#334155' : '#64748b', critical ? 0.56 : 0.42);
    m.scale.setScalar(critical ? 5.2 : 3.8);
    m.position.set(x + (Math.random() - 0.5) * 10, 14, z + (Math.random() - 0.5) * 10);
    this.particles.push({
      mesh: m,
      vx: (Math.random() - 0.5) * 16,
      vy: 28 + Math.random() * 18,
      vz: (Math.random() - 0.5) * 16,
      gravity: -8,
      life: 0.72,
      maxLife: 0.72,
      kind: 'smoke'
    });
    if (critical && Math.random() < 0.42) {
      this._spawnBurst(x, z, '#fb923c', 1, 35, 65);
    }
  }

  _triggerBlastLight(x, z, color = '#ff8c38', intensity = 6.2) {
    if (this.quality === 'low') return;
    this.blastLight.color.set(color);
    this.blastLight.position.set(x, 28, z);
    this.blastLight.intensity = intensity;
    this.blastLightTimer = 0.42;
  }

  // 🌊 Wind-Waker style rising 3D splash plume cone!
  _spawnSplashPlume(x, z, color = '#e0f7ff', scale = 1.0) {
    if (this.particles.length >= this.maxParticles) return;
    const m = this._fxAcquire('plume', this._sharedGeo.cone, { depthWrite: false }, color, 0.72);
    m.position.set(x, 6, z);
    m.scale.set(10 * scale, 16 * scale, 10 * scale);
    this.particles.push({
      mesh: m,
      baseScale: scale,
      life: 0.42,
      maxLife: 0.42,
      kind: 'plume'
    });
  }

  // 🪵 Floating shattered wooden planks bobbing on the ocean after a sink or broken crate!
  _spawnWoodDebris(x, z, count = 4) {
    if (this.quality === 'low') return;
    for (let i = 0; i < count; i++) {
      if (this.debrisPlanks.length >= 26) {
        const old = this.debrisPlanks.shift();
        this.fxGroup.remove(old.mesh); // materyal paylaşılan → dispose yok
      }
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.8;
      const spd = 45 + Math.random() * 55;
      const m = new THREE.Mesh(
        this._sharedGeo.box,
        this._sharedMat(i % 2 === 0 ? 'plankA' : 'plankB',
          () => new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? '#92400e' : '#b45309', roughness: 0.82 }))
      );
      m.scale.set(11 + Math.random() * 6, 2.2, 3.6 + Math.random() * 2);
      m.position.set(x + Math.cos(a) * 10, 2.2, z + Math.sin(a) * 10);
      m.rotation.y = Math.random() * Math.PI * 2;
      this.fxGroup.add(m);
      this.debrisPlanks.push({
        mesh: m,
        vx: Math.cos(a) * spd,
        vz: Math.sin(a) * spd,
        spin: (Math.random() - 0.5) * 2.5,
        phase: Math.random() * 6.28,
        life: 4.5 + Math.random() * 1.5,
        maxLife: 6.0
      });
    }
  }

  _spawnSinkingVessel(p, sp) {
    const ch = CHAR_MAP[p.charId] || { color: '#38bdf8' };
    const skin = BOAT_SKIN_MAP[p.skinId] || BOAT_SKIN_MAP.auto;
    const hullHex = skin.hull || ch.color;
    const roleHex = roleHexFor(p, this._mode);
    const sinkRig = this._createCharRig(p.charId, hullHex, roleHex, Boolean(skin.hull));
    sinkRig.ring.visible = false;
    sinkRig.root.position.set(sp.x, 0, sp.y);
    sinkRig.body.rotation.y = -sp.aim;
    if (sinkRig.animParts.beam) sinkRig.animParts.beam.visible = false;
    if (sinkRig.animParts.board) sinkRig.animParts.board.rotation.y = -sp.aim + 0.6; // tahta yüzerek geride kalır
    this.fxGroup.add(sinkRig.root);
    this.sinkingRigs.push({
      rig: sinkRig,
      life: 2.1,
      maxLife: 2.1,
      rollDir: Math.random() < 0.5 ? 1 : -1
    });
    this._spawnSplashPlume(sp.x, sp.y, '#e0f7ff', 1.35);
    this._spawnBurst(sp.x, sp.y, '#e0f2fe', 16, 115, 110);
    this._spawnShockRing(sp.x, sp.y, '#bae6fd', 14, 115, 0.7);
  }

  _stepParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this._fxRelease(pt.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      const ratio = pt.life / pt.maxLife;
      if (pt.kind === 'shock') {
        const prog = 1 - ratio;
        pt.mesh.scale.setScalar(pt.startR + (pt.endR - pt.startR) * prog);
        pt.mesh.material.opacity = ratio * 0.75;
      } else if (pt.kind === 'plume') {
        const prog = 1 - ratio;
        const sc = pt.baseScale || 1;
        const h = (14 + Math.sin(prog * Math.PI) * 26) * sc;
        const r = (9 + prog * 16) * sc;
        pt.mesh.scale.set(r, h, r);
        pt.mesh.position.y = h * 0.45;
        pt.mesh.material.opacity = ratio * 0.72;
      } else if (pt.kind === 'foam') {
        pt.mesh.position.x += pt.vx * dt;
        pt.mesh.position.z += pt.vz * dt;
        const grow = 1 + (1 - ratio) * 1.15;
        pt.mesh.scale.set((pt.baseSx || 20) * grow, 1, (pt.baseSz || 11) * grow);
        pt.mesh.material.opacity = ratio * 0.42;
      } else if (pt.kind === 'smoke') {
        pt.mesh.position.x += pt.vx * dt;
        pt.mesh.position.y += pt.vy * dt;
        pt.mesh.position.z += pt.vz * dt;
        const sc = 6 + (1 - ratio) * 11;
        pt.mesh.scale.setScalar(sc);
        pt.mesh.material.opacity = ratio * 0.52;
      } else {
        pt.vy -= pt.gravity * dt;
        pt.mesh.position.x += pt.vx * dt;
        pt.mesh.position.y = Math.max(1.5, pt.mesh.position.y + pt.vy * dt);
        pt.mesh.position.z += pt.vz * dt;
        pt.mesh.material.opacity = ratio;
      }
    }

    for (let i = this.sinkingRigs.length - 1; i >= 0; i--) {
      const sr = this.sinkingRigs[i];
      sr.life -= dt;
      if (sr.life <= 0) {
        this._removeFrom(this.fxGroup, sr.rig.root);
        this.sinkingRigs.splice(i, 1);
        continue;
      }
      const prog = 1 - sr.life / sr.maxLife;
      sr.rig.body.position.y = -prog * 34;
      sr.rig.body.rotation.y += dt * 2.2 * sr.rollDir;
      // 🏊‍♂️ Frantically wave both arms above head while bubbling down into the sea!
      if (sr.rig.animParts?.rightArm && sr.rig.animParts?.leftArm) {
        sr.rig.animParts.rightArm.rotation.z = 1.25 + Math.sin(this.time * 24) * 0.35;
        sr.rig.animParts.leftArm.rotation.z = 1.25 - Math.sin(this.time * 24) * 0.35;
      }
      if (Math.random() < dt * 14) {
        this._spawnBurst(sr.rig.root.position.x + (Math.random() - 0.5) * 14, sr.rig.root.position.z + (Math.random() - 0.5) * 14, '#e0f2fe', 1, 24, 42);
      }
    }

    // Floating wooden wreckage planks bobbing & slowly sinking
    for (let i = this.debrisPlanks.length - 1; i >= 0; i--) {
      const dp = this.debrisPlanks[i];
      dp.life -= dt;
      if (dp.life <= 0) {
        this.fxGroup.remove(dp.mesh);
        this.debrisPlanks.splice(i, 1);
        continue;
      }
      dp.vx *= Math.pow(0.25, dt);
      dp.vz *= Math.pow(0.25, dt);
      dp.mesh.position.x += dp.vx * dt;
      dp.mesh.position.z += dp.vz * dt;
      const sinkY = dp.life < 1.2 ? -(1.2 - dp.life) * 5.5 : 0;
      dp.mesh.position.y = 2.0 + Math.sin(this.time * 4.2 + dp.phase) * 1.1 + sinkY;
      dp.mesh.rotation.y += dp.spin * dt;
      dp.mesh.rotation.z = Math.sin(this.time * 3.6 + dp.phase) * 0.16;
    }

    // Dynamic explosion PointLight decay
    if (this.blastLightTimer > 0) {
      this.blastLightTimer = Math.max(0, this.blastLightTimer - dt);
      this.blastLight.intensity = (this.blastLightTimer / 0.42) * 6.2;
    } else if (this.blastLight.intensity > 0) {
      this.blastLight.intensity = 0;
    }
  }

  // ============================================================
  // 🎬 MAIN RENDER LOOP
  // ============================================================
  render(state, myId, dt, localAim, localPred, touchJoy = null, tpsCfg = null) {
    const t0 = performance.now();
    this.resize();
    this.time += dt;
    if (!state) return;
    this._tpsCfg = tpsCfg;
    this._mode = state.mode;

    const map = SEA_MAPS[(state.mapIndex || 0) % SEA_MAPS.length];
    if (this.currentMapId !== map.id || this._needsMapRebuild) {
      this._buildMap(map);
    }

    if (state.round !== this.lastRoundSeen) {
      this.lastRoundSeen = state.round;
      this.smoothPos.clear();
      this.smoothProj.clear();
      this.hitFlash.clear();
      this.prevHpTotal.clear();
      this.prevSubmerged.clear();
      this.prevAlive.clear();
      this.seenPulses.clear();
      this.seenSinks.clear();
    }

    // Update GPU PBR Ocean Shader + Sky Dome uniforms
    const fogDens = state.roundEvent === 'gece_sisi' ? 0.00088 : (this._baseFogDens || 0.00032);
    this.scene.fog.density = fogDens;
    this.oceanUniforms.uTime.value = this.time;
    this.oceanUniforms.uFogDensity.value = fogDens;
    this.skyUniforms.uTime.value = this.time;
    this.skyDome.position.set(this.camX, 0, this.camY);

    // Flickering warm island campfires / braziers
    for (const f of this.islandFires) {
      const fl = 0.85 + Math.sin(this.time * 16 + f.phase) * 0.22 + Math.cos(this.time * 23 + f.phase) * 0.12;
      f.flame.scale.set(1, fl, 1);
      f.core.scale.set(1, fl * 0.9, 1);
      f.glow.material.opacity = 0.48 + fl * 0.22;
    }

    // Breathing animated shoreline foam rings around every rock/island!
    for (const sr of this.shorelineRings) {
      const wave = Math.sin(this.time * 2.1 + sr.phase);
      const s = 0.96 + wave * 0.075;
      sr.mesh.scale.set(s, s, 1);
      sr.mesh.material.opacity = 0.24 + (wave * 0.5 + 0.5) * 0.28;
    }

    // Circling coastal seabirds high above the ocean
    for (const b of this.horizonBirds) {
      const ang = this.time * b.speed + b.phase;
      const nx = b.cx + Math.cos(ang) * b.rx;
      const nz = b.cz + Math.sin(ang) * b.rz;
      const dx = -Math.sin(ang) * b.rx * b.speed;
      const dz = Math.cos(ang) * b.rz * b.speed;
      b.group.position.set(nx, b.alt + Math.sin(this.time * 1.4 + b.phase) * 7, nz);
      b.group.rotation.y = Math.atan2(dx, dz);
      const flap = Math.sin(this.time * 7.5 + b.phase) * 0.38;
      b.lw.rotation.z = flap;
      b.rw.rotation.z = -flap;
    }

    // Deep underwater leviathan silhouette gliding gently below the waves
    if (this.deepShadow) {
      const t = this.time * 0.065;
      const lx = WORLD_W * 0.5 + Math.cos(t) * (WORLD_W * 0.34);
      const lz = WORLD_H * 0.5 + Math.sin(t * 1.3) * (WORLD_H * 0.32);
      const vx = -Math.sin(t) * (WORLD_W * 0.34);
      const vz = Math.cos(t * 1.3) * (WORLD_H * 0.32) * 1.3;
      this.deepShadow.mesh.position.set(lx, 1.45, lz);
      this.deepShadow.mesh.rotation.z = -Math.atan2(vz, vx);
    }

    // Mercan Plajı surf
    if (this.beachSurfMesh) {
      this.beachSurfMesh.mesh.position.z = this.beachSurfMesh.baseZ + Math.sin(this.time * 2.4) * 6;
      this.beachSurfMesh.mesh.material.opacity = 0.38 + Math.sin(this.time * 2.4) * 0.18;
    }

    // Smooth scrolling translucent currents
    // 🌗 Gelgit: akıntı şeritlerini ters çevir (doku oku akış yönünü gösterir)
    const tideSign = state.tide?.sign === -1 ? -1 : 1;
    for (const cp of this.currentPlanes) {
      if (cp.plane && cp.sign !== tideSign) {
        cp.sign = tideSign;
        cp.plane.rotation.z = cp.baseRotZ + (tideSign < 0 ? Math.PI : 0);
      }
      cp.tex.offset.x = -(this.time * cp.speed) % 1;
    }

    // Slowly swirl soft mist clouds
    for (let i = 0; i < this.fogGroups.length; i++) {
      const fg = this.fogGroups[i];
      if (fg.children[0]) fg.children[0].rotation.z += dt * 0.06;
      if (fg.children[1]) fg.children[1].rotation.z -= dt * 0.04;
    }

    // Animate ambient wisps/embers/fish/jellyfish
    for (const sp of this.ambientSprites) {
      if (sp.kind === 'ember') {
        sp.mesh.position.y = ((sp.mesh.position.y + dt * 28) % 125) + 4;
        sp.mesh.position.x = sp.bx + Math.sin(this.time * 2 + sp.phase) * 16;
      } else if (sp.kind === 'wisp') {
        sp.mesh.position.y = 26 + Math.sin(this.time * 2.2 + sp.phase) * 11;
        sp.mesh.position.x = sp.bx + Math.cos(this.time * 0.9 + sp.phase) * 28;
        sp.mesh.position.z = sp.bz + Math.sin(this.time * 1.1 + sp.phase) * 22;
      } else if (sp.kind === 'snow') {
        sp.mesh.position.y -= dt * 38;
        if (sp.mesh.position.y < 3) sp.mesh.position.y = 210;
        sp.mesh.position.x = sp.bx + Math.sin(this.time * 1.4 + sp.phase) * 26;
      } else if (sp.kind === 'aurora') {
        sp.mesh.position.y = sp.baseY + Math.sin(this.time * 0.55 + sp.phase) * 26;
        sp.mesh.position.x = WORLD_W * 0.5 + Math.cos(this.time * 0.35 + sp.phase) * 140;
        sp.mesh.rotation.z = Math.sin(this.time * 0.4 + sp.phase) * 0.08;
        sp.mesh.material.opacity = 0.2 + Math.sin(this.time * 1.1 + sp.phase) * 0.09;
      } else if (sp.kind === 'fish') {
        const ang = this.time * sp.spd + sp.phase;
        const nx = sp.bx + Math.cos(ang) * sp.orbitR;
        const nz = sp.bz + Math.sin(ang * 1.15) * (sp.orbitR * 0.72);
        const dx = nx - sp.mesh.position.x;
        const dz = nz - sp.mesh.position.z;
        sp.mesh.position.x = nx;
        sp.mesh.position.z = nz;
        if (Math.hypot(dx, dz) > 0.05) sp.mesh.rotation.y = Math.atan2(dx, dz);
      } else if (sp.kind === 'jelly') {
        const pulse = 1 + Math.sin(this.time * 2.8 + sp.phase) * 0.22;
        sp.mesh.scale.set(5.2 * pulse, 3.6 / pulse, 5.2 * pulse);
        sp.mesh.position.y = -6.5 + Math.sin(this.time * 1.4 + sp.phase) * 2.4;
      }
    }

    // 🎆 Match-End Celebratory Golden & Aqua Fireworks!
    if (state.phase === 'match_end') {
      this._fwCd = Math.max(0, (this._fwCd || 0) - dt);
      if (this._fwCd <= 0) {
        this._fwCd = 0.42;
        const fx = this.camX + (Math.random() - 0.5) * 440;
        const fz = this.camY + (Math.random() - 0.5) * 260;
        const cols = ['#ffd166', '#38bdf8', '#f43f5e', '#34d399', '#e879f9'];
        const col = cols[Math.floor(Math.random() * cols.length)];
        this._spawnSplashPlume(fx, fz, col, 1.75);
        this._triggerBlastLight(fx, fz, col, 4.5);
      }
    }

    if (map.id === 'firtina_bogazi') {
      this.nextLightning -= dt;
      if (this.nextLightning <= 0) {
        this.lightningAlpha = 0.22;
        this.nextLightning = 6 + Math.random() * 8;
      }
      this.lightningAlpha = Math.max(0, this.lightningAlpha - dt * 1.15);
      // Real 3D storm lightning flash brightens ocean, ships & cliffs!
      this.sunLight.intensity = this._baseSunInt + this.lightningAlpha * 6.5;
    } else {
      this.lightningAlpha = 0;
      this.sunLight.intensity = this._baseSunInt;
    }

    if (this.lighthouseRig && state.lighthouse) {
      this.lighthouseRig.beamGroup.rotation.y = -state.lighthouse.angle;
    }
    if (this.whirlRig) this._syncWhirl(state.whirl, dt);

    const players = state.players || [];
    const me = players.find(p => p.id === myId) || players[0];

    for (const p of players) {
      let sp = this.smoothPos.get(p.id);
      if (!sp) {
        sp = { x: p.x, y: p.y, aim: p.aim };
        this.smoothPos.set(p.id, sp);
      } else if (p.id === myId && localPred) {
        sp.x = localPred.x;
        sp.y = localPred.y;
        sp.aim = Number.isFinite(localAim) ? localAim : p.aim;
      } else if (state.__interp) {
        // Misafir: konum zaten snapshot interpolasyonuyla akıcı (interp.js) → doğrudan kullan
        sp.x = p.x;
        sp.y = p.y;
        sp.aim = p.id === myId && Number.isFinite(localAim) ? localAim : p.aim;
      } else {
        const err = Math.hypot(p.x - sp.x, p.y - sp.y);
        if (err > 180) {
          sp.x = p.x;
          sp.y = p.y;
        } else {
          sp.x += (p.vx || 0) * dt * 0.65;
          sp.y += (p.vy || 0) * dt * 0.65;
          const k = Math.min(1, dt * 16);
          sp.x += (p.x - sp.x) * k;
          sp.y += (p.y - sp.y) * k;
        }
        sp.aim = p.id === myId && Number.isFinite(localAim) ? localAim : p.aim;
      }

      const wasAlive = this.prevAlive.get(p.id);
      if (wasAlive === true && !p.alive) this._spawnSinkingVessel(p, sp);
      this.prevAlive.set(p.id, Boolean(p.alive));

      if (p.alive && p.submerged && this.quality !== 'low' && (p.id === myId || (me && p.team === me.team)) && Math.random() < dt * 7.5) {
        // 🫧 3D Underwater Dive Bubbles (visible to self & teammates — preserves stealth!)
        this._spawnSplashPlume(sp.x + (Math.random() - 0.5) * 16, sp.y + (Math.random() - 0.5) * 16, '#bae6fd', 0.42);
      }
      const wasSub = this.prevSubmerged.get(p.id);
      if (p.alive && wasSub !== undefined && wasSub !== Boolean(p.submerged)) {
        if (this._canViewerSee(me, p, map, state.roundEvent) || p.id === myId) {
          this._spawnSplashPlume(sp.x, sp.y, p.submerged ? '#bae6fd' : '#e0f7ff', p.submerged ? 0.95 : 1.25);
          this._spawnBurst(sp.x, sp.y, '#e0f2fe', 10, 75, 95);
          this._spawnShockRing(sp.x, sp.y, p.submerged ? '#38bdf8' : '#ffd166', 10, p.submerged ? 55 : 75, 0.45);
        }
      }
      this.prevSubmerged.set(p.id, Boolean(p.submerged));

      const curTot = (p.hp || 0) + (p.breath || 0) + (p.shield || 0);
      const prevTot = this.prevHpTotal.get(p.id);
      if (p.alive && prevTot !== undefined && prevTot - curTot >= 8) {
        this.hitFlash.set(p.id, 0.16);
        this._spawnBurst(sp.x, sp.y, '#ffd166', 7, 100);
        if (p.id === myId) this.triggerShake(Math.min(10, (prevTot - curTot) * 0.12));
      }
      this.prevHpTotal.set(p.id, curTot);

      if (p.alive && p.submerged && (this._canViewerSee(me, p, map, state.roundEvent) || p.id === myId) && Math.random() < dt * 11) {
        // Rising white air bubbles while prowling underwater!
        this._spawnBurst(sp.x + (Math.random() - 0.5) * 14, sp.y + (Math.random() - 0.5) * 14, '#bae6fd', 1, 14, 28);
      } else if (p.alive && !p.submerged) {
        const curSpd = Math.hypot(p.vx || 0, p.vy || 0);
        if (curSpd > 42 && Math.random() < dt * 14) {
          this._spawnVWake(sp.x, sp.y, sp.aim, curSpd);
        }
        // Low-HP exhausted swimmer panic splashes (<40% HP)
        const hpRatio = (p.hp || 0) / Math.max(1, p.maxHp || 120);
        if (hpRatio < 0.4 && (this._canViewerSee(me, p, map, state.roundEvent) || p.id === myId) && Math.random() < dt * (hpRatio < 0.22 ? 8 : 4)) {
          this._spawnBurst(sp.x, sp.y, hpRatio < 0.22 ? '#fda4af' : '#bae6fd', 1, 32, 52);
        }
      }
    }

    for (const [id, rc] of this.shipRecoil.entries()) {
      if (rc - dt <= 0) this.shipRecoil.delete(id);
      else this.shipRecoil.set(id, rc - dt);
    }

    for (const [id, hf] of this.hitFlash.entries()) {
      if (hf - dt <= 0) this.hitFlash.delete(id);
      else this.hitFlash.set(id, hf - dt);
    }

    for (const pu of state.pulses || []) {
      if (this.seenPulses.has(pu.id)) continue;
      this.seenPulses.add(pu.id);
      if (pu.kind === 'muzzle') {
        this._spawnBurst(pu.x, pu.y, '#fde047', 7, 72, 42);
        this._spawnSmoke(pu.x, pu.y, 4);
        this._spawnShockRing(pu.x, pu.y, '#fef08a', 6, 36, 0.2);
        this._triggerBlastLight(pu.x, pu.y, '#fde047', 3.4);
        // Kick back the nearest firing ship for crisp tactile recoil!
        for (const pl of players) {
          if (pl.alive && dist(pl.x, pl.y, pu.x, pu.y) < 42) {
            this.shipRecoil.set(pl.id, 0.16);
          }
        }
      } else if (pu.kind === 'boom' || pu.kind === 'barrel') {
        this._spawnSplashPlume(pu.x, pu.y, '#ff9f43', 1.4);
        this._spawnBurst(pu.x, pu.y, '#ff6b35', 16, 160, 110);
        this._spawnSmoke(pu.x, pu.y, 6);
        this._spawnShockRing(pu.x, pu.y, '#fb923c', 16, Math.min(165, pu.maxR || 130), 0.52);
        this._triggerBlastLight(pu.x, pu.y, '#ff6b35', 7.2);
        this.triggerShake(10);
      } else if (pu.kind === 'electric') {
        this._spawnBurst(pu.x, pu.y, '#38bdf8', 10, 120);
        this._spawnShockRing(pu.x, pu.y, '#38bdf8', 12, 95, 0.42);
        this._triggerBlastLight(pu.x, pu.y, '#38bdf8', 4.5);
      } else if (pu.kind === 'lightning') {
        this._spawnBurst(pu.x, pu.y, '#fef9c3', 14, 150, 140);
        this._spawnShockRing(pu.x, pu.y, '#fde047', 10, Math.min(130, pu.maxR || 94), 0.36);
        this._triggerBlastLight(pu.x, pu.y, '#fef9c3', 9);
        this._bolts.push({ x: pu.x, y: pu.y, t: 0.3, seed: Math.random() * 1000 });
        this._lightningFlash = 0.22;
        const meL = players.find(pl => pl.id === myId);
        if (meL && dist(meL.x, meL.y, pu.x, pu.y) < 420) this.triggerShake(6);
      } else if (pu.kind === 'sonar') {
        this._spawnShockRing(pu.x, pu.y, '#38bdf8', 22, 320, 0.85);
      } else if (pu.kind === 'flash') {
        this._spawnShockRing(pu.x, pu.y, '#fef08a', 14, 150, 0.45);
      } else if (pu.kind === 'heal') {
        this._spawnShockRing(pu.x, pu.y, '#06d6a0', 10, 72, 0.45);
      }
    }

    for (let i = this._bolts.length - 1; i >= 0; i--) {
      this._bolts[i].t -= dt;
      if (this._bolts[i].t <= 0) this._bolts.splice(i, 1);
    }
    this._lightningFlash = Math.max(0, this._lightningFlash - dt);

    // Smooth follow camera
    let targetX = WORLD_W / 2;
    let targetZ = WORLD_H / 2;
    if (me) {
      if (me.alive) {
        const sp = this.smoothPos.get(me.id) || me;
        targetX = sp.x;
        targetZ = sp.y;
      } else {
        const spectate = players.find(p => p.alive && p.team === me.team) || players.find(p => p.alive);
        if (spectate) {
          const sp = this.smoothPos.get(spectate.id) || spectate;
          targetX = sp.x;
          targetZ = sp.y;
        }
      }
    }
    this.camX += (targetX - this.camX) * Math.min(1, dt * 8.5);
    this.camY += (targetZ - this.camY) * Math.min(1, dt * 8.5);

    this.shake = Math.max(0, this.shake - dt * 28);
    const sxOff = (Math.random() - 0.5) * this.shake * 1.4;
    const szOff = (Math.random() - 0.5) * this.shake * 1.4;

    const isNarrow = this.viewW < 640;
    const slowZoom = state.slowMo ? 0.78 : 1.0;
    const wantH = (this.camMode === 'sinematik' ? (isNarrow ? 390 : 300) : (isNarrow ? 590 : 465)) * slowZoom;
    const wantB = (this.camMode === 'sinematik' ? (isNarrow ? 470 : 405) : (isNarrow ? 420 : 335)) * slowZoom;
    this._curCamH += (wantH - this._curCamH) * Math.min(1, dt * 6);
    this._curCamB += (wantB - this._curCamB) * Math.min(1, dt * 6);

    // 💨 Dynamic Speed FOV Kick + 🎥 True 3D Over-the-Shoulder (TPS) vs 📐 2.5D Isometric Camera!
    const meSpd = (me && me.alive) ? Math.hypot(me.vx || 0, me.vy || 0) : 0;
    const isFast = this.quality !== 'low' && me && me.alive && ((me.speedBoostSec || 0) > 0 || me.inCurrent || me.onIce || meSpd > 285);
    const tpsActive = Boolean(tpsCfg && tpsCfg.active);

    if (tpsActive) {
      const yaw = Number.isFinite(tpsCfg.yaw) ? tpsCfg.yaw : (localAim || 0);
      const pitch = Number.isFinite(tpsCfg.pitch) ? tpsCfg.pitch : 0.18;
      const isSub = Boolean(me && me.alive && me.submerged);
      this._tpsSubBlend += ((isSub ? 1 : 0) - this._tpsSubBlend) * Math.min(1, dt * 6.0);
      const subB = this._tpsSubBlend;

      // 🎯 Kamera mesafesi (C tuşu / 🎯 menü): Yakın · Normal · Geniş — geniş açı çevreyi daha iyi gösterir
      const distMode = TPS_DIST_MODES[tpsCfg.dist] || TPS_DIST_MODES.normal;
      const wantFov = (isFast ? 71.0 : 64.0) + distMode.fov - subB * 4.0;
      if (Math.abs(wantFov - this._curFov) > 0.05) {
        this._curFov += (wantFov - this._curFov) * Math.min(1, dt * 7.5);
        this.camera.fov = this._curFov;
        this.camera.updateProjectionMatrix();
      }

      // Underwater deep-sea fog + shimmering Snell-window ceiling when submerged in true 3D TPS!
      if (subB > 0.05) {
        const baseFog = state.roundEvent === 'gece_sisi' ? 0.00088 : (this._baseFogDens || 0.00032);
        const uwFog = baseFog + (0.00145 - baseFog) * subB;
        this.scene.fog.density = uwFog;
        this.oceanUniforms.uFogDensity.value = uwFog;
      }
      if (this.underwaterCeiling) {
        this.underwaterCeiling.visible = subB > 0.04;
        if (this.underwaterCeiling.visible) {
          this.underwaterCeiling.material.opacity = 0.28 * subB;
          this.underwaterCeiling.position.y = -0.3 + Math.sin(this.time * 2.2) * 0.8;
        }
      }

      const fwdX = Math.cos(yaw);
      const fwdZ = Math.sin(yaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const distBack = (isFast ? 132 : 118) * distMode.dist * slowZoom * (1 - subB * 0.14);
      const shoulderR = 26 * (1 - subB * 0.45);
      const surfCamY = Math.max(22, Math.min(136 + distMode.lift, 52 + distMode.lift + Math.sin(pitch) * 68));
      const subCamY = -11 + Math.sin(pitch) * 14;
      let wantCamY = surfCamY * (1 - subB) + subCamY * subB;
      // 🚀 Uçarken kamera da yükselir (karakter kadrajda kalır)
      this._tpsFlyBlend = (this._tpsFlyBlend || 0) + (((me && me.alive && (me.fly || 0) > 0) ? 1 : 0) - (this._tpsFlyBlend || 0)) * Math.min(1, dt * 3.5);
      const flyB = this._tpsFlyBlend;
      wantCamY += FLY_HEIGHT * 0.9 * flyB;

      let wantCamX = Math.max(26, Math.min(WORLD_W - 26, targetX - fwdX * distBack + rightX * shoulderR));
      let wantCamZ = Math.max(26, Math.min(WORLD_H - 26, targetZ - fwdZ * distBack + rightZ * shoulderR));

      // Gently lift camera if an obstacle/rock sits right behind the player
      if (subB < 0.5) {
        for (const obs of map.rocks || []) {
          if (obs.type === 'rock') {
            if (Math.hypot(wantCamX - obs.x, wantCamZ - obs.y) < obs.r + 22) {
              wantCamY = Math.max(wantCamY, 72);
            }
          } else if (wantCamX > obs.x - 18 && wantCamX < obs.x + obs.w + 18 && wantCamZ > obs.y - 18 && wantCamZ < obs.y + obs.h + 18) {
            wantCamY = Math.max(wantCamY, 72);
          }
        }
      }

      const lookDist = 380;
      const wantLookX = targetX + fwdX * lookDist + rightX * (shoulderR * 0.3);
      const wantLookZ = targetZ + fwdZ * lookDist + rightZ * (shoulderR * 0.3);
      const wantLookY = (18 - Math.sin(pitch) * 145) * (1 - subB) + (8 - Math.sin(pitch) * 58) * subB + FLY_HEIGHT * 0.35 * flyB;

      if (!this._tpsReady) {
        this._tpsCamPos.set(wantCamX, wantCamY, wantCamZ);
        this._tpsLookAt.set(wantLookX, wantLookY, wantLookZ);
        this._tpsReady = true;
      } else {
        const k = 1 - Math.exp(-dt * 15);
        this._tpsCamPos.x += (wantCamX - this._tpsCamPos.x) * k;
        this._tpsCamPos.y += (wantCamY - this._tpsCamPos.y) * k;
        this._tpsCamPos.z += (wantCamZ - this._tpsCamPos.z) * k;
        this._tpsLookAt.x += (wantLookX - this._tpsLookAt.x) * k;
        this._tpsLookAt.y += (wantLookY - this._tpsLookAt.y) * k;
        this._tpsLookAt.z += (wantLookZ - this._tpsLookAt.z) * k;
      }

      this.camera.position.set(this._tpsCamPos.x + sxOff * 0.45, this._tpsCamPos.y, this._tpsCamPos.z + szOff * 0.45);
      this.camera.lookAt(this._tpsLookAt.x + sxOff * 0.2, this._tpsLookAt.y, this._tpsLookAt.z + szOff * 0.2);
    } else {
      this._tpsReady = false;
      this._tpsSubBlend = 0;
      if (this.underwaterCeiling) this.underwaterCeiling.visible = false;
      const wantFov = isFast ? 47.0 : 42.0;
      if (Math.abs(wantFov - this._curFov) > 0.05) {
        this._curFov += (wantFov - this._curFov) * Math.min(1, dt * 6.5);
        this.camera.fov = this._curFov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.set(this.camX + sxOff, this._curCamH, this.camY + this._curCamB + szOff);
      this.camera.lookAt(this.camX + sxOff * 0.4, 8, this.camY + 10 + szOff * 0.4);
    }

    this.sunLight.position.set(this.camX + 360, 740, this.camY + 260);
    this.sunLight.target.position.set(this.camX, 0, this.camY);

    // Sync all 3D entities
    this._syncPlayers(state, players, me, map, dt);
    this._syncDecoys(state.decoys || [], me, map);
    this._syncProjectiles(state.projectiles || [], players);
    this._syncMeleeSwings(state.meleeSwings || []);
    this._syncBarrels(state.barrels || []);
    this._syncPowerups(state.powerups || []);
    this._syncBreakables(state.breakables || []);
    this._syncDriftFogs(state.fogs, dt);
    this._syncTraps(state.traps || [], me);
    this._syncZones(state.zones || []);
    this._syncBuoys(state.rescueBuoys || []);
    this._syncGeysers(state.geysers || []);
    this._syncKraken(state.kraken);
    this._syncEdgeTentacles(state.edgeTentacles || []);
    this._syncTsunami(state.tsunami, dt);
    this._syncCrown(state.crown);
    this._syncMegaChest(state.megaChest);
    this._syncRaid(state.raid, players);
    this._syncLobbyArena(state, dt);
    this._syncTutorialMarker(state.tutorialMarker);

    if (state.storm && state.storm.active) {
      this.stormRing.visible = true;
      this.stormRing.position.set(state.storm.cx, 62, state.storm.cy);
      this.stormRing.scale.set(Math.max(10, state.storm.r), 1, Math.max(10, state.storm.r));
    } else {
      this.stormRing.visible = false;
    }

    this._stepParticles(dt);

    this._tickShadowMap();
    this.renderer.render(this.scene, this.camera);
    this._renderOverlay2D(state, players, me, map, touchJoy);
    this._recordFrameStats(t0);
  }

  // 🌗 Gölge haritası her kare değil, 2 karede bir yeniden çizilir (sahnenin tamamı güneşten bir kez daha
  // render ediliyordu). Gemiler kare başına birkaç piksel kaydığı için 1 karelik gölge gecikmesi fark edilmez.
  _tickShadowMap() {
    const sm = this.renderer.shadowMap;
    if (!sm.enabled) return;
    this._shadowFrame = (this._shadowFrame || 0) + 1;
    if (this._shadowFrame % 2 === 0) sm.needsUpdate = true;
  }

  // 📊 Ölçüm paneli (I tuşu) için çizim istatistikleri: çağrı/üçgen sayısı, GPU belleği, render'ın CPU süresi
  _recordFrameStats(t0) {
    const info = this.renderer.info;
    const s = this.frameStats;
    s.calls = info.render.calls;
    s.tris = info.render.triangles;
    s.geos = info.memory.geometries;
    s.texs = info.memory.textures;
    s.progs = info.programs ? info.programs.length : 0;
    s.particles = this.particles.length;
    s.shadow = this.renderer.shadowMap.enabled;
    const ms = performance.now() - t0;
    s.cpuMs = s.cpuMs ? s.cpuMs * 0.92 + ms * 0.08 : ms;
  }

  _syncPlayers(state, players, me, map, dt = 0.016) {
    const aliveIds = new Set();
    let showAim = false;
    let showFlyCone = false;
    let showDiveRing = false;

    for (const p of players) {
      if (!p.alive) {
        const deadRig = this.playerRigs.get(p.id);
        if (deadRig?.anim) deadRig.anim.dead = true;
        continue;
      }
      if (!this._canViewerSee(me, p, map, state.roundEvent)) continue;
      aliveIds.add(p.id);

      const ch = CHAR_MAP[p.charId] || { color: '#38bdf8' };
      const skin = BOAT_SKIN_MAP[p.skinId] || BOAT_SKIN_MAP.auto;
      const hullHex = skin.hull || ch.color;
      const roleHex = roleHexFor(p, this._mode);

      let rig = this.playerRigs.get(p.id);
      if (!rig || rig.charId !== p.charId || rig.hullHex !== hullHex || rig.roleHex !== roleHex || rig.modelsReady !== this.modelsReady) {
        if (rig) this._removeFrom(this.dynamicGroup, rig.root);
        rig = this._createCharRig(p.charId, hullHex, roleHex, Boolean(skin.hull));
        this.dynamicGroup.add(rig.root);
        this.playerRigs.set(p.id, rig);
      }

      const sp = this.smoothPos.get(p.id) || p;
      rig.root.visible = true;
      rig.root.position.set(sp.x, 0, sp.y);

      // 🎭 Durum tabanlı poz sistemi: tüm çarlar ortak pozları paylaşır, çar başına sadece aksesuarlar değişir
      const anim = rig.anim || (rig.anim = { hitT: 0, castT: [0, 0], prevItems: null, spawnT: 0, lastHf: 0, lastT: this.time, sy: 1, dead: false });
      const adt = Math.max(0, Math.min(0.1, this.time - anim.lastT));
      anim.lastT = this.time;
      if (anim.dead) { anim.dead = false; anim.spawnT = 0.5; anim.hitT = 0; }
      const hf = this.hitFlash.get(p.id) || 0;
      if (hf > anim.lastHf + 0.01) anim.hitT = 0.34;
      anim.lastHf = hf;
      anim.hitT = Math.max(0, anim.hitT - adt);
      anim.spawnT = Math.max(0, anim.spawnT - adt);
      const curItems = p.items || [];
      for (let s = 0; s < 2; s++) {
        const it = curItems[s];
        const prev = anim.prevItems?.[s];
        if (it && prev && prev.id === it.id && (it.usesLeft < prev.usesLeft || it.cd > prev.cd + 0.3)) anim.castT[s] = 0.3;
        anim.castT[s] = Math.max(0, anim.castT[s] - adt);
      }
      anim.prevItems = curItems.map(it => ({ id: it.id, usesLeft: it.usesLeft, cd: it.cd }));

      const spd = Math.hypot(p.vx || 0, p.vy || 0);
      const knock = anim.hitT / 0.34; // 1 → 0: vurulunca ani geri savrulma, sonra toparlanma
      const stunned = Boolean(p.stunTimer);
      const rooted = Boolean(p.rootTimer) && !stunned;
      const blind = (p.blindTimer || 0) > 0 && !stunned && !rooted;
      const dashing = !p.submerged && (Boolean(p.ramActive) || spd > 330);
      const hpRatio = (p.hp || 0) / Math.max(1, p.maxHp || 120);
      const lowHp = hpRatio < 0.25 && !p.submerged;
      const onLand = Boolean(p.onLand) && !p.submerged;
      const riding = !onLand && rig.charId === 'dalgabinici' && !p.submerged && (spd > 170 || p.inCurrent || Boolean(p.ramActive));

      // 🏃 Karada/iskelede dik durup koşma; su üstünde yüzme; su altında süzülme!
      const runBounce = (onLand && spd > 28) ? Math.abs(Math.sin(anim.legPhase || 0)) * 3.0 : 0;
      const flying = (p.fly || 0) > 0;
      const targetY = flying
        ? FLY_HEIGHT + Math.sin(this.time * 3.1 + sp.x * 0.02) * 2.5
        : p.submerged
          ? -3.2
          : onLand
            ? (13.2 + runBounce)
            : (Math.sin(this.time * 3.8 + sp.x * 0.02) * 1.4) + (riding ? 5 : 0) + (lowHp ? -1.6 : 0);
      // Havalanma / iniş daha yumuşak süzülsün
      rig.diveY += (targetY - rig.diveY) * (flying || rig.diveY > 20 ? 0.09 : 0.25);
      const spawnK = anim.spawnT / 0.5;
      rig.body.position.y = rig.diveY - spawnK * spawnK * 14;
      const targetSy = p.submerged ? 0.86 : 1.0;
      anim.sy += (targetSy - anim.sy) * 0.2;
      rig.body.scale.set(1 + knock * 0.08, anim.sy * (1 - knock * 0.12), 1 + knock * 0.08);
      // Yeniden doğunca sudan fırlayıp hafif esneyerek yerine oturma
      const popScale = spawnK > 0 ? 1 + Math.sin((1 - spawnK) * Math.PI) * 0.18 - spawnK * 0.25 : 1;
      rig.root.scale.setScalar(popScale);
      rig.body.rotation.y = -sp.aim;
      rig.ring.position.y = onLand ? 9.6 : 3.5;
      rig.ring.material.opacity = p.submerged ? 0.92 : 0.78;
      rig.ring.material.color.set(p.submerged ? '#38bdf8' : rig.roleHex);
      if (rig.animParts?.swimCollar) {
        rig.animParts.swimCollar.visible = !onLand && !p.submerged;
      }

      // Sync the real 2 items held in the swimmer's right & left hands!
      this._syncHandheldItems(rig, p);
      this._syncFlightRig(rig, flying);

      const prevA = this.prevAim.get(p.id);
      let dAim = 0;
      if (prevA !== undefined) {
        dAim = Math.atan2(Math.sin(sp.aim - prevA), Math.cos(sp.aim - prevA));
      }
      this.prevAim.set(p.id, sp.aim);
      const targetBank = Math.max(-0.22, Math.min(0.22, dAim * 3.0));
      rig.bankAngle = (rig.bankAngle || 0) + (targetBank - (rig.bankAngle || 0)) * 0.18;
      const recoil = this.shipRecoil.get(p.id) || 0;
      const recoilPush = recoil > 0 ? -(recoil / 0.16) * 6.5 : 0;
      const push = recoilPush - knock * 7;
      const jitter = rooted ? Math.sin(this.time * 38) * 1.3 : 0;
      const cosAim = Math.cos(sp.aim);
      const sinAim = Math.sin(sp.aim);
      rig.body.position.x = cosAim * push - sinAim * jitter;
      rig.body.position.z = sinAim * push + cosAim * jitter;

      let roll = Math.sin(this.time * 4.5 + sp.y * 0.02) * 0.05 + rig.bankAngle;
      if (stunned) roll += Math.sin(this.time * 6) * 0.18;
      if (rooted) roll += Math.sin(this.time * 22) * 0.12;
      rig.body.rotation.x = roll;
      // Pitch: negatif = öne eğilme, pozitif = geriye yaslanma
      let pitch;
      if (p.submerged) pitch = -0.78;
      else if (dashing) pitch = -0.62;
      else if (riding) pitch = -0.2;
      else pitch = -Math.min(0.14, spd * 0.00045) + (recoil > 0 ? 0.14 : 0) + (lowHp ? 0.1 : 0);
      if (flying) pitch = -Math.min(0.32, spd * 0.0011); // roketle öne eğilerek süzülür
      pitch += knock * 0.42;
      rig.body.rotation.z = pitch;

      const slowMul = p.slowTimer ? 0.55 : 1;
      // Sürekli artan yüzme fazı (time * değişkenHız yerine!) -> hızlanınca elde item titremesi SIFIR!
      const armSpd = (2.4 + Math.min(3.6, spd * 0.016)) * slowMul;
      const legRate = (4.6 + Math.min(5.8, spd * 0.028)) * slowMul;
      anim.armPhase = (anim.armPhase ?? (p.id?.length || 0)) + dt * armSpd;
      anim.legPhase = (anim.legPhase ?? (p.id?.length || 0)) + dt * legRate;
      const stroke = Math.sin(anim.armPhase);
      const ap = rig.animParts;
      if (ap.rightArm && ap.leftArm) {
        const R = ap.rightArm.rotation;
        const L = ap.leftArm.rotation;
        if (stunned) {
          // Kollar sarkık, sersem sallanma
          R.y = 0.05 + Math.sin(this.time * 3) * 0.12; L.y = -0.05 + Math.sin(this.time * 3 + 1) * 0.12;
          R.z = -0.35; L.z = -0.35;
        } else if (rooted) {
          // Çapadan/ağdan kurtulmak için çırpınma
          R.y = 0.2 + Math.sin(this.time * 16) * 0.28; L.y = -0.2 - Math.sin(this.time * 16 + 1.3) * 0.28;
          R.z = 0.72 + Math.sin(this.time * 14) * 0.4; L.z = 0.72 - Math.sin(this.time * 14) * 0.4;
        } else if (blind) {
          // Elleri gözlerine kapatır
          R.y = 0.85; L.y = -0.85; R.z = 0.92; L.z = 0.92;
        } else if (dashing) {
          // Süpermen hamlesi: iki kol öne kenetli
          R.y = 0.25; L.y = -0.25; R.z = 0.12; L.z = 0.12;
        } else if (riding) {
          // Sörf dengesi: kollar yana açık
          R.y = -0.55 + Math.sin(this.time * 3.5) * 0.06; L.y = 0.55 - Math.sin(this.time * 3.5) * 0.06;
          R.z = 0.35; L.z = 0.35;
        } else {
          const recPitch = recoil > 0 ? 0.42 : 0;
          const moveAmp = Math.min(1, spd / 160);
          R.y = 0.08 + stroke * (0.03 + moveAmp * 0.09);
          L.y = -0.08 - stroke * (0.03 + moveAmp * 0.09);
          R.z = recPitch + stroke * (0.025 + moveAmp * 0.055);
          L.z = recPitch - stroke * (0.025 + moveAmp * 0.055);
          if (lowHp && Math.sin(this.time * 1.7 + sp.x * 0.01) > 0.3) {
            // Bitkin, yardım ister gibi el sallama
            R.z = 1.15 + Math.sin(this.time * 10) * 0.25;
          }
        }
        // İtem kullanımı: o eldeki kol ileri savrulur (rakip hangi itemi kullandığını görür)
        const c0 = anim.castT[0] / 0.3;
        const c1 = anim.castT[1] / 0.3;
        if (c0 > 0) { R.z += Math.sin(c0 * Math.PI) * 0.9; R.y += c0 * 0.45; }
        if (c1 > 0) { L.z += Math.sin(c1 * Math.PI) * 0.9; L.y -= c1 * 0.45; }
        if (knock > 0) { R.z += knock * 0.55; L.z += knock * 0.55; }
      }
      if (ap.rightLeg && ap.leftLeg) {
        let base = onLand ? 1.52 : 0.55;
        let legAmp = onLand ? (spd > 28 ? 0.58 : 0.04) : (spd > 35 ? 0.3 : 0.09);
        let legSin = Math.sin(anim.legPhase);
        if (riding) { base = 1.3; legAmp = 0.05; }
        else if (dashing && !onLand) { base = 0.2; legAmp = 0.12; legSin = Math.sin(anim.legPhase * 1.4); }
        else if (rooted) { legAmp = 0.45; legSin = Math.sin(this.time * 18); }
        else if (stunned) { legAmp = 0.04; }
        ap.rightLeg.rotation.z = base + legSin * legAmp;
        ap.leftLeg.rotation.z = base - legSin * legAmp;
      }
      if (ap.head) {
        if (stunned) {
          ap.head.rotation.x = Math.sin(this.time * 7) * 0.3;
          ap.head.rotation.z = Math.cos(this.time * 7) * 0.12;
        } else {
          ap.head.rotation.x = 0;
          ap.head.rotation.z = knock * 0.4 + (lowHp ? 0.22 : 0);
        }
      }
      if (rig.glb) {
        this._updateGlbCharPose(rig, { flying, onLand, spd, stunned, rooted, blind, dashing, riding: riding && !flying, castT: anim.castT, knock }, adt);
      }
      if (ap.stunStars) {
        ap.stunStars.visible = stunned && !p.submerged;
        if (ap.stunStars.visible) {
          ap.stunStars.rotation.y = this.time * 5;
          ap.stunStars.position.y = 36 + rig.diveY + Math.sin(this.time * 6) * 1.5;
        }
      }
      if (ap.swimCollar) {
        const sc = 0.94 + Math.sin(this.time * 4.5 + sp.x * 0.02) * 0.08 + Math.min(0.12, spd * 0.00035);
        ap.swimCollar.scale.set(sc, sc, 1);
        ap.swimCollar.rotation.z += 0.015;
        ap.swimCollar.visible = !p.submerged;
      }
      if (ap.snorkel) {
        ap.snorkel.visible = Boolean(p.submerged);
        // Keep snorkel pointing straight UP toward the sky even while tilted face-down!
        ap.snorkel.rotation.z = p.submerged ? 0.78 : 0;
      }

      // Çara özel aksesuar animasyonları
      if (ap.tail) ap.tail.rotation.y = Math.sin(this.time * (8 + spd * 0.035)) * 0.44;
      if (ap.backFin) ap.backFin.rotation.x = Math.sin(this.time * (5 + spd * 0.02)) * 0.12;
      if (ap.tentacles) {
        const tSpd = dashing ? 11 : 5;
        for (const t of ap.tentacles) {
          t.group.rotation.y = t.baseA * (dashing ? 0.45 : 1) + Math.sin(this.time * tSpd + t.idx) * 0.24;
          t.group.rotation.z = Math.cos(this.time * (tSpd - 1) + t.idx) * 0.18;
        }
      }
      if (ap.coatTail) {
        ap.coatTail.rotation.y = Math.sin(this.time * 5 + sp.x * 0.01) * (spd > 35 ? 0.18 : 0.06);
        ap.coatTail.rotation.z = -Math.min(0.32, spd * 0.0011);
      }
      if (ap.ghostMats) {
        const flick = 0.62 + Math.sin(this.time * 3.1 + sp.x * 0.01) * 0.12 + (Math.random() < 0.03 ? -0.2 : 0) - (p.inFog ? 0.14 : 0);
        ap.ghostMats[0].opacity = Math.max(0.3, flick);
        ap.ghostMats[1].opacity = Math.max(0.4, flick + 0.18);
        ap.ghostMats[2].opacity = Math.max(0.45, flick + 0.26);
        for (let w = 0; w < ap.wisps.length; w++) {
          const wisp = ap.wisps[w];
          wisp.visible = !p.submerged;
          wisp.position.z = Math.sin(this.time * 3 + w * 1.4) * (2 + w * 1.6);
          wisp.position.y = 7 - w * 1.2 + Math.sin(this.time * 4 + w) * 1.2;
          wisp.position.x = -12 - w * (7.5 + Math.min(4, spd * 0.012));
        }
      }
      if (ap.beam) {
        ap.beam.visible = !p.submerged && !stunned && !blind;
        ap.beam.rotation.y = -sp.aim;
        ap.beam.position.y = 2.6 + rig.diveY * 0.3;
        ap.beam.material.opacity = 0.26 + Math.sin(this.time * 11) * 0.02 + Math.sin(this.time * 2.3) * 0.03;
      }
      if (ap.lampGlow) {
        const lg = 34 * (0.92 + Math.sin(this.time * 9) * 0.08);
        ap.lampGlow.scale.set(lg, lg, 1);
      }
      if (ap.board) {
        const board = ap.board;
        board.rotation.order = 'YXZ';
        board.visible = !p.submerged && !flying;
        board.rotation.y = -sp.aim;
        board.rotation.x = riding ? rig.bankAngle * 2.4 : Math.sin(this.time * 3.4 + sp.x * 0.02) * 0.05;
        board.rotation.z = riding ? 0.07 : 0;
        board.position.y = 3.6 + (riding ? 1.6 : rig.diveY * 0.4);
        board.position.x = cosAim * (push * 0.6);
        board.position.z = sinAim * (push * 0.6);
      }

      if (ap.flag) {
        const flag = ap.flag;
        flag.material.color.set(p.hasCrown ? '#fde047' : rig.roleHex);
        const pos = flag.geometry.attributes.position;
        const flutter = 8.5 + spd * 0.03;
        for (let vi = 0; vi < pos.count; vi++) {
          const lx = pos.getX(vi); // 0 at pole, -16 at tip
          const factor = Math.abs(lx) / 16;
          pos.setZ(vi, Math.sin(this.time * flutter + lx * 0.35 + sp.x * 0.05) * 2.8 * factor);
        }
        pos.needsUpdate = true;
      }

      rig.shield.visible = (p.shield || 0) > 0 && !(p.mirrorTimer > 0);
      if (rig.mirrorDome) {
        rig.mirrorDome.visible = (p.mirrorTimer || 0) > 0;
        if (rig.mirrorDome.visible) {
          rig.mirrorDome.rotation.y = this.time * 2.6;
          rig.mirrorDome.rotation.x = this.time * 1.4;
        }
      }
      if (rig.shockCage) {
        rig.shockCage.visible = (p.stunTimer || 0) > 0 || (p.stunSec || 0) > 0;
        if (rig.shockCage.visible) {
          rig.shockCage.rotation.y = this.time * 9;
          rig.shockCage.rotation.z = this.time * 7;
          const sc = 0.92 + Math.sin(this.time * 32) * 0.14;
          rig.shockCage.scale.setScalar(sc);
        }
      }
      rig.aura.visible = Boolean(p.hasCrown || p.bounty);
      if (rig.aura.visible) rig.aura.scale.setScalar(1 + Math.sin(this.time * 7) * 0.08);

      // Vuruş parlaması / dalış tonu; yoksa malzemenin kendi parıltısına geri dön (Hayalet'in mavi ışıltısı korunur)
      rig.body.traverse((obj) => {
        if (obj.isMesh && obj.material && obj.material.emissive) {
          const ud = obj.material.userData;
          if (hf > 0) {
            obj.material.emissive.set('#ffffff');
            obj.material.emissiveIntensity = 0.85;
          } else if (p.submerged) {
            obj.material.emissive.set('#0284c7');
            obj.material.emissiveIntensity = 0.55;
          } else {
            obj.material.emissive.setHex(ud.baseE ?? 0x000000);
            obj.material.emissiveIntensity = ud.baseEI ?? 0;
          }
        }
      });

      if (me && p.id === me.id) {
        if (flying) {
          showFlyCone = true;
          const spread = FLIGHT.spreadMin + (FLIGHT.spreadMax - FLIGHT.spreadMin) * Math.min(1, p.fb || 0);
          const coneR = FLIGHT.range * 0.62;
          this.flyConeMesh.position.set(sp.x, 3.8, sp.y);
          this.flyConeMesh.rotation.y = -sp.aim;
          this.flyConeMesh.scale.set(coneR, 1, 2 * coneR * Math.tan(spread));
          this.flyConeMesh.material.opacity = 0.12 + Math.min(1, p.fb || 0) * 0.1;
        } else if (p.submerged) {
          showDiveRing = true;
          this.diveRingMesh.position.set(sp.x, 2.5, sp.y);
          this.diveRingMesh.material.color.set(p.diveTime >= 1.0 ? '#ffd166' : '#38bdf8');
        } else {
          const it0 = p.items?.[0];
          const maxR = (it0 && it0.usesLeft > 0 && ALL_ITEMS[it0.id]?.range) ? Math.min(310, ALL_ITEMS[it0.id].range * 0.5) : 135;
          // Clip aim laser cleanly at rocks/ships so it never pierces through solid islands!
          let range = maxR;
          const cosA = Math.cos(sp.aim);
          const sinA = Math.sin(sp.aim);
          for (let d = 28; d <= maxR; d += 14) {
            const tx = sp.x + cosA * d;
            const ty = sp.y + sinA * d;
            let hit = false;
            for (const obs of map.rocks || []) {
              if (obs.type === 'rock') {
                if (dist(tx, ty, obs.x, obs.y) <= obs.r + 3) { hit = true; break; }
              } else if (tx >= obs.x && tx <= obs.x + obs.w && ty >= obs.y && ty <= obs.y + obs.h) {
                hit = true; break;
              }
            }
            if (hit) { range = d; break; }
          }
          showAim = true;
          this.aimGuideMesh.position.set(sp.x, 3.6, sp.y);
          this.aimGuideMesh.rotation.y = -sp.aim;
          this.aimGuideMesh.scale.set(range, 1, 1);
          this.aimGuideMesh.material.color.set(p.role === 'hunter' ? '#ffd166' : '#80ffdb');
        }
      }
    }

    this.aimGuideMesh.visible = showAim;
    this.flyConeMesh.visible = showFlyCone;
    this.diveRingMesh.visible = showDiveRing;

    for (const [id, rig] of this.playerRigs.entries()) {
      if (!aliveIds.has(id)) rig.root.visible = false;
    }
  }

  _syncDecoys(decoys, me, map) {
    const seen = new Set();
    for (const d of decoys) {
      if (me && me.team !== d.team) {
        const myPos = this.smoothPos.get(me.id) || me;
        if (dist(myPos.x, myPos.y, d.x, d.y) > 420 || !hasLineOfSight(map, myPos.x, myPos.y, d.x, d.y)) continue;
      }
      seen.add(d.id);
      let rig = this.decoyRigs.get(d.id);
      if (!rig) {
        const ch = CHAR_MAP[d.charId] || { color: '#38bdf8' };
        rig = this._createCharRig(d.charId, ch.color, d.role === 'hunter' ? '#ffb703' : '#06d6a0', false);
        this.dynamicGroup.add(rig.root);
        this.decoyRigs.set(d.id, rig);
      }
      rig.root.position.set(d.x, 0, d.y);
      rig.body.rotation.y = -d.aim;
      // Root'a bağlı fener konisi / sörf tahtası da aynı yöne baksın (yoksa sahte olduğu belli olur)
      if (rig.animParts.beam) rig.animParts.beam.rotation.y = -d.aim;
      if (rig.animParts.board) rig.animParts.board.rotation.y = -d.aim;
    }
    for (const [id, rig] of this.decoyRigs.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, rig.root);
        this.decoyRigs.delete(id);
      }
    }
  }

  _syncProjectiles(projectiles, players = []) {
    const seen = new Set();
    // 🪝 Kanca halatları: her kare yeni geometri+materyal yaratmak yerine kalıcı çizgiler, uçları yerinde güncellenir
    let ropeCount = 0;

    for (const pr of projectiles) {
      seen.add(pr.id);
      // 🪝 Grapple Hook 3D taut rope connecting hook to its firing ship!
      if (pr.kind === 'hook' && pr.ownerId) {
        const ownerPos = this.smoothPos.get(pr.ownerId) || players.find(pl => pl.id === pr.ownerId);
        if (ownerPos) {
          let line = this.hookRopes[ropeCount];
          if (!line) {
            const rGeo = new THREE.BufferGeometry();
            rGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
            line = new THREE.Line(rGeo, this._sharedMat('hookRope',
              () => new THREE.LineBasicMaterial({ color: '#fde68a', transparent: true, opacity: 0.85 })));
            line.frustumCulled = false; // uçlar her kare değişiyor, sınır küresi hesaplamayalım
            this.dynamicGroup.add(line);
            this.hookRopes.push(line);
          }
          const pos = line.geometry.attributes.position;
          pos.setXYZ(0, ownerPos.x, 12, ownerPos.y);
          pos.setXYZ(1, pr.x, 11, pr.y);
          pos.needsUpdate = true;
          line.visible = true;
          ropeCount++;
        }
      }
      let m = this.projMeshes.get(pr.id);
      if (!m) {
        const col = pr.color || '#ffd166';
        const g = new THREE.Group();

        if (pr.kind === 'flybullet') {
          // 🚀 Uçuş tabancası izli mermisi: ince sarı çizgi + küçük parıltı, yüksekten süzülerek iner
          const tracer = new THREE.Mesh(
            this._sharedGeom('flyTracer', () => new THREE.CylinderGeometry(1.1, 1.1, 22, 6)),
            this._sharedMat('flyTracer', () => new THREE.MeshBasicMaterial({ color: '#fef08a', transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending }))
          );
          tracer.rotation.z = Math.PI / 2;
          tracer.position.x = -8;
          g.add(tracer);
          g.add(this._projGlow(col, 18, 0.9));
          g.userData.sx = pr.x; g.userData.sy = pr.y;
          this.dynamicGroup.add(g);
          this.projMeshes.set(pr.id, g);
          m = g;
        }
      }
      if (!m) {
        const col = pr.color || '#ffd166';
        const g = new THREE.Group();
        // Geometri/materyal mermi türü + renge göre paylaşılır: her atışta GPU'ya yeni tampon yüklenmez,
        // mermi yok olunca da dispose edilmez (bkz. _sharedAsset)
        const headMat = this._sharedMat('projHead:' + col, () => new THREE.MeshBasicMaterial({ color: col }));
        let head;
        if (pr.kind === 'harpoon' || pr.kind === 'hook') {
          head = new THREE.Mesh(this._sharedGeom('harpoon', () => new THREE.CylinderGeometry(2.4, 3.6, 28, 8)), headMat);
          head.rotation.z = Math.PI / 2;
        } else if (pr.kind === 'net' || pr.kind === 'electric_net') {
          head = new THREE.Mesh(this._sharedGeom('net', () => new THREE.TorusGeometry(12, 2.6, 8, 16)), headMat);
          head.rotation.x = Math.PI / 2;
        } else {
          const rad = Math.round((pr.r ? pr.r * 1.05 : 7) * 4) / 4;
          head = new THREE.Mesh(this._sharedGeom('ball:' + rad, () => new THREE.SphereGeometry(rad, 10, 8)), headMat);
        }
        g.add(head);

        const trailLen = pr.firearm ? 56 : 34;
        const trail = new THREE.Mesh(
          this._sharedGeom(pr.firearm ? 'trailFire' : 'trail', () => new THREE.ConeGeometry(pr.firearm ? 5.0 : 3.6, trailLen, 8)),
          this._sharedMat('projTrail:' + col, () => new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.45, depthWrite: false }))
        );
        trail.rotation.z = Math.PI / 2;
        trail.position.x = -trailLen * 0.55;
        g.add(trail);

        const glow = this._projGlow(col, pr.firearm ? 44 : 30, pr.firearm ? 0.85 : 0.65);
        g.add(glow);

        this.dynamicGroup.add(g);
        this.projMeshes.set(pr.id, g);
        m = g;
      }
      let prY = 11;
      if (pr.kind === 'flybullet' && m.userData.sx !== undefined) {
        const trav = Math.hypot(pr.x - m.userData.sx, pr.y - m.userData.sy);
        prY = 11 + (FLY_HEIGHT * 0.8 - 11) * Math.max(0, 1 - trav / 260);
      }
      m.position.set(pr.x, prY, pr.y);
      m.rotation.y = -Math.atan2(pr.vy || 0, pr.vx || 1);
    }
    for (let i = ropeCount; i < this.hookRopes.length; i++) this.hookRopes[i].visible = false;
    for (const [id, m] of this.projMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        this.projMeshes.delete(id);
      }
    }
  }

  _syncBarrels(barrels) {
    const seen = new Set();
    for (const b of barrels) {
      seen.add(b.id);
      let m = this.barrelMeshes.get(b.id);
      if (!m) {
        const g = new THREE.Group();
        const glb = this._cloneGLB('barrel', 18.5, -1, (b.id * 1.3) % 6.28, '#b91c1c');
        if (glb) {
          g.add(glb);
        } else {
          const fb = new THREE.Mesh(
            new THREE.CylinderGeometry(8.5, 8.5, 16, 12),
            new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.55 })
          );
          fb.position.y = 8;
          g.add(fb);
        }
        const fuse = new THREE.Mesh(new THREE.SphereGeometry(2.2, 8, 8), new THREE.MeshBasicMaterial({ color: '#fde047' }));
        fuse.position.y = 18.5;
        g.add(fuse);
        const fuseGlow = this._makeGlowSprite('#fb923c', 18, 0.7);
        fuseGlow.position.y = 18.5;
        g.add(fuseGlow);
        g.add(this._makeContactShadow(14, 0.52));

        this.dynamicGroup.add(g);
        this.barrelMeshes.set(b.id, g);
        m = g;
      }
      m.position.set(b.x, Math.sin(this.time * 4 + b.id) * 1.8, b.y);
    }
    for (const [id, m] of this.barrelMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        this.barrelMeshes.delete(id);
      }
    }
  }

  _syncPowerups(powerups) {
    const seen = new Set();
    for (const pu of powerups) {
      seen.add(pu.id);
      let m = this.powerupMeshes.get(pu.id);
      if (!m) {
        const def = POWERUP_MAP[pu.kind];
        const col = def?.color || '#ffd166';
        const g = new THREE.Group();
        const spinWrap = new THREE.Group();
        const glb = this._cloneGLB('chest', 20, 3, 0, null);
        if (glb) {
          spinWrap.add(glb);
        } else {
          const fb = new THREE.Mesh(
            new THREE.BoxGeometry(15, 11, 11),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.4 })
          );
          fb.position.y = 9;
          spinWrap.add(fb);
        }
        g.add(spinWrap);

        const ring = new THREE.Mesh(
          new THREE.RingGeometry(15, 18.2, 28),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 3.6;
        g.add(ring);
        g.add(this._makeContactShadow(16, 0.5));
        const puGlow = this._makeGlowSprite(col, 34, 0.5);
        puGlow.position.y = 12;
        g.add(puGlow);

        this.dynamicGroup.add(g);
        this.powerupMeshes.set(pu.id, g);
        m = g;
      }
      m.position.set(pu.x, Math.sin(this.time * 3.5 + pu.id) * 3.2, pu.y);
      m.children[0].rotation.y = this.time * 1.4;
    }
    for (const [id, m] of this.powerupMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        this.powerupMeshes.delete(id);
      }
    }
  }

  // 🌫️ Hayalet Sis: sürüklenen sis gruplarını kurucunun bildirdiği konuma yumuşakça kaydır
  _syncDriftFogs(fogs, dt) {
    if (!Array.isArray(fogs) || fogs.length !== this.fogGroups.length) return;
    const k = Math.min(1, dt * 4);
    for (let i = 0; i < fogs.length; i++) {
      const g = this.fogGroups[i];
      g.position.x += (fogs[i].x - g.position.x) * k;
      g.position.z += (fogs[i].y - g.position.z) * k;
    }
  }

  _syncBreakables(breakables) {
    const isIceMap = this.currentMapId === 'buzul_bogazi';
    const seen = new Set();
    for (const br of breakables) {
      seen.add(br.id);
      let m = this.breakableMeshes.get(br.id);
      if (!m) {
        const g = new THREE.Group();
        const rad = br.r || 28;
        if (isIceMap || br.ice) {
          // 🧊 Unmistakable Glowing Crystalline Breakable Ice Spires (distinct from permanent white glaciers!)
          const iceMat = new THREE.MeshStandardMaterial({
            color: '#67e8f9',
            emissive: '#0891b2',
            emissiveIntensity: 0.65,
            roughness: 0.1,
            metalness: 0.25,
            transparent: true,
            opacity: 0.92
          });
          const shardMat = new THREE.MeshStandardMaterial({
            color: '#cffafe',
            emissive: '#22d3ee',
            emissiveIntensity: 0.55,
            roughness: 0.08,
            metalness: 0.3
          });
          // Main tall glowing ice crystal spire
          const mainSpire = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.58, rad * 1.45, 6), iceMat);
          mainSpire.position.y = rad * 0.58;
          mainSpire.rotation.y = (br.id % 5) * 0.7;
          mainSpire.castShadow = true;
          g.add(mainSpire);
          // 3 angled crystal shards around the core
          for (let k = 0; k < 3; k++) {
            const a = (k / 3) * Math.PI * 2 + (br.id % 4) * 0.5;
            const sh = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.34, rad * 0.95, 5), shardMat);
            sh.position.set(Math.cos(a) * rad * 0.42, rad * 0.32, Math.sin(a) * rad * 0.42);
            sh.rotation.z = -Math.cos(a) * 0.42;
            sh.rotation.x = Math.sin(a) * 0.42;
            g.add(sh);
          }
          // Glowing cyan breakable ring on water surface so players immediately spot it!
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(rad * 0.9, rad * 1.12, 24),
            new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 2.6;
          g.add(ring);
          const glow = this._makeGlowSprite('#22d3ee', rad * 2.6, 0.55);
          glow.position.y = rad * 0.55;
          g.add(glow);
        } else if (br.wreck) {
          // ⚓ Çürük enkaz parçası: küçük batık gövde dilimi; ganimetli olanın üstünde altın parıltı
          const piece = this._cloneGLB('shipWreck', rad * 2.4, -7, (br.id % 6) * 1.05);
          if (piece) {
            piece.rotation.z = ((br.id % 3) - 1) * 0.1;
            g.add(piece);
          } else {
            const fb = new THREE.Mesh(
              new THREE.CylinderGeometry(rad * 0.8, rad, 12, 8),
              new THREE.MeshStandardMaterial({ color: '#5b3a1e', roughness: 0.9 })
            );
            fb.position.y = 4;
            g.add(fb);
          }
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(rad * 0.95, rad * 1.1, 24),
            new THREE.MeshBasicMaterial({ color: br.loot ? '#fbbf24' : '#a16207', transparent: true, opacity: br.loot ? 0.8 : 0.45, side: THREE.DoubleSide, depthWrite: false })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 2.4;
          g.add(ring);
          if (br.loot) {
            const glow = this._makeGlowSprite('#fbbf24', rad * 2.2, 0.6);
            glow.position.y = rad * 0.7;
            g.add(glow);
          }
        } else {
          // Realistic floating wooden sea-barricade cluster (3 tilted pirate crates lashed together — NO giant dining table!)
          const offsets = [
            [-rad * 0.34, -rad * 0.2, 0.25, 22],
            [rad * 0.32, -rad * 0.14, 1.4, 20],
            [0, rad * 0.32, 0.8, 21]
          ];
          let added = 0;
          for (const [ox, oz, rot, sz] of offsets) {
            const c = this._cloneGLB('barricade', sz, -3, rot + (br.id % 4));
            if (c) {
              c.position.set(ox, 0, oz);
              c.rotation.z = (added - 1) * 0.12;
              g.add(c);
              added++;
            }
          }
          if (added === 0) {
            const fb = new THREE.Mesh(
              new THREE.BoxGeometry(rad * 1.2, 14, rad * 1.2),
              new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.8 })
            );
            fb.position.y = 6;
            g.add(fb);
          }
        }
        this.dynamicGroup.add(g);
        this.breakableMeshes.set(br.id, g);
        m = g;
      }
      const hpRatio = Math.max(0.48, (br.hp || 1) / (br.maxHp || 100));
      m.position.set(br.x, (hpRatio - 1) * 6, br.y);
      m.scale.set(1, hpRatio, 1);
    }
    for (const [id, m] of this.breakableMeshes.entries()) {
      if (!seen.has(id)) {
        // Shattered wooden crate barricade -> scatter bobbing 3D wood planks!
        this._spawnWoodDebris(m.position.x, m.position.z, 4);
        this._spawnBurst(m.position.x, m.position.z, '#d97706', 8, 95, 70);
        this._removeFrom(this.dynamicGroup, m);
        this.breakableMeshes.delete(id);
      }
    }
  }

  _syncTraps(traps, me) {
    const seen = new Set();
    for (const tr of traps) {
      const isAlly = me && tr.team === me.team;
      if (!isAlly && tr.armed && !tr.revealed) continue;
      seen.add(tr.id);
      let m = this.trapMeshes.get(tr.id);
      if (!m) {
        const col = tr.kind === 'mine' ? '#ef476f' : '#ffb703';
        const g = new THREE.Group();
        const orb = new THREE.Mesh(
          new THREE.OctahedronGeometry(9.5, 0),
          new THREE.MeshStandardMaterial({ color: col, roughness: 0.35, metalness: 0.35 })
        );
        orb.position.y = 6.5;
        g.add(orb);
        const r = new THREE.Mesh(
          new THREE.RingGeometry((tr.r || 38) - 2, tr.r || 38, 28),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: isAlly ? 0.42 : 0.68, side: THREE.DoubleSide, depthWrite: false })
        );
        r.rotation.x = -Math.PI / 2;
        r.position.y = 2.0;
        g.add(r);
        this.dynamicGroup.add(g);
        this.trapMeshes.set(tr.id, g);
        m = g;
      }
      m.position.set(tr.x, 0, tr.y);
    }
    for (const [id, m] of this.trapMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        this.trapMeshes.delete(id);
      }
    }
  }

  _syncZones(zones) {
    const seen = new Set();
    for (const z of zones) {
      seen.add(z.id);
      let m = this.zoneMeshes.get(z.id);
      if (!m) {
        if (z.kind === 'gravity') {
          // 🌀 3D Spinning Whirlpool Vortex Funnel + glowing concentric rings!
          const g = new THREE.Group();
          const base = new THREE.Mesh(
            new THREE.PlaneGeometry(z.r * 2.25, z.r * 2.25),
            new THREE.MeshBasicMaterial({ map: this.mistTex, color: '#a855f7', transparent: true, opacity: 0.42, depthWrite: false })
          );
          base.rotation.x = -Math.PI / 2;
          g.add(base);
          const funnel = new THREE.Mesh(
            new THREE.ConeGeometry(z.r * 0.72, 26, 20, 1, true),
            new THREE.MeshBasicMaterial({ color: '#c084fc', wireframe: true, transparent: true, opacity: 0.52, depthWrite: false })
          );
          funnel.rotation.x = Math.PI;
          funnel.position.y = 6;
          g.add(funnel);
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(z.r * 0.85, z.r, 32),
            new THREE.MeshBasicMaterial({ color: '#e879f9', transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 2.6;
          g.add(ring);
          this.dynamicGroup.add(g);
          this.zoneMeshes.set(z.id, g);
          m = g;
        } else if (z.kind === 'lightning_warn') {
          // ⚡ Şimşek uyarısı: içten dolan sarı disk + yanıp sönen kenar halkası
          const g = new THREE.Group();
          const fill = new THREE.Mesh(
            new THREE.CircleGeometry(z.r, 32),
            new THREE.MeshBasicMaterial({ color: '#fde047', transparent: true, opacity: 0.28, depthWrite: false })
          );
          fill.rotation.x = -Math.PI / 2;
          g.add(fill);
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(z.r - 5, z.r, 40),
            new THREE.MeshBasicMaterial({ color: '#fef9c3', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.4;
          g.add(ring);
          g.userData.warnStart = this.time;
          g.userData.warnDur = z.maxLife || 1.1;
          this.dynamicGroup.add(g);
          this.zoneMeshes.set(z.id, g);
          m = g;
        } else {
          let col = '#0f172a';
          let op = 0.72;
          if (z.kind === 'flare') { col = '#fb7185'; op = 0.25; }
          else if (z.kind === 'kelp') { col = '#10b981'; op = 0.44; }
          m = new THREE.Mesh(
            new THREE.PlaneGeometry(z.r * 2.25, z.r * 2.25),
            new THREE.MeshBasicMaterial({
              map: this.mistTex,
              color: col,
              transparent: true,
              opacity: op,
              depthWrite: false
            })
          );
          m.rotation.x = -Math.PI / 2;
          this.dynamicGroup.add(m);
          this.zoneMeshes.set(z.id, m);
        }
      }
      m.position.set(z.x, z.kind === 'ink' ? 10 : 2.3, z.y);
      if (z.kind === 'gravity') m.rotation.y += 0.065;
      else if (z.kind === 'ink') m.rotation.z += 0.025;
      else if (z.kind === 'lightning_warn') {
        const prog = Math.min(1, (this.time - m.userData.warnStart) / m.userData.warnDur);
        const fill = m.children[0];
        fill.scale.setScalar(Math.max(0.08, prog));
        fill.material.opacity = 0.22 + prog * 0.3;
        m.children[1].material.opacity = 0.45 + 0.45 * (0.5 + 0.5 * Math.sin(this.time * (10 + prog * 18)));
      }
    }
    for (const [id, m] of this.zoneMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        this.zoneMeshes.delete(id);
      }
    }
  }

  _syncBuoys(buoys) {
    const seen = new Set();
    for (const rb of buoys) {
      seen.add(rb.id);
      let m = this.buoyMeshes.get(rb.id);
      if (!m) {
        const g = new THREE.Group();
        const glb = this._cloneGLB('buoy', 38, -2, 0);
        if (glb) {
          g.add(glb);
        } else {
          const torus = new THREE.Mesh(
            new THREE.TorusGeometry(13.5, 4.2, 10, 20),
            new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.35 })
          );
          torus.rotation.x = Math.PI / 2;
          torus.position.y = 5.5;
          g.add(torus);
        }
        const ring = new THREE.Mesh(
          new THREE.RingGeometry((rb.r || 66) - 3, rb.r || 66, 32),
          new THREE.MeshBasicMaterial({ color: '#06d6a0', transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 2.0;
        g.add(ring);
        this.dynamicGroup.add(g);
        this.buoyMeshes.set(rb.id, g);
        m = g;
      }
      m.position.set(rb.x, Math.sin(this.time * 4) * 1.8, rb.y);
    }
    for (const [id, m] of this.buoyMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        this.buoyMeshes.delete(id);
      }
    }
  }

  _syncGeysers(geysers) {
    const seen = new Set();
    for (let i = 0; i < geysers.length; i++) {
      const gz = geysers[i];
      const key = `g_${i}`;
      seen.add(key);
      let m = this.geyserMeshes.get(key);
      if (!m) {
        const g = new THREE.Group();
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(gz.r - 4, gz.r, 28),
          new THREE.MeshBasicMaterial({ color: '#ff6b35', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 2.0;
        g.add(ring);
        const col = new THREE.Mesh(
          new THREE.CylinderGeometry(gz.r * 0.55, gz.r * 0.78, 95, 14),
          new THREE.MeshBasicMaterial({ color: '#ff5500', transparent: true, opacity: 0.8, depthWrite: false })
        );
        col.position.y = 48;
        col.visible = false;
        g.add(col);
        this.dynamicGroup.add(g);
        this.geyserMeshes.set(key, g);
        m = g;
      }
      m.position.set(gz.x, 0, gz.y);
      const erupting = gz.phase === 'erupt';
      const warning = gz.phase === 'warn';
      m.children[0].visible = warning || erupting;
      m.children[0].material.color.set(erupting ? '#ff3b30' : '#fbbf24');
      m.children[1].visible = erupting;
      if (erupting) m.children[1].scale.y = 0.8 + Math.sin(this.time * 24) * 0.2;
    }
    for (const [k, m] of this.geyserMeshes.entries()) {
      if (!seen.has(k)) {
        this._removeFrom(this.dynamicGroup, m);
        this.geyserMeshes.delete(k);
      }
    }
  }

  _syncKraken(kraken) {
    if (!kraken) {
      if (this.krakenRig) this.krakenRig.group.visible = false;
      return;
    }
    if (!this.krakenRig) this.krakenRig = this._createKrakenRig();
    const kr = this.krakenRig;
    kr.group.visible = true;
    const enraged = Boolean(kraken.enraged);
    const warn = Boolean(kraken.warn);
    const wp = kraken.warnPct || 0;

    // Slam impact splash & violet blast light the moment warning fires!
    if (kr.wasWarn && !warn) {
      this._spawnSplashPlume(kraken.x, kraken.y, enraged ? '#fb7185' : '#e879f9', 1.8);
      this._triggerBlastLight(kraken.x, kraken.y, enraged ? '#f43f5e' : '#d946ef', 7.5);
    }
    kr.wasWarn = warn;

    const bob = Math.sin(this.time * (enraged ? 5.2 : 2.8)) * (warn ? 6.5 : 3.8);
    kr.group.position.set(kraken.x, 0, kraken.y);
    kr.head.position.y = bob + (warn ? wp * 12 : 0);
    kr.head.rotation.y = -(kraken.aim || 0);
    kr.head.rotation.z = Math.sin(this.time * 3.1) * 0.08 + (warn ? -wp * 0.18 : 0);

    // Spinning whirlpool & churning foam
    kr.vortex.rotation.z += enraged ? 0.055 : 0.024;
    kr.foamRing.rotation.z -= enraged ? 0.042 : 0.018;
    const fSc = 0.96 + Math.sin(this.time * 3.2) * 0.08;
    kr.foamRing.scale.set(fSc, fSc, 1);

    // 3D Slam Telegraph Danger Ring!
    kr.warnOuter.visible = warn;
    kr.warnFill.visible = warn;
    if (warn) {
      const rScale = Math.max(16, (kraken.slamR || 150) * wp);
      kr.warnFill.scale.set(rScale, rScale, 1);
      kr.warnOuter.material.color.set(enraged ? '#ff4d6d' : '#f0abfc');
      kr.warnFill.material.opacity = 0.18 + wp * 0.24;
    }

    // Enraged Vortex Boundary Ring + Fiery Red Eyes + Rising Purple Sparks!
    kr.rageRing.visible = enraged;
    if (enraged) {
      kr.rageRing.material.opacity = 0.24 + Math.sin(this.time * 8) * 0.12;
      if (Math.random() < 0.25) {
        this._spawnBurst(kraken.x + (Math.random() - 0.5) * 80, kraken.y + (Math.random() - 0.5) * 80, '#f43f5e', 1, 35, 85);
      }
    }
    const eyeCol = enraged ? '#ff2a55' : '#fde047';
    kr.eyeMat.color.set(eyeCol);
    for (const eg of kr.eyeGlows) {
      eg.material.color.set(eyeCol);
      eg.scale.setScalar(enraged ? 40 + Math.sin(this.time * 14) * 6 : 32);
    }

    // Choreographed 8 S-Curved Tentacles (rear up dramatically during slam warning!)
    const spd = warn ? 11.5 : (enraged ? 6.5 : 3.8);
    for (const t of kr.tentacles) {
      const wave = Math.sin(this.time * spd + t.idx * 0.85);
      t.group.rotation.y = t.baseA + Math.sin(this.time * 1.4 + t.idx) * 0.16;
      // Rear high into the air during telegraph, lash out wildly when enraged!
      t.arm.rotation.z = warn ? (0.36 + wp * 0.42 + wave * 0.12) : (wave * (enraged ? 0.26 : 0.16));
      t.arm.position.y = bob * 0.6 + (warn ? wp * 14 : Math.cos(this.time * spd * 0.8 + t.idx) * 5);
    }
  }

  // 🐙 Perimeter Edge Tentacles erupting from map borders and slamming inward!
  _syncEdgeTentacles(list) {
    const seen = new Set();
    if (!this._edgeTentGeo) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-12, -8, 0),
        new THREE.Vector3(24, 58, 6),
        new THREE.Vector3(74, 88, -6),
        new THREE.Vector3(122, 54, 4),
        new THREE.Vector3(148, 18, 0)
      ]);
      const geo = new THREE.TubeGeometry(curve, 20, 8.5, 10, false);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const frac = Math.max(0, Math.min(1, (pos.getX(i) + 12) / 160));
        const c = curve.getPoint(frac);
        const taper = 1.3 - frac * 0.92;
        pos.setXYZ(
          i,
          c.x + (pos.getX(i) - c.x) * taper,
          c.y + (pos.getY(i) - c.y) * taper,
          c.z + (pos.getZ(i) - c.z) * taper
        );
      }
      geo.computeVertexNormals();
      this._edgeTentGeo = geo;
      this._edgeTentCurve = curve;
    }

    for (const et of list) {
      seen.add(et.id);
      let rig = this.edgeTentMeshes.get(et.id);
      if (!rig) {
        const root = new THREE.Group();
        const skinMat = new THREE.MeshStandardMaterial({ color: '#6b21a8', roughness: 0.3, metalness: 0.18 });
        const cupMat = new THREE.MeshStandardMaterial({ color: '#f5d0fe', roughness: 0.4, emissive: '#c026d3', emissiveIntensity: 0.3 });

        const pivot = new THREE.Group();
        const arm = new THREE.Mesh(this._edgeTentGeo, skinMat);
        arm.castShadow = true;
        pivot.add(arm);
        for (const f of [0.22, 0.42, 0.62, 0.8]) {
          const pt = this._edgeTentCurve.getPoint(f);
          const cup = new THREE.Mesh(this._sharedGeo.sphere, cupMat);
          cup.scale.setScalar(4.4 - f * 2.2);
          cup.position.set(pt.x, pt.y - 4.5, pt.z);
          pivot.add(cup);
        }
        root.add(pivot);

        // Telegraph danger ring + growing red fill at inward impact zone
        const warnOuter = new THREE.Mesh(
          new THREE.RingGeometry(et.r - 5, et.r, 36),
          new THREE.MeshBasicMaterial({ color: '#f0abfc', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
        );
        warnOuter.rotation.x = -Math.PI / 2;
        warnOuter.position.set(74, 2.8, 0);
        root.add(warnOuter);

        const warnFill = new THREE.Mesh(
          new THREE.CircleGeometry(1, 32),
          new THREE.MeshBasicMaterial({ color: '#f43f5e', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
        );
        warnFill.rotation.x = -Math.PI / 2;
        warnFill.position.set(74, 2.6, 0);
        root.add(warnFill);

        // Churning purple surf foam at border eruption anchor
        const baseFoam = new THREE.Mesh(
          new THREE.PlaneGeometry(76, 76),
          new THREE.MeshBasicMaterial({ map: this.shoreFoamTex, color: '#e879f9', transparent: true, opacity: 0.6, depthWrite: false })
        );
        baseFoam.rotation.x = -Math.PI / 2;
        baseFoam.position.set(0, 2.1, 0);
        root.add(baseFoam);

        this.dynamicGroup.add(root);
        rig = { root, pivot, warnOuter, warnFill, baseFoam, slammed: false };
        this.edgeTentMeshes.set(et.id, rig);
      }

      rig.root.position.set(et.x, 0, et.y);
      rig.root.rotation.y = -et.angle;
      rig.baseFoam.rotation.z += 0.04;

      if (et.phase === 'warn') {
        const p = et.pct || 0;
        rig.warnOuter.visible = true;
        rig.warnFill.visible = true;
        const sc = Math.max(12, et.r * p);
        rig.warnFill.scale.set(sc, sc, 1);
        rig.warnFill.material.opacity = 0.16 + p * 0.28;
        // Rise menacingly from border water & rear back!
        rig.pivot.position.y = -72 + p * 74;
        rig.pivot.rotation.z = 0.45 + p * 0.35 + Math.sin(this.time * 16 + et.id) * 0.06;
      } else {
        rig.warnOuter.visible = false;
        rig.warnFill.visible = false;
        const p = et.pct || 0;
        if (!rig.slammed) {
          rig.slammed = true;
          const ix = et.x + et.nx * 74;
          const iy = et.y + et.ny * 74;
          this._spawnSplashPlume(ix, iy, '#e879f9', 1.45);
          this._triggerBlastLight(ix, iy, '#d946ef', 5.5);
        }
        if (p < 0.22) {
          // Whip forward and SLAM flat into the ocean!
          const slamT = p / 0.22;
          rig.pivot.rotation.z = 0.8 - slamT * 1.15;
          rig.pivot.position.y = 2 - slamT * 12;
        } else {
          // Submerge smoothly back into the abyssal waves
          const sinkT = (p - 0.22) / 0.78;
          rig.pivot.rotation.z = -0.35 - sinkT * 0.25;
          rig.pivot.position.y = -10 - sinkT * 95;
        }
      }
    }

    for (const [id, rig] of this.edgeTentMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, rig.root);
        this.edgeTentMeshes.delete(id);
      }
    }
  }

  _createTsunamiRig() {
    const root = new THREE.Group();
    const waveGroup = new THREE.Group();

    // Sculpted curling giant wave cross-section extruded along X ∈ [-0.5, +0.5]
    // Local +Z = wave travel direction; height ~54 units towering over 20-unit swimmers!
    const profile = [
      [-82, 0.0],
      [-54, 14.0],
      [-28, 34.0],
      [-4, 52.0],
      [18, 56.0],
      [34, 48.0],
      [40, 38.0],
      [28, 34.0],
      [16, 26.0],
      [14, 12.0],
      [36, 3.0],
      [54, 0.0]
    ];
    const segX = 28;
    const pCount = profile.length;
    const positions = [];
    const indices = [];
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const x = u - 0.5;
      const waveUndul = Math.sin(u * Math.PI * 10) * 4.5 + Math.cos(u * Math.PI * 17) * 2.5;
      for (let ip = 0; ip < pCount; ip++) {
        const [pz, py] = profile[ip];
        const lift = py > 6 ? waveUndul * (py / 56) : 0;
        positions.push(x, Math.max(0, py + lift), pz + (py > 30 ? waveUndul * 0.45 : 0));
      }
    }
    for (let ix = 0; ix < segX; ix++) {
      for (let ip = 0; ip < pCount - 1; ip++) {
        const a = ix * pCount + ip;
        const b = (ix + 1) * pCount + ip;
        const c = (ix + 1) * pCount + (ip + 1);
        const d = ix * pCount + (ip + 1);
        indices.push(a, b, c, a, c, d);
      }
    }
    const waveGeo = new THREE.BufferGeometry();
    waveGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    waveGeo.setIndex(indices);
    waveGeo.computeVertexNormals();
    const waveMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      emissive: 0x0369a1,
      emissiveIntensity: 0.42,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide
    });
    const waveMesh = new THREE.Mesh(waveGeo, waveMat);
    waveGroup.add(waveMesh);

    // Bright frothy breaking white foam lip along the curling crest
    const foamMat = new THREE.MeshStandardMaterial({
      color: 0xf0f9ff,
      emissive: 0xbae6fd,
      emissiveIntensity: 0.55,
      roughness: 0.35,
      transparent: true,
      opacity: 0.94
    });
    const foamCrest = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 11.5, 1, 10, 12), foamMat);
    foamCrest.rotation.z = Math.PI / 2;
    foamCrest.position.set(0, 46, 33);
    waveGroup.add(foamCrest);

    // Leading boiling whitewater apron at water surface
    const apronMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    });
    const apron = new THREE.Mesh(this._sharedGeo.plane, apronMat);
    apron.scale.set(1, 1, 56);
    apron.position.set(0, 2.2, 46);
    waveGroup.add(apron);

    // Trailing foamy wake behind the wave
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.38,
      depthWrite: false
    });
    const wake = new THREE.Mesh(this._sharedGeo.plane, wakeMat);
    wake.scale.set(1, 1, 90);
    wake.position.set(0, 1.5, -55);
    waveGroup.add(wake);

    root.add(waveGroup);

    // Telegraph warning strip + animated inward chevron arrows
    const warnGroup = new THREE.Group();
    const warnMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.42,
      depthWrite: false
    });
    const warnStrip = new THREE.Mesh(this._sharedGeo.plane, warnMat);
    warnStrip.scale.set(1, 1, 110);
    warnStrip.position.set(0, 2.8, 55);
    warnGroup.add(warnStrip);

    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
    const arrows = [];
    for (let i = 0; i < 6; i++) {
      const cone = new THREE.Mesh(this._sharedGeo.cone, arrowMat);
      cone.rotation.x = Math.PI / 2;
      cone.scale.set(14, 28, 6);
      cone.position.set(((i + 0.5) / 6 - 0.5), 4.5, 36);
      warnGroup.add(cone);
      arrows.push(cone);
    }
    root.add(warnGroup);

    this.dynamicGroup.add(root);
    return { root, waveGroup, warnGroup, warnMat, arrowMat, arrows, foamCrest };
  }

  _syncTsunami(ts, dt) {
    if (!ts) {
      if (this.tsunamiRig) this.tsunamiRig.root.visible = false;
      return;
    }
    if (!this.tsunamiRig) this.tsunamiRig = this._createTsunamiRig();
    const rig = this.tsunamiRig;
    rig.root.visible = true;

    const isHoriz = ts.dir === 'E' || ts.dir === 'W';
    const span = (isHoriz ? WORLD_H : WORLD_W) + 120;
    const rotY = Math.atan2(ts.dx, ts.dy);
    rig.root.rotation.set(0, rotY, 0);
    rig.root.position.set(isHoriz ? ts.pos : WORLD_W / 2, 0, isHoriz ? WORLD_H / 2 : ts.pos);

    if (ts.state === 'telegraph') {
      const pct = 1 - (ts.timer / (ts.maxTelegraph || 2.3));
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 14);
      rig.warnGroup.visible = true;
      rig.warnGroup.scale.set(span, 1, 1);
      rig.warnMat.opacity = 0.28 + pulse * 0.26;
      const slideZ = 18 + ((this.time * 110) % 72);
      for (let i = 0; i < rig.arrows.length; i++) {
        rig.arrows[i].scale.set(16 / span, 28, 6);
        rig.arrows[i].position.z = slideZ;
      }
      // Swell rising dramatically at the horizon border before rushing in!
      rig.waveGroup.visible = true;
      rig.waveGroup.scale.set(span, 0.22 + pct * 0.85, 1);
      rig.waveGroup.position.set(0, -18 * (1 - pct), -36 + pct * 22);
    } else {
      rig.warnGroup.visible = false;
      rig.waveGroup.visible = true;
      const bob = 1 + Math.sin(this.time * 9) * 0.06;
      rig.waveGroup.scale.set(span, bob, 1);
      rig.waveGroup.position.set(0, 0, 0);
      rig.foamCrest.rotation.x = this.time * 5.5;

      // Subtle camera rumble as tsunami sweeps near camera!
      const camAxis = isHoriz ? this.camX : this.camY;
      const dCam = Math.abs(camAxis - ts.pos);
      if (dCam < 280) {
        this.shakeAmt = Math.max(this.shakeAmt, (1 - dCam / 280) * 5.2);
      }

      // Emit flying white spray droplets along the visible crest!
      this._tsunamiSprayCd = Math.max(0, (this._tsunamiSprayCd || 0) - dt);
      if (this._tsunamiSprayCd <= 0) {
        this._tsunamiSprayCd = 0.065;
        const centerAlong = isHoriz ? this.camY : this.camX;
        for (let i = 0; i < 4; i++) {
          const offset = (Math.random() - 0.5) * 620;
          const sx = isHoriz ? ts.pos + ts.dx * 36 : Math.max(30, Math.min(WORLD_W - 30, centerAlong + offset));
          const sz = isHoriz ? Math.max(30, Math.min(WORLD_H - 30, centerAlong + offset)) : ts.pos + ts.dy * 36;
          this._spawnSplashPlume(sx, sz, '#e0f2fe', 0.95);
        }
      }
    }
  }

  _syncMeleeSwings(list) {
    const seen = new Set();
    for (const ms of list) {
      seen.add(ms.id);
      let entry = this.meleeSwingMeshes.get(ms.id);
      if (!entry) {
        const g = new THREE.Group();
        const isTrident = ms.kind === 'trident';
        const col = ms.kind === 'heavy_oar' ? 0xfbbf24
          : ms.kind === 'coral_dagger' ? 0xf43f5e
            : ms.kind === 'trident' ? 0x38bdf8
              : 0xe0f2fe;
        const mat = new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: 0.86,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        if (isTrident) {
          for (const oz of [-13, 0, 13]) {
            const beam = new THREE.Mesh(new THREE.ConeGeometry(oz === 0 ? 7 : 4.2, ms.range, 6), mat);
            beam.rotation.z = -Math.PI / 2;
            beam.position.set(ms.range * 0.5, 0, oz);
            g.add(beam);
          }
        } else {
          const arc = ms.arc || 2.1;
          const rIn = ms.range * (ms.kind === 'heavy_oar' ? 0.52 : 0.62);
          const geo = new THREE.RingGeometry(rIn, ms.range, 20, 1, -arc / 2, arc);
          geo.rotateX(-Math.PI / 2);
          const slash = new THREE.Mesh(geo, mat);
          g.add(slash);
        }
        g.position.set(ms.x, 14, ms.y);
        g.rotation.y = -ms.angle;
        this.dynamicGroup.add(g);
        entry = { root: g, mat };
        this.meleeSwingMeshes.set(ms.id, entry);
      }
      const p = ms.pct || 0;
      entry.mat.opacity = Math.max(0, (1 - p * p) * 0.88);
      const sc = ms.kind === 'trident' ? (0.55 + Math.min(1, p * 2.1) * 0.52) : (0.84 + p * 0.24);
      entry.root.scale.set(sc, 1, sc);
    }
    for (const [id, entry] of this.meleeSwingMeshes.entries()) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, entry.root);
        this.meleeSwingMeshes.delete(id);
      }
    }
  }

  _createLobbyArenaRig() {
    const root = new THREE.Group();

    // 1. Vibrant 6-panel striped 3D Beach Ball!
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 256;
    texCanvas.height = 128;
    const tctx = texCanvas.getContext('2d');
    const cols = ['#ef476f', '#ffffff', '#ffd166', '#ffffff', '#0ea5e9', '#ffffff'];
    const stripeW = texCanvas.width / cols.length;
    cols.forEach((c, i) => {
      tctx.fillStyle = c;
      tctx.fillRect(i * stripeW, 0, stripeW + 1, texCanvas.height);
    });
    // White polar caps
    tctx.fillStyle = '#fbbf24';
    tctx.fillRect(0, 0, texCanvas.width, 14);
    tctx.fillRect(0, texCanvas.height - 14, texCanvas.width, 14);
    const ballTex = new THREE.CanvasTexture(texCanvas);
    ballTex.colorSpace = THREE.SRGBColorSpace;
    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(26, 20, 16),
      new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.22, metalness: 0.05 })
    );
    ballMesh.castShadow = true;
    root.add(ballMesh);

    const ballRing = new THREE.Mesh(
      this._sharedGeo.ring,
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.65, depthWrite: false })
    );
    ballRing.scale.set(32, 1, 32);
    ballRing.position.y = 1.6;
    root.add(ballRing);

    // 2. Center Water-Polo Ring
    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(82, 88, 40),
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false })
    );
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.set(800, 1.4, 465);
    root.add(centerRing);

    // 3. 2 Floating Buoy-Post Water-Polo Goals (West Gold & East Aqua)
    const goals = [
      { x: 145, dir: 1, col: 0xffb703 },
      { x: 1455, dir: -1, col: 0x38bdf8 }
    ];
    for (const g of goals) {
      const postMat = new THREE.MeshStandardMaterial({ color: g.col, emissive: g.col, emissiveIntensity: 0.35, roughness: 0.3 });
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
      for (const gz of [465 - 88, 465 + 88]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(5, 6.5, 42, 10), postMat);
        post.position.set(g.x, 18, gz);
        root.add(post);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(7, 10, 8), whiteMat);
        cap.position.set(g.x, 40, gz);
        root.add(cap);
      }
      const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 176, 10), postMat);
      crossbar.rotation.x = Math.PI / 2;
      crossbar.position.set(g.x, 38, 465);
      root.add(crossbar);

      // Translucent net back curtain + water crease
      const netMat = new THREE.MeshBasicMaterial({ color: g.col, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
      const netBack = new THREE.Mesh(new THREE.PlaneGeometry(176, 38), netMat);
      netBack.rotation.y = Math.PI / 2;
      netBack.position.set(g.x - g.dir * 50, 19, 465);
      root.add(netBack);

      const crease = new THREE.Mesh(this._sharedGeo.plane, netMat);
      crease.scale.set(54, 1, 176);
      crease.position.set(g.x - g.dir * 27, 1.8, 465);
      root.add(crease);
    }

    // 4. 🎯 Target Practice Dummy (Isınma Koyu Hasar Kuklası!)
    const dummyGroup = new THREE.Group();
    const dBase = new THREE.Mesh(new THREE.CylinderGeometry(18, 22, 8, 12), new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.8 }));
    dBase.position.y = 2;
    dummyGroup.add(dBase);
    const dPost = new THREE.Mesh(new THREE.CylinderGeometry(4, 5, 32, 8), new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.75 }));
    dPost.position.y = 18;
    dummyGroup.add(dPost);
    const dOuter = new THREE.Mesh(new THREE.CylinderGeometry(17, 17, 6, 18), new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.4 }));
    dOuter.rotation.x = Math.PI / 2;
    dOuter.position.y = 32;
    dummyGroup.add(dOuter);
    const dMid = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 6.6, 16), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 }));
    dMid.rotation.x = Math.PI / 2;
    dMid.position.y = 32;
    dummyGroup.add(dMid);
    const dBull = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 7.2, 14), new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#dc2626', emissiveIntensity: 0.4 }));
    dBull.rotation.x = Math.PI / 2;
    dBull.position.y = 32;
    dummyGroup.add(dBull);
    dummyGroup.position.set(800, 0, 335);
    root.add(dummyGroup);

    this.dynamicGroup.add(root);
    return { root, ballMesh, ballRing, dummyGroup };
  }

  _syncLobbyArena(state, dt) {
    if (state.phase !== 'lobby' || !state.lobbyBall) {
      if (this.lobbyArenaRig) this.lobbyArenaRig.root.visible = false;
      return;
    }
    if (!this.lobbyArenaRig) this.lobbyArenaRig = this._createLobbyArenaRig();
    const rig = this.lobbyArenaRig;
    rig.root.visible = true;
    const b = state.lobbyBall;
    const bob = Math.sin(this.time * 4.2) * 3.5;
    rig.ballMesh.position.set(b.x, 19 + bob, b.y);
    rig.ballMesh.rotation.z -= (b.vx || 0) * dt * 0.038;
    rig.ballMesh.rotation.x += (b.vy || 0) * dt * 0.038;
    rig.ballMesh.rotation.y += dt * 0.4;
    rig.ballRing.position.set(b.x, 1.8, b.y);
    const pulse = 1 + Math.sin(this.time * 5) * 0.08;
    rig.ballRing.scale.set(32 * pulse, 1, 32 * pulse);
    if (rig.dummyGroup && state.lobbyDummy) {
      const dm = state.lobbyDummy;
      rig.dummyGroup.visible = true;
      rig.dummyGroup.position.set(dm.x, Math.sin(this.time * 3.2) * 2.2, dm.y);
      const wobble = (dm.hitAnim || 0) * Math.sin(this.time * 42) * 0.42;
      rig.dummyGroup.rotation.set(wobble, Math.sin(this.time * 1.1) * 0.15, wobble * 0.6);
    }
  }

  // 🌅 Live 3D Map Cinematic Flyover (Home Diorama + Draft / VS Upcoming Map Preview!)
  renderMapFlyover(mapIndex = 3, dt = 0.016) {
    this.resize();
    this.time += dt;
    const map = SEA_MAPS[(mapIndex || 0) % SEA_MAPS.length] || SEA_MAPS[3];
    if (this.currentMapId !== map.id || this._needsMapRebuild) {
      this._buildMap(map);
      this._needsMapRebuild = false;
    }
    this.dynamicGroup.visible = false;
    if (this.underwaterCeiling) this.underwaterCeiling.visible = false;
    if (this.oceanUniforms) this.oceanUniforms.uTime.value = this.time;
    if (this.skyUniforms) this.skyUniforms.uTime.value = this.time;
    if (this.skyDome) this.skyDome.position.set(WORLD_W * 0.5, 0, WORLD_H * 0.5);
    if (this.beachSurfMesh) {
      this.beachSurfMesh.mesh.position.z = this.beachSurfMesh.baseZ + Math.sin(this.time * 1.7) * 5;
    }
    for (const sr of this.shorelineRings) {
      sr.mesh.rotation.z += dt * 0.08;
      const sc = 1 + Math.sin(this.time * 1.9 + sr.phase) * 0.05;
      sr.mesh.scale.set(sc, sc, 1);
    }
    if (this.whirlRig) this._syncWhirl(null, dt); // 🌀 tanıtım uçuşunda tam güçte döner
    for (const sp of this.ambientSprites) {
      if (sp.kind === 'fish') {
        const ang = this.time * sp.spd + sp.phase;
        const nx = sp.bx + Math.cos(ang) * sp.orbitR;
        const nz = sp.bz + Math.sin(ang * 1.15) * (sp.orbitR * 0.72);
        const dx = nx - sp.mesh.position.x;
        const dz = nz - sp.mesh.position.z;
        sp.mesh.position.x = nx;
        sp.mesh.position.z = nz;
        if (Math.hypot(dx, dz) > 0.05) sp.mesh.rotation.y = Math.atan2(dx, dz);
      } else if (sp.kind === 'snow') {
        sp.mesh.position.y -= dt * 38;
        if (sp.mesh.position.y < 3) sp.mesh.position.y = 210;
        sp.mesh.position.x = sp.bx + Math.sin(this.time * 1.4 + sp.phase) * 26;
      }
    }
    const lookX = WORLD_W * 0.5 + Math.sin(this.time * 0.22) * 240;
    const lookZ = WORLD_H * 0.46 + Math.cos(this.time * 0.17) * 110;
    this.camera.fov = 46;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(lookX + Math.sin(this.time * 0.14) * 190, 295, lookZ + 410);
    this.camera.lookAt(lookX, 18, lookZ - 50);
    if (this.octx) this.octx.clearRect(0, 0, this.viewW, this.viewH);
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    this.dynamicGroup.visible = true;
  }

  renderHomeDiorama(dt = 0.016) {
    this.renderMapFlyover(3, dt);
  }

  // ============================================================
  // 🏆 MAÇ SONU ZAFER SAHNESİ — Yüzen podyum, MVP dansı, alkışlayan 2./3., konfeti & taç
  // stage: { key, podium: [{ id, name, charId, skinId }] } (MVP ilk sırada)
  // ============================================================
  _findStageSpot(map) {
    // Kayalardan, kumsaldan ve kamera yolundan uzak, en açık deniz noktası
    const minY = map.beach ? map.beach.sandY + 150 : 150;
    const clearance = (x, y) => {
      let best = Infinity;
      for (const obs of map.rocks || []) {
        let d;
        if (obs.type === 'rock') d = Math.hypot(x - obs.x, y - obs.y) - obs.r;
        else {
          const cx = Math.max(obs.x, Math.min(x, obs.x + obs.w));
          const cy = Math.max(obs.y, Math.min(y, obs.y + obs.h));
          d = Math.hypot(x - cx, y - cy);
        }
        if (d < best) best = d;
      }
      for (const br of map.breakables || []) best = Math.min(best, Math.hypot(x - br.x, y - br.y) - 30);
      for (const ld of map.lands || []) {
        const cx = Math.max(ld.x, Math.min(x, ld.x + ld.w));
        const cy = Math.max(ld.y, Math.min(y, ld.y + ld.h));
        best = Math.min(best, Math.hypot(x - cx, y - cy));
      }
      for (const g of (Array.isArray(map.geysers) ? map.geysers : [])) best = Math.min(best, Math.hypot(x - g.x, y - g.y) - (g.r || 50));
      for (const ice of (Array.isArray(map.iceSheets) ? map.iceSheets : [])) best = Math.min(best, Math.hypot(x - ice.x, y - ice.y) - (ice.r || 80));
      if (map.lighthouse) best = Math.min(best, Math.hypot(x - map.lighthouse.x, y - map.lighthouse.y) - 70);
      if (map.whirlpool) best = Math.min(best, Math.hypot(x - map.whirlpool.x, y - map.whirlpool.y) - map.whirlpool.r * 0.7);
      return best;
    };
    // Yeterince açık (sal + kamera yolu) noktalar içinde haritanın ortasına en yakını seçilir —
    // böylece kamera arkada kayaları/enkazları görür, haritanın boş kenarına bakmaz.
    const NEED = 175;
    let pick = null;
    let pickD = Infinity;
    let fallback = { x: WORLD_W * 0.5, y: WORLD_H * 0.5 };
    let fallbackC = -Infinity;
    const cx0 = WORLD_W * 0.5;
    const cy0 = WORLD_H * 0.45;
    for (let x = 260; x <= WORLD_W - 260; x += 30) {
      for (let y = Math.max(200, minY); y <= WORLD_H - 330; y += 30) {
        // Podyum çevresi + kameranın durduğu güney noktası birlikte açık olmalı
        const c = Math.min(clearance(x, y), clearance(x, y + 150) + 30, clearance(x, y + 260) + 70);
        const d = Math.hypot(x - cx0, y - cy0);
        if (c >= NEED && d < pickD) { pickD = d; pick = { x, y }; }
        if (c > fallbackC) { fallbackC = c; fallback = { x, y }; }
      }
    }
    return pick || fallback;
  }

  _buildVictoryStage(stage, map) {
    if (this.victory) this._removeFrom(this.scene, this.victory.group);
    const group = new THREE.Group();
    const spot = this._findStageSpot(map);
    group.position.set(spot.x, 0, spot.y);

    // Yüzen ahşap sal
    const woodMat = new THREE.MeshStandardMaterial({ color: '#8b5a2b', roughness: 0.82, metalness: 0.05 });
    const raft = new THREE.Mesh(new THREE.CylinderGeometry(150, 156, 10, 40), woodMat);
    raft.position.y = 2;
    raft.receiveShadow = true;
    group.add(raft);
    const rimMat = new THREE.MeshStandardMaterial({ color: '#f5deb3', roughness: 0.6, emissive: '#3b2a12', emissiveIntensity: 0.2 });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(152, 4, 8, 48), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 7;
    group.add(rim);

    // Köpük halkası (salın suya oturduğunu hissettirir)
    const foam = new THREE.Mesh(
      new THREE.RingGeometry(150, 200, 48),
      new THREE.MeshBasicMaterial({ map: this.shoreFoamTex || null, color: '#e6fbff', transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide })
    );
    foam.rotation.x = -Math.PI / 2;
    foam.position.y = 1.2;
    group.add(foam);

    // 1-2-3 basamakları
    const steps = [
      { x: 0, h: 46, col: '#ffd166', em: '#f59e0b' },
      { x: -76, h: 30, col: '#e2e8f0', em: '#64748b' },
      { x: 76, h: 18, col: '#f0a868', em: '#9a3412' }
    ];
    const blocks = steps.map((s, i) => {
      const mat = new THREE.MeshStandardMaterial({ color: s.col, emissive: s.em, emissiveIntensity: 0.28, metalness: 0.55, roughness: 0.3 });
      const block = new THREE.Mesh(new THREE.BoxGeometry(68, s.h, 58), mat);
      block.position.set(s.x, 7 + s.h / 2, 0);
      block.castShadow = true;
      block.receiveShadow = true;
      group.add(block);
      // Önde büyük sıra numarası (kanvas dokusu)
      const cv = document.createElement('canvas');
      cv.width = 128; cv.height = 128;
      const c2 = cv.getContext('2d');
      c2.font = '900 96px Segoe UI, sans-serif';
      c2.textAlign = 'center';
      c2.textBaseline = 'middle';
      c2.fillStyle = 'rgba(15, 23, 42, 0.78)';
      c2.fillText(String(i + 1), 64, 70);
      const tex = new THREE.CanvasTexture(cv);
      const num = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      num.position.set(s.x, 7 + s.h / 2, 29.3);
      group.add(num);
      return { top: 7 + s.h, x: s.x };
    });

    // MVP spot ışığı halkası
    const glow = new THREE.Mesh(
      new THREE.RingGeometry(20, 34, 40),
      new THREE.MeshBasicMaterial({ color: '#fde68a', transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(0, blocks[0].top + 0.6, 0);
    group.add(glow);

    // Karakterler
    const dancers = [];
    stage.podium.slice(0, 3).forEach((pl, i) => {
      const ch = CHAR_MAP[pl.charId] || { color: '#38bdf8' };
      const skin = BOAT_SKIN_MAP[pl.skinId] || BOAT_SKIN_MAP.auto;
      const hullHex = skin.hull || ch.color;
      const rig = this._createCharRig(pl.charId, hullHex, i === 0 ? '#ffd166' : '#e2e8f0', Boolean(skin.hull));
      rig.root.position.set(blocks[i].x, blocks[i].top, 0);
      if (rig.animParts.swimCollar) rig.animParts.swimCollar.visible = false;
      if (rig.animParts.snorkel) rig.animParts.snorkel.visible = false;
      if (rig.animParts.board) rig.animParts.board.visible = false;
      if (rig.animParts.beam) rig.animParts.beam.visible = false;
      rig.ring.visible = false;
      rig.body.traverse(o => { if (o.isMesh) o.castShadow = true; });
      group.add(rig.root);
      dancers.push({ rig, place: i, name: pl.name, phase: i * 1.7 + (pl.charId?.length || 0) });
    });

    // MVP tacı
    const crown = this._createCrownRig();
    crown.scale.setScalar(0.62);
    group.add(crown);

    // Konfeti
    const confetti = [];
    const cols = ['#ffd166', '#ef476f', '#06d6a0', '#38bdf8', '#c084fc', '#ffffff'];
    const geo = new THREE.PlaneGeometry(4.2, 2.6);
    const count = this.quality === 'low' ? 60 : 140;
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: cols[i % cols.length], side: THREE.DoubleSide }));
      const c = { mesh: m, x: (Math.random() - 0.5) * 300, z: (Math.random() - 0.5) * 220, y: 40 + Math.random() * 240, vy: 26 + Math.random() * 30, spin: 2 + Math.random() * 5, sway: Math.random() * 6.28 };
      m.position.set(c.x, c.y, c.z);
      group.add(m);
      confetti.push(c);
    }

    group.visible = false;
    this.scene.add(group);
    this.victory = { key: stage.key, group, dancers, crown, confetti, glow, t: 0, spot };
  }

  _animateDancer(d, t, dt) {
    const { rig } = d;
    const ap = rig.animParts;
    const R = ap.rightArm?.rotation;
    const L = ap.leftArm?.rotation;
    const facing = Math.PI / 2; // kameraya (güneye) bak
    let bodyY = 13.2;
    let yaw = facing;
    let roll = 0;
    let pitch = 0;
    let legA = 0;
    const lt = t + d.phase;

    if (d.place === 0) {
      // 🕺 MVP: 4 figürlü dans döngüsü (her figür ~2.6 sn)
      const move = Math.floor(lt / 2.6) % 4;
      const beat = lt * Math.PI * 2 * 1.9; // ~114 BPM
      if (move === 0) {
        // Zıpla & iki kolla selamla
        bodyY += Math.abs(Math.sin(beat * 0.5)) * 9;
        if (R && L) { R.z = 1.9 + Math.sin(beat) * 0.35; L.z = 1.9 - Math.sin(beat) * 0.35; R.y = 0.35; L.y = -0.35; }
        legA = Math.sin(beat * 0.5) * 0.3;
      } else if (move === 1) {
        // Fırıldak: kollar açık, kendi etrafında dön
        yaw = facing + (lt % 2.6) / 2.6 * Math.PI * 4;
        bodyY += Math.abs(Math.sin(beat)) * 3;
        if (R && L) { R.z = 0.9; L.z = 0.9; R.y = -0.9; L.y = 0.9; }
        legA = Math.sin(beat) * 0.18;
      } else if (move === 2) {
        // Disko: bir kol yukarı-aşağı, kalça yalpası
        const sw = Math.sin(beat * 0.5);
        roll = sw * 0.16;
        yaw = facing + sw * 0.3;
        if (R && L) { R.z = sw > 0 ? 2.3 : 0.4; L.z = 0.3; R.y = 0.2; L.y = -0.2; }
        legA = sw * 0.35;
        bodyY += Math.abs(sw) * 2.5;
      } else {
        // Şampiyon pozu: göğüs gererek iki kol havada sallan
        pitch = 0.12;
        bodyY += Math.abs(Math.sin(beat * 0.5)) * 4;
        if (R && L) { R.z = 2.5 + Math.sin(beat * 0.5) * 0.15; L.z = 2.5 - Math.sin(beat * 0.5) * 0.15; R.y = 0.6; L.y = -0.6; }
        roll = Math.sin(beat * 0.25) * 0.08;
      }
    } else if (d.place === 1) {
      // 👏 2.: alkış
      const clap = Math.sin(lt * 14);
      bodyY += Math.abs(Math.sin(lt * 3.2)) * 2;
      if (R && L) { R.z = 1.0; L.z = 1.0; R.y = 0.45 + clap * 0.32; L.y = -0.45 - clap * 0.32; }
      yaw = facing - 0.32;
      legA = Math.sin(lt * 3.2) * 0.06;
    } else {
      // 👋 3.: el sallama
      bodyY += Math.abs(Math.sin(lt * 2.6)) * 1.5;
      if (R && L) { R.z = 2.1 + Math.sin(lt * 9) * 0.35; R.y = 0.2; L.z = 0.15; L.y = -0.1; }
      yaw = facing + 0.32;
    }

    rig.diveY = bodyY;
    rig.body.position.set(0, bodyY, 0);
    rig.body.rotation.set(roll, -yaw, pitch);
    if (rig.glb) {
      // Kemikli çar: dans figürleri hazır kliplerden
      let clip = 'idle';
      if (d.place === 0) clip = ['jump', 'walk', 'interact-right', 'emote-yes'][Math.floor(lt / 2.6) % 4];
      else if (d.place === 1) clip = 'emote-yes';
      else clip = 'interact-left';
      this._glbPlay(rig, 'arms', null, 'arms');
      this._glbPlay(rig, 'base', clip, 'full', 1);
      rig.glb.mixer.update(dt);
    }
    if (ap.rightLeg && ap.leftLeg) {
      ap.rightLeg.rotation.z = 1.52 + legA;
      ap.leftLeg.rotation.z = 1.52 - legA;
    }
    if (ap.head) {
      ap.head.rotation.x = d.place === 0 ? Math.sin(t * 6) * 0.12 : 0;
      ap.head.rotation.z = d.place === 0 ? -0.1 : 0;
    }
    if (ap.tail) ap.tail.rotation.y = Math.sin(t * 9 + d.phase) * 0.5;
    if (ap.tentacles) for (const tc of ap.tentacles) tc.group.rotation.y = tc.baseA + Math.sin(t * 5 + tc.idx) * 0.3;
    if (ap.flag) ap.flag.rotation.y = Math.sin(t * 7 + d.phase) * 0.3;
    if (ap.stunStars) ap.stunStars.visible = false;
    if (rig.shield) rig.shield.visible = false;
  }

  renderVictoryStage(stage, dt = 0.016) {
    this.resize();
    this.time += dt;
    if (!stage || !stage.podium?.length) return;
    const map = SEA_MAPS.find(m => m.id === this.currentMapId) || SEA_MAPS[3];
    if (this.currentMapId !== map.id || this._needsMapRebuild) this._buildMap(map);
    if (!this.victory || this.victory.key !== stage.key || this.victory.mapId !== map.id) {
      this._buildVictoryStage(stage, map);
      this.victory.mapId = map.id;
    }
    const v = this.victory;
    v.t += dt;

    if (this.oceanUniforms) this.oceanUniforms.uTime.value = this.time;
    if (this.skyUniforms) this.skyUniforms.uTime.value = this.time;
    if (this.skyDome) this.skyDome.position.set(WORLD_W * 0.5, 0, WORLD_H * 0.5);

    // Sal dalgayla hafifçe yalpalar
    v.group.position.y = Math.sin(this.time * 1.3) * 1.6;
    v.group.rotation.x = Math.sin(this.time * 0.9) * 0.012;
    v.group.rotation.z = Math.cos(this.time * 1.1) * 0.012;

    for (const d of v.dancers) this._animateDancer(d, v.t, dt);

    const mvp = v.dancers[0];
    if (mvp) {
      const p = mvp.rig.root.position;
      v.crown.position.set(p.x, p.y + mvp.rig.diveY + 31 + Math.sin(this.time * 4) * 2, p.z);
      v.crown.rotation.y = this.time * 1.8;
    }
    v.glow.material.opacity = 0.45 + Math.sin(this.time * 4) * 0.2;

    for (const c of v.confetti) {
      c.y -= c.vy * dt;
      if (c.y < 4) { c.y = 220 + Math.random() * 80; c.x = (Math.random() - 0.5) * 300; c.z = (Math.random() - 0.5) * 220; }
      c.mesh.position.set(c.x + Math.sin(this.time * 2 + c.sway) * 8, c.y, c.z);
      c.mesh.rotation.set(this.time * c.spin, this.time * c.spin * 0.7, c.sway);
    }

    // Kamera: uzaktan süzülerek yaklaşır, sonra yavaşça sağa-sola salınır
    const intro = Math.min(1, v.t / 2.2);
    const ease = 1 - Math.pow(1 - intro, 3);
    // Sonuç paneli açıkken biraz daha geniş çekim; "Kutlamayı İzle"de yumuşakça yakınlaşır
    const baseTarget = stage.compact ? 600 : 480;
    v.distBase = v.distBase === undefined ? baseTarget : v.distBase + (baseTarget - v.distBase) * Math.min(1, dt * 4);
    const dist = v.distBase - ease * 140;
    const ang = Math.sin(v.t * 0.25) * 0.32;
    const cx = v.spot.x + Math.sin(ang) * dist;
    const cz = v.spot.y + Math.cos(ang) * dist;
    // Dar (dikey) ekranlarda biraz daha geri çekil
    const aspectPush = this.viewW < this.viewH ? 1.55 : 1;
    this.camera.fov = 40;
    this.camera.position.set(
      v.spot.x + (cx - v.spot.x) * aspectPush,
      (125 - ease * 25) * (aspectPush > 1 ? 1.25 : 1),
      v.spot.y + (cz - v.spot.y) * aspectPush
    );
    this.camera.lookAt(v.spot.x, 50, v.spot.y);
    // Sonuç paneli alttayken sahne ekranın üst kısmına kaydırılır (yumuşak geçiş)
    const targetShift = stage.compact ? 0.15 : 0;
    v.shift = v.shift === undefined ? targetShift : v.shift + (targetShift - v.shift) * Math.min(1, dt * 4);
    if (v.shift > 0.002) this.camera.setViewOffset(this.viewW, this.viewH, 0, this.viewH * v.shift, this.viewW, this.viewH);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();

    this.mapGroup.visible = true;
    this.dynamicGroup.visible = false;
    this.fxGroup.visible = false;
    if (this.underwaterCeiling) this.underwaterCeiling.visible = false;
    v.group.visible = true;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    v.group.visible = false;
    this.dynamicGroup.visible = true;
    this.fxGroup.visible = true;

    // İsim etiketleri (2D katman)
    const ctx = this.octx;
    if (ctx) {
      ctx.clearRect(0, 0, this.viewW, this.viewH);
      const medals = ['🥇', '🥈', '🥉'];
      for (const d of v.dancers) {
        const wp = d.rig.root.position;
        const s = this._worldToScreen(v.group.position.x + wp.x, wp.y + d.rig.diveY + (d.place === 0 ? 74 : 34), v.group.position.z + wp.z);
        if (!s.inFront) continue;
        const label = `${medals[d.place]} ${d.place === 0 ? 'MVP · ' : ''}${d.name}`;
        ctx.font = `900 ${d.place === 0 ? 15 : 12}px Segoe UI, sans-serif`;
        const w = ctx.measureText(label).width + 18;
        const h = d.place === 0 ? 26 : 21;
        ctx.fillStyle = d.place === 0 ? 'rgba(120, 73, 6, 0.86)' : 'rgba(8, 25, 42, 0.82)';
        ctx.strokeStyle = d.place === 0 ? '#fde68a' : 'rgba(125, 211, 252, 0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(s.x - w / 2, s.y - h, w, h, 9);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = d.place === 0 ? '#fff7d6' : '#e2e8f0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, s.x, s.y - h / 2 + 1);
      }
    }
    // Paylaşılan kamera oyun sahnesine kaydırmasız dönsün
    this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  // ============================================================
  // 🌀 GİRDAP GÖZÜ
  // ============================================================
  _buildWhirl(wp) {
    if (!this._whirlTex) {
      this._whirlTex = { outer: createWhirlTexture(5, 0.2), inner: createWhirlTexture(3, 0.35), bowl: createWhirlBowlTexture(), eye: createWhirlEyeTexture() };
    }
    const group = new THREE.Group();
    group.position.set(wp.x, 0, wp.y);
    const flat = (r, tex, y, opacity, blending = THREE.NormalBlending) => {
      const geo = new THREE.CircleGeometry(r, 64);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, blending });
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      return m;
    };
    // Kase gölgesi: tüm çekim alanını hafifçe koyultur (girdabın sınırı okunur)
    const bowl = flat(wp.r * 1.05, this._whirlTex.bowl, 1.5, 0.85);
    group.add(bowl);
    // Dış ve iç sarmallar ayrı gruplarda döner (iç daha hızlı → girdap hissi)
    const outerSpin = new THREE.Group();
    const outer = flat(wp.r, this._whirlTex.outer, 2.0, 0.6);
    outerSpin.add(outer);
    group.add(outerSpin);
    const innerSpin = new THREE.Group();
    const inner = flat(wp.r * 0.55, this._whirlTex.inner, 2.25, 0.7);
    innerSpin.add(inner);
    group.add(innerSpin);
    // Göz: koyu çukur + parlayan köpük kenarı
    const eyeGeo = new THREE.CircleGeometry(wp.eye, 40);
    eyeGeo.rotateX(-Math.PI / 2);
    const eye = new THREE.Mesh(eyeGeo, new THREE.MeshBasicMaterial({ map: this._whirlTex.eye, transparent: true, opacity: 0.88, depthWrite: false }));
    eye.position.y = 2.4;
    innerSpin.add(eye); // gözdeki çizgiler iç sarmalla döner
    const rimGeo = new THREE.RingGeometry(wp.eye - 2, wp.eye + 5, 48);
    rimGeo.rotateX(-Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, new THREE.MeshBasicMaterial({ color: '#ccfbf1', transparent: true, opacity: 0.75, depthWrite: false }));
    rim.position.y = 2.6;
    group.add(rim);
    // Sınır halkası (çekim alanının kenarı): ince kesik çizgi hissi için düşük opaklık
    const edgeGeo = new THREE.RingGeometry(wp.r - 2, wp.r + 2, 96);
    edgeGeo.rotateX(-Math.PI / 2);
    const edge = new THREE.Mesh(edgeGeo, new THREE.MeshBasicMaterial({ color: '#5eead4', transparent: true, opacity: 0.18, depthWrite: false }));
    edge.position.y = 1.9;
    group.add(edge);
    // Dönen enkaz: tahta parçaları farklı yarıçaplarda yörüngede
    const debris = [];
    const woodMat = new THREE.MeshStandardMaterial({ color: '#7c4a21', roughness: 0.85 });
    for (let i = 0; i < 8; i++) {
      const plank = new THREE.Mesh(this._sharedGeo.box, woodMat);
      plank.scale.set(20 + (i % 3) * 6, 3, 6 + (i % 2) * 3);
      const r = wp.eye + 30 + ((i * 53) % Math.max(60, wp.r - wp.eye - 60));
      debris.push({ mesh: plank, r, ang: (i / 8) * Math.PI * 2 + i * 0.4, bob: i * 1.7 });
      group.add(plank);
    }
    this.mapGroup.add(group);
    this.whirlRig = { wp, group, outerSpin, innerSpin, outer, inner, bowl, eye, rim, edge, debris, str: 1, dir: 1 };
  }

  // ws: snapshot'taki { dir, ph, t, str } (yoksa — tanıtım uçuşu — tam güçte saat yönü)
  _syncWhirl(ws, dt) {
    const rig = this.whirlRig;
    const target = ws ? Math.max(0, Math.min(1, ws.str || 0)) : 1;
    // Snapshot ~30 Hz: görsel güç yumuşak izler
    rig.str += (target - rig.str) * Math.min(1, dt * 6);
    const dir = ws && ws.dir < 0 ? -1 : 1;
    if (dir !== rig.dir) {
      rig.dir = dir;
      // Sarmal kolları ters yönde dönerken de doğru görünsün: aynala
      rig.outer.scale.x = dir;
      rig.inner.scale.x = dir;
    }
    const str = rig.str;
    // spin: oyun açısıyla dönüş hızı (+ = ekranda saat yönü, oyun y aşağı).
    // Ekranda saat yönü = dünya Y ekseninde negatif dönüş.
    const spin = dir * (0.15 + 0.85 * str);
    rig.outerSpin.rotation.y -= spin * 0.55 * dt;
    rig.innerSpin.rotation.y -= spin * 1.35 * dt;
    rig.outer.material.opacity = 0.12 + 0.55 * str;
    rig.inner.material.opacity = 0.1 + 0.65 * str;
    rig.bowl.material.opacity = 0.25 + 0.6 * str;
    rig.eye.material.opacity = 0.2 + 0.72 * str;
    // Durgunluğun sonunda (yeniden uyanış uyarısı) kenar halkaları nabız gibi atar
    const warn = ws && ws.ph === 'calm' && ws.t <= WHIRL.warn;
    const pulse = warn ? 0.5 + 0.5 * Math.sin(this.time * 14) : 0;
    rig.rim.material.opacity = 0.12 + 0.36 * str + pulse * 0.45;
    rig.rim.material.color.set(warn ? '#fde68a' : '#ccfbf1');
    rig.edge.material.opacity = 0.08 + 0.12 * str + pulse * 0.35;
    const rs = 1 + Math.sin(this.time * 3.2) * 0.03 * str;
    rig.rim.scale.set(rs, 1, rs);
    for (const d of rig.debris) {
      // Yakındaki enkaz daha hızlı döner
      d.ang += spin * (rig.wp.r / d.r) * 0.32 * dt;
      d.mesh.position.set(Math.cos(d.ang) * d.r, 2.5 + Math.sin(this.time * 2 + d.bob) * 1.2, Math.sin(d.ang) * d.r);
      d.mesh.rotation.y = -d.ang - Math.PI / 2; // uzun kenar yörüngeye teğet
    }
  }

  _syncCrown(crown) {
    if (!crown || crown.holderId) {
      if (this.crownRig) this.crownRig.visible = false;
      return;
    }
    if (!this.crownRig) this.crownRig = this._createCrownRig();
    this.crownRig.visible = true;
    this.crownRig.position.set(crown.x, Math.sin(this.time * 4) * 5, crown.y);
    this.crownRig.rotation.y = this.time * 2.1;
  }

  _syncMegaChest(mc) {
    if (!mc) {
      if (this.megaChestRig) this.megaChestRig.group.visible = false;
      return;
    }
    if (!this.megaChestRig) {
      const g = new THREE.Group();
      const spin = new THREE.Group();
      const glb = this._cloneGLB('chest', 36, 4, 0, '#ffd166');
      if (glb) spin.add(glb);
      else {
        const fb = new THREE.Mesh(new THREE.BoxGeometry(26, 20, 20), new THREE.MeshStandardMaterial({ color: '#ffd166', roughness: 0.3 }));
        fb.position.y = 14;
        spin.add(fb);
      }
      g.add(spin);
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(18, 28, 180, 16, 1, true),
        new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
      );
      beam.position.y = 90;
      g.add(beam);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(mc.r - 4, mc.r, 36),
        new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 3.6;
      g.add(ring);
      g.add(this._makeContactShadow(26, 0.55));
      const mcGlow = this._makeGlowSprite('#ffd166', 78, 0.72);
      mcGlow.position.y = 20;
      g.add(mcGlow);
      this.dynamicGroup.add(g);
      this.megaChestRig = { group: g, spin, ring };
    }
    this.megaChestRig.group.visible = true;
    this.megaChestRig.group.position.set(mc.x, 0, mc.y);
    this.megaChestRig.spin.position.y = Math.sin(this.time * 3.5) * 3.5;
    this.megaChestRig.spin.rotation.y = this.time * 1.2;
    this.megaChestRig.ring.material.color.set(mc.contested ? '#ef476f' : '#ffd166');
  }

  // 💰 Sandık Baskını: takım sandıkları, suya düşen altınlar, taşıyıcının başındaki altın
  _makeGoldPile() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#ffd166', metalness: 0.85, roughness: 0.25, emissive: '#7a4b00', emissiveIntensity: 0.35 });
    const geo = new THREE.CylinderGeometry(6, 6, 1.8, 18);
    for (let i = 0; i < 3; i++) {
      const coin = new THREE.Mesh(geo, mat);
      coin.position.set((i - 1) * 2.4, i * 2.1, (i % 2) * 1.6);
      coin.rotation.z = (i - 1) * 0.25;
      g.add(coin);
    }
    const glow = this._makeGlowSprite('#ffd166', 40, 0.7);
    glow.position.y = 3;
    g.add(glow);
    return g;
  }

  _buildRaidChest(team) {
    const hex = RAID_TEAM_HEX[team];
    const g = new THREE.Group();
    const spin = new THREE.Group();
    const glb = this._cloneGLB('chest', 34, 4, team === 'A' ? Math.PI / 2 : -Math.PI / 2, null);
    if (glb) spin.add(glb);
    else {
      const fb = new THREE.Mesh(new THREE.BoxGeometry(26, 20, 20), new THREE.MeshStandardMaterial({ color: '#8b5a2b', roughness: 0.6 }));
      fb.position.y = 14;
      spin.add(fb);
    }
    const pile = this._makeGoldPile();
    pile.position.y = 26;
    pile.scale.setScalar(1.1);
    spin.add(pile);
    g.add(spin);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(42, 47, 40),
      new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 3.4;
    g.add(ring);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 22, 120, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false })
    );
    beam.position.y = 60;
    g.add(beam);
    g.add(this._makeContactShadow(28, 0.55));
    const glow = this._makeGlowSprite(hex, 70, 0.55);
    glow.position.y = 18;
    g.add(glow);
    this.dynamicGroup.add(g);
    return { group: g, spin, pile, modelsReady: this.modelsReady };
  }

  _syncRaid(raid, players) {
    if (!this.raidRig) this.raidRig = { chests: {}, loose: new Map(), carried: new Map() };
    const R = this.raidRig;
    if (!raid) {
      for (const c of Object.values(R.chests)) c.group.visible = false;
      for (const m of R.loose.values()) this._removeFrom(this.dynamicGroup, m);
      for (const m of R.carried.values()) this._removeFrom(this.dynamicGroup, m);
      R.loose.clear();
      R.carried.clear();
      return;
    }
    for (const team of ['A', 'B']) {
      let c = R.chests[team];
      if (c && c.modelsReady !== this.modelsReady) {
        this._removeFrom(this.dynamicGroup, c.group);
        c = null;
      }
      if (!c) c = R.chests[team] = this._buildRaidChest(team);
      const pos = raid.chests?.[team];
      c.group.visible = Boolean(pos);
      if (!pos) continue;
      c.group.position.set(pos.x, 0, pos.y);
      c.spin.position.y = Math.sin(this.time * 2.4 + (team === 'A' ? 0 : 1.6)) * 1.6;
      c.pile.rotation.y = this.time * 1.4;
    }
    const seen = new Set();
    for (const g of raid.loose || []) {
      seen.add(g.id);
      let m = R.loose.get(g.id);
      if (!m) {
        m = this._makeGoldPile();
        this.dynamicGroup.add(m);
        R.loose.set(g.id, m);
      }
      m.position.set(g.x, 6 + Math.sin(this.time * 4 + g.id) * 3, g.y);
      m.rotation.y = this.time * 2;
      m.visible = g.life > 2 || Math.sin(this.time * 18) > -0.3; // son 2 sn yanıp söner
    }
    for (const [id, m] of R.loose) {
      if (!seen.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        R.loose.delete(id);
      }
    }
    const carriers = new Set();
    for (const p of players) {
      if (!p.alive || !p.hasGold) continue;
      carriers.add(p.id);
      let m = R.carried.get(p.id);
      if (!m) {
        m = this._makeGoldPile();
        m.scale.setScalar(0.85);
        this.dynamicGroup.add(m);
        R.carried.set(p.id, m);
      }
      const sp = this.smoothPos.get(p.id) || p;
      const rig = this.playerRigs.get(p.id);
      m.position.set(sp.x, 46 + Math.max(0, rig?.diveY || 0) + Math.sin(this.time * 5) * 2, sp.y);
      m.rotation.y = this.time * 3;
    }
    for (const [id, m] of R.carried) {
      if (!carriers.has(id)) {
        this._removeFrom(this.dynamicGroup, m);
        R.carried.delete(id);
      }
    }
  }

  // ============================================================
  // 🎯 CRISP 2D OVERLAY (Vision Vignette, Storm Rain, Nameplates, Minimap)
  // ============================================================
  _renderOverlay2D(state, players, me, map, touchJoy) {
    const ctx = this.octx;
    ctx.clearRect(0, 0, this.viewW, this.viewH);

    // 0. Atmospheric Vision Vignette
    if (me && me.alive) {
      const sp = this.smoothPos.get(me.id) || me;
      const center = this._worldToScreen(sp.x, 8, sp.y);
      const isNight = state.roundEvent === 'gece_sisi';
      const innerR = Math.min(this.viewW, this.viewH) * (isNight ? 0.26 : 0.44);
      const outerR = Math.max(this.viewW, this.viewH) * (isNight ? 0.64 : 0.84);
      const vig = ctx.createRadialGradient(center.x, center.y, innerR, center.x, center.y, outerR);
      vig.addColorStop(0, 'rgba(2, 10, 20, 0)');
      vig.addColorStop(1, isNight ? 'rgba(1, 6, 14, 0.72)' : 'rgba(2, 10, 20, 0.26)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    // 0b. ⛈️ Fırtına Boğazı animated rain & subtle lightning
    if (map.id === 'firtina_bogazi') {
      ctx.save();
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.14)';
      ctx.lineWidth = 1.1;
      const t = this.time * 540;
      const drops = this.viewW < 640 ? 24 : 42;
      ctx.beginPath();
      for (let i = 0; i < drops; i++) {
        const rx = ((i * 97 + t * 0.35) % (this.viewW + 80)) - 40;
        const ry = ((i * 131 + t) % (this.viewH + 60)) - 30;
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 7, ry + 18);
      }
      ctx.stroke();
      if (this.lightningAlpha > 0.01) {
        ctx.fillStyle = `rgba(224, 242, 254, ${this.lightningAlpha})`;
        ctx.fillRect(0, 0, this.viewW, this.viewH);
      }
      ctx.restore();
    }

    // 1. Player Nameplates, Bars, Mario Hearts, Status Badges & Emotes
    for (const p of players) {
      if (!p.alive) continue;
      if (!this._canViewerSee(me, p, map, state.roundEvent)) continue;
      const sp = this.smoothPos.get(p.id) || p;
      const scr = this._worldToScreen(sp.x, p.submerged ? 14 : 52 + Math.max(0, this.playerRigs.get(p.id)?.diveY || 0), sp.y);
      if (!scr.inFront) continue;

      const x = scr.x;
      const y = scr.y;
      const ch = CHAR_MAP[p.charId] || { accent: '#e0f2fe' };

      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '800 12px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(2, 12, 24, 0.74)';
      const nameTxt = `${p.hasCrown ? '👑 ' : p.hasGold ? '💰 ' : (p.bounty ? '💰 ' : '')}${p.name}`;
      const tw = ctx.measureText(nameTxt).width + 10;
      ctx.beginPath();
      ctx.roundRect(x - tw / 2, y - 34, tw, 17, 6);
      ctx.fill();
      ctx.fillStyle = p.hasCrown ? '#ffd166' : state.mode === 'raid' ? RAID_TEAM_HEX[p.team] : (p.role === 'hunter' ? '#ffd166' : p.role === 'ffa' ? ch.accent : '#80ffdb');
      ctx.fillText(nameTxt, x, y - 21);

      if ((p.maxLives || 1) > 1) {
        const heartsStr = '❤️'.repeat(p.lives || 0) + '🖤'.repeat(Math.max(0, (p.maxLives || 1) - (p.lives || 0)));
        ctx.font = '700 11px system-ui, sans-serif';
        ctx.fillText(heartsStr, x, y - 40);
      }

      const badgeY = (p.maxLives || 1) > 1 ? y - 55 : y - 40;
      ctx.font = '800 10.5px system-ui, sans-serif';
      if (p.rootTimer) { ctx.fillStyle = '#ffb703'; ctx.fillText('⚓ ÇAPALANDI', x, badgeY); }
      else if (p.stunTimer) { ctx.fillStyle = '#f43f5e'; ctx.fillText('⚡ SERSEMLEDİ', x, badgeY); }
      else if (p.submerged) { ctx.fillStyle = '#7dd3fc'; ctx.fillText('🤿 SU ALTI', x, badgeY); }
      else if (p.inStorm) { ctx.fillStyle = '#ff4d6d'; ctx.fillText('🌪️ FIRTINA!', x, badgeY); }

      const bw = 48;
      const bx = x - bw / 2;
      const by = y - 14;
      const brRatio = Math.max(0, Math.min(1, (p.breath || 0) / (p.maxBreath || 70)));
      const hpRatio = Math.max(0, Math.min(1, (p.hp || 0) / (p.maxHp || 120)));

      ctx.fillStyle = 'rgba(3, 12, 24, 0.85)';
      ctx.fillRect(bx - 1, by - 1, bw + 2, 11);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(bx, by, bw * brRatio, 3.5);
      ctx.fillStyle = hpRatio > 0.45 ? '#06d6a0' : (hpRatio > 0.22 ? '#ffb703' : '#ef476f');
      ctx.fillRect(bx, by + 4.5, bw * hpRatio, 4.5);

      if (p.shield > 0) {
        const shRatio = Math.min(1, p.shield / 60);
        ctx.fillStyle = '#bae6fd';
        ctx.fillRect(bx, by - 3, bw * shRatio, 2);
      }

      if (p.emote && p.emoteTimer > 0) {
        ctx.font = '24px system-ui, sans-serif';
        ctx.fillText(p.emote, x, y - 62);
      }
      ctx.restore();
    }

    // 2. Kraken HP Bar
    if (state.kraken) {
      const k = state.kraken;
      const scr = this._worldToScreen(k.x, 86, k.y);
      if (scr.inFront) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.font = '900 12.5px system-ui, sans-serif';
        ctx.fillStyle = k.enraged ? '#fda4af' : '#f0abfc';
        ctx.fillText(k.enraged ? `🔥 ÖFKELİ KRAKEN (${Math.ceil(k.hp)}/${k.maxHp})` : `🐙 KRAKEN (${Math.ceil(k.hp)}/${k.maxHp})`, scr.x, scr.y - 12);
        const bw = 104;
        ctx.fillStyle = 'rgba(2, 10, 22, 0.85)';
        ctx.fillRect(scr.x - bw / 2, scr.y - 7, bw, 8);
        ctx.fillStyle = k.enraged ? '#f43f5e' : '#d946ef';
        ctx.fillRect(scr.x - bw / 2, scr.y - 7, bw * Math.max(0, k.hp / k.maxHp), 8);
        ctx.restore();
      }
    }

    // 3a. 💰 Sandık Baskını etiketleri: sandıklar & suya düşen altın sayacı
    if (state.raid) {
      const rd = state.raid;
      for (const team of ['A', 'B']) {
        const c = rd.chests?.[team];
        if (!c) continue;
        const scr = this._worldToScreen(c.x, 70, c.y);
        if (!scr.inFront) continue;
        const mine = me && me.team === team;
        const label = `${mine ? '🏠 SENİN SANDIĞIN' : '💰 RAKİP SANDIK'} · ${rd.scores?.[team] || 0}/${rd.goal || 3}`;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.font = '900 12.5px system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 16;
        ctx.fillStyle = 'rgba(2, 10, 22, 0.82)';
        ctx.beginPath();
        ctx.roundRect(scr.x - tw / 2, scr.y - 15, tw, 21, 8);
        ctx.fill();
        ctx.strokeStyle = RAID_TEAM_HEX[team];
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = RAID_TEAM_HEX[team];
        ctx.fillText(label, scr.x, scr.y);
        ctx.restore();
      }
      for (const g of rd.loose || []) {
        const scr = this._worldToScreen(g.x, 30, g.y);
        if (!scr.inFront) continue;
        const ours = me && me.team === g.owner;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.font = '900 11.5px system-ui, sans-serif';
        ctx.strokeStyle = 'rgba(2, 10, 20, 0.9)';
        ctx.lineWidth = 3.5;
        const txt = `${ours ? '🛡️ GERİ AL' : '💰 KAP'} (${Math.ceil(g.life)}s)`;
        ctx.strokeText(txt, scr.x, scr.y);
        ctx.fillStyle = ours ? '#7dd3fc' : '#ffd166';
        ctx.fillText(txt, scr.x, scr.y);
        ctx.restore();
      }
    }

    // 3. Rescue Buoy & Mega Chest Progress + 2v2 Team Pings!
    if (state.megaChest) {
      const mc = state.megaChest;
      const scr = this._worldToScreen(mc.x, 52, mc.y);
      if (scr.inFront) {
        const pct = Math.round(((mc.progress || 0) / (mc.duration || 2.5)) * 100);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.font = '900 12.5px system-ui, sans-serif';
        ctx.fillStyle = mc.contested ? '#fda4af' : '#fef08a';
        ctx.fillText(mc.contested ? '⚔️ ÇEKİŞMELİ SANDIK!' : `💎 BÜYÜK SANDIK ${pct}%`, scr.x, scr.y - 12);
        const bw = 82;
        ctx.fillStyle = 'rgba(2, 10, 22, 0.85)';
        ctx.fillRect(scr.x - bw / 2, scr.y - 6, bw, 6);
        ctx.fillStyle = mc.contested ? '#ef476f' : '#ffd166';
        ctx.fillRect(scr.x - bw / 2, scr.y - 6, bw * (pct / 100), 6);
        ctx.restore();
      }
    }
    for (const pg of state.pings || []) {
      if (me && pg.team !== me.team) continue;
      const scr = this._worldToScreen(pg.x, 12, pg.y);
      if (!scr.inFront) continue;
      const alpha = Math.max(0, Math.min(1, pg.life / 1.2));
      const wave = (this.time * 2.2) % 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(scr.x, scr.y, 12 + wave * 34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.font = '900 12px system-ui, sans-serif';
      ctx.fillStyle = '#ffd166';
      ctx.fillText(`📍 ${pg.by}`, scr.x, scr.y - 18);
      ctx.restore();
    }
    for (const rb of state.rescueBuoys || []) {
      const scr = this._worldToScreen(rb.x, 34, rb.y);
      if (!scr.inFront) continue;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '800 11px system-ui, sans-serif';
      ctx.fillStyle = '#80ffdb';
      const pct = Math.round(((rb.progress || 0) / (rb.duration || 3)) * 100);
      ctx.fillText(`🛟 ${rb.name} (${pct}%)`, scr.x, scr.y - 8);
      ctx.restore();
    }

    // 3b. 🧊 Breakable Crystal Iceberg Mini HP Bar (only when damaged, no text clutter!)
    for (const br of state.breakables || []) {
      if (!br.ice) continue;
      const maxHp = br.maxHp || 50;
      const hp = br.hp || 0;
      if (hp >= maxHp) continue;
      const scr = this._worldToScreen(br.x, 48, br.y);
      if (!scr.inFront) continue;
      const pct = Math.max(0, Math.min(1, hp / maxHp));
      ctx.save();
      const bw = 54;
      ctx.fillStyle = 'rgba(2, 10, 22, 0.85)';
      ctx.fillRect(scr.x - bw / 2, scr.y - 4, bw, 5);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(scr.x - bw / 2 + 1, scr.y - 3, (bw - 2) * pct, 3);
      ctx.restore();
    }

    // 3c. 🎯 Lobby Target Practice Dummy HP Bar & Last Damage Badge!
    if (state.phase === 'lobby' && state.lobbyDummy) {
      const dm = state.lobbyDummy;
      const scr = this._worldToScreen(dm.x, 58, dm.y);
      if (scr.inFront) {
        const pct = Math.max(0, Math.min(1, (dm.hp || 0) / (dm.maxHp || 200)));
        const bw = 96;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.font = '900 12.5px system-ui, sans-serif';
        ctx.strokeStyle = 'rgba(2, 10, 20, 0.9)';
        ctx.lineWidth = 3.5;
        const lbl = `🎯 KUKLA ${dm.hp}/${dm.maxHp}`;
        ctx.strokeText(lbl, scr.x, scr.y - 16);
        ctx.fillStyle = '#fef08a';
        ctx.fillText(lbl, scr.x, scr.y - 16);
        ctx.fillStyle = 'rgba(2, 10, 22, 0.88)';
        ctx.fillRect(scr.x - bw / 2, scr.y - 10, bw, 8);
        ctx.fillStyle = pct > 0.45 ? '#22c55e' : pct > 0.2 ? '#f59e0b' : '#ef4444';
        ctx.fillRect(scr.x - bw / 2 + 1, scr.y - 9, (bw - 2) * pct, 6);
        if ((dm.lastDmg || 0) > 0) {
          const dmgTxt = `Son Hasar: -${dm.lastDmg}`;
          ctx.font = '900 12px system-ui, sans-serif';
          ctx.strokeText(dmgTxt, scr.x, scr.y + 13);
          ctx.fillStyle = '#fb923c';
          ctx.fillText(dmgTxt, scr.x, scr.y + 13);
        }
        ctx.restore();
      }
    }

    // 3d. 🎓 Öğretici halkası: etiket + kadraj dışındaysa ekran kenarında altın yön oku
    if (state.tutorialMarker) {
      const tm = state.tutorialMarker;
      const scr = this._worldToScreen(tm.x, tm.kind === 'target' ? 86 : 46, tm.y);
      const margin = 46;
      const onScreen = scr.inFront && scr.x > margin && scr.x < this.viewW - margin && scr.y > margin && scr.y < this.viewH - margin;
      ctx.save();
      if (onScreen && tm.label) {
        ctx.textAlign = 'center';
        ctx.font = '900 14px system-ui, sans-serif';
        ctx.strokeStyle = 'rgba(2, 10, 20, 0.9)';
        ctx.lineWidth = 4;
        ctx.strokeText(`🎓 ${tm.label}`, scr.x, scr.y);
        ctx.fillStyle = '#ffd166';
        ctx.fillText(`🎓 ${tm.label}`, scr.x, scr.y);
      } else if (!onScreen) {
        const ecx = this.viewW / 2;
        const ecy = this.viewH / 2;
        let ang;
        if (this._tpsCfg?.active && me) {
          const myPos = this.smoothPos.get(me.id) || me;
          const rel = Math.atan2(tm.y - myPos.y, tm.x - myPos.x) - (this._tpsCfg.yaw || 0);
          ang = Math.atan2(-Math.cos(rel), Math.sin(rel));
        } else {
          ang = scr.inFront ? Math.atan2(scr.y - ecy, scr.x - ecx) : Math.atan2(ecy - scr.y, ecx - scr.x);
        }
        const ex = ecx + Math.cos(ang) * this.viewW * 0.44;
        const ey = ecy + Math.sin(ang) * this.viewH * (Math.sin(ang) > 0 ? 0.3 : 0.38);
        const size = 15 + Math.sin(this.time * 6) * 2;
        ctx.translate(ex, ey);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(size, 0);
        ctx.lineTo(-size * 0.75, size * 0.85);
        ctx.lineTo(-size * 0.3, 0);
        ctx.lineTo(-size * 0.75, -size * 0.85);
        ctx.closePath();
        ctx.fillStyle = '#ffd166';
        ctx.strokeStyle = 'rgba(2, 10, 20, 0.9)';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fill();
      }
      ctx.restore();
    }

    // 4. Floating damage / event texts
    for (const ft of state.floatTexts || []) {
      const alpha = Number.isFinite(ft.alpha)
        ? Math.max(0, Math.min(1, ft.alpha))
        : (ft.maxLife ? Math.max(0, Math.min(1, ft.life / ft.maxLife)) : 1);
      const scr = this._worldToScreen(ft.x, 46 + (1 - alpha) * 28, ft.y);
      if (!scr.inFront) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.font = '900 15px system-ui, sans-serif';
      ctx.strokeStyle = 'rgba(2, 10, 20, 0.92)';
      ctx.lineWidth = 3.5;
      ctx.strokeText(ft.text, scr.x, scr.y);
      ctx.fillStyle = ft.color || '#ffffff';
      ctx.fillText(ft.text, scr.x, scr.y);
      ctx.restore();
    }

    // 5a. 🧭 TPS Kenar Okları: Kadraj dışındaki (ama görüş kuralına göre görünen) rakipler ekran kenarında ok olarak çıkar
    if (this._tpsCfg?.active && me && me.alive && state.phase === 'playing') {
      const yaw = this._tpsCfg.yaw || 0;
      const myPos = this.smoothPos.get(me.id) || me;
      const ecx = this.viewW / 2;
      const ecy = this.viewH / 2;
      const erx = this.viewW * 0.44;
      const ery = this.viewH * 0.40;
      const margin = 44;
      for (const p of players) {
        if (!p.alive || p.id === me.id || p.team === me.team) continue;
        if (!this._canViewerSee(me, p, map, state.roundEvent)) continue;
        const tp = this.smoothPos.get(p.id) || p;
        const scr = this._worldToScreen(tp.x, 30, tp.y);
        const onScreen = scr.inFront && scr.x > margin && scr.x < this.viewW - margin && scr.y > margin && scr.y < this.viewH - margin;
        if (onScreen) continue;
        const dx = tp.x - myPos.x;
        const dy = tp.y - myPos.y;
        const d = Math.hypot(dx, dy);
        const rel = Math.atan2(dy, dx) - yaw;
        const ux = Math.sin(rel);
        const uy = -Math.cos(rel);
        const near = Math.max(0, Math.min(1, 1 - d / 700));
        const size = 9 + near * 8;
        const threat = p.role === 'hunter' || p.role === 'ffa' || p.hasCrown || p.hasGold;
        const col = threat ? '#ff4d6d' : '#5eead4';
        const pulse = threat && near > 0.55 ? 0.75 + 0.25 * Math.sin(this.time * 12) : 1;
        ctx.save();
        ctx.globalAlpha = (0.5 + near * 0.5) * pulse;
        ctx.translate(ecx + ux * erx, ecy + uy * ery);
        ctx.rotate(Math.atan2(uy, ux));
        ctx.beginPath();
        ctx.moveTo(size, 0);
        ctx.lineTo(-size * 0.75, size * 0.8);
        ctx.lineTo(-size * 0.35, 0);
        ctx.lineTo(-size * 0.75, -size * 0.8);
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.strokeStyle = 'rgba(2, 10, 20, 0.9)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      }
    }

    // 5b. 🎯 True 3D TPS Center Crosshair & Pointer Lock Hint
    if (this._tpsCfg?.active && me && me.alive && (state.phase === 'playing' || state.phase === 'lobby')) {
      const cx = this.viewW / 2;
      const cy = this.viewH / 2;
      const activeSlot = this._tpsCfg.activeSlot === 1 ? 1 : 0;
      const curItem = me.items?.[activeSlot];
      const onCd = Boolean(curItem && curItem.cd > 0);
      const depleted = Boolean(curItem && curItem.usesLeft <= 0);
      const col = depleted ? '#94a3b8' : onCd ? '#fb923c' : (me.role === 'prey' ? '#5eead4' : '#ffd166');

      ctx.save();
      ctx.translate(cx, cy);
      // Outer dark halo + crisp 4-tick tactical reticle
      ctx.strokeStyle = 'rgba(2, 10, 20, 0.85)';
      ctx.lineWidth = 4;
      const gap = 6;
      const len = 13;
      ctx.beginPath();
      ctx.moveTo(-len, 0); ctx.lineTo(-gap, 0);
      ctx.moveTo(gap, 0); ctx.lineTo(len, 0);
      ctx.moveTo(0, -len); ctx.lineTo(0, -gap);
      ctx.moveTo(0, gap); ctx.lineTo(0, len);
      ctx.stroke();

      ctx.strokeStyle = col;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Center precision dot
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();

      // 🎯 Nişan yardımı kilidi: hedef konide ise köşeli çerçeve (atış o hedefe gider)
      if (this._tpsCfg.assist && !depleted && this.findAimAssistTarget(state, me.id, this._tpsCfg.yaw)) {
        const b = 17;
        const bl = 6;
        ctx.strokeStyle = '#ff4d6d';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (const [sx2, sy2] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          ctx.moveTo(sx2 * b, sy2 * (b - bl));
          ctx.lineTo(sx2 * b, sy2 * b);
          ctx.lineTo(sx2 * (b - bl), sy2 * b);
        }
        ctx.stroke();
      }

      // Cooldown radial ring around crosshair
      if (onCd && curItem.maxCd > 0) {
        const pct = Math.max(0, Math.min(1, curItem.cd / curItem.maxCd));
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.88)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(0, 0, 19, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - pct));
        ctx.stroke();
      }
      ctx.restore();

      // Non-blocking Pointer Lock hint when unlocked on desktop
      if (!this._tpsCfg.locked && this.viewW >= 760) {
        ctx.save();
        const hint = state.forceTps
          ? '🎥 GERÇEK 3D (TPS) · Ekrana Tıkla: Fareyi Kilitle · [ESC] İmleci Aç'
          : '🎥 GERÇEK 3D (TPS) · Ekrana Tıkla: Fareyi Kilitle · [V] 2.5D · [ESC] İmleci Aç';
        ctx.font = '800 12.5px system-ui, sans-serif';
        const tw = ctx.measureText(hint).width + 26;
        const hx = this.viewW / 2 - tw / 2;
        const hy = state.phase === 'lobby' ? 66 : 92;
        ctx.fillStyle = 'rgba(4, 16, 32, 0.84)';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(hx, hy, tw, 28, 999);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#e0f2fe';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(hint, this.viewW / 2, hy + 14.5);
        ctx.restore();
      }
    }

    // 5. Screen-edge Flashbang, Underwater & Storm Overlays
    if (me && me.alive) {
      if (me.blindTimer > 0) {
        ctx.fillStyle = `rgba(240, 250, 255, ${Math.min(0.92, me.blindTimer * 0.75)})`;
        ctx.fillRect(0, 0, this.viewW, this.viewH);
      }
      if (me.submerged) {
        ctx.fillStyle = 'rgba(3, 38, 66, 0.34)';
        ctx.fillRect(0, 0, this.viewW, this.viewH);
        const isNarrow = this.viewW < 640;
        ctx.textAlign = 'center';
        ctx.font = isNarrow ? '900 12px system-ui, sans-serif' : '900 15px system-ui, sans-serif';
        ctx.fillStyle = me.diveTime >= 1.0 ? '#ffd166' : '#7dd3fc';
        ctx.fillText(
          me.diveTime >= 1.0
            ? (isNarrow ? '🦈 SÜRPRİZ ÇIKIŞ HAZIR! Dalış butonuna bas!' : '🦈 SÜRPRİZ ÇIKIŞ HAZIR! Düşmanın dibinde [SHIFT / E] bas!')
            : (isNarrow ? '🤿 SU ALTINDASIN — Gizleniyorsun' : '🤿 SU ALTINDASIN — Gizleniyorsun (Çıkış: SHIFT / E)'),
          this.viewW / 2,
          isNarrow ? 82 : 112
        );
      }
      if (me.inStorm) {
        const isNarrow = this.viewW < 640;
        ctx.fillStyle = '#ff8fa3';
        ctx.font = isNarrow ? '900 12.5px system-ui, sans-serif' : '900 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🌪️ FIRTINA DIŞINDASIN! ÇEMBERE GİR!', this.viewW / 2, isNarrow ? 100 : 118);
      }
      // 💨 Speed Wind Lines around screen edges when boosted / surfing turbo currents!
      const spdNow = Math.hypot(me.vx || 0, me.vy || 0);
      if (this.quality !== 'low' && ((me.speedBoostSec || 0) > 0 || me.inCurrent || spdNow > 285)) {
        ctx.save();
        ctx.strokeStyle = me.inCurrent ? 'rgba(125, 245, 255, 0.28)' : 'rgba(255, 244, 204, 0.24)';
        ctx.lineWidth = 1.6;
        const cx = this.viewW / 2;
        const cy = this.viewH / 2;
        const baseR = Math.min(this.viewW, this.viewH) * 0.42;
        const maxR = Math.hypot(cx, cy);
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2 + Math.sin(this.time * 6 + i) * 0.05;
          const phase = ((this.time * 3.8 + i * 0.37) % 1);
          const r0 = baseR + phase * (maxR - baseR) * 0.55;
          const r1 = r0 + 55 + phase * 45;
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        }
        ctx.stroke();
        ctx.restore();
      }
      // 🩸 Low-HP heartbeat crimson edge vignette (<34% HP)
      const hpRatio = (me.hp || 0) / Math.max(1, me.maxHp || 120);
      if (hpRatio < 0.34) {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 7.5);
        const alpha = (1 - hpRatio / 0.34) * (0.2 + pulse * 0.16);
        const rVig = ctx.createRadialGradient(
          this.viewW / 2, this.viewH / 2, Math.min(this.viewW, this.viewH) * 0.32,
          this.viewW / 2, this.viewH / 2, Math.max(this.viewW, this.viewH) * 0.72
        );
        rVig.addColorStop(0, 'rgba(220, 38, 38, 0)');
        rVig.addColorStop(1, `rgba(220, 38, 38, ${alpha.toFixed(3)})`);
        ctx.fillStyle = rVig;
        ctx.fillRect(0, 0, this.viewW, this.viewH);
      }
    }

    // 6. Minimap
    this._drawMinimap(ctx, state, map, me);

    // 6a. 🌊 Tsunami Telegraph Top Banner (clear warning in 3D!)
    if (state.tsunami && state.tsunami.state === 'telegraph') {
      const ts = state.tsunami;
      const dirTxt = ts.dir === 'E' ? 'BATIDAN DOĞUYA ➡️' : ts.dir === 'W' ? 'DOĞUDAN BATIYA ⬅️' : ts.dir === 'S' ? 'KUZEYDEN GÜNEYE ⬇️' : 'GÜNEYDEN KUZEYE ⬆️';
      const pulse = 0.65 + 0.35 * Math.sin(this.time * 12);
      ctx.save();
      ctx.fillStyle = `rgba(2, 132, 199, ${(0.76 * pulse).toFixed(2)})`;
      ctx.strokeStyle = '#bae6fd';
      ctx.lineWidth = 2;
      const bw = Math.min(470, this.viewW - 24);
      const bx = (this.viewW - bw) / 2;
      const by = 68;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 42, 12);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 14px system-ui, sans-serif';
      ctx.fillText(`🌊 TSUNAMİ GELİYOR (${ts.timer.toFixed(1)}s) · ${dirTxt}`, this.viewW / 2, by + 18);
      ctx.fillStyle = '#fef08a';
      ctx.font = '700 11.5px system-ui, sans-serif';
      ctx.fillText('🪨 Kaya arkasına saklan veya 🤿 SHIFT ile su altına dal!', this.viewW / 2, by + 35);
      ctx.restore();
    }

    // 6a-1. 🌗 Gelgit uyarı bandı (Akıntı Koyu)
    if (state.tide && state.phase === 'playing' && state.tide.timer <= state.tide.warn) {
      const pulse = 0.65 + 0.35 * Math.sin(this.time * 12);
      ctx.save();
      const bw = Math.min(430, this.viewW - 24);
      const bx = (this.viewW - bw) / 2;
      const by = 68;
      ctx.fillStyle = `rgba(8, 110, 130, ${(0.78 * pulse).toFixed(2)})`;
      ctx.strokeStyle = '#a5f3fc';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 42, 12);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 14px system-ui, sans-serif';
      ctx.fillText(`🌗 GELGİT DÖNÜYOR (${state.tide.timer.toFixed(1)}s)`, this.viewW / 2, by + 18);
      ctx.fillStyle = '#fef08a';
      ctx.font = '700 11.5px system-ui, sans-serif';
      ctx.fillText('Tüm akıntılar ters yöne akacak — rotanı ona göre kur!', this.viewW / 2, by + 35);
      ctx.restore();
    }

    // 6a-2. 🌬️ Bora (Fırtına Boğazı): uyarı bandı, esiş çizgileri, şimşek çakmaları
    this._drawGaleHud(ctx, state);

    // 6b. 🎬 Son Vuruş Ağır Çekim sinematik çerçeve!
    if (state.slowMo) {
      ctx.save();
      ctx.fillStyle = 'rgba(2, 8, 16, 0.72)';
      ctx.fillRect(0, 0, this.viewW, 38);
      ctx.fillRect(0, this.viewH - 38, this.viewW, 38);
      ctx.textAlign = 'center';
      ctx.font = '900 18px system-ui, sans-serif';
      ctx.fillStyle = '#ffd166';
      ctx.fillText('🎬 SON VURUŞ!', this.viewW / 2, 26);
      ctx.restore();
    }

    // 7. Mobile Virtual Joystick
    if (touchJoy) {
      ctx.save();
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.42)';
      ctx.fillStyle = 'rgba(4, 18, 34, 0.34)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(touchJoy.bx, touchJoy.by, 46, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.9)';
      ctx.beginPath();
      ctx.arc(touchJoy.cx, touchJoy.cy, 19, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawGaleHud(ctx, state) {
    const g = state.gale;
    const W = this.viewW;
    const H = this.viewH;
    if (g) {
      // Rüzgâr yönünü kameraya göre ekrana yansıt (TPS'te kamera döner)
      const a = this._worldToScreen(this.camX, 0, this.camY);
      const b = this._worldToScreen(this.camX + g.dx * 120, 0, this.camY + g.dy * 120);
      let ddx = b.x - a.x;
      let ddy = b.y - a.y;
      const dl = Math.hypot(ddx, ddy) || 1;
      ddx /= dl;
      ddy /= dl;
      const blowing = g.state === 'blow';
      if (this.quality !== 'low') {
        const L = Math.hypot(W, H);
        const n = blowing ? 34 : 14;
        const strength = blowing ? 0.34 : 0.16;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineWidth = blowing ? 1.8 : 1.3;
        for (let i = 0; i < n; i++) {
          const u = (i * 0.618034) % 1;
          const travel = (this.time * (blowing ? 0.95 : 0.45) + i * 0.173) % 1;
          const px = W / 2 + (-ddy) * (u - 0.5) * L + ddx * (travel - 0.5) * L;
          const py = H / 2 + ddx * (u - 0.5) * L + ddy * (travel - 0.5) * L;
          const len = 38 + ((i * 37) % 50);
          ctx.strokeStyle = `rgba(226, 244, 255, ${(strength * Math.sin(travel * Math.PI)).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + ddx * len, py + ddy * len);
          ctx.stroke();
        }
        ctx.restore();
      }
      const dirTxt = g.dir === 'E' ? 'BATIDAN ESİYOR ➡️' : g.dir === 'W' ? 'DOĞUDAN ESİYOR ⬅️' : g.dir === 'S' ? 'KUZEYDEN ESİYOR ⬇️' : 'GÜNEYDEN ESİYOR ⬆️';
      ctx.save();
      ctx.textAlign = 'center';
      if (!blowing) {
        const pulse = 0.65 + 0.35 * Math.sin(this.time * 12);
        const bw = Math.min(470, W - 24);
        const bx = (W - bw) / 2;
        const by = 68;
        ctx.fillStyle = `rgba(30, 64, 120, ${(0.8 * pulse).toFixed(2)})`;
        ctx.strokeStyle = '#bae6fd';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, 42, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 14px system-ui, sans-serif';
        ctx.fillText(`🌬️ BORA GELİYOR (${g.timer.toFixed(1)}s) · ${dirTxt}`, W / 2, by + 18);
        ctx.fillStyle = '#fef08a';
        ctx.font = '700 11.5px system-ui, sans-serif';
        ctx.fillText('⚡ Şimşek su üstündekini çarpar — 🤿 SHIFT ile dal ve korun!', W / 2, by + 35);
      } else {
        const label = `🌬️ BORA · ${dirTxt} · ${g.timer.toFixed(1)}s`;
        ctx.font = '900 12.5px system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 28;
        const by = 70;
        ctx.fillStyle = 'rgba(15, 35, 70, 0.78)';
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.7)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(W / 2 - tw / 2, by, tw, 26, 999);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#e0f2fe';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, W / 2, by + 13.5);
      }
      ctx.restore();
    }

    // ⚡ Şimşek çakmaları: gökten isabet noktasına zikzak + kısa ekran parlaması
    if (this._bolts.length) {
      ctx.save();
      ctx.lineJoin = 'round';
      for (const bo of this._bolts) {
        const hit = this._worldToScreen(bo.x, 0, bo.y);
        if (!hit.inFront) continue;
        const top = this._worldToScreen(bo.x, 520, bo.y);
        const alpha = Math.min(1, bo.t / 0.3);
        const segs = 9;
        const pts = [];
        for (let k = 0; k <= segs; k++) {
          const f = k / segs;
          const jitter = (k === 0 || k === segs) ? 0 : Math.sin(bo.seed + k * 12.9898) * 26 * (1 - f * 0.4);
          pts.push([top.x + (hit.x - top.x) * f + jitter, top.y + (hit.y - top.y) * f]);
        }
        for (const [w, col] of [[9, `rgba(253, 224, 71, ${(0.35 * alpha).toFixed(3)})`], [3.2, `rgba(255, 255, 240, ${alpha.toFixed(3)})`]]) {
          ctx.strokeStyle = col;
          ctx.lineWidth = w;
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    if (this._lightningFlash > 0) {
      ctx.fillStyle = `rgba(240, 248, 255, ${(this._lightningFlash * 0.9).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  _drawMinimap(ctx, state, map, me) {
    const isNarrow = this.viewW < 640;
    const mw = isNarrow ? 104 : 176;
    const mh = Math.round(mw * (WORLD_H / WORLD_W));
    const mx = this.viewW - mw - (isNarrow ? 8 : 16);
    const my = isNarrow ? 56 : 72;
    const sx = mw / WORLD_W;
    const sy = mh / WORLD_H;

    ctx.save();
    ctx.translate(mx, my);
    ctx.fillStyle = 'rgba(4, 18, 32, 0.82)';
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(0, 0, mw, mh, 10);
    ctx.fill();
    ctx.stroke();

    if (map.beach) {
      ctx.fillStyle = 'rgba(226, 190, 121, 0.72)';
      ctx.fillRect(0, 0, mw, map.beach.sandY * sy);
    }
    if (map.lands && map.lands.length) {
      for (const ln of map.lands) {
        ctx.fillStyle = ln.kind === 'pier' ? 'rgba(161, 108, 56, 0.78)' : 'rgba(168, 162, 152, 0.72)';
        if (ln.type === 'circle') {
          ctx.beginPath(); ctx.arc(ln.x * sx, ln.y * sy, Math.max(3, ln.r * sx), 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillRect(ln.x * sx, ln.y * sy, ln.w * sx, ln.h * sy);
        }
      }
    }
    if (map.whirlpool) {
      // 🌀 Girdap: çekim alanı + göz (güç ve yön snapshot'tan)
      const wp = map.whirlpool;
      const str = state.whirl ? state.whirl.str : 1;
      ctx.fillStyle = `rgba(45, 212, 191, ${0.08 + 0.14 * str})`;
      ctx.beginPath(); ctx.arc(wp.x * sx, wp.y * sy, wp.r * sx, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(2, 20, 23, ${0.4 + 0.5 * str})`;
      ctx.strokeStyle = state.whirl && state.whirl.ph === 'calm' && state.whirl.t <= WHIRL.warn ? '#fde68a' : '#5eead4';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(wp.x * sx, wp.y * sy, Math.max(3, wp.eye * sx), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.fillStyle = '#475569';
    for (const obs of map.rocks || []) {
      if (obs.type === 'rock') {
        ctx.beginPath();
        ctx.arc(obs.x * sx, obs.y * sy, Math.max(3, obs.r * sx), 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(obs.x * sx, obs.y * sy, obs.w * sx, obs.h * sy);
      }
    }
    for (const pu of state.powerups || []) {
      ctx.fillStyle = POWERUP_MAP[pu.kind]?.color || '#ffd166';
      ctx.beginPath();
      ctx.arc(pu.x * sx, pu.y * sy, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (state.tsunami) {
      const ts = state.tsunami;
      ctx.strokeStyle = ts.state === 'telegraph' ? '#fde047' : '#38bdf8';
      ctx.lineWidth = ts.state === 'telegraph' ? 2.8 : 3.8;
      ctx.beginPath();
      if (ts.dir === 'E' || ts.dir === 'W') {
        const x = Math.max(0, Math.min(mw, ts.pos * sx));
        ctx.moveTo(x, 0);
        ctx.lineTo(x, mh);
      } else {
        const y = Math.max(0, Math.min(mh, ts.pos * sy));
        ctx.moveTo(0, y);
        ctx.lineTo(mw, y);
      }
      ctx.stroke();
    }
    if (state.gale) {
      // 🌬️ Bora yönü oku (mini harita dünya yönlü)
      const g = state.gale;
      ctx.save();
      ctx.translate(mw / 2, mh / 2);
      ctx.rotate(Math.atan2(g.dy, g.dx));
      ctx.globalAlpha = g.state === 'blow' ? 0.9 : 0.45 + 0.35 * Math.sin(this.time * 10);
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      const al = mw * 0.22;
      ctx.beginPath();
      ctx.moveTo(-al, 0); ctx.lineTo(al, 0);
      ctx.moveTo(al - 8, -6); ctx.lineTo(al, 0); ctx.lineTo(al - 8, 6);
      ctx.stroke();
      ctx.restore();
    }
    if (state.kraken) {
      ctx.fillStyle = '#d946ef';
      ctx.beginPath();
      ctx.arc(state.kraken.x * sx, state.kraken.y * sy, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (state.crown) {
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(state.crown.x * sx, state.crown.y * sy, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (state.megaChest) {
      const mx0 = state.megaChest.x * sx;
      const my0 = state.megaChest.y * sy;
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(mx0, my0 - 5.5);
      ctx.lineTo(mx0 + 5.5, my0);
      ctx.lineTo(mx0, my0 + 5.5);
      ctx.lineTo(mx0 - 5.5, my0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    for (const pg of state.pings || []) {
      if (me && pg.team !== me.team) continue;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(pg.x * sx, pg.y * sy, 4.5 + Math.sin(this.time * 10) * 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (state.storm && state.storm.active) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(0, 0, mw, mh, 10);
      ctx.clip();
      ctx.strokeStyle = '#ff4d6d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(state.storm.cx * sx, state.storm.cy * sy, Math.max(4, state.storm.r * sx), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (state.raid) {
      for (const team of ['A', 'B']) {
        const c = state.raid.chests?.[team];
        if (!c) continue;
        ctx.fillStyle = RAID_TEAM_HEX[team];
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.fillRect(c.x * sx - 5, c.y * sy - 4, 10, 8);
        ctx.strokeRect(c.x * sx - 5, c.y * sy - 4, 10, 8);
      }
      ctx.fillStyle = '#ffd166';
      for (const g of state.raid.loose || []) {
        ctx.beginPath();
        ctx.arc(g.x * sx, g.y * sy, 3.2 + Math.sin(this.time * 10) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // 🧭 TPS: Mini haritada baktığın yönü gösteren görüş konisi
    if (this._tpsCfg?.active && me && me.alive) {
      const yaw = this._tpsCfg.yaw || 0;
      const vHalf = (this.camera.fov * Math.PI / 180) / 2;
      const hHalf = Math.min(1.2, Math.atan(Math.tan(vHalf) * (this.camera.aspect || 1.6)));
      const len = mw * 0.2;
      const ox = me.x * sx;
      const oy = me.y * sy;
      const cone = ctx.createRadialGradient(ox, oy, 0, ox, oy, len);
      cone.addColorStop(0, 'rgba(224, 242, 254, 0.42)');
      cone.addColorStop(1, 'rgba(224, 242, 254, 0)');
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.arc(ox, oy, len, yaw - hHalf, yaw + hHalf);
      ctx.closePath();
      ctx.fill();
    }
    for (const p of state.players || []) {
      if (!p.alive || !this._canViewerSee(me, p, map, state.roundEvent)) continue;
      ctx.fillStyle = p.hasCrown ? '#ffd166' : (p.id === me?.id ? '#ffffff' : state.mode === 'raid' ? RAID_TEAM_HEX[p.team] : p.role === 'hunter' ? '#ffb703' : p.role === 'ffa' ? '#ff6b6b' : '#06d6a0');
      ctx.beginPath();
      ctx.arc(p.x * sx, p.y * sy, p.id === me?.id ? 4.5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      if (p.hasGold) {
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p.x * sx, p.y * sy, 6.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  dispose() {
    this._clearGroup(this.mapGroup);
    this._clearGroup(this.ultraDecorGroup);
    this._clearGroup(this.dynamicGroup);
    this._clearGroup(this.fxGroup);
    for (const v of this._projCache.values()) v.dispose?.();
    this._projCache.clear();
    this._fxPool = {};
    this.hookRopes = [];
    this.skyDome?.geometry?.dispose?.();
    this.skyDome?.material?.dispose?.();
    this.oceanMat?.dispose?.();
    this.oceanNormalTex?.dispose?.();
    this.underwaterCeiling?.geometry?.dispose?.();
    this.underwaterCeiling?.material?.dispose?.();
    this.mistTex?.dispose?.();
    this.currentTex?.dispose?.();
    this.glowTex?.dispose?.();
    this.shadowTex?.dispose?.();
    this.shoreFoamTex?.dispose?.();
    this.wakeTex?.dispose?.();
    this.aimTex?.dispose?.();
    this._envRT?.dispose?.();
    this.renderer.dispose();
  }
}
