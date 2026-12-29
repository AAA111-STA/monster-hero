import type { LearningCard, LearningScene } from './types';

/** Deterministic pseudo-random helper so example scenes look identical on every run. */
function cloud(count: number, xMin: number, xMax: number, yMin: number, yMax: number, zMin: number, zMax: number): number[][] {
  let seed = 20261225;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, () => [
    +(xMin + rnd() * (xMax - xMin)).toFixed(2),
    +(yMin + rnd() * (yMax - yMin)).toFixed(2),
    +(zMin + rnd() * (zMax - zMin)).toFixed(2),
  ]);
}

const RADIATIVE_SCENE: LearningScene = {
  schemaVersion: 1,
  title: '太阳辐射穿过大气：从大气顶到卫星传感器',
  subtitle: '用三维光线与可调 AOD 看懂辐射传输方程里的每一项',
  subject: 'remote-sensing',
  summary: '太阳短波辐射进入大气后会被气溶胶散射、被地表反射，最终只有一部分到达卫星传感器。拖动参数观察太阳天顶角、气溶胶光学厚度与地表反照率如何改变到达传感器的信号。',
  tags: ['辐射传输', '大气散射', 'AOD', '遥感物理'],
  background: '#07111f',
  camera: { position: [18, 11, 21], target: [0, 4.5, 0], fov: 45 },
  lights: [
    { position: [10, 18, 12], intensity: 1.25, color: '#fff7e0' },
    { position: [-12, 8, -8], intensity: 0.45, color: '#7dd3fc' },
  ],
  variables: [
    { key: 'sza', label: '太阳天顶角 θs', unit: '°', min: 0, max: 80, step: 1, value: 35 },
    { key: 'aod', label: '气溶胶光学厚度 AOD', unit: '', min: 0.05, max: 1.0, step: 0.01, value: 0.22 },
    { key: 'alb', label: '地表反照率 ρ', unit: '', min: 0.05, max: 0.6, step: 0.01, value: 0.22 },
  ],
  objects: [
    { id: 'ground', type: 'plane', position: [0, 0, 0], rotation: [-90, 0, 0], width: 34, height: 22, color: '#1f3a33', roughness: 0.95 },
    { id: 'ground-grid', type: 'plane', position: [0, 0.02, 0], rotation: [-90, 0, 0], width: 34, height: 22, color: '#34d399', wireframe: true, opacity: 0.16 },
    { id: 'toa', type: 'plane', position: [0, 10, 0], rotation: [-90, 0, 0], width: 32, height: 20, color: '#38bdf8', wireframe: true, opacity: 0.35 },
    { id: 'atmosphere', type: 'box', position: [0, 5, 0], width: 32, height: 10, depth: 20, color: '#38bdf8', opacity: 0.1, roughness: 0.4 },
    { id: 'particles', type: 'pointcloud', points: cloud(90, -14, 14, 1.2, 9.2, -8, 8), size: 0.12, color: '#93c5fd', opacity: 0.85 },
    { id: 'sun', type: 'sphere', position: ['-15*sin(rad(sza))', '16*cos(rad(sza))', 0], radius: 1.5, color: '#FDB813', emissive: '#F59E0B', emissiveIntensity: 1.8 },
    { id: 'ray-sun', type: 'arrow', from: ['-15*sin(rad(sza))', '16*cos(rad(sza))', 0], to: [0, 10, 0], color: '#FDE047', headLength: 0.8, headWidth: 0.45 },
    { id: 'ray-transmit', type: 'arrow', from: [0, 10, 0], to: [0, 0.15, 0], color: '#FDBA74', opacity: 0.9, headLength: 0.85, headWidth: 0.5 },
    { id: 'ray-scatter-1', type: 'arrow', from: [-0.2, 6.4, 0], to: [-4.2, 8.8, 1.8], color: '#7DD3FC', opacity: 0.9, headLength: 0.55, headWidth: 0.3 },
    { id: 'ray-scatter-2', type: 'arrow', from: [0.2, 5.6, 0], to: [4.2, 8.0, -1.6], color: '#7DD3FC', opacity: 0.9, headLength: 0.55, headWidth: 0.3 },
    { id: 'ray-scatter-3', type: 'arrow', from: [0, 5.1, 0.3], to: [1.2, 8.6, 3.4], color: '#7DD3FC', opacity: 0.8, headLength: 0.5, headWidth: 0.28 },
    { id: 'ray-reflect', type: 'arrow', from: [0, 0.15, 0], to: ['3.5+7*alb', '4.5+4*alb', 1.6], color: '#FCA5A5', headLength: 0.75, headWidth: 0.42 },
    { id: 'satellite', type: 'box', position: [11, 13.2, 0], width: 1.8, height: 0.8, depth: 1.8, color: '#e2e8f0', metalness: 0.6, roughness: 0.3 },
    { id: 'sat-panel-l', type: 'box', position: [8, 13.2, 0], width: 4, height: 0.08, depth: 1.3, color: '#60a5fa', metalness: 0.5, roughness: 0.35 },
    { id: 'sat-panel-r', type: 'box', position: [14, 13.2, 0], width: 4, height: 0.08, depth: 1.3, color: '#60a5fa', metalness: 0.5, roughness: 0.35 },
    { id: 'label-sun', type: 'label', position: ['-15*sin(rad(sza))-0.2', '16*cos(rad(sza))+2.3', 0], text: '太阳（短波辐射源）', color: '#FDE68A', fontSize: 0.95 },
    { id: 'label-atm', type: 'label', position: [-10.5, 8.4, 0], text: '大气层：气溶胶散射 / 吸收', color: '#7DD3FC', fontSize: 0.88 },
    { id: 'label-ground', type: 'label', position: [-10.5, 1.0, 5.5], text: '地表反照率 ρ', color: '#86EFAC', fontSize: 0.88 },
    { id: 'label-sat', type: 'label', position: [11, 15.2, 0], text: '卫星传感器（接收 TOA 辐亮度）', color: '#E2E8F0', fontSize: 0.85 },
    { id: 'label-sza', type: 'label', position: ['-15*sin(rad(sza))+2.3', '16*cos(rad(sza))-0.1', 0], text: '太阳天顶角 θs', color: '#FEF3C7', fontSize: 0.8 },
  ],
  steps: [
    {
      title: '到达大气顶的太阳辐射',
      explanation: '太阳以短波辐射（0.4–2.5 μm）照射地球。大气顶的辐照度等于太阳常数乘以太阳天顶角的余弦：太阳越斜，单位地表面积接收到的能量越少。拖动「太阳天顶角 θs」观察太阳位置和入射光线方向的变化。',
      formula: 'F_TOA = S0 · cos θs',
      focus: ['sun', 'ray-sun', 'toa', 'label-sun', 'label-sza'],
      variables: { sza: 20, aod: 0.22, alb: 0.22 },
      takeaway: 'θs 越大，太阳高度角越低，到达大气顶的短波通量越小。',
    },
    {
      title: '穿越大气：散射与衰减',
      explanation: '进入大气后，气溶胶和空气分子会把一部分光子散射到其他方向，形成路径辐射（path radiance），同时削弱直接透射部分。AOD 越大、太阳越斜（穿过的大气路径越长），衰减越强，卫星图像也越“雾蒙蒙”。',
      formula: 'τ = exp(-AOD / cos θs)',
      focus: ['atmosphere', 'particles', 'ray-transmit', 'ray-scatter-1', 'ray-scatter-2', 'ray-scatter-3', 'label-atm'],
      variables: { sza: 45, aod: 0.45, alb: 0.22 },
      takeaway: '大气透射率 τ 随 AOD 和大气路径长度增加而指数下降。',
    },
    {
      title: '地表反射与卫星接收',
      explanation: '透射到地表的辐射一部分被地表按反照率 ρ 反射，再穿过大气上行到达卫星。卫星接收到的辐亮度可以近似写成“路径辐射 + 经两次大气衰减的地表反射项”。增大反照率观察红色反射箭头变长。',
      formula: 'L_TOA ≈ L_path + ρ · S0 · cos θs · τ↑ · τ↓',
      focus: ['ground', 'ray-reflect', 'ray-transmit', 'satellite', 'sat-panel-l', 'sat-panel-r', 'label-ground', 'label-sat'],
      variables: { sza: 35, aod: 0.22, alb: 0.42 },
      takeaway: '地表反射经过上行大气再次衰减后，才是卫星真正收到的地表贡献。',
    },
    {
      title: '参数实验：为什么需要大气校正',
      explanation: '试着把 AOD 调到 0.8、反照率降到 0.15：地表贡献被削弱，而路径辐射占比升高，图像对比度下降、地物反射率被高估或混淆。这正是遥感定量反演前必须做大气校正（如 6S、FLAASH、暗像元法）的原因。',
      formula: 'ρ_surface = π · (L_TOA − L_path) / (E0 · cos θs · τ↑ · τ↓)',
      focus: ['atmosphere', 'particles', 'satellite', 'ray-reflect'],
      variables: { sza: 55, aod: 0.75, alb: 0.16 },
      takeaway: '定量遥感必须扣除大气路径辐射并补偿双程透射衰减。',
    },
  ],
  formulaCards: [
    { title: '大气顶辐照度', formula: 'F_TOA = S0 · cos θs', note: 'S0 ≈ 1361 W/m²，θs 为太阳天顶角。' },
    { title: '大气透射率（Beer–Lambert）', formula: 'τ = exp(-τ_opt / cos θs)', note: '斜路径会放大光学厚度的影响。' },
    { title: '卫星入瞳辐亮度', formula: 'L_TOA = L_path + ρ · S0 · cos θs · τ↑ · τ↓ / π', note: '简化单次散射近似，用于理解各分量关系。' },
  ],
  quiz: {
    question: '当太阳天顶角增大（太阳更低）且 AOD 不变时，到达地表的直接太阳辐射会如何变化？',
    options: ['增大，因为太阳斜射更温暖', '减小，因为 cos θs 变小且大气路径变长', '不变，只与 AOD 有关', '不确定，与太阳角度无关'],
    answer: 1,
    explanation: 'cos θs 随天顶角增大而减小，同时穿过大气的斜路径变长、衰减增强，因此到达地表的直接辐射减小。',
  },
};

