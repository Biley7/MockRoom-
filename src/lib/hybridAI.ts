import {
  getGenerativeModel,
  InferenceMode,
  Schema,
  type GenerateContentResult,
  type HybridParams,
  type Part,
  type TypedSchema,
} from 'firebase/ai'
import { ai, loadRemoteModelConfig } from './firebase'
import type {
  DebriefAuditResult,
  HybridResponse,
  InferenceSource,
  JudgePersona,
  PitchCritiqueResult,
  ToughQuestion,
} from '../types/mockroom'

const LOCAL_MODEL_ID = 'gemini-nano-4'
const UNKNOWN_MODEL_ID = 'unknown'
const SUPPORTED_PERSONAS: readonly JudgePersona[] = [
  'yc_partner',
  'hackathon_judge',
  'faang_interviewer',
]

interface LanguageModelAvailabilityApi {
  availability: () => Promise<'available' | 'downloading' | 'downloadable' | 'unavailable'>
}

interface UnknownRecord {
  [key: string]: unknown
}

export async function checkLocalNanoStatus(): Promise<
  'available' | 'downloading' | 'unavailable'
> {
  const browserGlobal = globalThis as typeof globalThis & {
    LanguageModel?: LanguageModelAvailabilityApi
  }

  if (!browserGlobal.LanguageModel) {
    return 'unavailable'
  }

  try {
    const status = await browserGlobal.LanguageModel.availability()
    if (status === 'available') return 'available'
    if (status === 'downloading' || status === 'downloadable') {
      return 'downloading'
    }
    return 'unavailable'
  } catch {
    return 'unavailable'
  }
}

function isJudgePersona(value: unknown): value is JudgePersona {
  return (
    typeof value === 'string' &&
    SUPPORTED_PERSONAS.includes(value as JudgePersona)
  )
}

