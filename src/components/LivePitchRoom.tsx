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
  Camera,
  CameraOff,
  Mic,
  Radio,
  Send,
  Square,
  Volume2,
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
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [nudgeText, setNudgeText] = useState('')
  const [nudgeError, setNudgeError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [isStopping, setIsStopping] = useState(false)
  const [sessionElapsedSeconds, setSessionElapsedSeconds] = useState(0)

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
    setCameraStream(null)
    if (videoRef.current) videoRef.current.srcObject = null
  }

  useEffect(() => {
    if (!videoRef.current || !cameraStream) return
    videoRef.current.srcObject = cameraStream
    void videoRef.current.play()
  }, [cameraStream])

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

  useEffect(() => {
    if (status !== 'live') {
      return
    }
    const updateTimer = () => {
      setSessionElapsedSeconds(
        sessionStartRef.current
          ? Math.max(0, Math.floor((Date.now() - sessionStartRef.current) / 1000))
          : 0,
      )
    }
    updateTimer()
    const timer = window.setInterval(updateTimer, 1000)
    return () => window.clearInterval(timer)
  }, [status])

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
      setCameraStream(stream)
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

  const personaLabel =
    props.persona === 'yc_partner'
      ? 'YC Partner'
      : props.persona === 'hackathon_judge'
        ? 'Technical Judge'
        : 'FAANG Interviewer'
  const judgePresence =
    status === 'live'
      ? 'Listening'
      : status === 'connecting'
        ? 'Connecting'
        : 'Standby'
  const formatSessionTime = (seconds: number) =>
    `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`

  return (
    <div className="grid h-[calc(100vh-96px)] min-h-[620px] gap-4 xl:grid-cols-[65%_35%]">
      {props.strictLocalOnly ? (
        <div
          role="alert"
          className="col-span-full mb-3 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3"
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
        null
      )}

      <section className="min-h-0">
        <div className="relative mx-auto aspect-video w-full overflow-hidden rounded-2xl border border-slate-800 bg-black">
          <span className="pointer-events-none absolute left-3 top-3 z-10 h-5 w-5 border-l border-t border-white/30" />
          <span className="pointer-events-none absolute right-3 top-3 z-10 h-5 w-5 border-r border-t border-white/30" />
          <span className="pointer-events-none absolute bottom-3 left-3 z-10 h-5 w-5 border-b border-l border-white/30" />
          <span className="pointer-events-none absolute bottom-3 right-3 z-10 h-5 w-5 border-b border-r border-white/30" />

          <div className="absolute left-1/2 top-[12%] z-20 -translate-x-1/2">
            <div className="flex h-9 items-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-black/55 px-3 shadow-lg backdrop-blur-md">
              <span className={`led ${status === 'live' ? 'is-live' : status === 'connecting' ? 'is-processing' : ''}`} />
              <span className="text-[10px] font-medium text-white/90">{personaLabel}</span>
              <span className="h-3 border-l border-white/10" />
              <div className="flex h-4 items-center gap-0.5" aria-label={judgePresence}>
                {[7, 11, 6, 13, 8].map((height, index) => (
                  <span
                    key={index}
                    className={`w-0.5 rounded-full bg-white/70 ${status === 'live' ? 'animate-pulse' : ''}`}
                    style={{ height: status === 'live' ? `${height}px` : '4px' }}
                  />
                ))}
              </div>
              <span className="font-mono text-[8px] uppercase text-white/60">
                {status === 'live' ? 'Listening' : status === 'connecting' ? 'Connecting' : 'Standby'}
              </span>
              {status === 'live' && (
                <>
                  <span className="h-3 border-l border-red-400/40" />
                  <span className="font-mono text-[9px] font-semibold text-red-400">ON AIR</span>
                  <span className="font-mono text-[9px] tabular-nums text-white/80">
                    {formatSessionTime(sessionElapsedSeconds)}
                  </span>
                </>
              )}
            </div>
          </div>

          {cameraStream ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="absolute inset-0 z-10 h-full w-full scale-x-[-1] object-cover"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-600">
              <CameraOff className="h-8 w-8" />
              <span className="mt-2 text-xs">Camera preview off</span>
            </div>
          )}
          <canvas ref={canvasRef} className="hidden" />

          <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-black/70 p-1.5 shadow-2xl backdrop-blur-xl">
            <div
              aria-label={status === 'live' ? 'Microphone audio active' : 'Microphone standby'}
              className="grid h-10 w-10 place-items-center rounded-full border border-white/10 text-white/80"
            >
              <Mic className="h-4 w-4" />
            </div>
            <button
              type="button"
              onClick={() => void toggleCamera()}
              aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
              className={`grid h-10 w-10 place-items-center rounded-full border transition ${
                cameraEnabled
                  ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                  : 'border-white/10 text-white/70 hover:bg-white/10'
              }`}
            >
              {cameraEnabled ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
            </button>
            {status === 'idle' || status === 'ended' || status === 'error' ? (
              <button
                type="button"
                onClick={() => void startSession()}
                disabled={props.strictLocalOnly || !navigator.onLine}
                className="flex h-10 items-center gap-2 rounded-full bg-red-500 px-4 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Radio className="h-3.5 w-3.5" />
                Start Live Pitch
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void endSession()}
                disabled={isStopping}
                className="flex h-10 items-center gap-2 rounded-full bg-red-500 px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5" />
                End Session
              </button>
            )}
            <div className="hidden h-10 items-center gap-1.5 border-l border-white/10 px-3 font-mono text-[8px] text-white/60 md:flex">
              <span className="led is-cloud" />
              <span>Streaming Audio + Frames</span>
              <span className="text-sky-300">Cloud Live</span>
            </div>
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

        <form onSubmit={(event) => void sendNudge(event)} className="mt-3 flex h-11 items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 focus-within:border-slate-600">
          <Volume2 className="h-4 w-4 shrink-0 text-slate-500" />
          <input
            value={nudgeText}
            onChange={(event) => setNudgeText(event.target.value)}
            placeholder="Nudge the judge or ask a quiet follow-up..."
            className="h-full min-w-0 flex-1 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-600"
          />
          <kbd className="hidden rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[8px] text-slate-500 sm:block">ENTER</kbd>
          <button
            type="submit"
            disabled={status !== 'live'}
            className="grid h-7 w-7 place-items-center rounded-md text-sky-300 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Send quick nudge"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
        {nudgeError && (
          <div className="mt-2 text-[11px] text-red-300">{nudgeError}</div>
        )}
      </section>

      <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-800 px-4">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
              Live Judge Telemetry
            </div>
          </div>
          <span className={`led ${status === 'live' ? 'is-live' : ''}`} />
        </div>

        <div className="shrink-0 border-b border-slate-800 p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Live Rubric
            </span>
            <span className="font-mono text-[8px] text-slate-600">update_live_scores</span>
          </div>
          {props.liveScores ? (
            <div className="space-y-3">
              <ScoreMeter label="Clarity" value={props.liveScores.clarity} />
              <ScoreMeter label="Confidence" value={props.liveScores.confidence} />
              <ScoreMeter label="Technical Depth" value={props.liveScores.technicalDepth} />
              <ScoreMeter label="Persuasion" value={props.liveScores.persuasion} />
            </div>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-3 text-xs leading-5 text-slate-500">
              Waiting for the first score update.
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col p-4">
          <div className="mb-3 flex shrink-0 items-center justify-between">
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Coaching Cue Stream
            </div>
            {props.liveEvents.length > 0 && (
              <div className="font-mono text-[9px] text-slate-500 tabular-nums">
                {props.liveEvents.length} CUES
              </div>
            )}
          </div>
          {props.liveEvents.length === 0 ? (
            <div className="grid min-h-48 flex-1 place-items-center rounded-lg border border-dashed border-slate-800 bg-slate-950/20 px-5 text-center">
              <div>
                <Mic className="mx-auto h-5 w-5 text-slate-600" />
                <p className="mt-3 text-xs leading-5 text-slate-500">
                  Live tool-call scores and timestamped judge notes will stream here automatically.
                </p>
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {[...props.liveEvents]
                .sort((a, b) => b.timestamp - a.timestamp)
                .slice(0, 30)
                .map((event) => (
                  <FeedbackCard key={event.id} event={event} />
                ))}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

function ScoreMeter({ label, value }: { label: string; value: number }) {
  const valid =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : 0
  const [pulse, setPulse] = useState(false)
  const previousValue = useRef(valid)

  useEffect(() => {
    if (previousValue.current === valid) return
    previousValue.current = valid
    setPulse(true)
    const timer = window.setTimeout(() => setPulse(false), 400)
    return () => window.clearTimeout(timer)
  }, [valid])

  return (
    <div
      className={`rounded-md border p-2.5 transition-opacity ${
        pulse
          ? 'border-sky-400/40 bg-sky-500/10'
          : 'border-slate-800 bg-slate-950/40'
      }`}
    >
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono font-semibold text-slate-100 tabular-nums">
          {typeof value === 'number' && Number.isFinite(value)
            ? `${Math.round(value)}`
            : '—'}{' '}
          <span className="text-slate-500">/100</span>
        </span>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full bg-sky-400 transition-[width] duration-[220ms]"
          style={{
            width: `${valid}%`,
            transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
          }}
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
