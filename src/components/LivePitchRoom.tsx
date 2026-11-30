import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CameraOff,
  Mic,
  Send,
  ShieldCheck,
  Square,
  WifiOff,
} from 'lucide-react'
import { createLivePitchSession } from '../lib/liveCoach'
import type {
  JudgePersona,
  LiveFeedbackEvent,
  LiveScorecard,
  PitchCritiqueResult,
  TelemetryEntry,
} from '../types/mockroom'
import type { LivePitchSessionController } from '../lib/liveCoach'

export interface LivePitchRoomProps {
  persona: JudgePersona
  onPersonaChange: (persona: JudgePersona) => void
  scriptText: string
  critiqueResult: PitchCritiqueResult | null
  strictLocalOnly: boolean
  liveEvents: LiveFeedbackEvent[]
  onAddLiveEvent: (event: LiveFeedbackEvent) => void
  liveScores: LiveScorecard | null
  onUpdateLiveScores: (scores: LiveScorecard) => void
  onRecordTelemetry: (entry: TelemetryEntry) => void
  onProceedToDebrief: () => void
  onDisableOfflineSimulation?: () => void
  onProceedToPrep?: () => void
}

type SessionStatus =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'paused'
  | 'ended'
  | 'error'

const PERSONAS: { id: JudgePersona; label: string }[] = [
  { id: 'yc_partner', label: 'YC Partner' },
  { id: 'hackathon_judge', label: 'Hackathon Technical Judge' },
  { id: 'faang_interviewer', label: 'FAANG Interviewer' },
]

const LIVE_MODEL_ID = 'gemini-3.1-flash-live-preview'

function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not encode the webcam frame.'))
        return
      }
      const comma = reader.result.indexOf(',')
      if (comma < 0) {
        reject(new Error('Could not encode the webcam frame.'))
        return
      }
      resolve(reader.result.slice(comma + 1))
    }
    reader.onerror = () => reject(new Error('Could not read the webcam frame.'))
    reader.readAsDataURL(blob)
  })
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return 'Time unavailable'
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function validateScores(scores: unknown): scores is LiveScorecard {
  if (typeof scores !== 'object' || scores === null) return false
  const value = scores as Record<string, unknown>
  return ['clarity', 'confidence', 'technicalDepth', 'persuasion'].every(
    (key) =>
      typeof value[key] === 'number' &&
      Number.isInteger(value[key]) &&
      (value[key] as number) >= 0 &&
      (value[key] as number) <= 100,
  )
}

