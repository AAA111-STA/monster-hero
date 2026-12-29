/** Declarative 3D teaching scene produced by the workbench agent for the Generative Learning Studio. */
export type LearningSubject = 'remote-sensing' | 'urban-climate' | 'math' | 'physics' | 'other' | string;

export interface LearningVariable {
  key: string;
  label: string;
  unit?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
}

export interface LearningObject {
  id?: string;
  name?: string;
  hidden?: boolean;
  type: string;
  position?: unknown;
  rotation?: unknown;
  scale?: unknown;
  from?: unknown;
  to?: unknown;
  points?: unknown;
  color?: string;
  emissive?: string;
  opacity?: number | string;
  width?: number | string;
  height?: number | string;
  depth?: number | string;
  radius?: number | string;
  radiusTop?: number | string;
  radiusBottom?: number | string;
  tube?: number | string;
  size?: number | string;
  fontSize?: number | string;
  emissiveIntensity?: number | string;
  text?: string;
  visibleIf?: string;
  [key: string]: unknown;
}

export interface LearningStep {
  title: string;
  explanation: string;
  formula?: string;
  focus?: string[];
  variables?: Record<string, number>;
  takeaway?: string;
  camera?: { position?: number[]; target?: number[] };
}

export interface LearningFormulaCard {
  title?: string;
  formula: string;
  note?: string;
}

export interface LearningQuiz {
  question: string;
  options: string[];
  answer: number;
  explanation?: string;
}

export interface LearningScene {
  schemaVersion?: number;
  title: string;
  subtitle?: string;
  subject?: LearningSubject;
  summary: string;
  tags?: string[];
  background?: string;
  camera?: { position?: unknown; target?: unknown; fov?: number };
  lights?: Array<{ position?: unknown; intensity?: number; color?: string }>;
  variables?: LearningVariable[];
  objects: LearningObject[];
  steps: LearningStep[];
  formulaCards?: LearningFormulaCard[];
  quiz?: LearningQuiz | null;
}

export interface LearningCard {
  id: string;
  scene: LearningScene;
  prompt: string;
  createdAt: number;
  builtin?: boolean;
  favorite?: boolean;
}

/** Knowledge project in the Generative 3D Learning Studio. */
export interface LearningProjectSceneSummary {
  id: string;
  title: string;
  subject?: string;
  prompt?: string;
  createdAt?: string;
  updatedAt?: string;
  formulaCount?: number;
  stepCount?: number;
}

export interface LearningProjectSummary {
  id: string;
  name: string;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
  activeSceneId?: string | null;
  activeSceneTitle?: string;
  activeSceneSubject?: string;
  sceneCount: number;
  scenes: LearningProjectSceneSummary[];
}

export interface LearningProjectSceneEntry {
  id: string;
  title?: string;
  prompt: string;
  model?: string;
  createdAt?: string;
  updatedAt?: string;
  scene: LearningScene;
}

export interface LearningProject {
  id: string;
  name: string;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
  activeSceneId?: string | null;
  activeSceneTitle?: string;
  activeSceneSubject?: string;
  sceneCount: number;
  scenes: LearningProjectSceneEntry[];
}