import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * 登录闸门背景：写实遥感地球 + 云层 + 大气层辉光 + 卫星轨道 + 星场。
 * 使用真实地球纹理（Blue Marble / 法线 / 高光 / 云图 / 夜光），
 * 外层叠加轻量经纬扫描网格与卫星，呼应“遥感智能体工作台”。
 */
export const AgentCoreScene: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 160);

    const coreGroup = new THREE.Group();
    scene.add(coreGroup);

    // ---------- 真实地球纹理 ----------
    const loader = new THREE.TextureLoader();
    const dayTex = loader.load('/textures/earth_day.jpg');
    dayTex.colorSpace = THREE.SRGBColorSpace;
    dayTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const specTex = loader.load('/textures/earth_specular.jpg');
    const normTex = loader.load('/textures/earth_normal.jpg');
    const cloudTex = loader.load('/textures/earth_clouds.png');
    cloudTex.colorSpace = THREE.SRGBColorSpace;
    const lightsTex = loader.load('/textures/earth_lights.png');
    lightsTex.colorSpace = THREE.SRGBColorSpace;

    // 地球轴倾角
    const tilt = new THREE.Group();
    tilt.rotation.z = -0.36;
    tilt.rotation.x = 0.12;
    coreGroup.add(tilt);

    const R = 2.1;
    const earthGeo = new THREE.SphereGeometry(R, 128, 128);
    const earthMat = new THREE.MeshPhongMaterial({
      map: dayTex,
      normalMap: normTex,
      normalScale: new THREE.Vector2(0.85, 0.85),
      specularMap: specTex,
      specular: new THREE.Color(0x4f7fae),
      shininess: 16,
      emissiveMap: lightsTex,
      emissive: new THREE.Color(0x86a8e8),
      emissiveIntensity: 0.32,
    });
    const earth = new THREE.Mesh(earthGeo, earthMat);
    earth.rotation.y = 3.3;
    tilt.add(earth);

    const cloudGeo = new THREE.SphereGeometry(R + 0.022, 96, 96);
    const cloudMat = new THREE.MeshPhongMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      specular: new THREE.Color(0x000000),
      shininess: 0,
    });
    const clouds = new THREE.Mesh(cloudGeo, cloudMat);
    clouds.rotation.y = 3.1;
    tilt.add(clouds);

    // 大气层边缘 Fresnel 辉光
    const atmoGeo = new THREE.SphereGeometry(R * 1.13, 96, 96);
    const atmoMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0x45a7ff) } },
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying vec3 vNormal;
        void main() {
          float intensity = pow(0.72 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 3.2);
          gl_FragColor = vec4(uColor, 1.0) * intensity * 1.25;
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    coreGroup.add(new THREE.Mesh(atmoGeo, atmoMat));

    // 内层大气边缘（让地球轮廓更通透）
    const atmoInnerGeo = new THREE.SphereGeometry(R * 1.025, 96, 96);
    const atmoInnerMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0x67c7ff) } },
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying vec3 vNormal;
        void main() {
          float rim = pow(1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0))), 4.0);
          gl_FragColor = vec4(uColor, 1.0) * rim * 0.55;
        }
      `,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    coreGroup.add(new THREE.Mesh(atmoInnerGeo, atmoInnerMat));

    // 轻量经纬扫描网格（外圈，保持智能体科技感）
    const scanGridGeo = new THREE.SphereGeometry(R * 1.08, 32, 16);
    const scanGridMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.075,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const scanGrid = new THREE.Mesh(scanGridGeo, scanGridMat);
    scanGrid.rotation.z = -0.36;
    coreGroup.add(scanGrid);

    // 高亮大气 halo sprite，让地球在深空中更立体
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 512;
    glowCanvas.height = 512;
    const gctx = glowCanvas.getContext('2d');
    if (gctx) {
      const grd = gctx.createRadialGradient(256, 256, 20, 256, 256, 256);
      grd.addColorStop(0, 'rgba(90,180,255,0.42)');
      grd.addColorStop(0.42, 'rgba(40,120,230,0.16)');
      grd.addColorStop(0.7, 'rgba(20,70,170,0.05)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      gctx.fillStyle = grd;
      gctx.fillRect(0, 0, 512, 512);
    }
    const glowTex = new THREE.CanvasTexture(glowCanvas);
    const glowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.setScalar(8.8);
    coreGroup.add(glow);

    // 太阳侧镜头光晕
    const sunFlareMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffe9c4, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false });
    const sunFlare = new THREE.Sprite(sunFlareMat);
    sunFlare.position.set(-2.6, 2.6, 1.4);
    sunFlare.scale.setScalar(4.6);
    coreGroup.add(sunFlare);

    // 遥感观测目标点（随地球自转，带呼吸脉冲）
    const frontLocal = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, -earth.rotation.y, 0)).normalize();
    const anchorRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), frontLocal).normalize();
    const anchorUp = new THREE.Vector3().crossVectors(frontLocal, anchorRight).normalize();
    const beaconSpecs: Array<{ dx: number; dy: number; color: number; phase: number }> = [
      { dx: -0.52, dy: 0.34, color: 0x67e8f9, phase: 0 },
      { dx: 0.3, dy: 0.46, color: 0xfbbf24, phase: 1.7 },
      { dx: 0.56, dy: -0.14, color: 0x818cf8, phase: 3.1 },
      { dx: -0.2, dy: -0.5, color: 0x34d399, phase: 4.4 },
    ];
    const beacons: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; phase: number }> = [];
    beaconSpecs.forEach((b) => {
      const dir = frontLocal.clone().addScaledVector(anchorRight, b.dx).addScaledVector(anchorUp, b.dy).normalize();
      const mat = new THREE.SpriteMaterial({ map: glowTex, color: b.color, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      sprite.position.copy(dir.multiplyScalar(R * 1.012));
      sprite.scale.setScalar(0.3);
      earth.add(sprite);
      beacons.push({ sprite, mat, phase: b.phase });
    });

    // 环绕地球的数据尘埃
    const moteCount = 200;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      const r = 2.45 + Math.random() * 1.9;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      motePos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
      motePos[i * 3 + 1] = Math.cos(ph) * r * 0.82;
      motePos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r * 0.8;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({ color: 0x7dd3fc, size: 0.05, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    const motes = new THREE.Points(moteGeo, moteMat);
    coreGroup.add(motes);

    // ---------- 卫星轨道 ----------
    const orbitGroup = new THREE.Group();
    orbitGroup.rotation.set(0.36, 0.1, 0.42);
    coreGroup.add(orbitGroup);

    const orbitGeo = new THREE.TorusGeometry(3.05, 0.0065, 8, 220);
    const orbitMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false });
    const orbitRing = new THREE.Mesh(orbitGeo, orbitMat);
    orbitRing.rotation.x = Math.PI / 2;
    orbitGroup.add(orbitRing);

    const orbitGeo2 = new THREE.TorusGeometry(3.55, 0.0045, 8, 220);
    const orbitMat2 = new THREE.MeshBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
    const orbitRing2 = new THREE.Mesh(orbitGeo2, orbitMat2);
    orbitRing2.rotation.x = Math.PI / 2.4;
    orbitGroup.add(orbitRing2);

    // 卫星独立轨道相位，保证打开时位于地球前方右下、清晰可见
    const satHolder = new THREE.Group();
    orbitGroup.add(satHolder);

    // ---------- 高精度遥感卫星（纹理化） ----------
    const makeSatTex = (w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx) draw(ctx, w, h);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      return tex;
    };
    // 太阳能电池板纹理：深蓝电池片 + 栅线 + 银色边框
    const solarTex = makeSatTex(512, 256, (ctx, w, h) => {
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#05183d');
      bg.addColorStop(0.5, '#0c3272');
      bg.addColorStop(1, '#071e4d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      const cols = 14;
      const rows = 6;
      const pad = 12;
      const cw = (w - pad * 2) / cols;
      const ch = (h - pad * 2) / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const sh = Math.floor(Math.random() * 30);
          ctx.fillStyle = `rgba(${12 + sh},${48 + sh},${118 + sh},0.88)`;
          ctx.fillRect(pad + c * cw + 2, pad + r * ch + 2, cw - 4, ch - 4);
          ctx.strokeStyle = 'rgba(160, 205, 255, 0.3)';
          ctx.lineWidth = 1;
          for (let k = 1; k < 3; k++) {
            ctx.beginPath();
            ctx.moveTo(pad + c * cw + (cw * k) / 3, pad + r * ch + 4);
            ctx.lineTo(pad + c * cw + (cw * k) / 3, pad + (r + 1) * ch - 4);
            ctx.stroke();
          }
        }
      }
      ctx.strokeStyle = 'rgba(215, 230, 248, 0.55)';
      ctx.lineWidth = 1.4;
      for (let c = 0; c <= cols; c++) {
        ctx.beginPath();
        ctx.moveTo(pad + c * cw, pad);
        ctx.lineTo(pad + c * cw, h - pad);
        ctx.stroke();
      }
      for (let r = 0; r <= rows; r++) {
        ctx.beginPath();
        ctx.moveTo(pad, pad + r * ch);
        ctx.lineTo(w - pad, pad + r * ch);
        ctx.stroke();
      }
      ctx.strokeStyle = '#b9c9dd';
      ctx.lineWidth = 9;
      ctx.strokeRect(4.5, 4.5, w - 9, h - 9);
    });
    // 金色多层隔热箔（MLI）纹理
    const foilTex = makeSatTex(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#5a4318';
      ctx.fillRect(0, 0, w, h);
      const palette = ['#d8a63a', '#f0c766', '#9a6f1f', '#b5842c', '#faeb9a', '#7b5a1e', '#e2b24c'];
      for (let i = 0; i < 320; i++) {
        const x = Math.random() * w;
        const y = Math.random() * h;
        const s = 8 + Math.random() * 26;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + s * (0.5 + Math.random()), y + s * (Math.random() - 0.4));
        ctx.lineTo(x + s * 0.2, y + s);
        ctx.closePath();
        ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
        ctx.globalAlpha = 0.16 + Math.random() * 0.32;
        ctx.fill();
        ctx.globalAlpha = 0.12;
        ctx.strokeStyle = '#2c1e08';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    });
    // 卫星热控白漆 / 拼接蒙皮纹理
    const bodyTex = makeSatTex(256, 256, (ctx, w, h) => {
      const grd = ctx.createLinearGradient(0, 0, w, h);
      grd.addColorStop(0, '#f4f7fb');
      grd.addColorStop(0.55, '#cfd9e5');
      grd.addColorStop(1, '#aebbc9');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(70, 92, 118, 0.45)';
      ctx.lineWidth = 2;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(0, (h * i) / 4);
        ctx.lineTo(w, (h * i) / 4);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.stroke();
      ctx.fillStyle = 'rgba(50, 68, 92, 0.55)';
      for (let i = 0; i < 40; i++) {
        ctx.beginPath();
        ctx.arc(10 + Math.random() * (w - 20), 10 + Math.random() * (h - 20), 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(30, 42, 58, 0.55)';
      for (let i = 0; i < 4; i++) ctx.fillRect(28 + i * 56, 168, 26, 10);
    });

    const sat = new THREE.Group();
    const satMats: THREE.Material[] = [];
    const satBodyMat = new THREE.MeshStandardMaterial({ map: bodyTex, color: 0xf5f8fc, metalness: 0.35, roughness: 0.48 });
    const satGoldMat = new THREE.MeshStandardMaterial({ map: foilTex, color: 0xfff0c8, metalness: 0.52, roughness: 0.36, emissive: 0x3b2704, emissiveIntensity: 0.2 });
    const satMetalMat = new THREE.MeshStandardMaterial({ color: 0xc7d2e0, metalness: 0.68, roughness: 0.3 });
    const satDarkMat = new THREE.MeshStandardMaterial({ color: 0x18212e, metalness: 0.55, roughness: 0.3 });
    const solarMat = new THREE.MeshStandardMaterial({ map: solarTex, metalness: 0.45, roughness: 0.26, emissive: 0x0a2a66, emissiveIntensity: 0.32, emissiveMap: solarTex });
    const lensMat = new THREE.MeshStandardMaterial({ color: 0x0d3b66, metalness: 0.2, roughness: 0.08, emissive: 0x1f8bff, emissiveIntensity: 0.8 });
    const dishMat = new THREE.MeshStandardMaterial({ color: 0xdde6f2, metalness: 0.55, roughness: 0.28, side: THREE.DoubleSide });
    satMats.push(satBodyMat, satGoldMat, satMetalMat, satDarkMat, solarMat, lensMat, dishMat);

    // 星体主舱
    const satBody = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.34), satBodyMat);
    sat.add(satBody);
    const foilBand = new THREE.Mesh(new THREE.BoxGeometry(0.252, 0.11, 0.352), satGoldMat);
    foilBand.position.y = -0.03;
    sat.add(foilBand);
    const foilTop = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.2), satGoldMat);
    foilTop.position.set(0, 0.138, 0.02);
    sat.add(foilTop);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.025, 0.37), satMetalMat);
    deck.position.y = 0.132;
    sat.add(deck);
    // 对地遥感载荷舱 + 光学镜头
    const sensor = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 0.1, 24), satDarkMat);
    sensor.rotation.z = Math.PI / 2;
    sensor.position.set(-0.17, 0.02, 0.02);
    sat.add(sensor);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.062, 24), lensMat);
    lens.rotation.y = -Math.PI / 2;
    lens.position.set(-0.225, 0.02, 0.02);
    sat.add(lens);
    // 星敏 / 数传天线
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.24, 10), satMetalMat);
    mast.position.set(0.075, 0.27, -0.08);
    sat.add(mast);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.38), dishMat);
    dish.rotation.x = Math.PI;
    dish.position.set(0.075, 0.36, -0.08);
    sat.add(dish);
    const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.15, 8), satMetalMat);
    feed.position.set(0.075, 0.45, -0.08);
    sat.add(feed);

    // 双翼太阳能帆板（每翼两段，带电池片纹理与金属边框）
    const makeWing = (dir: number) => {
      const wing = new THREE.Group();
      const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.3, 12), satMetalMat);
      hinge.rotation.x = Math.PI / 2;
      hinge.position.x = dir * 0.13;
      wing.add(hinge);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.035, 0.06), satMetalMat);
      strut.position.x = dir * 0.15;
      wing.add(strut);
      const segW = 0.21;
      for (let i = 0; i < 2; i++) {
        const cx = dir * (0.255 + i * 0.225);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(segW + 0.014, 0.013, 0.285), satMetalMat);
        frame.position.set(cx, -0.004, 0);
        wing.add(frame);
        const cell = new THREE.Mesh(new THREE.BoxGeometry(segW, 0.018, 0.272), solarMat);
        cell.position.set(cx, 0.01, 0);
        wing.add(cell);
      }
      return wing;
    };
    sat.add(makeWing(1), makeWing(-1));

    const satGlowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0x9fe8ff, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false });
    const satGlow = new THREE.Sprite(satGlowMat);
    satGlow.scale.setScalar(0.5);
    sat.add(satGlow);
    const satBeaconMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xff5a3c, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const satBeacon = new THREE.Sprite(satBeaconMat);
    satBeacon.position.set(0.075, 0.5, -0.08);
    satBeacon.scale.setScalar(0.16);
    sat.add(satBeacon);

    sat.position.set(3.05, 0, 0);
    sat.scale.setScalar(1.12);
    satHolder.add(sat);

    // 卫星扫描光束：从卫星指向地球表面的淡锥（挂在卫星轨道组内，始终对地）
    const beamGeo = new THREE.ConeGeometry(0.3, 0.92, 24, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x5fd4ff,
      transparent: true,
      opacity: 0.09,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(3.05 - 0.46, 0, 0);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0));
    satHolder.add(beam);

    // 轨道上的高速扫描光弧
    const pulseHolder = new THREE.Group();
    orbitGroup.add(pulseHolder);
    const pulseArcGeo = new THREE.TorusGeometry(3.05, 0.014, 6, 48, 0.5);
    const pulseArcMat = new THREE.MeshBasicMaterial({ color: 0x8ceeff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false });
    const pulseArc = new THREE.Mesh(pulseArcGeo, pulseArcMat);
    pulseArc.rotation.x = Math.PI / 2;
    pulseHolder.add(pulseArc);

    // ---------- 星空 ----------
    const starCanvas = document.createElement('canvas');
    starCanvas.width = 64;
    starCanvas.height = 64;
    const sctx = starCanvas.getContext('2d');
    if (sctx) {
      const sg = sctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      sg.addColorStop(0, 'rgba(255,255,255,1)');
      sg.addColorStop(0.35, 'rgba(210,235,255,0.75)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      sctx.fillStyle = sg;
      sctx.fillRect(0, 0, 64, 64);
    }
    const starTex = new THREE.CanvasTexture(starCanvas);

    const makeStars = (count: number, minR: number, maxR: number, size: number, opacity: number) => {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const r = minR + Math.random() * (maxR - minR);
        const th = Math.random() * Math.PI * 2;
        const ph = Math.acos(2 * Math.random() - 1);
        pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
        pos[i * 3 + 1] = Math.cos(ph) * r * 0.78;
        pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r * 0.8 - 8;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({
        map: starTex,
        color: 0xbfe3ff,
        size,
        transparent: true,
        opacity,
        alphaTest: 0.02,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      });
      return new THREE.Points(geo, mat);
    };
    const starsFar = makeStars(900, 16, 42, 0.085, 0.75);
    const starsNear = makeStars(160, 9, 18, 0.16, 0.95);
    scene.add(starsFar, starsNear);

    // 流星（偶发，带拖尾）
    interface Meteor {
      line: THREE.Line;
      mat: THREE.LineBasicMaterial;
      pos: THREE.Vector3;
      vel: THREE.Vector3;
      trail: number;
      life: number;
      maxLife: number;
      delay: number;
      active: boolean;
    }
    const meteors: Meteor[] = [];
    for (let i = 0; i < 4; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xcdeaff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      scene.add(line);
      meteors.push({
        line,
        mat,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        trail: 1,
        life: 0,
        maxLife: 1,
        delay: 0.8 + i * 1.7 + Math.random() * 2.2,
        active: false,
      });
    }
    const spawnMeteor = (m: Meteor) => {
      m.pos.set(2.2 + Math.random() * 6.5, 2.6 + Math.random() * 3.2, -3.5 - Math.random() * 5);
      const speed = 5.6 + Math.random() * 3.6;
      const ang = 2.38 + Math.random() * 0.3;
      m.vel.set(-Math.cos(ang) * speed, -Math.sin(ang) * speed, 0);
      m.trail = 0.7 + Math.random() * 0.7;
      m.life = 0;
      m.maxLife = 0.85 + Math.random() * 0.55;
      m.active = true;
      m.line.visible = true;
    };

    // ---------- 光照 ----------
    const ambient = new THREE.AmbientLight(0x4c6fa8, 0.72);
    scene.add(ambient);
    const sun = new THREE.DirectionalLight(0xfff6e8, 2.9);
    sun.position.set(-4.5, 3.2, 6.5);
    scene.add(sun);
    const rimLight = new THREE.DirectionalLight(0x3b82f6, 1.15);
    rimLight.position.set(4, -2, -5);
    scene.add(rimLight);

    // ---------- 自适应 ----------
    const resize = () => {
      const w = host.clientWidth || window.innerWidth;
      const h = host.clientHeight || window.innerHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      const wide = w >= 1000;
      const pxPerUnit = h / (2 * (wide ? 13.4 : 12.2) * Math.tan((40 * Math.PI) / 360));
      const scale = Math.max(0.7, Math.min(1.02, h / 980));
      // 将地球放在标题右侧、登录卡片左侧的视觉黄金位置
      const targetScreenX = wide ? w * 0.47 : w * 0.5;
      const worldX = wide ? (targetScreenX - w / 2) / pxPerUnit : 0;
      coreGroup.position.set(worldX, wide ? 0.15 : 1.0, 0);
      coreGroup.scale.setScalar(wide ? scale : scale * 0.74);
      camera.position.set(0, 0, wide ? 13.4 : 12.2);
      camera.lookAt(0, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    // ---------- 动画 ----------
    let raf = 0;
    let elapsed = 0;
    const clock = new THREE.Clock();
    const tmpTail = new THREE.Vector3();

    const animate = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      elapsed += dt;
      const t = elapsed;
      earth.rotation.y = 3.3 + t * 0.052;
      clouds.rotation.y = 3.1 + t * 0.068;
      clouds.rotation.z = Math.sin(t * 0.08) * 0.01;
      scanGrid.rotation.y = t * 0.03;
      scanGridMat.opacity = 0.06 + Math.sin(t * 1.2) * 0.018;
      glowMat.opacity = 0.5 + Math.sin(t * 0.9) * 0.06;
      sunFlareMat.opacity = 0.25 + Math.sin(t * 0.7) * 0.05;
      satHolder.rotation.y = -1.45 + t * 0.018;
      pulseHolder.rotation.y = t * 0.52;
      pulseArcMat.opacity = 0.55 + Math.sin(t * 4.2) * 0.26;
      const beaconBlink = Math.max(0, Math.sin(t * 5.2));
      satBeaconMat.opacity = 0.25 + beaconBlink * 0.75;
      satBeacon.scale.setScalar(0.1 + beaconBlink * 0.14);
      satGlowMat.opacity = 0.3 + Math.sin(t * 1.8) * 0.08;
      motes.rotation.y = -t * 0.05;
      motes.rotation.x = Math.sin(t * 0.16) * 0.08;
      moteMat.opacity = 0.46 + Math.sin(t * 1.6) * 0.12;
      starsFar.rotation.y = t * 0.006;
      starsNear.rotation.y = t * 0.012;

      // 观测目标点脉冲
      for (let i = 0; i < beacons.length; i++) {
        const b = beacons[i];
        const wave = Math.sin(t * 3.2 + b.phase);
        b.sprite.scale.setScalar(0.3 + wave * 0.08);
        b.mat.opacity = 0.66 + wave * 0.3;
      }

      // 卫星扫描光束呼吸闪烁（光束随卫星轨道组一起转动，始终朝向地心）
      beamMat.opacity = 0.07 + Math.sin(t * 3) * 0.025;

      // 流星拖尾
      for (let i = 0; i < meteors.length; i++) {
        const m = meteors[i];
        if (!m.active) {
          m.delay -= dt;
          m.line.visible = false;
          if (m.delay <= 0) spawnMeteor(m);
          continue;
        }
        m.life += dt;
        const k = m.life / m.maxLife;
        if (k >= 1) {
          m.active = false;
          m.mat.opacity = 0;
          m.line.visible = false;
          m.delay = 1.8 + Math.random() * 3.8;
          continue;
        }
        m.pos.addScaledVector(m.vel, dt);
        tmpTail.copy(m.pos).addScaledVector(m.vel, -m.trail / m.vel.length());
        const attr = m.line.geometry.getAttribute('position') as THREE.BufferAttribute;
        attr.setXYZ(0, m.pos.x, m.pos.y, m.pos.z);
        attr.setXYZ(1, tmpTail.x, tmpTail.y, tmpTail.z);
        attr.needsUpdate = true;
        m.mat.opacity = Math.sin(Math.min(1, k) * Math.PI) * 0.92;
      }

      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      [earthGeo, cloudGeo, atmoGeo, atmoInnerGeo, scanGridGeo, orbitGeo, orbitGeo2, beamGeo, pulseArcGeo, moteGeo].forEach((g) => g.dispose());
      [earthMat, cloudMat, atmoMat, atmoInnerMat, scanGridMat, orbitMat, orbitMat2, beamMat, satGlowMat, satBeaconMat, glowMat, sunFlareMat, pulseArcMat, moteMat].forEach((m) => (m as THREE.Material).dispose());
      satMats.forEach((m) => m.dispose());
      beacons.forEach((b) => b.mat.dispose());
      meteors.forEach((m) => {
        m.line.geometry.dispose();
        m.mat.dispose();
      });
      [dayTex, specTex, normTex, cloudTex, lightsTex, glowTex, starTex, solarTex, foilTex, bodyTex].forEach((t2) => t2.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={hostRef} className="authx-3d-scene" aria-hidden="true" />;
};