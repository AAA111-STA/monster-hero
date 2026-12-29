#!/usr/bin/env node
/**
 * GIS Studio 3.0 — Production Blender MCP Server (stdio JSON-RPC 2.0)
 * Generates cinema-grade procedural Cycles/EEVEE 3D Remote Sensing Physics scenes
 * (Radiative Transfer, LCZ Urban Canyon Thermal UHI, SAR Side-Looking Geometry)
 * AND exports real GIS DEM / Population Density layers directly into Blender 3D scenes.
 */

import { existsSync } from 'node:fs';
import { writeFile,unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const BLENDER_HOST = process.env.BLENDER_MCP_HOST || '127.0.0.1';
const BLENDER_PORT = Number(process.env.BLENDER_MCP_PORT || 9876);

function findBlenderExe() {
  const candidates = [
    process.env.BLENDER_EXE,
    'C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.1\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.0\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 3.6\\blender.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function sendBlenderSocket(payload, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const sock = createConnection({ host: BLENDER_HOST, port: BLENDER_PORT });
    let data = '';
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`Blender Socket (${BLENDER_HOST}:${BLENDER_PORT}) timeout`));
    }, timeoutMs);
    sock.on('connect', () => sock.write(JSON.stringify(payload)));
    sock.on('data', (chunk) => {
      data += chunk.toString('utf8');
      try {
        const parsed = JSON.parse(data);
        clearTimeout(timer);
        sock.end();
        resolve(parsed);
      } catch {}
    });
    sock.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function runBlenderHeadless(blenderExe, pythonCode) {
  const scriptPath = join(tmpdir(), `gis_studio_blender_${Date.now()}.py`);
  await writeFile(scriptPath, pythonCode, 'utf8');
  return await new Promise((resolve, reject) => {
    const child = spawn(blenderExe, ['--background','--factory-startup','--python-exit-code','1','--python',scriptPath], { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString('utf8')));
    child.stderr.on('data', (d) => (err += d.toString('utf8')));
    const timer=setTimeout(()=>{child.kill();reject(new Error('Blender 渲染超时'))},170000);
    const clean=()=>{clearTimeout(timer);void unlink(scriptPath).catch(()=>{})};
    child.on('error',e=>{clean();reject(e)});
    child.on('close', (code) => {
      clean();
      if (code !== 0) reject(new Error((err||out).slice(-1400) || `Blender exited with ${code}`));
      else resolve({ ok: true, stdout: out.slice(-2500) });
    });
  });
}

// Fit the complete scene in the camera plane, including tall buildings and
// satellites. Use the same framing in preview and downloaded scripts.
const fitCamera = `
from mathutils import Vector
bpy.context.view_layer.update()
cam = scene.camera
rot = cam.rotation_euler.to_matrix()
inv = rot.transposed()
bounds = [inv @ (o.matrix_world @ Vector(corner)) for o in scene.objects
          if o.type == 'MESH' and not o.hide_render for corner in o.bound_box]
if not bounds:
    raise ValueError("No geometry to render")
lo = Vector([min(p[i] for p in bounds) for i in range(3)])
hi = Vector([max(p[i] for p in bounds) for i in range(3)])
aspect = scene.render.resolution_x / scene.render.resolution_y
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 1.10 * max(hi.x - lo.x, (hi.y - lo.y) * aspect, 0.1)
cam.location = rot @ Vector(((lo.x + hi.x)/2, (lo.y + hi.y)/2, hi.z + 10))
cam.data.clip_end = max(100, hi.z - lo.z + 20)
`;