const CANYON_SCENE: LearningScene = {
  schemaVersion: 1,
  title: 'LCZ 城市街谷：建筑高度、街宽与天空开阔度',
  subtitle: '拖动 H / W / 太阳高度角，直观看到街谷如何截留辐射形成热岛',
  subject: 'urban-climate',
  summary: '城市街谷的宽高比 H/W 决定了天空开阔度 SVF，也决定了白天能接收多少太阳辐射、夜晚长波辐射能否顺利散失。通过三维街谷模型理解局地气候区（LCZ）与城市热岛的形成机理。',
  tags: ['LCZ', '城市街谷', '热岛', '天空开阔度'],
  background: '#0a1020',
  camera: { position: [24, 16, 26], target: [0, 8, 0], fov: 45 },
  lights: [
    { position: [12, 26, 14], intensity: 1.3, color: '#fff3d6' },
    { position: [-14, 10, -10], intensity: 0.5, color: '#93c5fd' },
  ],
  variables: [
    { key: 'h', label: '建筑高度 H', unit: 'm', min: 6, max: 60, step: 1, value: 24 },
    { key: 'w', label: '街谷宽度 W', unit: 'm', min: 4, max: 40, step: 1, value: 14 },
    { key: 'elev', label: '太阳高度角 α', unit: '°', min: 10, max: 80, step: 1, value: 45 },
    { key: 'alb', label: '地表反照率 ρ', unit: '', min: 0.05, max: 0.6, step: 0.01, value: 0.2 },
  ],
  objects: [
    { id: 'ground', type: 'plane', position: [0, 0, 0], rotation: [-90, 0, 0], width: 70, height: 34, color: '#263244', roughness: 0.95 },
    { id: 'road', type: 'plane', position: [0, 0.05, 0], rotation: [-90, 0, 0], width: 'w', height: 28, color: '#4b5b70', roughness: 0.9 },
    { id: 'building-l', type: 'box', position: ['-(w/2+4)', 'h/2', 0], width: 8, height: 'h', depth: 26, color: '#94a3b8', metalness: 0.08, roughness: 0.82 },
    { id: 'building-r', type: 'box', position: ['w/2+4', 'h/2', 0], width: 8, height: 'h', depth: 26, color: '#94a3b8', metalness: 0.08, roughness: 0.82 },
    { id: 'building-l-top', type: 'box', position: ['-(w/2+4)', 'h+0.18', 0], width: 8.3, height: 0.36, depth: 26.3, color: '#e2e8f0', roughness: 0.8 },
    { id: 'building-r-top', type: 'box', position: ['w/2+4', 'h+0.18', 0], width: 8.3, height: 0.36, depth: 26.3, color: '#e2e8f0', roughness: 0.8 },
    { id: 'facade-l', type: 'plane', position: ['-(w/2-0.02)', 'h*0.55', 0], rotation: [0, 90, 0], width: 24, height: 'h*0.62', color: '#38bdf8', opacity: 0.22, wireframe: true },
    { id: 'facade-r', type: 'plane', position: ['w/2-0.02', 'h*0.55', 0], rotation: [0, -90, 0], width: 24, height: 'h*0.62', color: '#38bdf8', opacity: 0.22, wireframe: true },
    { id: 'sun', type: 'sphere', position: ['-24*cos(rad(elev))', '22*sin(rad(elev))+2', 7], radius: 1.5, color: '#FBBF24', emissive: '#F59E0B', emissiveIntensity: 1.8 },
    { id: 'ray-roof', type: 'arrow', from: ['-24*cos(rad(elev))', '22*sin(rad(elev))+2', 7], to: ['-(w/2+4)', 'h+0.3', 0], color: '#FDE047', headLength: 0.85, headWidth: 0.48 },
    { id: 'ray-floor', type: 'arrow', from: ['-24*cos(rad(elev))', '22*sin(rad(elev))+2', 7], to: [0, 0.15, 0], color: '#FDE047', opacity: 0.55, headLength: 0.8, headWidth: 0.45 },
    { id: 'sky-opening', type: 'plane', position: [0, ['h+0.6'], 0], rotation: [-90, 0, 0], width: 'w', height: 26, color: '#38bdf8', wireframe: true, opacity: 0.45 },
    { id: 'heat-dome', type: 'sphere', position: [0, ['h*0.42+1'], 0], radius: 'w*0.48+2', color: '#FB7185', opacity: 0.1, wireframe: true },
    { id: 'heat-particles', type: 'pointcloud', points: cloud(55, -6.5, 6.5, 0.8, 11.5, -11, 11), size: 0.16, color: '#FDA4AF', opacity: 0.85 },
    { id: 'line-h', type: 'line', points: [['-(w/2+0.4)', 0, 14.5], ['-(w/2+0.4)', 'h', 14.5]], color: '#F87171' },
    { id: 'label-h', type: 'label', position: ['-(w/2+1.8)', 'h/2', 14.5], text: 'H', color: '#FCA5A5', fontSize: 1.05 },
    { id: 'line-w', type: 'line', points: [['-w/2', 0.2, 14.5], ['w/2', 0.2, 14.5]], color: '#60A5FA' },
    { id: 'label-w', type: 'label', position: [0, 1.1, 14.5], text: 'W', color: '#93C5FD', fontSize: 1.05 },
    { id: 'label-sun', type: 'label', position: ['-24*cos(rad(elev))', '22*sin(rad(elev))+3.5', 7], text: '太阳高度角 α', color: '#FEF08A', fontSize: 0.88 },
    { id: 'label-canyon', type: 'label', position: [0, ['h*0.72+2.2'], 0], text: '街谷 H / W 与天空开阔度 SVF', color: '#FDBA74', fontSize: 0.9 },
    { id: 'label-heat', type: 'label', position: [0, 2.0, -12.5], text: '长波辐射在街谷内反复反射 → 夜间降温慢', color: '#FDA4AF', fontSize: 0.82 },
  ],
  steps: [
    {
      title: '街谷几何：宽高比 H/W',
      explanation: '城市街谷由两侧建筑（高度 H）和街道（宽度 W）构成。H/W 是局地气候区（LCZ）分类与城市形态研究中最核心的几何参数。拖动 H 和 W，观察红色高度标尺与蓝色宽度标尺，以及顶部蓝色“天空开口”的大小变化。',
      formula: 'H/W = 建筑高度 H ÷ 街道宽度 W',
      focus: ['building-l', 'building-r', 'road', 'line-h', 'line-w', 'label-h', 'label-w'],
      variables: { h: 24, w: 14, elev: 45, alb: 0.2 },
      takeaway: 'H/W 越大，街谷越窄深，属于更紧凑的 LCZ 类型。',
    },
    {
      title: '天空开阔度 SVF',
      explanation: '天空开阔度 SVF 表示从街谷地面能看到天空的比例：街谷越窄越深，SVF 越小。夜晚地表长波辐射被建筑反复遮挡和再辐射，热量散失变慢（粉红色热穹与暖粒子示意）。',
      formula: 'SVF ≈ cos(arctan(H/W)) = W / √(H² + W²)',
      focus: ['sky-opening', 'heat-dome', 'heat-particles', 'label-canyon'],
      variables: { h: 38, w: 10, elev: 45, alb: 0.2 },
      takeaway: 'SVF 越小，夜间辐射冷却越弱，城市热岛效应越强。',
    },
    {
      title: '太阳入射与遮阴',
      explanation: '太阳高度角 α 决定街谷底部能否被直射阳光照亮。降低太阳高度角，可以看到光线被左侧建筑遮挡，街谷内阴影变长、接收短波辐射减少；但建筑立面受照增多，热量在垂直方向重新分配。',
      formula: '遮阴长度 L ≈ H / tan α（当 α 较小时整条街道被遮挡）',
      focus: ['sun', 'ray-roof', 'ray-floor', 'road', 'label-sun'],
      variables: { h: 30, w: 14, elev: 22, alb: 0.2 },
      takeaway: '太阳高度角与 H/W 共同决定街谷底部和立面的太阳辐射分配。',
    },
    {
      title: '反照率与热岛强度',
      explanation: '低反照率的深色地面吸收更多短波辐射并转化为热量，使白天蓄热、夜间释放；配合小 SVF，热岛强度 ΔT 显著升高。试着把反照率 ρ 调低，观察热穹与暖气流示意；这就是“高反照率屋面/路面”缓解热岛的理论依据。',
      formula: 'ΔT_urban ↑ 当 SVF ↓、地表反照率 ρ ↓、人为热 Q_F ↑',
      focus: ['heat-dome', 'heat-particles', 'road', 'building-l', 'building-r'],
      variables: { h: 40, w: 8, elev: 45, alb: 0.12 },
      takeaway: '紧凑街谷（低 SVF）+ 低反照率 = 更强的白天蓄热与夜间蓄热释放。',
    },
  ],
  formulaCards: [
    { title: '宽高比', formula: 'H/W = H ÷ W', note: 'LCZ 1–3 紧凑型通常 H/W 较大。' },
    { title: '天空开阔度近似', formula: 'SVF ≈ cos(arctan(H/W))', note: '无限长对称街谷的二维近似；真实城市还受建筑间距与朝向影响。' },
    { title: '城市热岛强度', formula: 'ΔT_u-r = T_urban − T_rural', note: '受 SVF、反照率、人为热、蒸散与通风共同控制。' },
  ],
  quiz: {
    question: '保持街道宽度 W 不变，把两侧建筑高度 H 增大，以下哪项最可能发生？',
    options: ['SVF 增大，夜间散热更快', 'SVF 减小，夜间长波辐射更难散失，热岛增强', '太阳高度角随之增大', '地表反照率自动升高'],
    answer: 1,
    explanation: 'H 增大使 H/W 增大，SVF 减小，街谷对长波辐射的“陷阱效应”增强，夜间冷却变慢，热岛效应增强。',
  },
};

