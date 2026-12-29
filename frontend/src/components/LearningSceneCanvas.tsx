import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { LearningObject, LearningScene } from '../learning/types';
import { evalCondition, evalNumber, evalVec3 } from '../learning/expr';

export type ViewportTransformMode = 'select' | 'translate' | 'rotate' | 'scale';
export type ViewportShadingMode = 'solid' | 'material' | 'wireframe';

export interface LearningSceneCanvasHandle {
  frameAll: () => void;
  frameSelected: () => void;
  setView: (view: 'perspective' | 'top' | 'front' | 'right' | 'iso') => void;
}

interface LearningSceneCanvasProps {
  scene: LearningScene;
  variables: Record<string, number>;
  focusIds?: string[];
  stepCamera?: { position?: number[]; target?: number[] } | null;
  selectedId?: string | null;
  transformMode?: ViewportTransformMode;
  shading?: ViewportShadingMode;
  showGrid?: boolean;
  showAxes?: boolean;
  editable?: boolean;
  onSelect?: (id: string | null) => void;
  onTransformEnd?: (
    id: string,
    patch: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }
  ) => void;
  onSceneStats?: (stats: { objects: number; visible: number }) => void;
}

interface ThreeRuntime {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  tc: TransformControls;
  tcHelper: THREE.Object3D;
  root: THREE.Group;
  gridGroup: THREE.Group;
  axisGroup: THREE.Group;
  lightsGroup: THREE.Group;
  selectionBox: THREE.BoxHelper | null;
  refreshSelection: () => void;
  resizeObserver?: ResizeObserver;
  raf: number;
  goalPos?: THREE.Vector3 | null;
  goalTarget?: THREE.Vector3 | null;
}

function colorOf(value: unknown, fallback: string): THREE.Color {
  if (typeof value === 'string' && value.trim()) {
    try {
      return new THREE.Color(value.trim());
    } catch {
      return new THREE.Color(fallback);
    }
  }
  return new THREE.Color(fallback);
}

function makeLabelSprite(obj: LearningObject, vars: Record<string, number>): THREE.Sprite | null {
  const text = String(obj.text || '').trim();
  if (!text) return null;
  const fontSize = Math.max(0.25, evalNumber(obj.fontSize, vars, 0.8));
  const color = typeof obj.color === 'string' ? obj.color : '#F8FAFC';
  const dpr = 2;
  const fontPx = 44 * dpr;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = `600 ${fontPx}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
  const lines = text.split('\n').slice(0, 3);
  const textWidth = Math.max(40 * dpr, ...lines.map((l) => ctx.measureText(l).width));
  const lineH = Math.ceil(fontPx * 1.28);
  const padX = 18 * dpr;
  const padY = 10 * dpr;
  canvas.width = Math.ceil(textWidth + padX * 2);
  canvas.height = lineH * lines.length + padY * 2;
  const c2 = canvas.getContext('2d')!;
  c2.font = `600 ${fontPx}px "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif`;
  c2.textBaseline = 'middle';
  const r = 14 * dpr;
  const w = canvas.width;
  const h = canvas.height;
  c2.beginPath();
  c2.moveTo(r, 0);
  c2.lineTo(w - r, 0);
  c2.quadraticCurveTo(w, 0, w, r);
  c2.lineTo(w, h - r);
  c2.quadraticCurveTo(w, h, w - r, h);
  c2.lineTo(r, h);
  c2.quadraticCurveTo(0, h, 0, h - r);
  c2.lineTo(0, r);
  c2.quadraticCurveTo(0, 0, r, 0);
  c2.closePath();
  c2.fillStyle = 'rgba(2, 6, 23, 0.58)';
  c2.fill();
  c2.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  c2.lineWidth = 2 * dpr;
  c2.stroke();
  c2.fillStyle = color;
  c2.textAlign = 'center';
  lines.forEach((line, i) => c2.fillText(line, w / 2, padY + lineH * i + lineH / 2));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set((w / h) * fontSize, fontSize, 1);
  sprite.renderOrder = 999;
  return sprite;
}