export default function LivePitchRoom(props: LivePitchRoomProps) {
  const [status, setStatus] = useState<SessionStatus>('idle')
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [cameraEnabled, setCameraEnabled] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [nudgeText, setNudgeText] = useState('')
  const [nudgeError, setNudgeError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [isStopping, setIsStopping] = useState(false)

  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const controllerRef = useRef<LivePitchSessionController | null>(null)
  const cameraStreamRef = useRef<MediaStream | null>(null)
  const frameTimerRef = useRef<number | null>(null)
  const frameInProgressRef = useRef(false)
  const sessionStartRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const stopInProgressRef = useRef(false)

  const actuallyOffline =
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  const personaLocked = status === 'connecting' || status === 'live'

  const stopFrameCapture = () => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current)
      frameTimerRef.current = null
    }
    frameInProgressRef.current = false
  }

  const stopCamera = () => {
    stopFrameCapture()
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop())
    cameraStreamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }

  useEffect(() => {
    mountedRef.current = true
    const video = videoRef.current
    const controller = () => controllerRef.current
    return () => {
      mountedRef.current = false
      stopFrameCapture()
      cameraStreamRef.current?.getTracks().forEach((track) => track.stop())
      cameraStreamRef.current = null
      if (video) video.srcObject = null
      if (controller()) {
        void controller()?.stopSession().catch(() => {
          // Best-effort cleanup during unmount.
        })
      }
      controllerRef.current = null
    }
  }, [])

  const captureFrame = useCallback(async () => {
    if (
      frameInProgressRef.current ||
      status !== 'live' ||
      !cameraEnabled ||
      !controllerRef.current
    ) {
      return
    }

    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas || video.readyState < 2) return

    frameInProgressRef.current = true
    try {
      const sourceWidth = video.videoWidth
      const sourceHeight = video.videoHeight
      if (sourceWidth < 1 || sourceHeight < 1) return

      const targetWidth = 640
      const targetHeight = 360
      const sourceRatio = sourceWidth / sourceHeight
      const targetRatio = targetWidth / targetHeight
      let sx = 0
      let sy = 0
      let sw = sourceWidth
      let sh = sourceHeight
      if (sourceRatio > targetRatio) {
        sw = sourceHeight * targetRatio
        sx = (sourceWidth - sw) / 2
      } else {
        sh = sourceWidth / targetRatio
        sy = (sourceHeight - sh) / 2
      }

      canvas.width = targetWidth
      canvas.height = targetHeight
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(
        video,
        sx,
        sy,
        sw,
        sh,
        0,
        0,
        targetWidth,
        targetHeight,
      )

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) =>
            result
              ? resolve(result)
              : reject(new Error('The webcam frame could not be converted.')),
          'image/jpeg',
          0.7,
        )
      })
      const base64Jpeg = await blobToBase64(blob)
      if (
        mountedRef.current &&
        cameraEnabled &&
        status === 'live' &&
        controllerRef.current
      ) {
        await controllerRef.current.sendWebcamFrame(base64Jpeg)
      }
    } catch (error) {
      if (mountedRef.current) {
        setCameraError(
          error instanceof Error
            ? error.message
            : 'A webcam frame could not be sent.',
        )
      }
    } finally {
      frameInProgressRef.current = false
    }
  }, [cameraEnabled, status])

  useEffect(() => {
    if (status !== 'live' || !cameraEnabled) {
      stopFrameCapture()
      return
    }
    void captureFrame()
    frameTimerRef.current = window.setInterval(() => {
      void captureFrame()
    }, 2500)
    return stopFrameCapture
  }, [status, cameraEnabled, captureFrame])

  const toggleCamera = async () => {
    if (cameraEnabled) {
      stopCamera()
      setCameraEnabled(false)
      setCameraError(null)
      return
    }

    setCameraError(null)
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('This browser does not support camera capture.')
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
        },
        audio: false,
      })
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      cameraStreamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => undefined)
      }
      setCameraEnabled(true)
    } catch (error) {
      if (error instanceof DOMException) {
        if (error.name === 'NotAllowedError') {
          setCameraError('Camera permission was denied.')
        } else if (error.name === 'NotFoundError') {
          setCameraError('No compatible camera was found.')
        } else if (error.name === 'NotReadableError') {
          setCameraError('The camera is unavailable or already in use.')
        } else {
          setCameraError('The camera could not be started.')
        }
      } else {
        setCameraError('The camera could not be started.')
      }
    }
  }

  const startSession = async () => {
    if (props.strictLocalOnly) {
      setActionError(
        'Strict local-only mode blocks Live Voice + Camera. Return to hybrid mode before starting.',
      )
      return
    }
    if (!navigator.onLine) {
      setActionError('Internet connection required. Reconnect before starting Live mode.')
      return
    }
    if (
      status === 'connecting' ||
      status === 'live' ||
      controllerRef.current
    ) {
      return
    }

    setActionError(null)
    setStatusMessage(null)
    setStatus('connecting')
    sessionStartRef.current = Date.now()

    let pitchContext = ''
    if (props.scriptText.trim()) pitchContext = props.scriptText.trim()
    if (props.critiqueResult?.improvedHook15s.trim()) {
      pitchContext += `${pitchContext ? '\n\n' : ''}Supplementary improved 15-second hook:\n${props.critiqueResult.improvedHook15s.trim()}`
    }

    try {
      const controller = await createLivePitchSession({
        persona: props.persona,
        pitchContext: pitchContext || undefined,
        onFeedbackEvent: (event) => {
          if (!mountedRef.current) return
          props.onAddLiveEvent(event)
        },
        onScoreUpdate: (scores) => {
          if (!mountedRef.current || !validateScores(scores)) return
          props.onUpdateLiveScores(scores)
        },
        onStatusChange: (nextStatus, errorMessage) => {
          if (!mountedRef.current) return
          setStatus(nextStatus)
          setStatusMessage(errorMessage ?? null)
        },
      })
      if (!mountedRef.current) {
        await controller.stopSession()
        return
      }
      controllerRef.current = controller
      props.onRecordTelemetry({
        id: uniqueId('live-session-start'),
        timestamp: Date.now(),
        inferenceSource: 'IN_CLOUD',
        modelUsed: LIVE_MODEL_ID,
        latencyMs: 0,
        executionMode: 'ONLY_IN_CLOUD',
        success: true,
        operationLabel: 'Live session start',
        inferenceEvent: false,
      })
    } catch (error) {
      controllerRef.current = null
      if (mountedRef.current) {
        setStatus('error')
        setStatusMessage(
          error instanceof Error
            ? error.message
            : 'Live session initialization failed.',
        )
        props.onRecordTelemetry({
          id: uniqueId('live-session-start'),
          timestamp: Date.now(),
          inferenceSource: 'IN_CLOUD',
          modelUsed: LIVE_MODEL_ID,
          latencyMs: 0,
          executionMode: 'ONLY_IN_CLOUD',
          success: false,
          operationLabel: 'Live session start failed',
          inferenceEvent: false,
        })
      }
    }
  }

  const endSession = async () => {
    if (stopInProgressRef.current) return
    stopInProgressRef.current = true
    setIsStopping(true)
    setActionError(null)
    stopFrameCapture()
    stopCamera()
    setCameraEnabled(false)

    let cleanupFailed = false
    const controller = controllerRef.current
    controllerRef.current = null
    if (controller) {
      try {
        await controller.stopSession()
      } catch (error) {
        cleanupFailed = true
        setActionError(
          error instanceof Error
            ? error.message
            : 'Live session cleanup encountered an error.',
        )
        setStatus('error')
      }
    } else {
      setStatus('ended')
    }

    if (!cleanupFailed) setStatus('ended')
    const durationMs =
      sessionStartRef.current === null
        ? 0
        : Math.max(0, Date.now() - sessionStartRef.current)
    props.onRecordTelemetry({
      id: uniqueId('live-session-end'),
      timestamp: Date.now(),
      inferenceSource: 'IN_CLOUD',
      modelUsed: LIVE_MODEL_ID,
      latencyMs: durationMs,
      executionMode: 'ONLY_IN_CLOUD',
      success: !cleanupFailed,
      operationLabel: 'Live session ended',
      inferenceEvent: false,
    })
    sessionStartRef.current = null
    stopInProgressRef.current = false
    setIsStopping(false)

    if (!cleanupFailed) props.onProceedToDebrief()
  }

  const sendNudge = async (event: FormEvent) => {
    event.preventDefault()
    const text = nudgeText.trim()
    if (!text) {
      setNudgeError('Enter a text instruction for the AI judge.')
      return
    }
    if (status !== 'live' || !controllerRef.current) {
      setNudgeError('The Live session must be active before sending a nudge.')
      return
    }
    setNudgeError(null)
    try {
      await controllerRef.current.sendTextNudge(text)
      setNudgeText('')
    } catch (error) {
      setNudgeError(
        error instanceof Error
          ? error.message
          : 'The text nudge could not be sent.',
      )
    }
  }

  const statusLabel =
    status === 'live'
      ? 'LIVE'
      : status === 'connecting'
        ? 'CONNECTING'
        : status === 'paused'
          ? 'PAUSED'
          : status === 'error'
            ? 'ERROR'
            : status === 'ended'
              ? 'ENDED'
              : 'READY'

  const statusClass =
    status === 'live'
      ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
      : status === 'connecting'
        ? 'border-amber-400/30 bg-amber-400/10 text-amber-300'
        : status === 'error'
          ? 'border-red-400/30 bg-red-400/10 text-red-300'
          : status === 'paused'
            ? 'border-slate-600 bg-slate-800 text-slate-300'
            : 'border-slate-700 bg-slate-900 text-slate-400'

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(460px,0.95fr)_minmax(480px,1.05fr)]">
      {props.strictLocalOnly ? (
        <div
          role="alert"
          className="xl:col-span-2 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3"
        >
          <div className="flex max-w-2xl items-start gap-3">
            <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div>
              <div className="text-sm font-semibold text-amber-200">
                Live Voice + Camera requires cloud connectivity.
              </div>
              <p className="mt-1 text-xs leading-5 text-slate-400">
                Gemini Live uses cloud streaming and cannot run in strict local-only
                mode. Your preparation script remains available in the Prep Vault.
              </p>
              {actuallyOffline && (
                <div className="mt-2 text-xs font-semibold text-slate-300">
                  Internet connection required
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {props.onDisableOfflineSimulation && (
              <button
                type="button"
                onClick={props.onDisableOfflineSimulation}
                className="rounded-md border border-amber-400/30 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-400/10"
              >
                Return to Hybrid Mode
              </button>
            )}
            {props.onProceedToPrep && (
              <button
                type="button"
                onClick={props.onProceedToPrep}
                className="flex items-center gap-2 rounded-md border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Private Prep Vault
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="xl:col-span-2 flex items-center gap-2 rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-xs text-sky-300">
          <ShieldCheck className="h-4 w-4" />
          Cloud execution: Gemini Live Voice + Camera
        </div>
      )}

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="mb-4">
          <div className="mb-2 text-xs font-medium text-slate-300">Judge persona</div>
          <div className="flex flex-wrap gap-2">
            {PERSONAS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={props.persona === item.id}
                disabled={personaLocked}
                onClick={() => props.onPersonaChange(item.id)}
                className={`rounded-full border px-3 py-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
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

        <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
            Pitch context
          </div>
          {props.scriptText.trim() ? (
            <p className="mt-2 line-clamp-4 text-xs leading-5 text-slate-300">
              {props.scriptText.trim()}
            </p>
          ) : (
            <p className="mt-2 text-xs text-slate-500">
              No pitch script is available.
            </p>
          )}
          {props.critiqueResult?.improvedHook15s && (
            <div className="mt-3 border-t border-slate-800 pt-3">
              <span className="text-[10px] uppercase text-slate-500">Improved hook</span>
              <p className="mt-1 text-xs leading-5 text-emerald-200">
                {props.critiqueResult.improvedHook15s}
              </p>
            </div>
          )}
        </div>

        <div className="mt-4 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
          <div className="flex h-56 items-center justify-center sm:h-64">
            {cameraEnabled ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center text-slate-600">
                <CameraOff className="h-8 w-8" />
                <span className="mt-2 text-xs">Camera preview off</span>
              </div>
            )}
          </div>
          <canvas ref={canvasRef} className="hidden" />
          <div className="flex items-center justify-between border-t border-slate-800 px-3 py-2.5">
            <div className={`flex items-center gap-2 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${statusClass}`}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status === 'live'
                    ? 'bg-emerald-400'
                    : status === 'connecting'
                      ? 'animate-pulse bg-amber-400'
                      : status === 'error'
                        ? 'bg-red-400'
                        : 'bg-slate-500'
                }`}
              />
              {statusLabel}
            </div>
            {cameraEnabled && (
              <span className="flex items-center gap-1.5 text-[10px] font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                Camera active
              </span>
            )}
          </div>
        </div>
        {(statusMessage || actionError) && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-200">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            {actionError ?? statusMessage}
          </div>
        )}
        {cameraError && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />
            {cameraError}
          </div>
        )}

        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {status === 'idle' || status === 'ended' || status === 'error' ? (
            <button
              type="button"
              onClick={() => void startSession()}
              disabled={props.strictLocalOnly || !navigator.onLine}
              className="flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 text-sm font-semibold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Mic className="h-4 w-4" />
              Start Live Pitch Room
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void endSession()}
              disabled={isStopping}
              className="flex h-11 items-center justify-center gap-2 rounded-lg border border-red-400/30 bg-red-400/10 px-4 text-sm font-semibold text-red-200 hover:bg-red-400/15 disabled:opacity-50"
            >
              <Square className="h-4 w-4" />
              End & Debrief →
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleCamera()}
            className={`flex h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium ${
              cameraEnabled
                ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'
                : 'border-slate-700 bg-slate-950/40 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {cameraEnabled ? (
              <>
                <CameraOff className="h-4 w-4" />
                Camera OFF
              </>
            ) : (
              <>
                <Camera className="h-4 w-4" />
                Camera ON
              </>
            )}
          </button>
        </div>

        <form onSubmit={(event) => void sendNudge(event)} className="mt-3 flex gap-2">
          <input
            value={nudgeText}
            onChange={(event) => setNudgeText(event.target.value)}
            placeholder="Send a quick instruction to your AI judge..."
            className="h-10 min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-3 text-xs text-slate-100 outline-none placeholder:text-slate-600 focus:border-sky-400/60"
          />
          <button
            type="submit"
            disabled={status !== 'live'}
            className="flex h-10 items-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-3 text-xs font-medium text-sky-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </form>
        {nudgeError && (
          <div className="mt-2 text-[11px] text-red-300">{nudgeError}</div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="border-b border-slate-800 pb-4">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-sky-400">
            Live AI Judge
          </p>
          <h2 className="mt-1 text-lg font-semibold">Function-Calling Telemetry</h2>
        </div>

        <div className="mt-4">
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
            Live Rubric
          </div>
          {props.liveScores ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <ScoreMeter label="Clarity" value={props.liveScores.clarity} />
              <ScoreMeter label="Confidence" value={props.liveScores.confidence} />
              <ScoreMeter label="Technical Depth" value={props.liveScores.technicalDepth} />
              <ScoreMeter label="Persuasion" value={props.liveScores.persuasion} />
            </div>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-4 text-xs text-slate-500">
              No score updates yet. Gemini will update the rubric when it has enough evidence.
            </div>
          )}
        </div>

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Real-Time Feedback
            </div>
            {props.liveEvents.length > 0 && (
              <div className="text-[10px] text-slate-500">
                {props.liveEvents.length} event{props.liveEvents.length === 1 ? '' : 's'}
              </div>
            )}
          </div>
          {props.liveEvents.length === 0 ? (
            <div className="flex min-h-48 flex-col items-center justify-center rounded-lg border border-slate-800 bg-slate-950/40 px-4 text-center">
              <Mic className="h-5 w-5 text-slate-600" />
              <p className="mt-2 text-xs text-slate-500">
                Live feedback events will appear here after Gemini calls the feedback tool.
              </p>
            </div>
          ) : (
            <div className="max-h-[520px] space-y-2 overflow-y-auto pr-1">
              {[...props.liveEvents]
                .sort((a, b) => b.timestamp - a.timestamp)
                .slice(0, 30)
                .map((event) => (
                  <FeedbackCard key={event.id} event={event} />
                ))}
            </div>
          )}
        </div>

        {props.liveEvents.length > 0 && status === 'live' && (
          <button
            type="button"
            onClick={() => void endSession()}
            className="mt-4 flex items-center gap-2 text-xs font-semibold text-sky-300 hover:text-sky-200"
          >
            Continue to Debrief
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </section>
    </div>
  )
}

function ScoreMeter({ label, value }: { label: string; value: number }) {
  const valid =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : 0
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className="font-semibold text-slate-100">
          {typeof value === 'number' && Number.isFinite(value)
            ? `${Math.round(value)}`
            : '—'}{' '}
          <span className="text-slate-500">/100</span>
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full bg-sky-400"
          style={{ width: `${valid}%` }}
        />
      </div>
    </div>
  )
}

function FeedbackCard({ event }: { event: LiveFeedbackEvent }) {
  const severityClass =
    event.severity === 'positive'
      ? 'border-emerald-400/20 bg-emerald-400/5 text-emerald-300'
      : event.severity === 'warning'
        ? 'border-amber-400/20 bg-amber-400/5 text-amber-300'
        : 'border-red-400/20 bg-red-400/5 text-red-300'
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <span className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-300">
            {event.category}
          </span>
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${severityClass}`}
          >
            {event.severity}
          </span>
        </div>
        <span className="text-[10px] text-slate-500">
          {formatTimestamp(event.timestamp)}
        </span>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-300">{event.tip}</p>
    </div>
  )
}
