import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { FontLoader, type Font } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';

/**
 * Monster Hero 3D 登录欢迎动画：
 * 真实 Three.js WebGL 场景 —— “Monster hero”每个字母带着粒子拖尾从三维空间远处旋转飞入，
 * 抵达拼合点的一刻产生电弧、闪光与电火花碰撞特效，最终拼成发光的 Monster hero。
 */
export const WelcomeHero3D: React.FC<{ onAssembled?: () => void }> = ({ onAssembled }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onAssembledRef = useRef<(() => void) | undefined>(onAssembled);
  onAssembledRef.current = onAssembled;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(0, 0.42, 10.8);
    camera.lookAt(0, 0.12, 0);

    // 精选霓虹光谱：冷青 / 电蓝 / 紫罗兰 / 玫红 / 珊瑚 / 暖金，多色但克制统一
    const PALETTE = [
      0xff2d6f, 0xff7a3d, 0xffc857, 0x2de2e6, 0x3b82f6, 0x8b5cf6, 0xd946ef, 0xff4d8d,
    ].map((h) => new THREE.Color(h));
    const pickColor = () => PALETTE[Math.floor(Math.random() * PALETTE.length)];

    // ---------- lighting ----------
    scene.add(new THREE.AmbientLight(0xb8c8ff, 0.7));
    const keyLight = new THREE.DirectionalLight(0xe6fbff, 2.8);
    keyLight.position.set(3.2, 5.5, 7);
    scene.add(keyLight);
    const cyanLight = new THREE.PointLight(0x22d3ee, 42, 22, 2);
    cyanLight.position.set(-4.2, 2.2, 4.2);
    scene.add(cyanLight);
    const indigoLight = new THREE.PointLight(0x6366f1, 32, 20, 2);
    indigoLight.position.set(4.2, -1.8, 3.6);
    scene.add(indigoLight);

    // ---------- text group ----------
    const wordGroup = new THREE.Group();
    const word = 'Monster hero';
    wordGroup.position.set(0, 0.08, 0);
    scene.add(wordGroup);

    type LetterObj = {
      mesh: THREE.Mesh;
      geo: THREE.BufferGeometry;
      mat: THREE.Material;
      edge?: THREE.LineSegments;
      edgeGeo?: THREE.EdgesGeometry;
      edgeMat?: THREE.Material;
      target: THREE.Vector3;
      start: THREE.Vector3;
      startRot: THREE.Euler;
      delay: number;
      landed: boolean;
      color: THREE.Color;
      swirl: number;
    };
    const clock = new THREE.Clock();
    const letters: LetterObj[] = [];
    let lettersReady = false;
    let fontT0 = 0;
    let disposed = false;

    // ---------- shared radial glow texture (used for halo & collision flashes) ----------
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 512;
    glowCanvas.height = 512;
    const gctx = glowCanvas.getContext('2d');
    if (gctx) {
      const grd = gctx.createRadialGradient(256, 256, 6, 256, 256, 256);
      grd.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
      grd.addColorStop(0.2, 'rgba(255, 255, 255, 0.64)');
      grd.addColorStop(0.48, 'rgba(255, 255, 255, 0.24)');
      grd.addColorStop(0.78, 'rgba(255, 255, 255, 0.07)');
      grd.addColorStop(1, 'rgba(255, 255, 255, 0)');
      gctx.fillStyle = grd;
      gctx.fillRect(0, 0, 512, 512);
    }
    const glowTex = new THREE.CanvasTexture(glowCanvas);

    const glowMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowSprite = new THREE.Sprite(glowMat);
    glowSprite.scale.set(10.4, 5.0, 1);
    glowSprite.position.set(0, 0.12, -1.6);
    scene.add(glowSprite);

    // 多彩极光光晕：左粉紫、右青蓝，持续呼吸漂移
    const glowMatL = new THREE.SpriteMaterial({ map: glowTex, color: 0xff3ea5, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false });
    const glowSpriteL = new THREE.Sprite(glowMatL);
    glowSpriteL.scale.set(7.6, 4.2, 1);
    glowSpriteL.position.set(-4.2, 1.1, -2.2);
    scene.add(glowSpriteL);
    const glowMatR = new THREE.SpriteMaterial({ map: glowTex, color: 0x8b5cf6, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false });
    const glowSpriteR = new THREE.Sprite(glowMatR);
    glowSpriteR.scale.set(7.2, 4.4, 1);
    glowSpriteR.position.set(4.3, -1.0, -2.2);
    scene.add(glowSpriteR);

    // ---------- orbital energy rings around the assembled word ----------
    const ringGroup = new THREE.Group();
    ringGroup.position.set(0, 0.08, 0);
    scene.add(ringGroup);
    const makeRing = (radius: number, color: number, opacity: number, tube = 0.014) => {
      const geo = new THREE.TorusGeometry(radius, tube, 10, 180);
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(1.62, 0.72, 1);
      ringGroup.add(mesh);
      return mesh;
    };
    const ring1 = makeRing(3.32, 0xff3ea5, 0.75, 0.018);
    const ring2 = makeRing(3.78, 0x38bdf8, 0.6, 0.016);
    const ring3 = makeRing(4.2, 0xa855f7, 0.45, 0.014);
    const ring4 = makeRing(4.62, 0xffb020, 0.3, 0.012);
    ring1.rotation.set(1.15, 0.16, 0.15);
    ring2.rotation.set(1.42, -0.24, -0.18);
    ring3.rotation.set(0.82, 0.3, 0.08);
    ring4.rotation.set(1.26, 0.5, -0.35);

    // ---------- particle cloud（多彩球形 3D 粒子：真实玻璃珠质感球体 + 光照高光） ----------
    const particleCount = 240;
    const sphereGeo = new THREE.SphereGeometry(0.03, 16, 12);
    const pMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.26,
      metalness: 0.35,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
      emissive: 0x0b1630,
      emissiveIntensity: 0.4,
      transparent: true,
      opacity: 0.9,
    });
    const particles = new THREE.InstancedMesh(sphereGeo, pMat, particleCount);
    particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < particleCount; i++) {
      // 分布在字母后方不同景深，形成近实远虚的纵深感
      const x = (Math.random() - 0.5) * 15.0;
      const y = (Math.random() - 0.5) * 7.2;
      const z = -(1.6 + Math.random() * Math.random() * 7.2);
      dummy.position.set(x, y + 0.1, z);
      dummy.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
      dummy.scale.setScalar(0.45 + Math.random() * 0.95);
      dummy.updateMatrix();
      particles.setMatrixAt(i, dummy.matrix);
      particles.setColorAt(i, pickColor());
    }
    particles.instanceMatrix.needsUpdate = true;
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
    particles.frustumCulled = false;
    scene.add(particles);

    // ---------- holographic floor grid ----------
    const grid = new THREE.GridHelper(22, 44, 0x38bdf8, 0x0e4a66);
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = 0.2;
      gm.depthWrite = false;
    }
    grid.position.y = -2.15;
    scene.add(grid);

    // ---------- electric spark particle pool (多彩色：字母拖尾 + 碰撞爆裂 + 定格余韵) ----------
    const SPARK_MAX = 1600;
    const sparkPosArr = new Float32Array(SPARK_MAX * 3);
    const sparkAlphaArr = new Float32Array(SPARK_MAX);
    const sparkSizeArr = new Float32Array(SPARK_MAX);
    const sparkColorArr = new Float32Array(SPARK_MAX * 3);
    const sparkVel = new Float32Array(SPARK_MAX * 3);
    const sparkLife = new Float32Array(SPARK_MAX);
    const sparkMaxLife = new Float32Array(SPARK_MAX);
    const sparkBaseSize = new Float32Array(SPARK_MAX);
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPosArr, 3));
    sparkGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sparkAlphaArr, 1));
    sparkGeo.setAttribute('aSize', new THREE.BufferAttribute(sparkSizeArr, 1));
    sparkGeo.setAttribute('aColor', new THREE.BufferAttribute(sparkColorArr, 3));
    const sparkMat = new THREE.ShaderMaterial({
      uniforms: {
        uWhite: { value: new THREE.Color(0xffffff) },
      },
      vertexShader: `
        attribute float aAlpha;
        attribute float aSize;
        attribute vec3 aColor;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (300.0 / max(0.1, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uWhite;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float core = smoothstep(0.5, 0.0, d);
          vec3 col = mix(vColor * 1.35, uWhite, pow(core, 2.2));
          float a = smoothstep(0.5, 0.05, d) * vAlpha;
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    sparkPoints.frustumCulled = false;
    scene.add(sparkPoints);
    let sparkCursor = 0;

    const spawnSpark = (
      x: number, y: number, z: number,
      vx: number, vy: number, vz: number,
      life: number, size: number,
      color?: THREE.Color
    ) => {
      const i = sparkCursor;
      sparkCursor = (sparkCursor + 1) % SPARK_MAX;
      sparkPosArr[i * 3] = x;
      sparkPosArr[i * 3 + 1] = y;
      sparkPosArr[i * 3 + 2] = z;
      sparkVel[i * 3] = vx;
      sparkVel[i * 3 + 1] = vy;
      sparkVel[i * 3 + 2] = vz;
      sparkLife[i] = life;
      sparkMaxLife[i] = life;
      sparkBaseSize[i] = size;
      sparkAlphaArr[i] = 1;
      sparkSizeArr[i] = size;
      const c = color || pickColor();
      sparkColorArr[i * 3] = c.r;
      sparkColorArr[i * 3 + 1] = c.g;
      sparkColorArr[i * 3 + 2] = c.b;
    };

    // ---------- electric arcs & collision flashes ----------
    type ArcFx = { line: THREE.Line; geo: THREE.BufferGeometry; mat: THREE.LineBasicMaterial; life: number; maxLife: number };
    const arcs: ArcFx[] = [];
    const flashes: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; life: number; maxLife: number; scale: number }> = [];

    const spawnArc = (a: THREE.Vector3, b: THREE.Vector3, life = 0.16, jag = 0.16, color?: THREE.Color) => {
      if (arcs.length > 48) return;
      const pts: THREE.Vector3[] = [];
      const baseColor = (color || pickColor()).clone();
      const segs = 8;
      const dir = b.clone().sub(a);
      const perpA = new THREE.Vector3(-dir.y, dir.x, 0).normalize();
      const perpB = new THREE.Vector3(0, 0, 1);
      for (let i = 0; i <= segs; i++) {
        const k = i / segs;
        const p = a.clone().lerp(b, k);
        if (i > 0 && i < segs) {
          const amp = jag * (0.45 + Math.random() * 0.9);
          p.addScaledVector(perpA, (Math.random() - 0.5) * 2 * amp);
          p.addScaledVector(perpB, (Math.random() - 0.5) * amp * 1.4);
        }
        pts.push(p);
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: baseColor.clone().lerp(new THREE.Color(0xffffff), 0.35),
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      arcs.push({ line, geo, mat, life, maxLife: life });
      // 再叠一条更细的异色电弧，形成双色辉光
      if (arcs.length < 48) {
        const pts2: THREE.Vector3[] = [];
        for (let i = 0; i <= segs; i++) {
          const k = i / segs;
          const p = a.clone().lerp(b, k);
          if (i > 0 && i < segs) {
            const amp = jag * (0.5 + Math.random() * 1.0);
            p.addScaledVector(perpA, (Math.random() - 0.5) * 2 * amp);
            p.addScaledVector(perpB, (Math.random() - 0.5) * amp * 1.6);
          }
          pts2.push(p);
        }
        const geo2 = new THREE.BufferGeometry().setFromPoints(pts2);
        const mat2 = new THREE.LineBasicMaterial({
          color: pickColor().clone().lerp(new THREE.Color(0xffffff), 0.2),
          transparent: true,
          opacity: 0.7,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const line2 = new THREE.Line(geo2, mat2);
        scene.add(line2);
        arcs.push({ line: line2, geo: geo2, mat: mat2, life: life * 0.8, maxLife: life * 0.8 });
      }
    };

    const spawnFlash = (pos: THREE.Vector3, scale: number, life = 0.3, color?: THREE.Color) => {
      const tint = (color || pickColor()).clone();
      const mat = new THREE.SpriteMaterial({
        map: glowTex,
        color: tint.lerp(new THREE.Color(0xffffff), 0.45),
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(pos);
      sprite.scale.setScalar(scale);
      scene.add(sprite);
      flashes.push({ sprite, mat, life, maxLife: life, scale });
    };

    // ---------- 冲击波光环：字母拼合完成 / 能量涌动时扩散 ----------
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xff5ecf,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shockGeo = new THREE.TorusGeometry(1, 0.018, 8, 160);
    const shockRing = new THREE.Mesh(shockGeo, shockMat);
    shockRing.position.set(0, 0.08, 0.1);
    shockRing.scale.set(1.7, 0.72, 1);
    scene.add(shockRing);
    const shockRing2Mat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shockRing2 = new THREE.Mesh(shockGeo, shockRing2Mat);
    shockRing2.position.set(0, 0.08, 0.06);
    shockRing2.scale.set(1.7, 0.72, 1);
    scene.add(shockRing2);
    let shockT = -1;
    const triggerShock = (color?: THREE.Color) => {
      shockT = 0;
      const c = color || pickColor();
      shockMat.color.copy(c);
      shockRing2Mat.color.copy(pickColor());
    };

    // ---------- build individual 3D letters once font loads（Bungee 艺术字体） ----------
    const loader = new FontLoader();
    let wordScale = 0.96;
    loader.load(
      '/fonts/bungee_regular.typeface.json',
      (font: Font) => {
        if (disposed) return;
        const size = 0.84;
        const tracking = 0.03;
        const spaceWidth = 0.32;
        const metrics: Array<{ ch: string; width: number; geo?: TextGeometry }> = [];
        let totalWidth = 0;
        for (const ch of word) {
          if (ch === ' ') {
            metrics.push({ ch, width: spaceWidth });
            totalWidth += spaceWidth + tracking;
            continue;
          }
          const geo = new TextGeometry(ch, {
            font,
            size,
            depth: 0.34,
            curveSegments: 10,
            bevelEnabled: true,
            bevelThickness: 0.05,
            bevelSize: 0.032,
            bevelSegments: 4,
          });
          geo.computeBoundingBox();
          const bb = geo.boundingBox!;
          const w = Math.max(0.05, bb.max.x - bb.min.x);
          geo.translate(-(bb.min.x + bb.max.x) / 2, 0, 0);
          metrics.push({ ch, width: w, geo });
          totalWidth += w + tracking;
        }
        totalWidth -= tracking;
        wordScale = Math.min(1.12, 7.6 / Math.max(1, totalWidth));
        let cursor = -totalWidth / 2;
        metrics.forEach((m, idx) => {
          const centerX = cursor + m.width / 2;
          cursor += m.width + tracking;
          if (!m.geo) return;
          const mainColor = PALETTE[idx % PALETTE.length].clone();
          const secondColor = PALETTE[(idx + 1) % PALETTE.length].clone();
          const edgeColor = mainColor.clone().lerp(new THREE.Color(0xffffff), 0.55);
          // 全息霓虹着色器：双色渐变 + 视角边缘辉光 + 横向扫描光带 + 能量脉动
          const mat = new THREE.ShaderMaterial({
            uniforms: {
              uTime: { value: 0 },
              uFlash: { value: 0 },
              uColorTop: { value: mainColor },
              uColorBottom: { value: secondColor },
              uColorEdge: { value: edgeColor },
            },
            vertexShader: `
              varying vec3 vNormal;
              varying vec3 vView;
              varying vec3 vLocal;
              varying vec3 vWorld;
              void main() {
                vLocal = position;
                vec4 wp = modelMatrix * vec4(position, 1.0);
                vWorld = wp.xyz;
                vNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
                vec4 mv = viewMatrix * wp;
                vView = normalize(-mv.xyz);
                gl_Position = projectionMatrix * mv;
              }
            `,
            fragmentShader: `
              uniform float uTime;
              uniform float uFlash;
              uniform vec3 uColorTop;
              uniform vec3 uColorBottom;
              uniform vec3 uColorEdge;
              varying vec3 vNormal;
              varying vec3 vView;
              varying vec3 vLocal;
              varying vec3 vWorld;
              void main() {
                vec3 N = normalize(vNormal);
                vec3 V = normalize(vView);
                float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.3);
                float grad = clamp(vLocal.y / 0.85, 0.0, 1.0);
                // 缓慢流动的相邻色渐变，像阳极氧化金属表面的虹彩
                float flow = 0.5 + 0.5 * sin(vWorld.x * 0.85 + grad * 1.9 - uTime * 0.5);
                vec3 base = mix(uColorBottom, uColorTop, smoothstep(0.12, 0.88, grad * 0.55 + flow * 0.45));
                // 主光方向漫反射 + 高光
                vec3 L = normalize(vec3(0.42, 0.78, 0.62));
                float diff = 0.58 + 0.46 * max(dot(N, L), 0.0);
                vec3 H = normalize(L + V);
                float spec = pow(max(dot(N, H), 0.0), 30.0);
                // 极轻微的斜向光带扫过，避免生硬条纹
                float bandPos = fract((vWorld.x * 0.22 + grad * 0.42) - uTime * 0.09);
                float sheen = smoothstep(0.0, 0.06, bandPos) * smoothstep(0.14, 0.06, bandPos) * 0.16;
                vec3 col = base * diff
                         + base * fres * 1.05
                         + uColorEdge * spec * 0.8
                         + vec3(1.0) * (sheen + uFlash * 0.24);
                gl_FragColor = vec4(col, 1.0);
              }
            `,
          });
          const mesh = new THREE.Mesh(m.geo, mat);
          mesh.position.set(centerX, 0, 0.4);
          wordGroup.add(mesh);

          const edgeGeo = new THREE.EdgesGeometry(m.geo, 28);
          const edgeMat = new THREE.LineBasicMaterial({
            color: edgeColor,
            transparent: true,
            opacity: 0.35,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const edge = new THREE.LineSegments(edgeGeo, edgeMat);
          mesh.add(edge);

          const start = new THREE.Vector3(
            centerX + (Math.random() - 0.5) * 15 + (idx % 2 === 0 ? -2.4 : 2.4),
            (Math.random() - 0.5) * 8.4,
            -4.2 - Math.random() * 7.2
          );
          const startRot = new THREE.Euler(
            (Math.random() - 0.5) * Math.PI * 3.2,
            (Math.random() - 0.5) * Math.PI * 4.0,
            (Math.random() - 0.5) * Math.PI * 2.4
          );
          mesh.position.copy(start);
          mesh.rotation.copy(startRot);
          mesh.scale.setScalar(0.16);
          letters.push({
            mesh,
            geo: m.geo,
            mat,
            edge,
            edgeGeo,
            edgeMat,
            target: new THREE.Vector3(centerX, 0, 0.4),
            start,
            startRot,
            delay: 0.2 + idx * 0.15,
            landed: false,
            color: mainColor.clone(),
            swirl: (Math.random() - 0.5) * 2.2,
          });
        });
        lettersReady = true;
        fontT0 = clock.getElapsedTime();
      }
    );

    // ---------- resize ----------
    const resize = () => {
      const w = host.clientWidth || window.innerWidth;
      const h = host.clientHeight || window.innerHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener('resize', resize);

    // ---------- animate ----------
    let raf = 0;
    const prevT = { v: 0 };
    const flashEnergy = { v: 0 };
    let arcTimer = 0;
    let idleSparkTimer = 0;
    let idleSurgeTimer = 0.9;
    let assembledNotified = false;
    const tmpWorld = new THREE.Vector3();
    const tmpWorld2 = new THREE.Vector3();

    const easeOutBack = (x: number) => {
      const c1 = 1.45;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    };
    const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);

    const animate = () => {
      const t = clock.getElapsedTime();
      const dt = Math.min(0.05, Math.max(0.001, t - prevT.v));
      prevT.v = t;
      const at = lettersReady ? Math.max(0, t - fontT0) : 0;
      const intro = Math.min(1, at / 1.55);
      const ease = easeOutCubic(intro);

      camera.position.z = 11.1 - 2.55 * ease;
      camera.position.x = Math.sin(t * 0.75) * 0.28 * ease;
      camera.position.y = 0.42 + Math.sin(t * 0.85) * 0.08;
      camera.lookAt(0, 0.1, 0);

      const assembled = at > 2.8;
      wordGroup.rotation.y = (assembled ? Math.sin((at - 2.8) * 1.15) * 0.12 : 0) + Math.sin(t * 1.0) * 0.035 * ease;
      wordGroup.rotation.x = Math.sin(t * 0.9) * 0.025 * ease;
      wordGroup.position.y = 0.08 + Math.sin(t * 1.75) * 0.055 * ease;
      const fit = Math.min(1, camera.aspect / 1.6);
      wordGroup.scale.setScalar(wordScale * fit);
      wordGroup.updateMatrixWorld(true);

      // 镜头在碰撞时轻微震动，强化电光冲击的临场感
      const shake = flashEnergy.v * 0.055;
      if (shake > 0.001) {
        camera.position.x += (Math.random() - 0.5) * shake;
        camera.position.y += (Math.random() - 0.5) * shake;
      }

      // 每个字母：螺旋飞入 + 彩色粒子拖尾 + 到位碰撞电弧/闪光，逐个并入单词
      for (let idx = 0; idx < letters.length; idx++) {
        const L = letters[idx];
        const raw = Math.max(0, Math.min(1, (at - L.delay) / 1.02));
        const p = raw <= 0 ? 0 : raw >= 1 ? 1 : Math.max(0, easeOutBack(raw));
        // 弧线轨迹：飞行途中绕出弧度，最后俯冲吸附到拼合位置
        const arcOff = raw > 0 && raw < 1 ? Math.sin(Math.PI * raw) : 0;
        L.mesh.position.set(
          L.start.x + (L.target.x - L.start.x) * p,
          L.start.y + (L.target.y - L.start.y) * p + arcOff * L.swirl,
          L.start.z + (L.target.z - L.start.z) * p + arcOff * 1.1
        );
        L.mesh.rotation.set(
          L.startRot.x * (1 - p),
          L.startRot.y * (1 - p) + arcOff * 1.6,
          L.startRot.z * (1 - p)
        );
        const s = 0.14 + 0.88 * Math.min(1.12, p);
        L.mesh.scale.setScalar(s);
        const sm = L.mat as THREE.ShaderMaterial;
        sm.uniforms.uTime.value = t;
        sm.uniforms.uFlash.value = raw < 1 ? 0.35 + 0.55 * raw : 0.18 + 0.16 * Math.sin(t * 4.2 + idx * 0.9);
        if (L.edgeMat) (L.edgeMat as THREE.LineBasicMaterial).opacity = 0.16 + 0.32 * raw + 0.12 * Math.sin(t * 5.0 + idx);

        L.mesh.getWorldPosition(tmpWorld);

        // 飞行过程中释放多彩电光粒子拖尾（带字母自身主色）
        if (raw > 0.015 && raw < 0.985) {
          const spawnN = 4;
          for (let k = 0; k < spawnN; k++) {
            const tc = k % 2 === 0 ? L.color.clone().lerp(new THREE.Color(0xffffff), 0.3) : pickColor();
            spawnSpark(
              tmpWorld.x + (Math.random() - 0.5) * 0.22,
              tmpWorld.y + (Math.random() - 0.5) * 0.24,
              tmpWorld.z + (Math.random() - 0.5) * 0.22,
              (Math.random() - 0.5) * 1.7,
              (Math.random() - 0.5) * 1.3 + 0.35,
              (Math.random() - 0.5) * 1.5 + 0.3,
              0.36 + Math.random() * 0.4,
              0.16 + Math.random() * 0.22,
              tc
            );
          }
        }

        // 首次抵达拼合位置：触发电弧 + 强闪光 + 多彩火花爆裂
        if (raw >= 1 && !L.landed) {
          L.landed = true;
          flashEnergy.v = Math.max(flashEnergy.v, 1.15);
          spawnFlash(tmpWorld.clone(), 2.1 + Math.random() * 0.8, 0.36, L.color);
          // 放射状电弧（双色）
          for (let a = 0; a < 6; a++) {
            const ang = Math.random() * Math.PI * 2;
            const reach = 0.75 + Math.random() * 0.95;
            tmpWorld2.set(
              tmpWorld.x + Math.cos(ang) * reach,
              tmpWorld.y + Math.sin(ang) * reach * 0.8,
              tmpWorld.z + (Math.random() - 0.5) * 0.7
            );
            spawnArc(tmpWorld, tmpWorld2.clone(), 0.15 + Math.random() * 0.1, 0.22, a % 2 === 0 ? L.color : pickColor());
          }
          // 与已就位的相邻字母之间拉出连接电弧（碰撞电光）
          for (const nb of [idx - 1, idx + 1]) {
            if (nb >= 0 && nb < letters.length && letters[nb]?.landed) {
              letters[nb].mesh.getWorldPosition(tmpWorld2);
              const mc = letters[nb].color.clone().lerp(L.color, 0.5);
              spawnArc(tmpWorld.clone(), tmpWorld2.clone(), 0.24, 0.16, mc);
              spawnArc(tmpWorld.clone(), tmpWorld2.clone(), 0.18, 0.24, pickColor());
              spawnFlash(tmpWorld.clone().lerp(tmpWorld2, 0.5), 1.35 + Math.random() * 0.5, 0.24, mc);
            }
          }
          // 多彩电火花爆裂
          for (let sIdx = 0; sIdx < 60; sIdx++) {
            const ang = Math.random() * Math.PI * 2;
            const sp = 1.3 + Math.random() * 4.2;
            const sc = sIdx % 3 === 0 ? L.color.clone().lerp(new THREE.Color(0xffffff), 0.3) : pickColor();
            spawnSpark(
              tmpWorld.x + (Math.random() - 0.5) * 0.18,
              tmpWorld.y + (Math.random() - 0.5) * 0.18,
              tmpWorld.z + 0.1,
              Math.cos(ang) * sp,
              Math.sin(ang) * sp * 0.9 + 0.55,
              (Math.random() - 0.5) * 2.8,
              0.4 + Math.random() * 0.55,
              0.2 + Math.random() * 0.3,
              sc
            );
          }
        }
      }

      // 全部字母就位并稳定后：触发一次大冲击波，再通知外层定格等待点击
      if (!assembledNotified && lettersReady && letters.length > 0 && at > 3.15 && letters.every((L) => L.landed)) {
        assembledNotified = true;
        triggerShock(pickColor());
        flashEnergy.v = Math.max(flashEnergy.v, 0.9);
        onAssembledRef.current?.();
      }

      // 拼合完成后，相邻字母之间持续随机闪现电弧
      if (lettersReady && at > 2.8) {
        arcTimer -= dt;
        if (arcTimer <= 0 && letters.length > 1) {
          arcTimer = 0.055 + Math.random() * 0.07;
          const i = Math.floor(Math.random() * (letters.length - 1));
          const a = letters[i];
          const b = letters[i + 1];
          if (a.landed && b.landed) {
            a.mesh.getWorldPosition(tmpWorld);
            b.mesh.getWorldPosition(tmpWorld2);
            if (tmpWorld.distanceTo(tmpWorld2) < 1.35) {
              spawnArc(tmpWorld, tmpWorld2.clone(), 0.11 + Math.random() * 0.08, 0.14, pickColor());
              spawnFlash(tmpWorld.clone().lerp(tmpWorld2, 0.5), 0.95 + Math.random() * 0.45, 0.18, pickColor());
            }
          }
        }
      }

      // 定格等待阶段：持续动态电流余韵（多彩上升火花 + 跨字母长电弧 + 冲击波）
      if (assembled && lettersReady && letters.length > 0) {
        idleSparkTimer -= dt;
        if (idleSparkTimer <= 0) {
          idleSparkTimer = 0.03 + Math.random() * 0.04;
          const src = letters[Math.floor(Math.random() * letters.length)];
          if (src?.landed) {
            src.mesh.getWorldPosition(tmpWorld);
            spawnSpark(
              tmpWorld.x + (Math.random() - 0.5) * 0.55,
              tmpWorld.y - 0.28 + (Math.random() - 0.5) * 0.3,
              tmpWorld.z + 0.14,
              (Math.random() - 0.5) * 0.55,
              0.6 + Math.random() * 0.95,
              (Math.random() - 0.5) * 0.45,
              0.95 + Math.random() * 0.9,
              0.13 + Math.random() * 0.16,
              Math.random() < 0.5 ? src.color.clone().lerp(new THREE.Color(0xffffff), 0.25) : pickColor()
            );
          }
        }
        idleSurgeTimer -= dt;
        if (idleSurgeTimer <= 0) {
          idleSurgeTimer = 0.85 + Math.random() * 0.9;
          const ia = Math.floor(Math.random() * letters.length);
          let ib = Math.floor(Math.random() * letters.length);
          if (ib === ia) ib = (ia + 1 + Math.floor(Math.random() * (letters.length - 1))) % letters.length;
          if (letters[ia]?.landed && letters[ib]?.landed) {
            letters[ia].mesh.getWorldPosition(tmpWorld);
            letters[ib].mesh.getWorldPosition(tmpWorld2);
            const mc = letters[ia].color.clone().lerp(letters[ib].color, 0.5);
            spawnArc(tmpWorld.clone(), tmpWorld2.clone(), 0.26, 0.2, mc);
            spawnArc(tmpWorld.clone(), tmpWorld2.clone(), 0.18, 0.28, pickColor());
            spawnFlash(tmpWorld.clone().lerp(tmpWorld2, 0.5), 1.05 + Math.random() * 0.55, 0.24, mc);
            flashEnergy.v = Math.max(flashEnergy.v, 0.6);
            if (Math.random() < 0.55) triggerShock(mc);
          }
        }
      }

      // 冲击波扩散
      if (shockT >= 0) {
        shockT += dt;
        const sk = shockT / 1.05;
        if (sk >= 1) {
          shockT = -1;
          shockMat.opacity = 0;
          shockRing2Mat.opacity = 0;
        } else {
          const wave = 1 + sk * 2.6;
          shockRing.scale.set(1.7 * wave, 0.72 * wave, 1);
          shockRing2.scale.set(1.5 * wave, 0.64 * wave, 1);
          shockMat.opacity = Math.pow(1 - sk, 1.6) * 0.95;
          shockRing2Mat.opacity = Math.pow(1 - sk, 2.2) * 0.7;
        }
      }

      // 更新电火花粒子
      for (let i = 0; i < SPARK_MAX; i++) {
        if (sparkLife[i] > 0) {
          sparkLife[i] -= dt;
          if (sparkLife[i] <= 0) {
            sparkAlphaArr[i] = 0;
            sparkSizeArr[i] = 0;
            continue;
          }
          sparkPosArr[i * 3] += sparkVel[i * 3] * dt;
          sparkPosArr[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
          sparkPosArr[i * 3 + 2] += sparkVel[i * 3 + 2] * dt;
          sparkVel[i * 3] *= 0.955;
          sparkVel[i * 3 + 1] = sparkVel[i * 3 + 1] * 0.955 - 2.0 * dt;
          sparkVel[i * 3 + 2] *= 0.955;
          const k = sparkLife[i] / Math.max(0.001, sparkMaxLife[i]);
          sparkAlphaArr[i] = Math.min(1, k * 1.7);
          sparkSizeArr[i] = sparkBaseSize[i] * (0.45 + k * 0.75);
        }
      }
      (sparkGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (sparkGeo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
      (sparkGeo.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      (sparkGeo.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;

      // 更新电弧
      for (let i = arcs.length - 1; i >= 0; i--) {
        const a = arcs[i];
        a.life -= dt;
        if (a.life <= 0) {
          scene.remove(a.line);
          a.geo.dispose();
          a.mat.dispose();
          arcs.splice(i, 1);
        } else {
          const k = a.life / a.maxLife;
          a.mat.opacity = k * (0.55 + Math.random() * 0.45);
        }
      }

      // 更新碰撞闪光
      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i];
        f.life -= dt;
        if (f.life <= 0) {
          scene.remove(f.sprite);
          f.mat.dispose();
          flashes.splice(i, 1);
        } else {
          const k = f.life / f.maxLife;
          f.mat.opacity = k * k;
          const sc = f.scale * (1.55 - k * 0.55);
          f.sprite.scale.setScalar(sc);
        }
      }

      // 光环、粒子、辉光与碰撞瞬时照明
      ringGroup.rotation.y = t * 0.34;
      ringGroup.rotation.z = Math.sin(t * 0.6) * 0.08;
      ring1.rotation.z = t * 0.38;
      ring2.rotation.x = 1.42 + Math.sin(t * 1.0) * 0.12;
      ring3.rotation.y = -t * 0.24;
      ring4.rotation.z = t * 0.3;
      const ringFade = 0.55 + 0.45 * ease;
      (ring1.material as THREE.MeshBasicMaterial).opacity = 0.72 * ringFade;
      (ring2.material as THREE.MeshBasicMaterial).opacity = 0.58 * ringFade;
      (ring3.material as THREE.MeshBasicMaterial).opacity = 0.44 * ringFade;
      (ring4.material as THREE.MeshBasicMaterial).opacity = 0.3 * ringFade;

      particles.rotation.y = t * 0.075;
      particles.rotation.x = Math.sin(t * 0.4) * 0.05;
      pMat.opacity = 0.6 + 0.32 * ease;

      glowMat.opacity = 0.34 + 0.34 * ease + Math.sin(t * 2.2) * 0.06;
      glowSprite.scale.set(10.4 + Math.sin(t * 1.7) * 0.45, 5.0 + Math.sin(t * 1.7) * 0.28, 1);
      glowSpriteL.position.set(-4.2 + Math.sin(t * 0.7) * 0.7, 1.1 + Math.cos(t * 0.55) * 0.35, -2.2);
      glowSpriteR.position.set(4.3 + Math.cos(t * 0.63) * 0.7, -1.0 + Math.sin(t * 0.5) * 0.35, -2.2);
      glowMatL.opacity = 0.26 + 0.14 * Math.sin(t * 1.4);
      glowMatR.opacity = 0.24 + 0.14 * Math.sin(t * 1.1 + 1.6);

      flashEnergy.v = Math.max(0, flashEnergy.v - dt * 3.4);
      keyLight.intensity = 2.8 + flashEnergy.v * 5.2;
      cyanLight.color.setHex(0x22d3ee).lerp(new THREE.Color(0x6366f1), (Math.sin(t * 1.2) + 1) / 2);
      cyanLight.intensity = 36 + Math.sin(t * 3.0) * 10 + flashEnergy.v * 30;

      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      for (const a of arcs) {
        scene.remove(a.line);
        a.geo.dispose();
        a.mat.dispose();
      }
      for (const f of flashes) {
        scene.remove(f.sprite);
        f.mat.dispose();
      }
      for (const L of letters) {
        L.geo.dispose();
        L.mat.dispose();
        L.edgeGeo?.dispose();
        L.edgeMat?.dispose();
      }
      sparkGeo.dispose();
      sparkMat.dispose();
      scene.traverse((obj) => {
        const anyObj = obj as THREE.Mesh & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
        if (anyObj.geometry && !letters.some((L) => L.geo === anyObj.geometry || L.edgeGeo === anyObj.geometry)) anyObj.geometry.dispose?.();
        const mats = Array.isArray(anyObj.material) ? anyObj.material : anyObj.material ? [anyObj.material] : [];
        for (const m of mats) {
          if (!letters.some((L) => L.mat === m || L.edgeMat === m)) m.dispose?.();
        }
      });
      glowTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={hostRef} className="auth-welcome-3d" />;
};