function buildObject(obj: LearningObject, vars: Record<string, number>, dimmed: boolean): THREE.Object3D | null {
  const type = String(obj.type || '').toLowerCase();
  const id = String(obj.id || type);
  const position = evalVec3(obj.position, vars, [0, 0, 0]);
  const rotation = evalVec3(obj.rotation, vars, [0, 0, 0]);
  const scale = evalVec3(obj.scale, vars, [1, 1, 1]);
  const baseOpacity = Math.max(0, Math.min(1, evalNumber(obj.opacity, vars, 1)));
  const opacity = dimmed ? Math.max(0.035, baseOpacity * 0.11) : baseOpacity;
  let node: THREE.Object3D | null = null;

  if (type === 'label') {
    node = makeLabelSprite(obj, vars);
    if (node) {
      const mat = (node as THREE.Sprite).material as THREE.SpriteMaterial;
      mat.opacity = dimmed ? 0.12 : Math.max(0.35, baseOpacity);
    }
  } else if (type === 'arrow') {
    const from = evalVec3(obj.from, vars, [0, 0, 0]);
    const to = evalVec3(obj.to, vars, [0, 1, 0]);
    const o = new THREE.Vector3(...from);
    const t = new THREE.Vector3(...to);
    const dir = t.clone().sub(o);
    const len = dir.length();
    if (len < 1e-5) return null;
    dir.normalize();
    const color = colorOf(obj.color, '#38BDF8');
    const headLength = Math.min(len * 0.6, Math.max(0.05, evalNumber(obj.headLength, vars, Math.min(1.2, len * 0.16))));
    const headWidth = Math.max(0.02, evalNumber(obj.headWidth, vars, headLength * 0.55));
    const helper = new THREE.ArrowHelper(dir, o, len, color, headLength, headWidth);
    const lineMat = helper.line.material as THREE.LineBasicMaterial;
    lineMat.transparent = opacity < 1;
    lineMat.opacity = opacity;
    const coneMat = helper.cone.material as THREE.MeshBasicMaterial;
    coneMat.transparent = opacity < 1;
    coneMat.opacity = opacity;
    node = helper;
  } else if (type === 'line') {
    const pts = Array.isArray(obj.points) ? obj.points.map((p) => new THREE.Vector3(...evalVec3(p, vars, [0, 0, 0]))) : [];
    if (pts.length < 2) return null;
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: colorOf(obj.color, '#F8FAFC'), transparent: true, opacity });
    node = new THREE.Line(geom, mat);
  } else if (type === 'pointcloud') {
    const rawPts = Array.isArray(obj.points) ? obj.points : [];
    if (!rawPts.length) return null;
    const arr = new Float32Array(rawPts.length * 3);
    rawPts.forEach((p, i) => {
      const v = evalVec3(p, vars, [0, 0, 0]);
      arr[i * 3] = v[0];
      arr[i * 3 + 1] = v[1];
      arr[i * 3 + 2] = v[2];
    });
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.PointsMaterial({
      color: colorOf(obj.color, '#93C5FD'),
      size: Math.max(0.02, evalNumber(obj.size, vars, 0.14)),
      transparent: true,
      opacity,
      sizeAttenuation: true,
      depthWrite: false,
    });
    node = new THREE.Points(geom, mat);
  } else {
    let geom: THREE.BufferGeometry | null = null;
    if (type === 'box') {
      geom = new THREE.BoxGeometry(
        Math.max(0.01, evalNumber(obj.width, vars, 1)),
        Math.max(0.01, evalNumber(obj.height, vars, 1)),
        Math.max(0.01, evalNumber(obj.depth, vars, 1))
      );
    } else if (type === 'sphere') {
      geom = new THREE.SphereGeometry(Math.max(0.01, evalNumber(obj.radius, vars, 1)), 36, 22);
    } else if (type === 'cylinder') {
      const rt = Math.max(0, evalNumber(obj.radiusTop, vars, evalNumber(obj.radius, vars, 1)));
      const rb = Math.max(0, evalNumber(obj.radiusBottom, vars, evalNumber(obj.radius, vars, 1)));
      geom = new THREE.CylinderGeometry(rt, rb, Math.max(0.01, evalNumber(obj.height, vars, 2)), Math.max(6, Math.round(evalNumber(obj.radialSegments, vars, 32))));
    } else if (type === 'cone') {
      geom = new THREE.ConeGeometry(Math.max(0.01, evalNumber(obj.radius, vars, 1)), Math.max(0.01, evalNumber(obj.height, vars, 2)), 28);
    } else if (type === 'torus') {
      geom = new THREE.TorusGeometry(Math.max(0.02, evalNumber(obj.radius, vars, 1)), Math.max(0.005, evalNumber(obj.tube, vars, 0.06)), 18, 72);
    } else if (type === 'plane') {
      geom = new THREE.PlaneGeometry(Math.max(0.01, evalNumber(obj.width, vars, 10)), Math.max(0.01, evalNumber(obj.height, vars, 10)));
    }
    if (!geom) return null;
    const wireframe = Boolean(obj.wireframe);
    const mat = new THREE.MeshStandardMaterial({
      color: colorOf(obj.color, '#94A3B8'),
      roughness: Math.max(0, Math.min(1, evalNumber(obj.roughness, vars, 0.68))),
      metalness: Math.max(0, Math.min(1, evalNumber(obj.metalness, vars, 0.08))),
      transparent: wireframe || opacity < 1,
      opacity,
      wireframe,
      side: THREE.DoubleSide,
      depthWrite: !wireframe && opacity > 0.6,
      emissive: colorOf(obj.emissive, '#000000'),
      emissiveIntensity: Math.max(0, evalNumber(obj.emissiveIntensity, vars, 1)),
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = !wireframe && type !== 'plane' && opacity > 0.5;
    mesh.receiveShadow = !wireframe;
    node = mesh;
  }

  if (!node) return null;
  node.name = id;
  node.userData.learningId = id;
  node.userData.learningType = type;
  node.position.set(position[0], position[1], position[2]);
  node.rotation.set(
    THREE.MathUtils.degToRad(rotation[0]),
    THREE.MathUtils.degToRad(rotation[1]),
    THREE.MathUtils.degToRad(rotation[2])
  );
  node.scale.set(scale[0], scale[1], scale[2]);
  return node;
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((child) => {
    const anyChild = child as unknown as { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    if (anyChild.geometry) anyChild.geometry.dispose();
    const mats = Array.isArray(anyChild.material) ? anyChild.material : anyChild.material ? [anyChild.material] : [];
    for (const m of mats) {
      const map = (m as THREE.MeshStandardMaterial).map;
      if (map) map.dispose();
      m.dispose();
    }
  });
}

function applyShading(root: THREE.Object3D, shading: ViewportShadingMode) {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.userData?.origWireframe === undefined) std.userData = { ...(std.userData || {}), origWireframe: Boolean(std.wireframe) };
      if (shading === 'wireframe') {
        std.wireframe = true;
      } else {
        std.wireframe = Boolean(std.userData?.origWireframe);
      }
      m.needsUpdate = true;
    }
  });
}