const SAR_SCENE: LearningScene = {
  schemaVersion: 1,
  title: 'SAR 侧视雷达成像几何：透视收缩、叠掩与阴影',
  subtitle: '调节入射角 θ 与地形坡度 α，动态触发叠掩和雷达阴影',
  subject: 'remote-sensing',
  summary: '星载合成孔径雷达（SAR）从侧面斜视地面成像。当坡面朝向雷达时会产生透视收缩，坡度超过入射角时发生叠掩（Layover）；背坡过陡则出现无回波的雷达阴影（Shadow）。',
  tags: ['SAR', '侧视雷达', '叠掩', '阴影'],
  background: '#08111f',
  camera: { position: [24, 14, 26], target: [0, 4, 0], fov: 45 },
  lights: [
    { position: [10, 22, 12], intensity: 1.15, color: '#dbeafe' },
    { position: [-10, 8, -10], intensity: 0.5, color: '#7dd3fc' },
  ],
  variables: [
    { key: 'inc', label: '入射角 θ', unit: '°', min: 20, max: 70, step: 1, value: 35 },
    { key: 'slope', label: '前坡坡度 α', unit: '°', min: 0, max: 80, step: 1, value: 30 },
  ],
  objects: [
    { id: 'ground', type: 'plane', position: [0, 0, 0], rotation: [-90, 0, 0], width: 46, height: 28, color: '#1f2937', roughness: 0.95 },
    { id: 'ground-grid', type: 'plane', position: [0, 0.02, 0], rotation: [-90, 0, 0], width: 46, height: 28, color: '#38bdf8', wireframe: true, opacity: 0.12 },
    { id: 'slope', type: 'box', position: [-3, '5*sin(rad(slope))+0.2', 0], rotation: [0, 0, 'slope'], width: 10, height: 0.35, depth: 9, color: '#64748b', roughness: 0.85 },
    { id: 'peak', type: 'sphere', position: ['-3+5*cos(rad(slope))', '5*sin(rad(slope))+0.55', 0], radius: 0.32, color: '#f8fafc', emissive: '#cbd5e1', emissiveIntensity: 0.4 },
    { id: 'satellite', type: 'box', position: [13, 17, 0], width: 2.1, height: 0.9, depth: 2.1, color: '#e2e8f0', metalness: 0.65, roughness: 0.3 },
    { id: 'sat-panel', type: 'box', position: [13, 17, 0], width: 6.4, height: 0.08, depth: 1.1, color: '#60a5fa', metalness: 0.5, roughness: 0.35 },
    { id: 'beam', type: 'arrow', from: [13, 17, 0], to: [0, 0.2, 0], color: '#38bdf8', opacity: 0.95, headLength: 0.9, headWidth: 0.5 },
    { id: 'beam-2', type: 'arrow', from: [13, 17, 0], to: ['-8', 0.2, 0], color: '#38bdf8', opacity: 0.45, headLength: 0.8, headWidth: 0.45 },
    { id: 'footprint', type: 'torus', position: [0, 0.12, 0], rotation: [-90, 0, 0], radius: 1.6, tube: 0.07, color: '#22d3ee', opacity: 0.9 },
    { id: 'foreshorten', type: 'line', points: [['-3+1*cos(rad(slope))', '1*sin(rad(slope))+0.55', 5.2], ['-3+5*cos(rad(slope))', '5*sin(rad(slope))+0.55', 5.2]], color: '#A78BFA' },
    { id: 'label-foreshorten', type: 'label', position: [-2, '5*sin(rad(slope))+2.2', 6.0], text: '前坡：透视收缩（坡面被压缩）', color: '#C4B5FD', fontSize: 0.82, visibleIf: 'slope < inc' },
    { id: 'layover-marker', type: 'box', position: ['-3+3.2*cos(rad(slope))', '3.2*sin(rad(slope))+0.75', 0], rotation: [0, 0, 'slope'], width: 2.2, height: 0.7, depth: 4.5, color: '#F97316', emissive: '#F97316', emissiveIntensity: 0.8, visibleIf: 'slope >= inc' },
    { id: 'label-layover', type: 'label', position: ['-3+3.2*cos(rad(slope))+0.6', '3.2*sin(rad(slope))+2.7', 0], text: '叠掩 Layover：坡顶与坡脚同时回波', color: '#FDBA74', fontSize: 0.85, visibleIf: 'slope >= inc' },
    { id: 'shadow-zone', type: 'box', position: ['-3-7.5*cos(rad(slope))', 0.2, 0], width: 5.2, height: 0.08, depth: 9, color: '#020617', opacity: 0.9, visibleIf: 'slope > 90 - inc' },
    { id: 'label-shadow', type: 'label', position: [-13.5, 2.2, 0], text: '雷达阴影 Shadow：该区域无回波', color: '#94A3B8', fontSize: 0.82, visibleIf: 'slope > 90 - inc' },
    { id: 'label-radar', type: 'label', position: [13, 19.4, 0], text: 'SAR 侧视雷达平台（沿轨道飞行）', color: '#E0F2FE', fontSize: 0.85 },
    { id: 'label-inc', type: 'label', position: [7.2, 6.2, 0], text: '入射角 θ（视线与天底方向夹角）', color: '#7DD3FC', fontSize: 0.78 },
    { id: 'label-slope', type: 'label', position: [-3, 0.9, 7.5], text: '前坡坡度 α', color: '#CBD5E1', fontSize: 0.82 },
    { id: 'label-ok', type: 'label', position: [-1, 9.6, 0], text: '当前：正常侧视成像', color: '#86EFAC', fontSize: 0.85, visibleIf: 'slope < inc && slope <= 90 - inc' },
  ],
  steps: [
    {
      title: '侧视雷达成像几何',
      explanation: 'SAR 传感器位于平台一侧，以入射角 θ 斜向照射地面（浅蓝色箭头为雷达视线）。与光学相机不同，SAR 测量的是斜距（slant range）与回波强度，因此地形起伏会改变像元在距离向的位置。',
      formula: 'θ = 入射角（雷达视线与当地垂线的夹角）',
      focus: ['satellite', 'sat-panel', 'beam', 'beam-2', 'footprint', 'label-radar', 'label-inc'],
      variables: { inc: 35, slope: 15 },
      takeaway: 'SAR 是侧视斜距成像，地形会直接改变成像几何。',
    },
    {
      title: '前坡的透视收缩（Foreshortening）',
      explanation: '当坡面朝向雷达且坡度 α < 入射角 θ 时，坡顶到坡脚在斜距方向上的间隔被压缩，坡面在图像中被压扁、亮度增强，称为透视收缩。紫色标尺表示坡面在斜距向的压缩程度。',
      formula: '压缩因子 ≈ sin(θ − α)（α < θ 时 < 1）',
      focus: ['slope', 'peak', 'foreshorten', 'label-foreshorten', 'label-ok'],
      variables: { inc: 45, slope: 20 },
      takeaway: '前坡越陡，斜距向压缩越明显，局部亮度增强。',
    },
    {
      title: '叠掩（Layover）',
      explanation: '继续增大坡度直到 α ≥ θ：坡顶的回波先于坡脚返回雷达，坡顶和坡脚被映射到同一距离向位置甚至次序颠倒，这就是叠掩。此时橙色区域出现，图像上的地形高度被严重误解。',
      formula: 'α ≥ θ → Layover（坡顶先成像）',
      focus: ['slope', 'peak', 'layover-marker', 'label-layover'],
      variables: { inc: 35, slope: 50 },
      takeaway: '当坡度超过入射角时，会发生叠掩，山地影像需做地形辐射校正。',
    },
    {
      title: '雷达阴影（Shadow）',
      explanation: '在背向雷达的陡坡后方，当坡度满足 α > 90° − θ 时，雷达波被山脊遮挡，地形后方形成没有任何回波的黑色阴影区。此时橙色叠掩区可能仍在，但成像已失真。',
      formula: 'α > 90° − θ → Shadow（雷达波被遮挡）',
      focus: ['shadow-zone', 'label-shadow', 'slope', 'peak'],
      variables: { inc: 30, slope: 65 },
      takeaway: '增大入射角可以减轻叠掩，但会扩大阴影区；成像参数需要折中。',
    },
  ],
  formulaCards: [
    { title: '斜距向透视收缩', formula: 'R_slant ≈ R_ground · sin(θ − α)', note: '前坡 α < θ 时距离被压缩。' },
    { title: '叠掩判据', formula: 'α ≥ θ → Layover', note: '坡顶先于坡脚成像，距离向位置反转或重叠。' },
    { title: '阴影判据', formula: 'α > 90° − θ → Shadow', note: '背坡被山脊遮挡，无雷达回波。' },
  ],
  quiz: {
    question: '要减弱山地前坡的叠掩现象，通常应该怎样调整雷达入射角？',
    options: ['增大入射角（让 θ 大于坡度 α）', '减小入射角', '降低雷达飞行高度即可完全消除', '叠掩与入射角无关'],
    answer: 0,
    explanation: '叠掩判据是 α ≥ θ。增大入射角 θ 可以降低叠掩发生的概率，但会扩大阴影范围，因此需要折中选择。',
  },
};

