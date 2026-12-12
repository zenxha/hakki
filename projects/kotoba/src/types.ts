export type Lang = 'en' | 'ja';

export type GameMode = 'centroid' | 'dials' | 'quickdraw';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type EmbeddingVector = Float32Array;

export interface EmbedderProgress {
  status: 'idle' | 'loading' | 'ready' | 'error';
  progress: number; // 0..100
  file?: string;
  message?: string;
}

export interface TextEmbedder {
  readonly modelId: string;
  readonly dimensions: number;
  embed(text: string, kind?: 'query' | 'passage'): Promise<EmbeddingVector>;
  embedBatch(texts: string[], kind?: 'query' | 'passage'): Promise<EmbeddingVector[]>;
}

export interface ChallengeParams {
  mode: GameMode;
  lang: Lang;
  difficulty: Difficulty;
  seed: string;
}

/* ---------------- Schema 1: Centroid + Traps ---------------- */

export interface ConceptItem {
  id: string;
  label: string;
  description: string;
  blockedRoots: string[];
  category: string;
}

export interface CentroidDifficultyConfig {
  difficulty: Difficulty;
  targetCount: number;       // 2..4
  trapCount: number;         // 1..2
  minTargetDistance: number; // pairwise cosine distance floor (1 - cos)
  maxTargetDistance: number; // pairwise cosine distance ceiling
  minTrapProximity: number;  // min cosine sim to centroid (harder = closer trap)
  maxTrapProximity: number;
  enWordBudget: number;      // max words in EN
  jaCharBudget: number;      // max content chars in JA
  trapWeight: number;        // penalty multiplier for closest trap
}

export interface CentroidPuzzle {
  id: string;
  lang: Lang;
  difficulty: Difficulty;
  seed: string;
  targets: ConceptItem[];
  traps: ConceptItem[];
  budget: number; // words in EN, chars in JA
  budgetUnit: 'words' | 'chars';
  trapWeight: number;
  verifiedSolutions?: Array<{ phrase: string; score: number }>;
}

export interface CentroidViolation {
  code: 'empty' | 'over_budget' | 'root_word' | 'keyword_salad';
  message: string;
  detail?: string;
}

export interface ConceptScoreDetail {
  id: string;
  label: string;
  rawSimilarity: number;
  calibrated: number; // 0..100
}

export interface CentroidScoreResult {
  valid: boolean;
  violations: CentroidViolation[];
  score: number;            // 0..100
  weakestTarget: number;    // 0..100 calibrated
  closestTrap: number;      // 0..100 calibrated
  rawMinimax: number;
  brevityMultiplier: number; // e.g. 0.90..1.12
  saladPenalty: number;      // 0..1 multiplier
  lengthUsed: number;
  budget: number;
  targetDetails: ConceptScoreDetail[];
  trapDetails: ConceptScoreDetail[];
}

/* ---------------- Schema 2: Pragmatic Dials ---------------- */

export type PragmaticAxisId =
  | 'formality'   // Casual (0) <-> Corporate (100)
  | 'directness'  // Hedging (0) <-> Blunt (100)
  | 'warmth'      // Cold (0) <-> Warm (100)
  | 'urgency'     // Chill (0) <-> Urgent (100)
  | 'confidence'  // Apologetic (0) <-> Confident (100)
  | 'drama';      // Dry (0) <-> Dramatic (100)

export interface PragmaticAxisDef {
  id: PragmaticAxisId;
  en: { name: string; low: string; high: string };
  ja: { name: string; low: string; high: string };
}

export interface DialsDifficultyConfig {
  difficulty: Difficulty;
  axisCount: number;         // 2..4
  toleranceRadius: number;   // e.g. 20 / 14 / 10 on 0..100 scale
  maxDrafts: number;         // e.g. 5 / 4 / 3
  requireConflict: boolean;
  includeBannedWords: boolean;
  enWordBudget: number;
  jaCharBudget: number;
  meaningFloor: number;      // minimum semantic similarity to scenario intent
}

export interface DialsScenario {
  id: string;
  lang: Lang;
  prompt: string;
  contextAnchor: string; // canonical meaning anchor for meaning-preservation floor
  clicheBaseline: string;
  bannedWords: string[];
  preferredAxes: PragmaticAxisId[];
  conflictPairs?: Array<[PragmaticAxisId, PragmaticAxisId]>;
}

export interface DialTarget {
  axisId: PragmaticAxisId;
  target: number; // 0..100
}

export interface DialsPuzzle {
  id: string;
  lang: Lang;
  difficulty: Difficulty;
  seed: string;
  scenario: DialsScenario;
  dials: DialTarget[];
  toleranceRadius: number;
  maxDrafts: number;
  bannedWords: string[];
  budget: number;
  budgetUnit: 'words' | 'chars';
  meaningFloor: number;
}