export const LearningSceneCanvas = forwardRef<LearningSceneCanvasHandle, LearningSceneCanvasProps>(
  (
    {
      scene,
      variables,
      focusIds,
      stepCamera,
      selectedId = null,
      transformMode = 'select',
      shading = 'material',
      showGrid = true,
      showAxes = true,
      editable = true,
      onSelect,
      onTransformEnd,
      onSceneStats,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const runtimeRef = useRef<ThreeRuntime | null>(null);
    const onStatsRef = useRef(onSceneStats);
    onStatsRef.current = onSceneStats;
    const onSelectRef = useRef(onSelect);
    onSelectRef.current = onSelect;
    const onTransformEndRef = useRef(onTransformEnd);
    onTransformEndRef.current = onTransformEnd;
    const selectedIdRef = useRef<string | null>(selectedId);
    selectedIdRef.current = selectedId;
    const transformModeRef = useRef<ViewportTransformMode>(transformMode);
    transformModeRef.current = transformMode;
    const editableRef = useRef<boolean>(editable);
    editableRef.current = editable;

    const fitBox = (box: THREE.Box3, view?: 'top' | 'front' | 'right' | 'iso' | 'perspective') => {
      const rt = runtimeRef.current;
      if (!rt) return;
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      if (box.isEmpty()) {
        center.set(0, 1.5, 0);
        size.set(8, 4, 8);
      } else {
        box.getCenter(center);
        box.getSize(size);
      }
      const radius = Math.max(1.2, size.length() * 0.55);
      const dist = radius / Math.tan(THREE.MathUtils.degToRad(rt.camera.fov * 0.5)) * 1.15;
      let dir: THREE.Vector3;
      if (view === 'top') dir = new THREE.Vector3(0.001, 1, 0.001);
      else if (view === 'front') dir = new THREE.Vector3(0, 0.12, 1);
      else if (view === 'right') dir = new THREE.Vector3(1, 0.12, 0);
      else if (view === 'iso' || view === 'perspective') dir = new THREE.Vector3(0.62, 0.5, 0.72);
      else {
        dir = rt.camera.position.clone().sub(rt.controls.target);
        if (dir.lengthSq() < 1e-6) dir.set(0.62, 0.5, 0.72);
      }
      dir.normalize();
      rt.camera.up.set(0, 1, 0);
      rt.controls.target.copy(center);
      rt.camera.position.copy(center).addScaledVector(dir, dist);
      rt.controls.update();
    };

    useImperativeHandle(ref, () => ({
      frameAll: () => {
        const rt = runtimeRef.current;
        if (!rt) return;
        const box = new THREE.Box3().setFromObject(rt.root);
        fitBox(box);
      },
      frameSelected: () => {
        const rt = runtimeRef.current;
        if (!rt) return;
        const id = selectedIdRef.current;
        const node = id ? rt.root.children.find((c) => c.userData.learningId === id) : null;
        if (node) fitBox(new THREE.Box3().setFromObject(node));
        else fitBox(new THREE.Box3().setFromObject(rt.root));
      },
      setView: (view) => {
        const rt = runtimeRef.current;
        if (!rt) return;
        const box = new THREE.Box3().setFromObject(rt.root);
        fitBox(box, view);
      },
    }));

    // Renderer / camera / orbit / transform gizmo runtime (created once per mount)
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const width = Math.max(120, host.clientWidth);
      const height = Math.max(120, host.clientHeight);

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.outline = 'none';
      renderer.domElement.tabIndex = 0;
      host.appendChild(renderer.domElement);

      const threeScene = new THREE.Scene();
      threeScene.background = colorOf(scene.background, '#0b1220');
      const threeCamera = new THREE.PerspectiveCamera(
        Math.max(20, Math.min(90, Number(scene.camera?.fov) || 45)),
        width / height,
        0.02,
        2000
      );
      const vars: Record<string, number> = {};
      for (const v of scene.variables || []) vars[v.key] = v.value;
      for (const k of Object.keys(variables)) vars[k] = variables[k];
      const camPos = evalVec3(scene.camera?.position, vars, [12, 9, 16]);
      const camTarget = evalVec3(scene.camera?.target, vars, [0, 2, 0]);
      threeCamera.position.set(camPos[0], camPos[1], camPos[2]);

      const controls = new OrbitControls(threeCamera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.target.set(camTarget[0], camTarget[1], camTarget[2]);
      controls.minDistance = 0.3;
      controls.maxDistance = 300;
      controls.update();

      // Blender-like base lighting
      threeScene.add(new THREE.AmbientLight(0xffffff, 0.52));
      threeScene.add(new THREE.HemisphereLight(0xcfe8ff, 0x1e293b, 0.52));

      // Floor grid + axis lines (Blender viewport style)
      const gridGroup = new THREE.Group();
      const grid = new THREE.GridHelper(40, 80, 0x4b5563, 0x2a303b);
      const gm = grid.material as THREE.LineBasicMaterial;
      gm.transparent = true;
      gm.opacity = 0.55;
      gm.depthWrite = false;
      grid.position.y = 0;
      gridGroup.add(grid);
      threeScene.add(gridGroup);

      const axisGroup = new THREE.Group();
      const makeAxis = (from: [number, number, number], to: [number, number, number], color: number, opacity = 0.65) => {
        const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...from), new THREE.Vector3(...to)]);
        const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
        return new THREE.Line(geo, mat);
      };
      axisGroup.add(makeAxis([-20, 0.002, 0], [20, 0.002, 0], 0xef4444, 0.62));
      axisGroup.add(makeAxis([0, 0.002, -20], [0, 0.002, 20], 0x3b82f6, 0.62));
      axisGroup.add(makeAxis([0, 0, 0], [0, 3.2, 0], 0x22c55e, 0.45));
      threeScene.add(axisGroup);

      const lightsGroup = new THREE.Group();
      threeScene.add(lightsGroup);

      const root = new THREE.Group();
      threeScene.add(root);

      const tc = new TransformControls(threeCamera, renderer.domElement);
      tc.setSize(0.86);
      const tcHelper = tc.getHelper();
      tcHelper.visible = false;
      threeScene.add(tcHelper);

      const runtime: ThreeRuntime = {
        renderer,
        scene: threeScene,
        camera: threeCamera,
        controls,
        tc,
        tcHelper,
        root,
        gridGroup,
        axisGroup,
        lightsGroup,
        selectionBox: null,
        refreshSelection: () => {},
        raf: 0,
        goalPos: null,
        goalTarget: null,
      };

      const findSelectedNode = (): THREE.Object3D | null => {
        const id = selectedIdRef.current;
        if (!id) return null;
        return root.children.find((c) => c.userData.learningId === id) || null;
      };

      runtime.refreshSelection = () => {
        // dispose previous selection outline
        if (runtime.selectionBox) {
          threeScene.remove(runtime.selectionBox);
          runtime.selectionBox.geometry.dispose();
          (runtime.selectionBox.material as THREE.Material).dispose();
          runtime.selectionBox = null;
        }
        const node = findSelectedNode();
        if (!node) {
          tc.detach();
          tcHelper.visible = false;
          return;
        }
        const box = new THREE.BoxHelper(node, 0xf59e0b);
        const mat = box.material as THREE.LineBasicMaterial;
        mat.depthTest = false;
        mat.transparent = true;
        mat.opacity = 0.95;
        box.renderOrder = 998;
        threeScene.add(box);
        runtime.selectionBox = box;

        const mode = transformModeRef.current;
        if (editableRef.current && mode !== 'select') {
          tc.attach(node);
          tc.setMode(mode === 'rotate' ? 'rotate' : mode === 'scale' ? 'scale' : 'translate');
          tc.setSpace('world');
          tcHelper.visible = true;
        } else {
          tc.detach();
          tcHelper.visible = false;
        }
      };

      const emitTransform = () => {
        const node = tc.object as THREE.Object3D | undefined;
        if (!node) return;
        const id = node.userData?.learningId;
        if (!id || !onTransformEndRef.current) return;
        onTransformEndRef.current(id, {
          position: [node.position.x, node.position.y, node.position.z],
          rotation: [
            THREE.MathUtils.radToDeg(node.rotation.x),
            THREE.MathUtils.radToDeg(node.rotation.y),
            THREE.MathUtils.radToDeg(node.rotation.z),
          ],
          scale: [node.scale.x, node.scale.y, node.scale.z],
        });
      };

      const onDraggingChanged = (e: { value?: boolean }) => {
        controls.enabled = !e.value;
        if (!e.value) emitTransform();
      };
      const onObjectChange = () => {
        runtime.selectionBox?.update();
      };
      tc.addEventListener('dragging-changed', onDraggingChanged as never);
      tc.addEventListener('objectChange', onObjectChange as never);

      // Click selection in viewport
      const raycaster = new THREE.Raycaster();
      raycaster.params.Points = { threshold: 0.28 };
      raycaster.params.Line = { threshold: 0.25 };
      const pointerDown = { x: 0, y: 0, button: 0 };
      const onPointerDown = (e: PointerEvent) => {
        pointerDown.x = e.clientX;
        pointerDown.y = e.clientY;
        pointerDown.button = e.button;
      };
      const onPointerUp = (e: PointerEvent) => {
        if (!editableRef.current) return;
        if (e.button !== 0) return;
        const moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
        if (moved > 4) return;
        if (tc.dragging || tc.axis) return;
        const rect = renderer.domElement.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
        raycaster.setFromCamera(ndc, threeCamera);
        const hits = raycaster.intersectObjects(root.children, true);
        let picked: string | null = null;
        for (const hit of hits) {
          let cur: THREE.Object3D | null = hit.object;
          while (cur && cur.parent !== root) cur = cur.parent;
          if (cur?.userData?.learningId) {
            picked = String(cur.userData.learningId);
            break;
          }
        }
        onSelectRef.current?.(picked);
      };
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);

      const resize = () => {
        const w = Math.max(120, host.clientWidth);
        const h = Math.max(120, host.clientHeight);
        renderer.setSize(w, h);
        threeCamera.aspect = w / h;
        threeCamera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      runtime.resizeObserver = ro;

      const animate = () => {
        runtime.raf = requestAnimationFrame(animate);
        if (runtime.goalPos) {
          threeCamera.position.lerp(runtime.goalPos, 0.09);
          if (threeCamera.position.distanceTo(runtime.goalPos) < 0.02) runtime.goalPos = null;
        }
        if (runtime.goalTarget) {
          controls.target.lerp(runtime.goalTarget, 0.09);
          if (controls.target.distanceTo(runtime.goalTarget) < 0.02) runtime.goalTarget = null;
        }
        controls.update();
        runtime.selectionBox?.update();
        renderer.render(threeScene, threeCamera);
      };
      animate();

      runtimeRef.current = runtime;
      runtime.refreshSelection();
      // Fit the first non-empty scene
      if ((scene.objects || []).length > 0) {
        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) fitBox(box);
      }

      return () => {
        cancelAnimationFrame(runtime.raf);
        ro.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        tc.removeEventListener('dragging-changed', onDraggingChanged as never);
        tc.removeEventListener('objectChange', onObjectChange as never);
        if (runtime.selectionBox) {
          threeScene.remove(runtime.selectionBox);
          runtime.selectionBox.geometry.dispose();
          (runtime.selectionBox.material as THREE.Material).dispose();
        }
        tc.detach();
        tc.dispose();
        controls.dispose();
        disposeTree(root);
        disposeTree(lightsGroup);
        disposeTree(gridGroup);
        disposeTree(axisGroup);
        renderer.dispose();
        if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
        if (runtimeRef.current === runtime) runtimeRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Background color
    useEffect(() => {
      const rt = runtimeRef.current;
      if (!rt) return;
      rt.scene.background = colorOf(scene.background, '#0b1220');
    }, [scene.background]);

    // Grid / axes toggles
    useEffect(() => {
      const rt = runtimeRef.current;
      if (!rt) return;
      rt.gridGroup.visible = showGrid;
      rt.axisGroup.visible = showAxes;
    }, [showGrid, showAxes]);

    // Rebuild declarative objects + curated lights whenever scene data / variables / shading change
    useEffect(() => {
      const rt = runtimeRef.current;
      if (!rt) return;
      disposeTree(rt.root);
      rt.root.clear();
      disposeTree(rt.lightsGroup);
      rt.lightsGroup.clear();

      const vars: Record<string, number> = {};
      for (const v of scene.variables || []) vars[v.key] = v.value;
      for (const k of Object.keys(variables)) vars[k] = variables[k];

      const lightDefs =
        scene.lights && scene.lights.length
          ? scene.lights
          : [
              { position: [10, 18, 12], intensity: 1.3, color: '#fff7e0' },
              { position: [-12, 8, -8], intensity: 0.48, color: '#93c5fd' },
            ];
      lightDefs.slice(0, 5).forEach((ld, idx) => {
        const light = new THREE.DirectionalLight(colorOf(ld.color, '#ffffff'), Number(ld.intensity) || 1);
        const lp = evalVec3(ld.position, vars, [10, 18, 12]);
        light.position.set(lp[0], lp[1], lp[2]);
        if (idx === 0) {
          light.castShadow = true;
          light.shadow.mapSize.set(1024, 1024);
          light.shadow.camera.near = 0.5;
          light.shadow.camera.far = 180;
          const cam = light.shadow.camera as THREE.OrthographicCamera;
          cam.left = -40;
          cam.right = 40;
          cam.top = 40;
          cam.bottom = -40;
        }
        rt.lightsGroup.add(light);
      });

      const focus = new Set(focusIds || []);
      let visible = 0;
      for (const obj of scene.objects || []) {
        if (obj.hidden) continue;
        if (!evalCondition(obj.visibleIf, vars)) continue;
        const id = String(obj.id || obj.type || '');
        const dimmed = focus.size > 0 && !focus.has(id);
        const node = buildObject(obj, vars, dimmed);
        if (node) {
          rt.root.add(node);
          visible += 1;
        }
      }
      applyShading(rt.root, shading);
      rt.refreshSelection();
      onStatsRef.current?.({ objects: (scene.objects || []).length, visible });
    }, [scene, variables, focusIds, shading]);

    // Selection / transform gizmo mode sync
    useEffect(() => {
      runtimeRef.current?.refreshSelection();
    }, [selectedId, transformMode, editable]);

    // Step camera animation
    useEffect(() => {
      const rt = runtimeRef.current;
      if (!rt || !stepCamera) return;
      const vars: Record<string, number> = {};
      for (const v of scene.variables || []) vars[v.key] = v.value;
      for (const k of Object.keys(variables)) vars[k] = variables[k];
      if (Array.isArray(stepCamera.position) && stepCamera.position.length === 3) {
        const p = evalVec3(stepCamera.position, vars, [12, 9, 16]);
        rt.goalPos = new THREE.Vector3(p[0], p[1], p[2]);
      }
      if (Array.isArray(stepCamera.target) && stepCamera.target.length === 3) {
        const t = evalVec3(stepCamera.target, vars, [0, 2, 0]);
        rt.goalTarget = new THREE.Vector3(t[0], t[1], t[2]);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stepCamera]);

    return <div ref={hostRef} className="blender-canvas-host" />;
  }
);

LearningSceneCanvas.displayName = 'LearningSceneCanvas';
export default LearningSceneCanvas;