export function buildRsMechanismScript(sceneType = 'radiative_transfer', outputPng = '', params = {}) {
  const out = (outputPng || join(tmpdir(), `gis_studio_${sceneType}_${Date.now()}.png`)).replace(/\\/g, '/');
  const sza = Number(params.sza ?? 35);
  const aod = Number(params.aod ?? 0.25);
  const hw = Number(params.hwRatio ?? 1.6);

  const header = `import bpy, math, bmesh
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.render.image_settings.file_format = 'PNG'
scene.render.resolution_x = 1600
scene.render.resolution_y = 900
scene.render.filepath = ${JSON.stringify(out)}

# Dark scientific studio world background
world = bpy.data.worlds.new("RS_Studio_World")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (0.015, 0.025, 0.055, 1.0)
    bg.inputs[1].default_value = 0.8

def make_mat(name, base_color, roughness=0.45, metallic=0.0, emission=None, emission_strength=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "blend_method"):
            mat.blend_method = 'BLEND'
    return mat

def add_ray_tube(name, p1, p2, radius, mat):
    v1, v2 = Vector(p1), Vector(p2)
    diff = v2 - v1
    mid = (v1 + v2) * 0.5
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=radius, depth=diff.length, location=mid)
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = diff.to_track_quat('Z', 'Y')
    obj.data.materials.append(mat)
    return obj
`;

  if (sceneType === 'lcz_canyon') {
    return `${header}
# === LCZ 城市街谷三维热辐射与天空开阔度 (SVF) 场景 (H/W = ${hw.toFixed(2)}) ===
mat_road = make_mat("Asphalt", (0.09, 0.10, 0.13), roughness=0.82)
mat_heat = make_mat("ThermalRoad", (0.95, 0.35, 0.08), roughness=0.5, emission=(1.0, 0.28, 0.05), emission_strength=1.4)
mat_bldg_cool = make_mat("ConcreteCool", (0.28, 0.35, 0.48), roughness=0.55)
mat_bldg_warm = make_mat("ConcreteWarm", (0.78, 0.34, 0.22), roughness=0.50, emission=(0.65, 0.18, 0.05), emission_strength=0.45)
mat_glass = make_mat("WindowGlow", (0.18, 0.65, 0.95), roughness=0.12, metallic=0.8, emission=(0.25, 0.72, 1.0), emission_strength=0.8)
mat_tree = make_mat("Canopy", (0.08, 0.52, 0.24), roughness=0.75)

# Ground urban block
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -0.25), scale=(18, 18, 0.5))
g = bpy.context.active_object; g.name = "Urban_Ground"; g.data.materials.append(mat_road)

# Heated canyon floor strip
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0.02), scale=(2.8, 14, 1))
bpy.context.active_object.data.materials.append(mat_heat)

# Procedural LCZ buildings flanking the canyon
b_heights = [2.2 * ${hw.toFixed(2)}, 2.8 * ${hw.toFixed(2)}, 2.4 * ${hw.toFixed(2)}, 1.9 * ${hw.toFixed(2)}]
for side in (-1, 1):
    for i, bh in enumerate(b_heights):
        y_pos = -4.8 + i * 3.2
        x_pos = side * 3.1
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x_pos, y_pos, bh * 0.5), scale=(2.6, 2.4, bh))
        b = bpy.context.active_object
        b.name = f"LCZ_Building_{'W' if side < 0 else 'E'}_{i}"
        b.data.materials.append(mat_bldg_warm if bh > 3.5 else mat_bldg_cool)
        # Glass facade strip
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x_pos - side * 1.32, y_pos, bh * 0.55), scale=(0.06, 1.85, bh * 0.75))
        bpy.context.active_object.data.materials.append(mat_glass)

# Street canopy trees (cooling islands)
for y_t in (-4.5, -1.5, 1.5, 4.5):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.48, location=(1.1, y_t, 0.95))
    bpy.context.active_object.data.materials.append(mat_tree)

# Multiple thermal reflection rays trapped inside canyon
mat_ir = make_mat("LongwaveIR", (1.0, 0.32, 0.12), emission=(1.0, 0.35, 0.10), emission_strength=3.2)
add_ray_tube("LW_Trap_1", (-1.75, 0, 1.4), (1.75, 0.4, 2.5), 0.045, mat_ir)
add_ray_tube("LW_Trap_2", (1.75, 0.4, 2.5), (-1.75, 0.9, 3.3), 0.045, mat_ir)
add_ray_tube("LW_Escape", (0, -0.5, 0.2), (0, -0.5, 7.5), 0.04, make_mat("SVF_Axis", (0.22, 0.74, 0.97), emission=(0.22, 0.74, 0.97), emission_strength=2.5))

# Sun & Camera
bpy.ops.object.light_add(type='SUN', location=(-8, -6, 12))
sun = bpy.context.active_object; sun.data.energy = 4.5; sun.rotation_euler = (math.radians(${sza}), 0, math.radians(32))
bpy.ops.object.camera_add(location=(11.5, -11.5, 8.2), rotation=(math.radians(58), 0, math.radians(45)))
scene.camera = bpy.context.active_object
${fitCamera}
bpy.ops.render.render(write_still=True)
print("RENDERED:", scene.render.filepath)
`;
  }

  if (sceneType === 'sar_geometry') {
    return `${header}
# === SAR 侧视合成孔径雷达成像几何 (叠掩 / 透视收缩 / 阴影) ===
mat_terrain = make_mat("MountainTerrain", (0.22, 0.38, 0.28), roughness=0.78)
mat_beam = make_mat("SAR_Beam", (0.06, 0.72, 0.50), emission=(0.06, 0.85, 0.55), emission_strength=2.2, alpha=0.28)
mat_sat = make_mat("SAR_Satellite", (0.85, 0.88, 0.92), metallic=0.85, roughness=0.22)
mat_panel = make_mat("SolarArray", (0.08, 0.22, 0.65), metallic=0.6, roughness=0.25)

# Displaced mountain ridge mesh
bpy.ops.mesh.primitive_grid_add(x_subdivisions=48, y_subdivisions=48, size=14, location=(0, 0, 0))
grid = bpy.context.active_object; grid.name = "SAR_Mountain_Ridge"
for v in grid.data.vertices:
    ridge = 3.2 * math.exp(-((v.co.x - 0.6) ** 2) / 3.2) * (0.7 + 0.3 * math.cos(v.co.y * 0.55))
    v.co.z = ridge
grid.data.update()
grid.data.materials.append(mat_terrain)

# SAR Orbital Platform + Solar Panels
bpy.ops.mesh.primitive_cube_add(size=1, location=(-5.8, -1.5, 6.8), scale=(0.9, 1.3, 0.6))
sat = bpy.context.active_object; sat.name = "Sentinel1_SAR"; sat.data.materials.append(mat_sat)
bpy.ops.mesh.primitive_cube_add(size=1, location=(-5.8, -4.1, 6.8), scale=(0.55, 3.6, 0.05))
bpy.context.active_object.data.materials.append(mat_panel)

# Slant-range radar rays (Near-range, Peak Layover, Far-range Shadow)
add_ray_tube("SAR_NearRange", (-5.5, -1.5, 6.5), (-1.4, -0.5, 0.6), 0.04, mat_beam)
add_ray_tube("SAR_Peak", (-5.5, -1.5, 6.5), (0.6, 0.0, 3.2), 0.05, make_mat("LayoverRay", (0.98, 0.58, 0.12), emission=(1.0, 0.55, 0.1), emission_strength=3.5))
add_ray_tube("SAR_ShadowEdge", (-5.5, -1.5, 6.5), (3.8, 0.3, 0.1), 0.04, make_mat("ShadowRay", (0.94, 0.27, 0.27), emission=(0.95, 0.25, 0.25), emission_strength=2.8))

bpy.ops.object.light_add(type='SUN', location=(-7, -6, 10)); bpy.context.active_object.data.energy = 3.5
bpy.ops.object.camera_add(location=(4.5, -13.5, 7.8), rotation=(math.radians(64), 0, math.radians(18)))
scene.camera = bpy.context.active_object
${fitCamera}
bpy.ops.render.render(write_still=True)
print("RENDERED:", scene.render.filepath)
`;
  }

  // Default: Radiative Transfer + Atmospheric Scattering + Orbital Sensor
  return `${header}
# === 遥感辐射传输 (Solar -> Atmosphere -> Canopy/Terrain -> Satellite) 科研机理 3D 场景 ===
mat_ground = make_mat("EarthSurface", (0.14, 0.42, 0.26), roughness=0.72)
mat_atmo = make_mat("AtmosphereDome", (0.22, 0.62, 0.98), roughness=0.2, emission=(0.15, 0.48, 0.95), emission_strength=0.45, alpha=${Math.min(0.42, 0.14 + aod * 0.25).toFixed(2)})
mat_sat_body = make_mat("SatBody", (0.86, 0.72, 0.24), metallic=0.88, roughness=0.25)
mat_solar = make_mat("SolarWings", (0.07, 0.20, 0.58), metallic=0.55, roughness=0.22)
mat_sun_ray = make_mat("SolarIncident", (1.0, 0.78, 0.18), emission=(1.0, 0.75, 0.15), emission_strength=4.0)
mat_ref_ray = make_mat("SurfaceReflected", (0.16, 0.88, 0.56), emission=(0.14, 0.90, 0.55), emission_strength=3.6)
mat_path_ray = make_mat("PathRadiance", (0.38, 0.74, 1.0), emission=(0.35, 0.72, 1.0), emission_strength=3.2)

# Displaced topographic surface
bpy.ops.mesh.primitive_grid_add(x_subdivisions=42, y_subdivisions=42, size=14, location=(0, 0, 0))
terrain = bpy.context.active_object; terrain.name = "RS_Terrain"
for v in terrain.data.vertices:
    v.co.z = 0.75 * math.sin(v.co.x * 0.55) * math.cos(v.co.y * 0.48) + 0.35 * math.exp(-((v.co.x + 2.2)**2 + (v.co.y - 1.5)**2) / 4.5)
terrain.data.update(); terrain.data.materials.append(mat_ground)

# Translucent Atmospheric Scattering Layer
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=6.8, depth=0.35, location=(0, 0, 3.6))
atmo = bpy.context.active_object; atmo.name = "Atmosphere_Layer"; atmo.data.materials.append(mat_atmo)

# Sun orb & Incident Solar Vector (SZA = ${sza} deg)
sza_rad = math.radians(${sza})
sun_pos = (-math.sin(sza_rad) * 7.8, -1.5, math.cos(sza_rad) * 7.8 + 1.0)
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.68, location=sun_pos)
bpy.context.active_object.data.materials.append(mat_sun_ray)

# Articulated Optical Satellite (Sentinel-2 / Landsat style)
sat_pos = (4.2, 0.8, 6.8)
bpy.ops.mesh.primitive_cube_add(size=1, location=sat_pos, scale=(0.95, 0.85, 0.75))
sat = bpy.context.active_object; sat.name = "Optical_Satellite"; sat.data.materials.append(mat_sat_body)
for wy in (-2.1, 2.1):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(sat_pos[0], sat_pos[1] + wy, sat_pos[2]), scale=(0.65, 2.8, 0.05))
    bpy.context.active_object.data.materials.append(mat_solar)

# Radiative Transfer Rays: Solar Downwelling -> Ground Target -> Upwelling TOA + Atmospheric Path Radiance
add_ray_tube("Ray_Solar_Incident", sun_pos, (0.0, 0.0, 0.3), 0.06, mat_sun_ray)
add_ray_tube("Ray_Surface_Reflected", (0.0, 0.0, 0.3), sat_pos, 0.055, mat_ref_ray)
add_ray_tube("Ray_Path_Scattering", (sun_pos[0] * 0.45, -0.6, 3.6), sat_pos, 0.04, mat_path_ray)

bpy.ops.object.light_add(type='SUN', location=sun_pos); bpy.context.active_object.data.energy = 4.2
bpy.ops.object.camera_add(location=(11.5, -12.0, 7.6), rotation=(math.radians(60), 0, math.radians(43)))
scene.camera = bpy.context.active_object
${fitCamera}
bpy.ops.render.render(write_still=True)
print("RENDERED:", scene.render.filepath)
`;
}