const EULER_SCENE: LearningScene = {
  schemaVersion: 1,
  title: '欧拉公式：复平面上的旋转',
  subtitle: '拖动 θ 与半径 r，把 e^{iθ} = cosθ + i·sinθ 看成一次三维旋转的投影',
  subject: 'math',
  summary: '欧拉公式把指数函数与三角函数联系起来。把 θ 看作旋转角，e^{iθ} 就是复平面单位圆上的点；实部是 cosθ，虚部是 sinθ。拖动 θ 观察黄色向量旋转，以及它的水平与竖直投影。',
  tags: ['欧拉公式', '复平面', '三角函数', '数学原理'],
  background: '#08101c',
  camera: { position: [0, 0.2, 15], target: [0, 0, 0], fov: 45 },
  lights: [
    { position: [6, 8, 12], intensity: 1.2, color: '#ffffff' },
    { position: [-6, -6, 8], intensity: 0.6, color: '#93c5fd' },
  ],
  variables: [
    { key: 'theta', label: '旋转角 θ', unit: '°', min: 0, max: 360, step: 1, value: 60 },
    { key: 'r', label: '半径 r', unit: '', min: 1, max: 3, step: 0.05, value: 2.4 },
  ],
  objects: [
    { id: 'axis-re', type: 'arrow', from: [-5.5, 0, 0], to: [5.5, 0, 0], color: '#94A3B8', headLength: 0.35, headWidth: 0.22 },
    { id: 'axis-im', type: 'arrow', from: [0, -5.5, 0], to: [0, 5.5, 0], color: '#94A3B8', headLength: 0.35, headWidth: 0.22 },
    { id: 'label-re', type: 'label', position: [5.1, -0.65, 0], text: '实轴 Re', color: '#CBD5E1', fontSize: 0.55 },
    { id: 'label-im', type: 'label', position: [-0.9, 5.2, 0], text: '虚轴 Im', color: '#CBD5E1', fontSize: 0.55 },
    { id: 'unit-circle', type: 'torus', position: [0, 0, 0], radius: 'r', tube: 0.035, color: '#38BDF8', opacity: 0.9 },
    { id: 'disk', type: 'torus', position: [0, 0, 0], radius: 'r*0.5', tube: 0.015, color: '#38BDF8', opacity: 0.35 },
    { id: 'vector', type: 'arrow', from: [0, 0, 0], to: ['r*cos(rad(theta))', 'r*sin(rad(theta))', 0], color: '#FACC15', headLength: 0.35, headWidth: 0.22 },
    { id: 'tip', type: 'sphere', position: ['r*cos(rad(theta))', 'r*sin(rad(theta))', 0], radius: 0.16, color: '#FDE047', emissive: '#FACC15', emissiveIntensity: 1.6 },
    { id: 'cos-proj', type: 'arrow', from: ['r*cos(rad(theta))', 'r*sin(rad(theta))', 0], to: ['r*cos(rad(theta))', 0, 0], color: '#22D3EE', headLength: 0.25, headWidth: 0.16 },
    { id: 'sin-proj', type: 'arrow', from: ['r*cos(rad(theta))', 'r*sin(rad(theta))', 0], to: [0, 'r*sin(rad(theta))', 0], color: '#F472B6', headLength: 0.25, headWidth: 0.16 },
    { id: 'cos-bar', type: 'arrow', from: [0, -0.35, 0.05], to: ['r*cos(rad(theta))', -0.35, 0.05], color: '#22D3EE', opacity: 0.85, headLength: 0.2, headWidth: 0.14 },
    { id: 'sin-bar', type: 'arrow', from: [-0.35, 0, 0.05], to: [-0.35, 'r*sin(rad(theta))', 0.05], color: '#F472B6', opacity: 0.85, headLength: 0.2, headWidth: 0.14 },
    { id: 'label-cos', type: 'label', position: ['r*cos(rad(theta))', -1.0, 0.2], text: '水平投影 = r·cosθ', color: '#67E8F9', fontSize: 0.55 },
    { id: 'label-sin', type: 'label', position: [-1.35, 'r*sin(rad(theta))', 0.2], text: '竖直投影 = r·sinθ', color: '#F9A8D4', fontSize: 0.55 },
    { id: 'label-r', type: 'label', position: ['r*cos(rad(theta))/2', 'r*sin(rad(theta))/2+0.4', 0.1], text: 'r', color: '#FDE68A', fontSize: 0.6 },
    { id: 'label-euler', type: 'label', position: [0, 4.75, 0], text: 'e^(iθ) = cosθ + i·sinθ', color: '#F8FAFC', fontSize: 0.72 },
  ],
  steps: [
    {
      title: '复平面与单位圆',
      explanation: '把复数 z = x + iy 画在复平面上：横轴是实部，纵轴是虚部。当 θ 从 0 增加到 360°，点 e^{iθ} 会沿半径为 1（图示放大为 r）的圆走完一整圈。拖动 θ，先观察黄色向量如何绕原点旋转。',
      formula: 'z = r·e^(iθ) = r(cosθ + i·sinθ)',
      focus: ['axis-re', 'axis-im', 'unit-circle', 'vector', 'tip', 'label-euler'],
      variables: { theta: 0, r: 2.4 },
      takeaway: 'e^{iθ} 的几何意义是复平面上的单位旋转。',
    },
    {
      title: '实部是水平投影：cosθ',
      explanation: '从向量端点向实轴作垂线（青色箭头），落点到原点的有向长度就是 r·cosθ。当 θ = 0° 时 cosθ = 1（最大）；θ = 90° 时 cosθ = 0；θ 进入第二象限后 cosθ 变为负值，投影方向反转。',
      formula: 'Re(z) = r·cosθ',
      focus: ['cos-proj', 'cos-bar', 'label-cos', 'axis-re'],
      variables: { theta: 60, r: 2.4 },
      takeaway: 'cosθ 是旋转向量在实轴上的有向投影。',
    },
    {
      title: '虚部是竖直投影：sinθ',
      explanation: '从向量端点向虚轴作水平投影（粉色箭头），得到 r·sinθ。它与 cosθ 相位相差 90°：θ = 0° 时 sinθ = 0，θ = 90° 时达到最大值 1。',
      formula: 'Im(z) = r·sinθ',
      focus: ['sin-proj', 'sin-bar', 'label-sin', 'axis-im'],
      variables: { theta: 120, r: 2.4 },
      takeaway: 'sinθ 是旋转向量在虚轴上的有向投影，与 cosθ 正交。',
    },
    {
      title: '欧拉公式：旋转即指数',
      explanation: '把实部与虚部合起来就得到欧拉公式 e^{iθ} = cosθ + i·sinθ。它告诉我们：乘以 e^{iθ} 等价于在复平面上旋转 θ 角，因此指数运算可以描述周期振动、波与量子相位。试着让 θ = 180°，此时 e^{iπ} + 1 = 0。',
      formula: 'e^(iθ) = cosθ + i·sinθ ;  e^(iπ) + 1 = 0',
      focus: ['vector', 'tip', 'unit-circle', 'label-euler'],
      variables: { theta: 180, r: 2.4 },
      takeaway: '指数 e^{iθ} 不是抽象记号，而是一次角度为 θ 的旋转。',
    },
    {
      title: '改变半径 r：模长与缩放',
      explanation: '把半径 r 从 1 调到 3，圆变大、向量变长，但方向仍由 θ 决定。任意复数 z 都可以写成模长 r 与辐角 θ 的极坐标形式，这正是信号处理、交流电与波动方程中“幅度 × 相位”表示的来源。',
      formula: '|z| = r,  arg(z) = θ,  z = r·e^(iθ)',
      focus: ['unit-circle', 'vector', 'tip', 'label-r'],
      variables: { theta: 45, r: 3 },
      takeaway: '模长 r 控制缩放，辐角 θ 控制旋转。',
    },
  ],
  formulaCards: [
    { title: '欧拉公式', formula: 'e^(iθ) = cosθ + i·sinθ', note: 'θ 为实数，单位取弧度；三角函数的自变量必须用弧度。' },
    { title: '极坐标形式', formula: 'z = r·e^(iθ), r = |z|, θ = arg(z)', note: '任意非零复数都可以写成模长与辐角的指数形式。' },
    { title: '最美等式', formula: 'e^(iπ) + 1 = 0', note: '令 θ = π 即得。' },
  ],
  quiz: {
    question: '当 θ = 90° 时，e^{iθ} = cosθ + i·sinθ 等于什么？',
    options: ['1', '-1', 'i', '0'],
    answer: 2,
    explanation: 'cos90° = 0，sin90° = 1，因此 e^{iπ/2} = 0 + i·1 = i，表示逆时针旋转 90°。',
  },
};