export interface DialsViolation {
  code: 'empty' | 'over_budget' | 'banned_word' | 'off_topic' | 'no_drafts_left';
  message: string;
  detail?: string;
}

export interface DialReading {
  axisId: PragmaticAxisId;
  value: number;     // 0..100
  target: number;    // 0..100
  delta: number;     // value - target
  withinTolerance: boolean;
}

export interface DialsDraftResult {
  draftIndex: number; // 1-based
  text: string;
  valid: boolean;
  violations: DialsViolation[];
  readings: DialReading[];
  accuracyScore: number;      // 0..100
  parBonus: number;           // 0..15
  clicheOriginalityBonus: number; // 0..10
  clicheDistance: number;     // 0..1
  meaningSimilarity: number;  // raw cosine sim to scenario anchor
  totalScore: number;         // 0..100
  allWithinTolerance: boolean;
}

/* ---------------- Schema 3: Quick-Draw Nuance ---------------- */

export interface NuanceContrast {
  term: string;
  nuance: string;
}

export interface QuickDrawCard {
  id: string;
  lang: Lang;
  category: string; // e.g. 'register' | 'social' | 'mimetic' | 'precision'
  prompt: string;
  compromiseWords: string[]; // banned words players normally settle for
  bullseyes: string[];       // ideal target words/phrases
  closeHits: string[];       // strong partial-credit alternatives
  explanation: string;       // 1-line explanation of why bullseye fits
  contrasts: NuanceContrast[];
  difficultyTier: Difficulty;
}

export interface QuickDrawConfig {
  difficulty: Difficulty;
  timerSeconds: number; // e.g. 12 / 10 / 8
  enWordBudget: number;
  jaCharBudget: number;
}

export interface QuickDrawSubmissionResult {
  cardId: string;
  timedOut: boolean;
  rejectedReason?: 'empty' | 'compromise_word' | 'over_budget';
  rejectedDetail?: string;
  answer: string;
  elapsedMs: number;
  timerSeconds: number;
  tier: 'bullseye' | 'close' | 'partial' | 'miss' | 'timeout';
  semanticScore: number;  // 0..100
  speedBonus: number;     // 0..15
  totalScore: number;     // 0..100
  bestMatchTerm: string;
  bestMatchSim: number;
  reveal: {
    bullseyes: string[];
    explanation: string;
    contrasts: NuanceContrast[];
  };
  srsQuality: number;     // 0..5 for SM-2
}

/* ---------------- SRS (SM-2) ---------------- */

export interface SrsCardState {
  cardId: string;
  lang: Lang;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: number;       // epoch ms
  lastReviewedAt: number;
  lapses: number;
}

/* ---------------- Generated Offline Assets ---------------- */

export interface QuantizedEmbeddingTable {
  modelId: string;
  dimensions: number;
  scale: number; // int8 scale (1/127)
  vectors: Record<string, number[]>; // int8 [-127..127]
}

export interface CalibrationAsset {
  modelId: string;
  dimensions: number;
  generatedAt: string;
  en: {
    percentiles: number[]; // length 101, p0..p100 raw cosine distribution
    conceptVectors: Record<string, number[]>; // int8 quantized
    verifiedPuzzles: Record<Difficulty, Array<{
      targetIds: string[];
      trapIds: string[];
      topSolutions: Array<{ phrase: string; score: number }>;
    }>>;
  };
  ja: {
    percentiles: number[];
    conceptVectors: Record<string, number[]>;
    verifiedPuzzles: Record<Difficulty, Array<{
      targetIds: string[];
      trapIds: string[];
      topSolutions: Array<{ phrase: string; score: number }>;
    }>>;
  };
}

export interface ProbeWeightsAsset {
  modelId: string;
  dimensions: number;
  generatedAt: string;
  axes: Record<PragmaticAxisId, {
    weights: number[]; // rounded float32 (length 384)
    bias: number;
    minRaw: number;
    maxRaw: number;
    trainAccuracy: number;
    enAccuracy: number;
    jaAccuracy: number;
  }>;
  scenarioAnchors: Record<string, number[]>;  // int8 quantized
  clicheBaselines: Record<string, number[]>;  // int8 quantized
}

export interface QuickDrawEmbeddingsAsset {
  modelId: string;
  dimensions: number;
  generatedAt: string;
  /** Keyed by `${cardId}::${term}` */
  vectors: Record<string, number[]>; // int8 quantized
}

export interface ShareCardPayload {
  mode: GameMode;
  lang: Lang;
  difficulty: Difficulty;
  seed: string;
  score: number;
  summaryLine: string;
  bars: string;
  url: string;
}
