export type InferenceSource =
  | 'ON_DEVICE'
  | 'IN_CLOUD'
  | 'UNKNOWN'

export type HybridExecutionMode =
  | 'ONLY_ON_DEVICE'
  | 'PREFER_ON_DEVICE'
  | 'PREFER_IN_CLOUD'
  | 'ONLY_IN_CLOUD'

export type JudgePersona =
  | 'yc_partner'
  | 'hackathon_judge'
  | 'faang_interviewer'

export interface TelemetryEntry {
  id: string
  /** Unix timestamp in milliseconds. */
  timestamp: number
  inferenceSource: InferenceSource
  modelUsed: string
  latencyMs: number
  executionMode: HybridExecutionMode
  success: boolean
  /** Optional UI-only event label; never represents an inference result. */
  operationLabel?: string
  /** Marks a UI integration ping so it cannot be counted as a cloud saving. */
  uiTest?: boolean
  /** False for lifecycle events that are not a completed inference. */
  inferenceEvent?: boolean
}

export interface TelemetryState {
  isOnline: boolean
  simulatedOffline: boolean
  lastInferenceSource: InferenceSource
  lastModelUsed: string | null
  lastLatencyMs: number | null
  localCallsSavedCount: number
  cloudCallsCount: number
  history: TelemetryEntry[]
}

export interface PitchCritiqueResult {
  /** Score from 0 to 100. */
  clarityScore: number
  /** Score from 0 to 100. */
  hookStrength: number
  pacingNote: string
  strengths: string[]
  weaknesses: string[]
  jargonFlags: string[]
  improvedHook15s: string
}

export interface LiveFeedbackEvent {
  id: string
  /** Unix timestamp in milliseconds. */
  timestamp: number
  category: 'pacing' | 'clarity' | 'content' | 'delivery' | 'visual'
  severity: 'positive' | 'warning' | 'critical'
  tip: string
}

export interface LiveScorecard {
  /** Score from 0 to 100. */
  clarity: number
  /** Score from 0 to 100. */
  confidence: number
  /** Score from 0 to 100. */
  technicalDepth: number
  /** Score from 0 to 100. */
  persuasion: number
}

export interface ToughQuestion {
  question: string
  hint: string
  idealStructure: string
}

export interface DebriefAuditResult {
  /** Score from 0 to 100. */
  overallScore: number
  executiveSummary: string
  strengths: string[]
  actionItems: string[]
  toughQuestions: ToughQuestion[]
}

export interface PitchSessionRecord {
  id: string
  userId: string
  /** Unix timestamp in milliseconds. */
  createdAt: number
  persona: JudgePersona
  pitchTitle: string
  scriptSnapshot: string
  critique?: PitchCritiqueResult
  liveEvents: LiveFeedbackEvent[]
  finalScores?: LiveScorecard
  debrief?: DebriefAuditResult
  syncedStatus: 'synced' | 'pending_sync' | 'cached_offline'
}

export interface HybridResponse<T> {
  data: T
  rawText: string
  inferenceSource: InferenceSource
  latencyMs: number
  modelUsed: string
}
