import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clipboard,
  FileImage,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react'
import { checkLocalNanoStatus, runHybridCritique } from '../lib/hybridAI'
import type {
  HybridExecutionMode,
  HybridResponse,
  JudgePersona,
  PitchCritiqueResult,
  TelemetryEntry,
} from '../types/mockroom'

export interface PrepVaultProps {
  scriptText: string
  onScriptChange: (value: string) => void
  persona: JudgePersona
  onPersonaChange: (persona: JudgePersona) => void
  strictLocalOnly: boolean
  critiqueResult: PitchCritiqueResult | null
  onCritiqueComplete: (result: PitchCritiqueResult) => void
  onRecordTelemetry: (entry: TelemetryEntry) => void
  onProceedToLive: () => void
}

const PERSONAS: { id: JudgePersona; label: string }[] = [
  { id: 'yc_partner', label: 'YC Partner' },
  { id: 'hackathon_judge', label: 'Hackathon Technical Judge' },
  { id: 'faang_interviewer', label: 'FAANG Interviewer' },
]

const SAMPLE_PITCH = `Our target customers are small software teams that spend hours turning unclear product requirements into reliable code. Meet RelayDev, an AI developer-tools workspace that connects a team's backlog, repository, and design decisions in one place.

Today, developers lose momentum when context is scattered across tickets, chat threads, and pull requests. RelayDev creates a shared technical plan, identifies implementation dependencies, and proposes review-ready code while keeping the developer in control.

Under the hood, RelayDev uses structured repository context, not one-off prompts, to understand relevant services and conventions. Our API will integrate with GitHub and popular issue trackers, and every suggestion links back to the source context it used.

Teams can adopt RelayDev one workflow at a time, starting with a free pilot and expanding through team subscriptions. Our wedge is simple: reduce planning and code-review cycles for the teams that already have strong engineering workflows.

We are building the context layer for AI-assisted software delivery. RelayDev helps developers move from issue to implementation faster, without losing traceability or ownership.`

const MAX_IMAGE_BYTES = 8 * 1024 * 1024

function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function wordCount(text: string): number {
  const words = text.trim().match(/\S+/g)
  return words?.length ?? 0
}

function formatSpeakingTime(words: number): string {
  if (words === 0) return '~0 sec speaking time'
  const seconds = Math.round((words / 130) * 60)
  if (seconds < 60) return `~${seconds} sec speaking time`
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return remainder === 0
    ? `~${minutes} min speaking time`
    : `~${minutes} min ${remainder} sec speaking time`
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isPitchCritique(value: unknown): value is PitchCritiqueResult {
  if (!isRecord(value)) return false
  const clarity = value.clarityScore
  const hook = value.hookStrength
  return (
    typeof clarity === 'number' &&
    Number.isFinite(clarity) &&
    clarity >= 0 &&
    clarity <= 100 &&
    typeof hook === 'number' &&
    Number.isFinite(hook) &&
    hook >= 0 &&
    hook <= 100 &&
    typeof value.pacingNote === 'string' &&
    isStringArray(value.strengths) &&
    isStringArray(value.weaknesses) &&
    isStringArray(value.jargonFlags) &&
    typeof value.improvedHook15s === 'string'
  )
}

function decodeFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('The selected image could not be encoded.'))
        return
      }
      const comma = reader.result.indexOf(',')
      if (comma < 0) {
        reject(new Error('The selected image could not be encoded.'))
        return
      }
      resolve(reader.result.slice(comma + 1))
    }
    reader.onerror = () =>
      reject(new Error('The selected image could not be read.'))
    reader.readAsDataURL(file)
  })
}