function assertMeaningfulText(value: string, label: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} is required and cannot be empty.`)
  }
}

function assertPersona(persona: unknown): asserts persona is JudgePersona {
  if (!isJudgePersona(persona)) {
    throw new Error('Unsupported judge persona.')
  }
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced ? fenced[1].trim() : trimmed
}

export function parseStructuredJson<T>(
  rawText: string,
  validator: (value: unknown) => value is T,
): T {
  const cleaned = stripCodeFence(rawText)
  let parsed: unknown

  try {
    parsed = JSON.parse(cleaned)
  } catch {
    throw new Error('The model returned malformed JSON.')
  }

  if (!validator(parsed)) {
    throw new Error('The model returned incomplete or invalid structured output.')
  }
  return parsed
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === 'string')
  )
}

function isScore(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  )
}

function isPitchCritique(value: unknown): value is PitchCritiqueResult {
  if (!isRecord(value)) return false
  return (
    isScore(value.clarityScore) &&
    isScore(value.hookStrength) &&
    typeof value.pacingNote === 'string' &&
    isStringArray(value.strengths) &&
    isStringArray(value.weaknesses) &&
    isStringArray(value.jargonFlags) &&
    typeof value.improvedHook15s === 'string'
  )
}

function isToughQuestion(value: unknown): value is ToughQuestion {
  if (!isRecord(value)) return false
  return (
    typeof value.question === 'string' &&
    typeof value.hint === 'string' &&
    typeof value.idealStructure === 'string'
  )
}

function isDebriefAudit(value: unknown): value is DebriefAuditResult {
  if (!isRecord(value)) return false
  return (
    isScore(value.overallScore) &&
    typeof value.executiveSummary === 'string' &&
    isStringArray(value.strengths) &&
    isStringArray(value.actionItems) &&
    Array.isArray(value.toughQuestions) &&
    value.toughQuestions.every(isToughQuestion)
  )
}

function isDrillResult(
  value: unknown,
): value is { score: number; feedback: string; betterAnswer: string } {
  if (!isRecord(value)) return false
  return (
    typeof value.score === 'number' &&
    Number.isFinite(value.score) &&
    value.score >= 0 &&
    value.score <= 100 &&
    typeof value.feedback === 'string' &&
    typeof value.betterAnswer === 'string'
  )
}

function normalizeInferenceSource(
  result: GenerateContentResult,
): InferenceSource {
  const source = result.response.inferenceSource
  if (source === 'on_device') {
    return 'ON_DEVICE'
  }
  if (source === 'in_cloud') {
    return 'IN_CLOUD'
  }
  return 'UNKNOWN'
}

function getRawText(result: GenerateContentResult): string {
  try {
    return result.response.text()
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `The model response could not be read: ${error.message}`
        : 'The model response could not be read.',
    )
  }
}

function normalizeInferenceError(error: unknown, strictLocalOnly: boolean): Error {
  if (error instanceof Error) {
    const message = error.message.trim()
    if (strictLocalOnly && message) {
      return new Error(`Strict local inference failed: ${message}`)
    }
    if (message) return new Error(`Inference failed: ${message}`)
  }
  return new Error(
    strictLocalOnly
      ? 'Strict local inference failed.'
      : 'Inference failed.',
  )
}

function personaInstructions(persona: JudgePersona): string {
  switch (persona) {
    case 'yc_partner':
      return 'Judge as a Y Combinator partner: focus on market opportunity, problem clarity, differentiation, business model, traction evidence, and founder communication.'
    case 'hackathon_judge':
      return 'Judge as a hackathon judge: focus on problem relevance, technical feasibility, innovation, execution, impact, and demonstration clarity.'
    case 'faang_interviewer':
      return 'Judge as a FAANG interviewer: focus on technical depth, structured communication, reasoning, precision, and clarity.'
  }
}

function createPitchSchema(): TypedSchema {
  return Schema.object({
    properties: {
      clarityScore: Schema.number(),
      hookStrength: Schema.number(),
      pacingNote: Schema.string(),
      strengths: Schema.array({ items: Schema.string() }),
      weaknesses: Schema.array({ items: Schema.string() }),
      jargonFlags: Schema.array({ items: Schema.string() }),
      improvedHook15s: Schema.string(),
    },
  })
}

function createAuditSchema(): TypedSchema {
  return Schema.object({
    properties: {
      overallScore: Schema.number(),
      executiveSummary: Schema.string(),
      strengths: Schema.array({ items: Schema.string() }),
      actionItems: Schema.array({ items: Schema.string() }),
      toughQuestions: Schema.array({
        items: Schema.object({
          properties: {
            question: Schema.string(),
            hint: Schema.string(),
            idealStructure: Schema.string(),
          },
        }),
      }),
    },
  })
}

function createDrillSchema(): TypedSchema {
  return Schema.object({
    properties: {
      score: Schema.number(),
      feedback: Schema.string(),
      betterAnswer: Schema.string(),
    },
  })
}

function createHybridParams(
  mode: (typeof InferenceMode)[keyof typeof InferenceMode],
  cloudModel: string,
  schema: TypedSchema,
  includeOnDevice: boolean,
  imageExpected: boolean = false,
): HybridParams {
  const onDeviceParams = includeOnDevice
    ? {
        createOptions: imageExpected
          ? {
              expectedInputs: [
                { type: 'text' as const },
                { type: 'image' as const },
              ],
            }
          : undefined,
        promptOptions: { responseConstraint: schema },
      }
    : undefined

  return {
    mode,
    inCloudParams: {
      model: cloudModel,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    },
    onDeviceParams,
  }
}

export async function runHybridCritique(params: {
  scriptText: string
  persona: JudgePersona
  imageBase64?: string
  imageMimeType?: 'image/png' | 'image/jpeg'
  strictLocalOnly?: boolean
}): Promise<HybridResponse<PitchCritiqueResult>> {
  assertMeaningfulText(params.scriptText, 'Pitch script')
  assertPersona(params.persona)

  if (
    (params.imageBase64 && !params.imageMimeType) ||
    (!params.imageBase64 && params.imageMimeType)
  ) {
    throw new Error('Both imageBase64 and imageMimeType are required for image input.')
  }
  if (
    params.imageMimeType &&
    params.imageMimeType !== 'image/png' &&
    params.imageMimeType !== 'image/jpeg'
  ) {
    throw new Error('Only PNG and JPEG images are supported.')
  }
  if (!ai) {
    throw new Error('Inference is unavailable because Firebase AI Logic is not initialized.')
  }

  const { cloudFallbackModel } = await loadRemoteModelConfig()
  const strictLocalOnly = params.strictLocalOnly === true
  const mode = strictLocalOnly
    ? InferenceMode.ONLY_ON_DEVICE
    : InferenceMode.PREFER_ON_DEVICE
  const schema = createPitchSchema()
  const model = getGenerativeModel(
    ai,
    createHybridParams(
      mode,
      cloudFallbackModel,
      schema,
      true,
      Boolean(params.imageBase64),
    ),
  )

  const prompt = `${personaInstructions(params.persona)}

Critique this pitch script. Be honest, specific, and actionable rather than generic. Give a 0-100 clarity score and a 0-100 hook strength score. Keep the pacing note and all feedback concise and readable. Identify concrete strengths, weaknesses, jargon flags, and provide one stronger 15-second opening hook.

