import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clipboard,
  LoaderCircle,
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
  if (words === 0) return '~0m 00s'
  const seconds = Math.round((words / 130) * 60)
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `~${minutes}m ${remainder.toString().padStart(2, '0')}s`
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
  const personaLabel =
    props.persona === 'yc_partner'
      ? 'YC Partner'
      : props.persona === 'hackathon_judge'
        ? 'Technical Judge'
        : 'FAANG Interviewer'
  const rubric =
    props.persona === 'yc_partner'
      ? ['Clarity', 'Hook Strength', 'Pacing', 'Jargon']
      : props.persona === 'hackathon_judge'
        ? ['Clarity', 'Technical Depth', 'Hook Strength', 'Jargon']
        : ['Clarity', 'Pacing', 'Persuasion', 'Jargon']

  return (
    <div className="grid gap-4 xl:grid-cols-[52%_48%]">
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="mb-4">
          <div className="grid grid-cols-2 rounded-md border border-slate-700 p-0.5">
            <button
              type="button"
              aria-pressed={!effectiveStrictLocalOnly}
              onClick={() => setForceLocalOnly(false)}
              disabled={props.strictLocalOnly || !navigator.onLine}
              className={`h-9 rounded text-xs font-semibold ${
                !effectiveStrictLocalOnly
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              Hybrid Local-First
            </button>
            <button
              type="button"
              aria-pressed={effectiveStrictLocalOnly}
              onClick={() => setForceLocalOnly(true)}
              disabled={props.strictLocalOnly || !navigator.onLine}
              className={`h-9 rounded text-xs font-semibold ${
                effectiveStrictLocalOnly
                  ? 'bg-amber-400/10 text-amber-300'
                  : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              Strict Local-Only · Air-Gapped
            </button>
          </div>
          <p className="mt-2 font-mono text-[9px] text-slate-500">
            {effectiveStrictLocalOnly
              ? 'Air-Gapped: 100% On-Device · Zero Cloud Egress'
              : 'Route: On-Device Nano 4 → Cloud Fallback'}
          </p>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-700 bg-slate-950/40 focus-within:border-slate-500">
          <div className="flex h-10 items-center justify-between border-b border-slate-800 px-3">
            <label htmlFor="pitch-script" className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
              Pitch Script
            </label>
            <button
              type="button"
              onClick={() => props.onScriptChange(SAMPLE_PITCH)}
              className="text-[11px] text-slate-500 hover:text-slate-200"
            >
              Load Sample Pitch
            </button>
          </div>
          <textarea
            id="pitch-script"
            value={props.scriptText}
            onChange={(event) => props.onScriptChange(event.target.value)}
            placeholder="Paste your pitch, outline, or presentation notes..."
            className="min-h-[310px] w-full resize-y bg-transparent px-5 py-5 text-[15px] leading-[1.7] text-slate-100 outline-none placeholder:text-slate-600"
          />
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2">
            <div className="font-mono text-[10px] text-slate-500 tabular-nums">
              {count} words · {formatSpeakingTime(count)} @ 130 WPM
            </div>
            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={handleDrop}
              className="relative"
            >
              {slideFile && slidePreviewUrl ? (
                <div className="flex h-10 items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-1.5">
                  <img src={slidePreviewUrl} alt="Pitch slide preview" className="h-7 w-[50px] rounded-sm border border-slate-700 object-cover" />
                  <div className="max-w-28">
                    <div className="truncate text-[9px] font-medium text-slate-300">{slideFile.name}</div>
                    <div className="text-[8px] text-slate-500">{formatFileSize(slideFile.size)}</div>
                  </div>
                  <button type="button" onClick={removeSlide} aria-label="Remove slide" className="grid h-7 w-7 place-items-center rounded text-slate-500 hover:text-red-300">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-9 items-center gap-2 rounded-md border border-slate-700 px-2.5 text-[10px] text-slate-400 hover:bg-slate-800"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Attach PNG / JPEG
                </button>
              )}
              <input ref={fileInputRef} type="file" accept="image/png,image/jpeg" onChange={handleFileChange} className="hidden" />
            </div>
          </div>
        </div>
        {slideError && (
          <div className="mt-2 flex items-start gap-2 text-[11px] text-red-300">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            {slideError}
          </div>
        )}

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
          className="btn-primary mt-4 flex h-11 w-full items-center justify-center gap-3 px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isAnalyzing ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" />
              Analyzing...
            </>
          ) : (
            <>
              <SparkIcon />
              Analyze Script & Slide
              <span className="rounded border border-current/20 px-1.5 py-0.5 font-mono text-[8px] tracking-wide">
                {effectiveStrictLocalOnly ? 'NANO 4' : 'LOCAL-FIRST'}
              </span>
            </>
          )}
        </button>
      </section>

      <section className="min-h-[520px] rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        {isAnalyzing ? (
          <AnalysisSkeleton />
        ) : !critique ? (
          <PreFlightCard
            personaLabel={personaLabel}
            rubric={rubric}
            effectiveStrictLocalOnly={effectiveStrictLocalOnly}
          />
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
            <div className="mt-3 grid items-start gap-3 lg:grid-cols-2">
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
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
              <span className="mr-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                Jargon Flags
              </span>
              {critique.jargonFlags.length > 0 ? (
                critique.jargonFlags.map((flag, index) => (
                  <span
                    key={`${flag}-${index}`}
                    className="rounded border border-amber-400/20 bg-amber-400/5 px-2 py-1 font-mono text-[9px] text-amber-300"
                  >
                    {flag}
                  </span>
                ))
              ) : (
                <span className="text-xs text-slate-500">No flags</span>
              )}
              {critique.pacingNote && (
                <span className="ml-auto rounded-full border border-sky-500/20 px-2.5 py-1 text-[10px] text-sky-300">
                  Pacing: {critique.pacingNote}
                </span>
              )}
            </div>

            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/40 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  Rewritten 15-Second Hook
                </div>
                <button
                  type="button"
                  onClick={() => void copyHook()}
                  className="flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-2.5 text-[10px] font-medium text-slate-300 hover:bg-slate-800"
                >
                  {copyMessage === 'Hook copied.' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Clipboard className="h-3.5 w-3.5" />
                      Copy Hook
                    </>
                  )}
                </button>
              </div>
              <p className="mt-3 border-l-2 border-slate-600 pl-3 text-[15px] font-medium leading-7 text-slate-100">
                {critique.improvedHook15s || 'No rewritten hook was returned.'}
              </p>
            </div>

            <button
              type="button"
              onClick={props.onProceedToLive}
              className="btn-primary mt-3 flex h-12 w-full items-center justify-between px-4 text-sm font-semibold"
            >
              <span>Rehearse This Pitch Live</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </section>
    </div>
  )
}