async function verifyImageFile(file: File): Promise<void> {
  if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
    throw new Error('Unsupported file type. Choose a PNG or JPEG image.')
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Slide is larger than 8 MB. Choose a smaller PNG or JPEG.')
  }
  if (file.size === 0) {
    throw new Error('The selected image is empty.')
  }

  const url = URL.createObjectURL(file)
  try {
    await new Promise<void>((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve()
      image.onerror = () =>
        reject(new Error('The file could not be decoded as a valid PNG or JPEG image.'))
      image.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function PrepVault(props: PrepVaultProps) {
  const [forceLocalOnly, setForceLocalOnly] = useState(false)
  const [slideFile, setSlideFile] = useState<File | null>(null)
  const [slidePreviewUrl, setSlidePreviewUrl] = useState<string | null>(null)
  const [slideError, setSlideError] = useState<string | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [copyMessage, setCopyMessage] = useState<string | null>(null)
  const [executionMetadata, setExecutionMetadata] = useState<{
    source: 'ON_DEVICE' | 'IN_CLOUD' | 'UNKNOWN'
    latencyMs: number
    modelUsed: string
  } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const effectiveStrictLocalOnly =
    props.strictLocalOnly || forceLocalOnly || !navigator.onLine
  const executionMode: HybridExecutionMode = effectiveStrictLocalOnly
    ? 'ONLY_ON_DEVICE'
    : 'PREFER_ON_DEVICE'
  const count = wordCount(props.scriptText)

  useEffect(() => {
    return () => {
      if (slidePreviewUrl) URL.revokeObjectURL(slidePreviewUrl)
    }
  }, [slidePreviewUrl])

  const removeSlide = () => {
    setSlideFile(null)
    setSlideError(null)
    setSlidePreviewUrl((current) => {
      if (current) URL.revokeObjectURL(current)
      return null
    })
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const acceptSlide = async (file: File) => {
    setSlideError(null)
    try {
      await verifyImageFile(file)
      setSlidePreviewUrl((current) => {
        if (current) URL.revokeObjectURL(current)
        return URL.createObjectURL(file)
      })
      setSlideFile(file)
    } catch (error) {
      setSlideFile(null)
      setSlideError(
        error instanceof Error
          ? error.message
          : 'The selected slide could not be used.',
      )
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) void acceptSlide(file)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const file = event.dataTransfer.files?.[0]
    if (file) void acceptSlide(file)
  }

  const recordFailure = (
    executionMode: HybridExecutionMode,
    latencyMs: number,
  ) => {
    props.onRecordTelemetry({
      id: uniqueId('hybrid-critique'),
      timestamp: Date.now(),
      inferenceSource: 'UNKNOWN',
      modelUsed: 'unknown',
      latencyMs,
      executionMode,
      success: false,
    })
  }

  const analyze = async () => {
    setAnalysisError(null)
    if (!props.scriptText.trim()) {
      setAnalysisError('Enter a pitch script or load the sample pitch before analysis.')
      return
    }
    if (
      props.persona !== 'yc_partner' &&
      props.persona !== 'hackathon_judge' &&
      props.persona !== 'faang_interviewer'
    ) {
      setAnalysisError('Select a valid judge persona.')
      return
    }
    if (slideError) {
      setAnalysisError('Remove or replace the invalid slide before analysis.')
      return
    }

    const start = performance.now()
    setIsAnalyzing(true)
    try {
      if (effectiveStrictLocalOnly) {
        const nanoStatus = await checkLocalNanoStatus()
        if (nanoStatus === 'unavailable') {
          const latencyMs = performance.now() - start
          recordFailure(executionMode, latencyMs)
          throw new Error(
            'Gemini Nano 4 is unavailable. Wait for local readiness or switch off local-only mode. No cloud request was sent.',
          )
        }
        if (nanoStatus === 'downloading') {
          const latencyMs = performance.now() - start
          recordFailure(executionMode, latencyMs)
          throw new Error(
            'Gemini Nano 4 is still downloading. Wait for local readiness and retry. No cloud request was sent.',
          )
        }
      }

      let imageBase64: string | undefined
      let imageMimeType: 'image/png' | 'image/jpeg' | undefined
      if (slideFile) {
        await verifyImageFile(slideFile)
        imageBase64 = await decodeFileAsBase64(slideFile)
        imageMimeType =
          slideFile.type === 'image/png' ? 'image/png' : 'image/jpeg'
      }

      const response: HybridResponse<PitchCritiqueResult> =
        await runHybridCritique({
          scriptText: props.scriptText,
          persona: props.persona,
          imageBase64,
          imageMimeType,
          strictLocalOnly: effectiveStrictLocalOnly,
        })

      if (
        !response ||
        !isRecord(response) ||
        !isPitchCritique(response.data) ||
        typeof response.latencyMs !== 'number'
      ) {
        throw new Error('The model returned an incomplete or malformed critique.')
      }

      props.onCritiqueComplete(response.data)
      setExecutionMetadata({
        source: response.inferenceSource,
        latencyMs: response.latencyMs,
        modelUsed: response.modelUsed,
      })
      props.onRecordTelemetry({
        id: uniqueId('hybrid-critique'),
        timestamp: Date.now(),
        inferenceSource: response.inferenceSource,
        modelUsed: response.modelUsed,
        latencyMs: response.latencyMs,
        executionMode,
        success: true,
      })
    } catch (error) {
      const latencyMs = performance.now() - start
      const message =
        error instanceof Error
          ? error.message
          : 'An unexpected inference error occurred.'

      if (
        effectiveStrictLocalOnly &&
        !message.startsWith('Gemini Nano 4')
      ) {
        setAnalysisError(
          `Strict local inference failed. The request was not sent to the cloud. ${message}`,
        )
      } else {
        setAnalysisError(message)
      }

      if (
        !message.startsWith('Gemini Nano 4')
      ) {
        recordFailure(executionMode, latencyMs)
      }
    } finally {
      setIsAnalyzing(false)
    }
  }

  const copyHook = async () => {
    if (!props.critiqueResult) return
    try {
      await navigator.clipboard.writeText(props.critiqueResult.improvedHook15s)
      setCopyMessage('Hook copied.')
    } catch {
      setCopyMessage('Clipboard permission was denied.')
    }
  }

  const critique = props.critiqueResult

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(420px,0.92fr)_minmax(480px,1.08fr)]">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-400">
              Private Input Studio
            </p>
            <h2 className="mt-1 text-lg font-semibold">Prepare your pitch</h2>
          </div>
          <LockKeyhole className="h-5 w-5 text-slate-500" />
        </div>

        <div className="mt-4">
          <div className="mb-2 text-xs font-medium text-slate-300">Judge persona</div>
          <div className="flex flex-wrap gap-2">
            {PERSONAS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={props.persona === item.id}
                onClick={() => props.onPersonaChange(item.id)}
                className={`rounded-full border px-3 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  props.persona === item.id
                    ? 'border-emerald-400/50 bg-emerald-400/10 text-emerald-200'
                    : 'border-slate-700 bg-slate-950/40 text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-2 text-xs font-medium text-slate-300">Inference mode</div>
          <div
            className={`rounded-lg border p-3 ${
              effectiveStrictLocalOnly
                ? 'border-amber-500/30 bg-amber-500/5'
                : 'border-sky-500/25 bg-sky-500/5'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div
                  className={`text-xs font-semibold ${
                    effectiveStrictLocalOnly ? 'text-amber-300' : 'text-sky-300'
                  }`}
                >
                  {effectiveStrictLocalOnly
                    ? 'STRICT ON-DEVICE · ONLY_ON_DEVICE'
                    : 'HYBRID LOCAL-FIRST · PREFER_ON_DEVICE'}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {effectiveStrictLocalOnly
                    ? 'Gemini Nano 4 · No cloud fallback'
                    : 'Nano 4 → Gemini 3.5 Flash-Lite'}
                </div>
                {(props.strictLocalOnly || !navigator.onLine) && (
                  <div className="mt-1 text-[10px] font-medium text-amber-300">
                    Globally enforced offline restriction
                  </div>
                )}
              </div>
              <ShieldCheck
                className={`h-5 w-5 shrink-0 ${
                  effectiveStrictLocalOnly ? 'text-amber-400' : 'text-sky-400'
                }`}
              />
            </div>
          </div>
          <label className="mt-3 flex items-center justify-between gap-3 rounded-md border border-slate-800 px-3 py-2.5">
            <div>
              <div className="text-xs font-medium text-slate-200">
                Force Local-Only ($0 Private)
              </div>
              <div className="mt-0.5 text-[10px] text-slate-500">
                User preference; no cloud fallback
              </div>
            </div>
            <input
              type="checkbox"
              checked={forceLocalOnly}
              disabled={props.strictLocalOnly || !navigator.onLine}
              onChange={(event) => setForceLocalOnly(event.target.checked)}
              className="h-4 w-4 accent-emerald-400 disabled:opacity-50"
            />
          </label>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <label htmlFor="pitch-script" className="text-xs font-medium text-slate-300">
            Pitch script / notes
          </label>
          <button
            type="button"
            onClick={() => props.onScriptChange(SAMPLE_PITCH)}
            className="rounded-md border border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:border-slate-600 hover:bg-slate-800"
          >
            Load Sample Startup Pitch
          </button>
        </div>
        <textarea
          id="pitch-script"
          value={props.scriptText}
          onChange={(event) => props.onScriptChange(event.target.value)}
          placeholder="Paste your pitch, outline, or presentation notes..."
          className="mt-2 min-h-52 w-full resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-sm leading-6 text-slate-100 outline-none placeholder:text-slate-600 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-400/10"
        />
        <div className="mt-2 flex justify-between text-[10px] text-slate-500">
          <span>{count} words</span>
          <span>{formatSpeakingTime(count)}</span>
        </div>

        <div className="mt-4">
          <div className="mb-2 text-xs font-medium text-slate-300">Pitch slide</div>
          <div
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
            className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 p-3"
          >
            {slideFile && slidePreviewUrl ? (
              <div className="flex items-center gap-3">
                <img
                  src={slidePreviewUrl}
                  alt="Pitch slide preview"
                  className="h-20 w-28 rounded border border-slate-700 object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-slate-200">
                    {slideFile.name}
                  </div>
                  <div className="mt-1 text-[10px] text-slate-500">
                    {formatFileSize(slideFile.size)} · {slideFile.type}
                  </div>
                  <button
                    type="button"
                    onClick={removeSlide}
                    className="mt-2 flex items-center gap-1 text-[11px] font-medium text-red-300 hover:text-red-200"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remove Slide
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-md px-3 py-5 text-xs text-slate-400 hover:bg-slate-900"
              >
                <Upload className="h-4 w-4 text-slate-500" />
                Drop a PNG or JPEG, or browse
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
          {slideError && (
            <div className="mt-2 flex items-start gap-2 text-[11px] text-red-300">
              <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
              {slideError}
            </div>
          )}
        </div>

        {analysisError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-red-500/25 bg-red-500/5 px-3 py-2.5 text-xs text-red-200"
          >
            <AlertCircle className="mt-px h-4 w-4 shrink-0" />
            {analysisError}
          </div>
        )}

        <button
          type="button"
          onClick={() => void analyze()}
          disabled={isAnalyzing}
          className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 text-sm font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isAnalyzing ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" />
              Analyzing locally...
            </>
          ) : (
            <>
              <SparkIcon />
              Analyze Script & Slide
            </>
          )}
        </button>
      </section>

      <section className="min-h-[520px] rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        {!critique ? (
          <div className="flex min-h-[470px] flex-col items-center justify-center px-4 text-center">
            <div className="grid h-12 w-12 place-items-center rounded-lg border border-slate-700 bg-slate-950 text-slate-500">
              <FileImage className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-lg font-semibold">Structured Hybrid Critique</h2>
            <p className="mt-2 max-w-md text-sm leading-6 text-slate-400">
              Prepare unpublished startup ideas locally. Use Gemini Nano 4 on-device
              where available, while keeping strict local-only requests off the cloud.
            </p>
            <div className="mt-5 grid w-full max-w-lg gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-3 text-left">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-amber-300">
                  Strict local-only
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  No cloud fallback or cloud image transfer.
                </div>
              </div>
              <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-3 text-left">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-sky-300">
                  Hybrid local-first
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  Cloud fallback may occur if local inference cannot satisfy the request.
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div>
            <ExecutionBanner
              resultSource={executionMetadata?.source ?? 'UNKNOWN'}
              latencyMs={executionMetadata?.latencyMs ?? null}
              modelUsed={executionMetadata?.modelUsed ?? null}
            />

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <ScoreMeter label="Clarity Score" value={critique.clarityScore} />
              <ScoreMeter label="Hook Strength" value={critique.hookStrength} />
            </div>

            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                Pacing Note
              </div>
              <p className="mt-1 text-sm leading-6 text-slate-300">
                {critique.pacingNote || 'No pacing note was returned.'}
              </p>
            </div>

            <div className="mt-3 grid gap-3">
              <CritiqueCard
                title="Strengths"
                items={critique.strengths}
                accent="emerald"
                empty="No strengths were returned."
              />
              <CritiqueCard
                title="Top Weaknesses"
                items={critique.weaknesses}
                accent="amber"
                empty="No weaknesses were returned."
              />
              <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  Jargon / Fluff Flags
                </div>
                {critique.jargonFlags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {critique.jargonFlags.map((flag, index) => (
                      <span
                        key={`${flag}-${index}`}
                        className="rounded-full border border-violet-400/20 bg-violet-400/10 px-2 py-1 text-[11px] text-violet-200"
                      >
                        {flag}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    No jargon or fluff flags returned.
                  </p>
                )}
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-emerald-400/25 bg-emerald-400/5 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-300">
                  Rewritten 15-Second Hook
                </div>
                <button
                  type="button"
                  onClick={() => void copyHook()}
                  className="flex items-center gap-1.5 rounded-md border border-emerald-400/30 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-400/10"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Copy Hook
                </button>
              </div>
              <p className="mt-2 text-sm font-medium leading-6 text-slate-100">
                {critique.improvedHook15s || 'No rewritten hook was returned.'}
              </p>
              {copyMessage && (
                <div className="mt-2 flex items-center gap-1 text-[11px] text-slate-400">
                  {copyMessage === 'Hook copied.' && (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  {copyMessage}
                </div>
              )}
              <button
                type="button"
                onClick={props.onProceedToLive}
                className="mt-4 flex items-center gap-2 text-xs font-semibold text-sky-300 hover:text-sky-200"
              >
                Enter Live Pitch Room
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

function SparkIcon() {
  return <ShieldCheck className="h-4 w-4" />
}

function ExecutionBanner({
  resultSource,
  latencyMs,
  modelUsed,
}: {
  resultSource: 'ON_DEVICE' | 'IN_CLOUD' | 'UNKNOWN' | null
  latencyMs: number | null
  modelUsed: string | null
}) {
  const source = resultSource ?? 'UNKNOWN'
  const label =
    source === 'ON_DEVICE'
      ? 'LOCAL EXECUTION'
      : source === 'IN_CLOUD'
        ? 'CLOUD EXECUTION'
        : 'UNKNOWN EXECUTION SOURCE'
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-950/50 px-3 py-2.5">
      <div
        className={`text-xs font-semibold ${
          source === 'ON_DEVICE'
            ? 'text-emerald-300'
            : source === 'IN_CLOUD'
              ? 'text-sky-300'
              : 'text-slate-300'
        }`}
      >
        {label}
      </div>
      <div className="text-[11px] text-slate-400">
        {source === 'ON_DEVICE'
          ? 'ON_DEVICE'
          : source === 'IN_CLOUD'
            ? 'IN_CLOUD'
            : 'UNKNOWN SOURCE'}
        {modelUsed ? ` · ${modelUsed}` : ''}
        {latencyMs !== null ? ` · ${Math.round(latencyMs)} ms` : ''}
      </div>
    </div>
  )
}

function ScoreMeter({ label, value }: { label: string; value: number }) {
  const safeValue =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : 0
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-300">{label}</span>
        <span className="font-semibold text-slate-100">
          {Math.round(safeValue)} <span className="text-slate-500">/100</span>
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full bg-emerald-400"
          style={{ width: `${safeValue}%` }}
        />
      </div>
    </div>
  )
}

function CritiqueCard({
  title,
  items,
  accent,
  empty,
}: {
  title: string
  items: string[]
  accent: 'emerald' | 'amber'
  empty: string
}) {
  const accentClasses =
    accent === 'emerald'
      ? 'border-emerald-400/20 bg-emerald-400/5 text-emerald-300'
      : 'border-amber-400/20 bg-amber-400/5 text-amber-300'
  return (
    <div className={`rounded-lg border p-3 ${accentClasses}`}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.14em]">
        {title}
      </div>
      {items.length > 0 ? (
        <ul className="mt-2 space-y-1.5 text-xs text-slate-300">
          {items.map((item, index) => (
            <li key={`${item}-${index}`} className="flex gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-slate-500">{empty}</p>
      )}
    </div>
  )
}