export function buildGisToBlenderScript(layerPath, layerName, outputPng = '') {
  const out = (outputPng || join(tmpdir(), `gis_3d_blender_${Date.now()}.png`)).replace(/\\/g, '/');
  const safePath = String(layerPath || '').replace(/\\/g, '/');
  return `import bpy, math, json
# ==============================================================================
# GIS Studio -> Blender 3D 真实空间数据地形/人口柱体渲染脚本
# 数据源为导出的 GeoJSON
# ==============================================================================
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.render.image_settings.file_format = 'PNG'
scene.render.resolution_x = 1600
scene.render.resolution_y = 900
scene.render.filepath = ${JSON.stringify(out)}

mat_col = bpy.data.materials.new("PopulationSpike")
mat_col.use_nodes = True
bsdf = mat_col.node_tree.nodes.get("Principled BSDF")
bsdf.inputs["Base Color"].default_value = (0.96, 0.42, 0.14, 1.0)
bsdf.inputs["Roughness"].default_value = 0.35

# Read exported GeoJSON feature centroids & height values
with open(${JSON.stringify(safePath)}, "r", encoding="utf-8") as f:
    gj = json.load(f)

feats = gj.get("features", [])
xs, ys, vals = [], [], []
for ft in feats:
    props = ft.get("properties") or {}
    val = next((float(v) for k, v in props.items() if isinstance(v, (int, float)) and k not in ("_fid", "lon", "lat", "grid_id")), 1.0)
    coords = (ft.get("geometry") or {}).get("coordinates", [])
    if (ft.get("geometry") or {}).get("type") == "Polygon" and coords and coords[0]:
        ring = coords[0]
        cx = sum(p[0] for p in ring) / len(ring)
        cy = sum(p[1] for p in ring) / len(ring)
        xs.append(cx); ys.append(cy); vals.append(val)

if not xs:
    raise ValueError("请选择包含有效面要素的 GeoJSON 图层")
if xs:
    mx, my = sum(xs)/len(xs), sum(ys)/len(ys)
    span = max(max(xs)-min(xs), max(ys)-min(ys), 1e-4)
    vmax = max(vals) or 1.0
    for cx, cy, v in zip(xs[:400], ys[:400], vals[:400]):
        nx = (cx - mx) / span * 10.0
        ny = (cy - my) / span * 10.0
        h = max(0.08, (v / vmax) * 4.5)
        bpy.ops.mesh.primitive_cube_add(size=1, location=(nx, ny, h * 0.5), scale=(0.32, 0.32, h))
        bpy.context.active_object.data.materials.append(mat_col)

bpy.ops.mesh.primitive_plane_add(size=14, location=(0, 0, 0))
bpy.ops.object.light_add(type='SUN', location=(-6, -8, 12)); bpy.context.active_object.data.energy = 4.2
bpy.ops.object.camera_add(location=(9.5, -10.5, 7.5), rotation=(math.radians(58), 0, math.radians(42)))
scene.camera = bpy.context.active_object
${fitCamera}
bpy.ops.render.render(write_still=True)
print("RENDERED:", scene.render.filepath)
`;
}