export const LEARNING_EXAMPLES: LearningCard[] = [
  { id: 'ex-radiative-transfer', prompt: '太阳辐射穿过大气的辐射传输与气溶胶散射', createdAt: 0, builtin: true, scene: RADIATIVE_SCENE },
  { id: 'ex-urban-canyon', prompt: 'LCZ 城市街谷热岛、天空开阔度 SVF 与建筑高度街宽的关系', createdAt: 0, builtin: true, scene: CANYON_SCENE },
  { id: 'ex-sar-geometry', prompt: 'SAR 侧视雷达成像几何：透视收缩、叠掩与阴影', createdAt: 0, builtin: true, scene: SAR_SCENE },
  { id: 'ex-euler-formula', prompt: '欧拉公式与复平面旋转的几何意义', createdAt: 0, builtin: true, scene: EULER_SCENE },
];

export const LEARNING_SUBJECT_LABELS: Record<string, { zh: string; en: string; color: string }> = {
  'remote-sensing': { zh: '遥感原理', en: 'Remote Sensing', color: '#38BDF8' },
  'urban-climate': { zh: '城市气候机理', en: 'Urban Climate', color: '#FB7185' },
  math: { zh: '数学原理', en: 'Mathematics', color: '#FACC15' },
  physics: { zh: '物理过程', en: 'Physics', color: '#A78BFA' },
  other: { zh: '综合主题', en: 'General', color: '#34D399' },
};

export const LEARNING_SUGGESTIONS = [
  '用三维场景讲清楚植被红边现象与叶绿素吸收的关系',
  '解释傅里叶变换如何把一段信号分解成不同频率的正弦波',
  '为什么城市高楼之间的风会被加速？用 3D 示意街谷风场与涡旋',
  '用太阳-大气-地表模型解释为什么天空是蓝色的',
  '梯度下降为什么能收敛到损失函数最小值？用三维损失曲面演示',
];

export function cloneScene(scene: LearningScene): LearningScene {
  return JSON.parse(JSON.stringify(scene)) as LearningScene;
}