function SparkIcon() {
  return <ShieldCheck className="h-4 w-4" />
}

function PreFlightCard({
  personaLabel,
  rubric,
  effectiveStrictLocalOnly,
}: {
  personaLabel: string
  rubric: string[]
  effectiveStrictLocalOnly: boolean
}) {
  return (
    <div className="flex min-h-[470px] flex-col rounded-lg border border-slate-800 bg-slate-950/30 p-5">
      <div className="flex items-center justify-between border-b border-slate-800 pb-4">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
            Pre-Flight Briefing
          </div>
          <h2 className="mt-1 text-lg font-semibold">{personaLabel} Rubric</h2>
        </div>
        <ShieldCheck className="h-5 w-5 text-slate-500" />
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2">
        {rubric.map((axis) => (
          <div key={axis} className="rounded-md border border-slate-800 bg-slate-900/40 px-3 py-3">
            <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-slate-500">
              Evaluation Axis
            </div>
            <div className="mt-1.5 text-sm font-medium text-slate-200">{axis}</div>
          </div>
        ))}
      </div>

      <div className="mt-5">
        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
          Routing Signal
        </div>
        <div className="mt-3 flex items-center gap-2">
          <div className="flex h-10 flex-1 items-center gap-2 rounded-md border border-emerald-400/30 bg-emerald-400/5 px-3">
            <span className="led" />
            <div>
              <div className="font-mono text-[9px] font-semibold text-emerald-300">NANO 4</div>
              <div className="text-[9px] text-slate-500">On-Device</div>
            </div>
          </div>
          <div className="h-px w-5 bg-slate-700" />
          <div
            className={`flex h-10 flex-1 items-center gap-2 rounded-md border px-3 ${
              effectiveStrictLocalOnly
                ? 'border-slate-800 bg-slate-900/30 opacity-50'
                : 'border-sky-500/30 bg-sky-500/5'
            }`}
          >
            <span className={`led ${effectiveStrictLocalOnly ? '' : 'is-cloud'}`} />
            <div>
              <div className={`font-mono text-[9px] font-semibold ${effectiveStrictLocalOnly ? 'text-slate-500' : 'text-sky-300'}`}>
                {effectiveStrictLocalOnly ? 'BLOCKED' : 'CLOUD'}
              </div>
              <div className="text-[9px] text-slate-500">
                {effectiveStrictLocalOnly ? 'No Egress' : 'Fallback'}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-auto rounded-md border border-slate-800 px-3 py-3 text-xs leading-5 text-slate-500">
        {effectiveStrictLocalOnly
          ? 'This run is restricted to local inference. Cloud requests and slide egress remain disabled.'
          : 'Analysis starts locally. If Nano 4 cannot complete the request, the route may escalate to the cloud.'}
      </div>
    </div>
  )
}

function AnalysisSkeleton() {
  return (
    <div aria-live="polite" className="min-h-[470px]">
      <div className="flex h-11 items-center gap-2 border-b border-slate-800 pb-3">
        <LoaderCircle className="h-4 w-4 animate-spin text-emerald-400" />
        <span className="text-xs font-medium text-slate-300">
          Analyzing locally on Gemini Nano 4...
        </span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        {[0, 1].map((item) => (
          <div key={item} className="h-24 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <div className="h-2 w-20 rounded bg-slate-800 animate-pulse" />
            <div className="mt-5 h-8 w-16 rounded bg-slate-800 animate-pulse" />
          </div>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {[0, 1].map((item) => (
          <div key={item} className="h-44 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <div className="h-2 w-24 rounded bg-slate-800 animate-pulse" />
            <div className="mt-5 space-y-3">
              <div className="h-2 w-full rounded bg-slate-800 animate-pulse" />
              <div className="h-2 w-3/4 rounded bg-slate-800 animate-pulse" />
              <div className="h-2 w-5/6 rounded bg-slate-800 animate-pulse" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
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
  const [displayValue, setDisplayValue] = useState(0)

  useEffect(() => {
    const start = performance.now()
    const duration = 420
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplayValue(Math.round(safeValue * eased))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [safeValue])

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-slate-300">{label}</span>
        <span className="font-semibold text-slate-100 tabular-nums">
          {displayValue} <span className="text-slate-500">/100</span>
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