Pitch script:
${params.scriptText}`

  const request: Array<string | Part> =
    params.imageBase64 && params.imageMimeType
      ? [
          prompt,
          {
            inlineData: {
              data: params.imageBase64,
              mimeType: params.imageMimeType,
            },
            type: 'inlineData',
          },
        ]
      : [prompt]

  const start = performance.now()
  try {
    const result = await model.generateContent(request)
    const latencyMs = performance.now() - start
    const rawText = getRawText(result)
    const data = parseStructuredJson(rawText, isPitchCritique)
    const inferenceSource = normalizeInferenceSource(result)
    return {
      data,
      rawText,
      inferenceSource,
      latencyMs,
      modelUsed:
        inferenceSource === 'ON_DEVICE'
          ? LOCAL_MODEL_ID
          : inferenceSource === 'IN_CLOUD'
            ? cloudFallbackModel
            : UNKNOWN_MODEL_ID,
    }
  } catch (error) {
    throw normalizeInferenceError(error, strictLocalOnly)
  }
}

export async function runDeepCloudAudit(params: {
  transcript: string
  persona: JudgePersona
  preferLocalFallback?: boolean
}): Promise<HybridResponse<DebriefAuditResult>> {
  assertMeaningfulText(params.transcript, 'Transcript')
  assertPersona(params.persona)
  if (!ai) {
    throw new Error('Inference is unavailable because Firebase AI Logic is not initialized.')
  }

  const { deepAuditModel } = await loadRemoteModelConfig()
  const preferLocalFallback = params.preferLocalFallback !== false
  const mode = preferLocalFallback
    ? InferenceMode.PREFER_IN_CLOUD
    : InferenceMode.ONLY_IN_CLOUD
  const schema = createAuditSchema()
  const model = getGenerativeModel(
    ai,
    createHybridParams(
      mode,
      deepAuditModel,
      schema,
      preferLocalFallback,
    ),
  )

  const prompt = `${personaInstructions(params.persona)}

Perform a detailed, grounded deep audit of this pitch transcript. Provide an overall 0-100 score, an executive-level summary, specific strengths, prioritized actionable improvements, and tough questions a real judge or interviewer might ask. For each tough question, provide a useful hint and an ideal answer structure. Do not invent achievements, metrics, users, traction, or facts absent from the transcript.

Transcript:
${params.transcript}`

  const start = performance.now()
  try {
    const result = await model.generateContent([prompt])
    const latencyMs = performance.now() - start
    const rawText = getRawText(result)
    const data = parseStructuredJson(rawText, isDebriefAudit)
    const inferenceSource = normalizeInferenceSource(result)
    return {
      data,
      rawText,
      inferenceSource,
      latencyMs,
      modelUsed:
        inferenceSource === 'ON_DEVICE'
          ? LOCAL_MODEL_ID
          : inferenceSource === 'IN_CLOUD'
            ? deepAuditModel
            : UNKNOWN_MODEL_ID,
    }
  } catch (error) {
    throw normalizeInferenceError(error, false)
  }
}

export async function evaluateDrillAnswer(
  question: string,
  userAnswer: string,
): Promise<
  HybridResponse<{ score: number; feedback: string; betterAnswer: string }>
> {
  assertMeaningfulText(question, 'Question')
  assertMeaningfulText(userAnswer, 'User answer')
  if (!ai) {
    throw new Error('Inference is unavailable because Firebase AI Logic is not initialized.')
  }

  const { cloudFallbackModel } = await loadRemoteModelConfig()
  const schema = createDrillSchema()
  const model = getGenerativeModel(
    ai,
    createHybridParams(
      InferenceMode.PREFER_ON_DEVICE,
      cloudFallbackModel,
      schema,
      true,
    ),
  )

  const prompt = `Evaluate this interview or pitch drill answer for correctness, completeness, clarity, and technical accuracy where relevant. Give an honest 0-100 score, concise constructive feedback, and a concise stronger answer.

Question:
${question}

User answer:
${userAnswer}`

  const start = performance.now()
  try {
    const result = await model.generateContent([prompt])
    const latencyMs = performance.now() - start
    const rawText = getRawText(result)
    const data = parseStructuredJson(rawText, isDrillResult)
    const inferenceSource = normalizeInferenceSource(result)
    return {
      data,
      rawText,
      inferenceSource,
      latencyMs,
      modelUsed:
        inferenceSource === 'ON_DEVICE'
          ? LOCAL_MODEL_ID
          : inferenceSource === 'IN_CLOUD'
            ? cloudFallbackModel
            : UNKNOWN_MODEL_ID,
    }
  } catch (error) {
    throw normalizeInferenceError(error, false)
  }
}