const TOOLS = [
  {
    name: 'blender_status',
    description: 'Check local Blender installation and GIS Studio real-time Socket Addon (port 9876) connectivity.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'blender_execute_python',
    description: 'Execute custom bpy Python code inside Blender (via real-time socket if Blender UI is open, or headless background render).',
    inputSchema: {
      type: 'object',
      properties: { code: { type: 'string', description: 'Blender bpy Python script to run.' } },
      required: ['code'],
    },
  },
  {
    name: 'blender_create_rs_scene',
    description: 'Return a PNG and an interactive GLB model. Generate and render a publication-grade 3D Remote Sensing Physics scene in Blender (Radiative Transfer, LCZ Urban Canyon, or SAR Geometry).',
    inputSchema: {
      type: 'object',
      properties: {
        sceneType: { type: 'string', enum: ['radiative_transfer', 'lcz_canyon', 'sar_geometry'] },
        outputPng: { type: 'string' },
        sza: { type: 'number' },
        aod: { type: 'number' },
        hwRatio: { type: 'number' },
      },
      required: ['sceneType'],
    },
  },
  {
    name: 'blender_export_gis_3d',
    description: 'Convert a GIS Studio exported GeoJSON layer (e.g. 3D Population Spikes) into a Blender 3D rendered scene.',
    inputSchema: {
      type: 'object',
      properties: {
        layerPath: { type: 'string' },
        layerName: { type: 'string' },
        outputPng: { type: 'string' },
      },
      required: ['layerPath'],
    },
  },
];

async function handleTool(name, args = {}) {
  const exe = findBlenderExe();
  let socketConnected = false;
  try {
    await sendBlenderSocket({ type: 'get_scene_info', params: {} }, 1500);
    socketConnected = true;
  } catch {}

  if (name === 'blender_status') {
    return {
      installed: Boolean(exe),
      blenderPath: exe,
      socketConnected,
      socketEndpoint: `${BLENDER_HOST}:${BLENDER_PORT}`,
      addonPath: join(process.cwd(), 'mcp-servers', 'blender_addon_gis_studio.py'),
    };
  }
  if (name === 'blender_execute_python') {
    const code = String(args.code || '');
    if (socketConnected) return await sendBlenderSocket({ type: 'execute_code', params: { code } }, 60000);
    if (!exe) throw new Error('未检测到 Blender 或实时 Socket 插件。');
    return await runBlenderHeadless(exe, code);
  }
  if (name === 'blender_create_rs_scene'||name==='blender_export_gis_3d') {
    // Built-in generators reset the scene. Never run them in the user's live Blender session.
    if(!exe)throw new Error('未检测到本机 Blender 可执行程序。');
    const outputPath=args.outputPng||join(tmpdir(),'studio-render-'+Date.now()+'.png');
    if(!/\.png$/i.test(outputPath)||existsSync(outputPath))throw new Error('请指定尚不存在的 PNG 输出文件');
    const code=name==='blender_create_rs_scene'
      ? buildRsMechanismScript(args.sceneType,outputPath,args)
      : buildGisToBlenderScript(args.layerPath,args.layerName||'GIS_3D',outputPath);
    const modelPath=outputPath.slice(0,-4)+'.glb';
    if(existsSync(modelPath))throw new Error('同名 GLB 已存在，请更换输出名称');
    const modelCode = [
      'try:',
      '    bpy.ops.export_scene.gltf(filepath=' + JSON.stringify(modelPath) + ', export_format="GLB", export_apply=True, export_cameras=False, export_lights=False)',
      'except Exception as exc:',
      '    print("GLB export failed:", str(exc))',
    ].join('\n');
    const result=await runBlenderHeadless(exe,code+'\n'+modelCode);
    if(!existsSync(outputPath))throw new Error('Blender 未生成预期的 PNG');
    return {...result,outputPath,...(existsSync(modelPath)?{modelPath}:{warning:'三维模型导出失败，可使用渲染图。'})};
  }
  throw new Error(`Unknown Blender tool: ${name}`);
}

const isMain = process.argv[1] && process.argv[1].endsWith('blender-mcp.mjs');
if (isMain) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  function reply(msg) {
    process.stdout.write(`${JSON.stringify(msg)}\n`);
  }
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }
    const { id, method, params } = req;
    try {
      if (method === 'initialize') {
        reply({
          jsonrpc: '2.0',
          id,
          result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'blender-mcp', version: '3.0.0' } },
        });
      } else if (method === 'tools/list') {
        reply({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      } else if (method === 'tools/call') {
        const out = await handleTool(params?.name, params?.arguments || {});
        reply({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } });
      } else if (id !== undefined) {
        reply({ jsonrpc: '2.0', id, result: {} });
      }
    } catch (err) {
      if (id !== undefined) reply({ jsonrpc: '2.0', id, error: { code: -32000, message: err?.message || String(err) } });
    }
  });
}
