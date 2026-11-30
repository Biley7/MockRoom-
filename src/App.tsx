import { useCallback, useEffect, useState } from 'react'
import {
  ChevronRight,
  Mic,
  ShieldCheck,
  Sparkles,
  TestTube2,
  UserRound,
} from 'lucide-react'
import TelemetryHUD, {
  type NanoReadiness,
} from './components/TelemetryHUD'
import PrepVault from './components/PrepVault'
import LivePitchRoom from './components/LivePitchRoom'
import { checkLocalNanoStatus } from './lib/hybridAI'
import type {
  DebriefAuditResult,
  JudgePersona,
  LiveFeedbackEvent,
  LiveScorecard,
  PitchCritiqueResult,
  TelemetryEntry,
  TelemetryState,
} from './types/mockroom'

type ActiveTab = 'prep' | 'live' | 'debrief'

interface SessionState {
  pitchScript: string
  critique: PitchCritiqueResult | null
  liveEvents: LiveFeedbackEvent[]
  liveScorecard: LiveScorecard | null
  debrief: DebriefAuditResult | null
}

const TABS: {
  id: ActiveTab
  number: string
  title: string
  subtitle: string
  icon: typeof ShieldCheck
}[] = [
  {
    id: 'prep',
    number: '01',
    title: 'Private Prep Vault',
    subtitle: 'Local',
    icon: ShieldCheck,
  },
  {
    id: 'live',
    number: '02',
    title: 'Live Pitch Room',
    subtitle: 'Voice + Cam',
    icon: Mic,
  },
  {
    id: 'debrief',
    number: '03',
    title: 'Deep Debrief & Drills',
    subtitle: 'Cloud + Sync',
    icon: Sparkles,
  },
]

const PERSONAS: { id: JudgePersona; label: string }[] = [
  { id: 'yc_partner', label: 'YC Partner' },
  { id: 'hackathon_judge', label: 'Hackathon Judge' },
  { id: 'faang_interviewer', label: 'FAANG Interviewer' },
]

function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('prep')
  const [selectedPersona, setSelectedPersona] =
    useState<JudgePersona>('yc_partner')
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  const [simulatedOffline, setSimulatedOffline] = useState(false)
  const strictLocalOnly = simulatedOffline || !isOnline
  const [nanoReadiness, setNanoReadiness] =
    useState<NanoReadiness>('checking')
  const [session, setSession] = useState<SessionState>({
    pitchScript: '',
    critique: null,
    liveEvents: [],
    liveScorecard: null,
    debrief: null,
  })
  const [telemetry, setTelemetry] = useState<TelemetryState>({
    isOnline:
      typeof navigator === 'undefined' ? true : navigator.onLine,
    simulatedOffline: false,
    lastInferenceSource: 'UNKNOWN',
    lastModelUsed: null,
    lastLatencyMs: null,
    localCallsSavedCount: 0,
    cloudCallsCount: 0,
    history: [],
  })

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true)
      setTelemetry((current) => ({ ...current, isOnline: true }))
    }
    const handleOffline = () => {
      setIsOnline(false)
      setTelemetry((current) => ({ ...current, isOnline: false }))
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  const refreshNano = useCallback(async () => {
    try {
      const status = await checkLocalNanoStatus()
      setNanoReadiness(status)
    } catch {
      setNanoReadiness('unavailable')
    }
  }, [])

  useEffect(() => {
    const readinessTimer = window.setTimeout(() => {
      void refreshNano()
    }, 0)
    return () => window.clearTimeout(readinessTimer)
  }, [refreshNano])

  const recordTelemetry = useCallback((entry: TelemetryEntry) => {
    setTelemetry((current) => {
      const alreadyRecorded = current.history.some(
        (item) => item.id === entry.id,
      )
      if (alreadyRecorded) return current

      const history = [entry, ...current.history].slice(0, 100)
      const isSuccessfulLocal =
        entry.inferenceEvent !== false &&
        !entry.uiTest &&
        entry.success &&
        entry.inferenceSource === 'ON_DEVICE'
      const isSuccessfulCloud =
        entry.inferenceEvent !== false &&
        !entry.uiTest &&
        entry.success &&
        entry.inferenceSource === 'IN_CLOUD'

      return {
        ...current,
        lastInferenceSource: entry.uiTest
          ? 'UNKNOWN'
          : entry.inferenceSource,
        lastModelUsed: entry.uiTest
          ? null
          : entry.modelUsed && entry.modelUsed !== 'unknown'
            ? entry.modelUsed
            : null,
        lastLatencyMs: entry.latencyMs,
        localCallsSavedCount:
          current.localCallsSavedCount + (isSuccessfulLocal ? 1 : 0),
        cloudCallsCount:
          current.cloudCallsCount + (isSuccessfulCloud ? 1 : 0),
        history,
      }
    })
  }, [])

  const sendTelemetryPing = () => {
    recordTelemetry({
      id: uniqueId('ui-test'),
      timestamp: Date.now(),
      inferenceSource: 'UNKNOWN',
      modelUsed: '',
      latencyMs: 0,
      executionMode: 'PREFER_ON_DEVICE',
      success: true,
      operationLabel: 'UI/test telemetry ping',
      uiTest: true,
    })
  }

  const toggleOffline = () => {
    setSimulatedOffline((current) => {
      const next = !current
      setTelemetry((telemetryCurrent) => ({
        ...telemetryCurrent,
        simulatedOffline: next,
      }))
      return next
    })
  }

  const activeTabDetails = TABS.find((tab) => tab.id === activeTab)!

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <TelemetryHUD
        isOnline={isOnline}
        simulatedOffline={simulatedOffline}
        strictLocalOnly={strictLocalOnly}
        onToggleOffline={toggleOffline}
        telemetry={telemetry}
        nanoReadiness={nanoReadiness}
        onRefreshNano={() => void refreshNano()}
      />

      <nav
        aria-label="Studio stages"
        className="border-b border-slate-800 bg-slate-950/95"
      >
        <div className="mx-auto grid max-w-[1600px] grid-cols-1 md:grid-cols-3">
          {TABS.map((tab) => {
            const Icon = tab.icon
            const active = tab.id === activeTab
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(tab.id)}
                className={`flex min-h-16 items-center gap-3 border-b px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 md:border-b-0 md:border-r md:border-slate-800 ${
                  active
                    ? 'bg-slate-900 text-slate-100'
                    : 'text-slate-400 hover:bg-slate-900/50 hover:text-slate-200'
                }`}
              >
                <span
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-md border text-xs font-semibold ${
                    active
                      ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                      : 'border-slate-700 bg-slate-900 text-slate-500'
                  }`}
                >
                  {tab.number}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    {tab.title}
                  </span>
                  <span className="mt-0.5 block text-[10px] uppercase tracking-[0.16em] text-slate-500">
                    {tab.subtitle}
                  </span>
                </span>
                {active ? (
                  <Icon className="h-4 w-4 text-emerald-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-700" />
                )}
              </button>
            )
          })}
        </div>
      </nav>

      <main className="mx-auto max-w-[1600px] px-3 py-5 sm:px-5 lg:px-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
              Active Studio
            </div>
            <h1 className="mt-1 text-lg font-semibold text-slate-100">
              {activeTabDetails.title}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeTab !== 'live' && (
              <label className="flex items-center gap-2 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-2">
                <UserRound className="h-4 w-4 text-slate-500" />
                <span className="text-xs text-slate-500">Persona</span>
                <select
                  value={selectedPersona}
                  onChange={(event) =>
                    setSelectedPersona(event.target.value as JudgePersona)
                  }
                  className="border-0 bg-transparent text-xs font-medium text-slate-200 outline-none"
                >
                  {PERSONAS.map((persona) => (
                    <option
                      key={persona.id}
                      value={persona.id}
                      className="bg-slate-900"
                    >
                      {persona.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              onClick={sendTelemetryPing}
              className="flex h-9 items-center gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 px-3 text-xs font-medium text-sky-200 hover:border-sky-400/50 hover:bg-sky-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <TestTube2 className="h-4 w-4" />
              Test Telemetry Ping
            </button>
          </div>
        </div>

        {strictLocalOnly && (
          <div className="mb-4 flex items-center gap-2 rounded-md border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
            <ShieldCheck className="h-4 w-4" />
            Strict local mode is active. Cloud inference is not permitted.
          </div>
        )}

        <section
          className={
            activeTab === 'prep'
              ? 'block'
              : activeTab === 'live'
                ? 'block'
                : 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]'
          }
        >
          <div
            className={
              activeTab === 'prep'
                ? 'min-h-[420px]'
                : 'min-h-[420px] rounded-xl border border-slate-800 bg-slate-900/60 p-5 sm:p-6'
            }
          >
            {activeTab === 'debrief' && (
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                    Stage placeholder
                  </p>
                  <h2 className="mt-1 text-xl font-semibold">
                    {activeTabDetails.title}
                  </h2>
                </div>
                <Sparkles className="h-5 w-5 text-violet-400" />
              </div>
            )}
              {activeTab === 'prep' ? (
                <PrepVault
                  scriptText={session.pitchScript}
                  onScriptChange={(value) =>
                    setSession((current) => ({
                      ...current,
                      pitchScript: value,
                    }))
                  }
                  persona={selectedPersona}
                  onPersonaChange={setSelectedPersona}
                  strictLocalOnly={strictLocalOnly}
                  critiqueResult={session.critique}
                  onCritiqueComplete={(result) =>
                    setSession((current) => ({
                      ...current,
                      critique: result,
                    }))
                  }
                  onRecordTelemetry={recordTelemetry}
                  onProceedToLive={() => setActiveTab('live')}
                />
              ) : (
                activeTab === 'live' ? (
                  <LivePitchRoom
                    persona={selectedPersona}
                    onPersonaChange={setSelectedPersona}
                    scriptText={session.pitchScript}
                    critiqueResult={session.critique}
                    strictLocalOnly={strictLocalOnly}
                    liveEvents={session.liveEvents}
                    onAddLiveEvent={(event) =>
                      setSession((current) => ({
                        ...current,
                        liveEvents: [event, ...current.liveEvents].slice(0, 100),
                      }))
                    }
                    liveScores={session.liveScorecard}
                    onUpdateLiveScores={(scores) =>
                      setSession((current) => ({
                        ...current,
                        liveScorecard: scores,
                      }))
                    }
                    onRecordTelemetry={recordTelemetry}
                    onProceedToDebrief={() => setActiveTab('debrief')}
                    onDisableOfflineSimulation={
                      simulatedOffline ? toggleOffline : undefined
                    }
                    onProceedToPrep={() => setActiveTab('prep')}
                  />
                ) : (
                  <>
                  <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
                    This phase provides the shared studio shell. Full workflow tools
                    for this stage will be added in a later phase.
                  </p>
                  <div className="mt-8 grid gap-3 sm:grid-cols-2">
                    {[
                      ['Pitch script', session.pitchScript ? 'Present' : 'Not set'],
                      ['Pitch critique', session.critique ? 'Generated' : 'Not generated'],
                      ['Live feedback events', String(session.liveEvents.length)],
                      ['Live scorecard', session.liveScorecard ? 'Present' : 'Not set'],
                      ['Debrief audit', session.debrief ? 'Generated' : 'Not generated'],
                      ['Judge persona', selectedPersona.replaceAll('_', ' ')],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        className="rounded-lg border border-slate-800 bg-slate-950/50 px-4 py-3"
                      >
                        <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-slate-500">
                          {label}
                        </div>
                        <div className="mt-1 text-sm font-medium text-slate-200">
                          {value}
                        </div>
                      </div>
                    ))}
                  </div>
                  </>
                )
              )}
          </div>

          {activeTab === 'debrief' && (
            <aside className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                Session context
              </div>
              <div className="mt-3 space-y-2 text-xs text-slate-400">
                <div className="flex justify-between border-b border-slate-800 pb-2">
                  <span>Script</span>
                  <span className="text-slate-200">{session.pitchScript ? 'Ready' : 'Empty'}</span>
                </div>
                <div className="flex justify-between border-b border-slate-800 pb-2">
                  <span>Feedback</span>
                  <span className="text-slate-200">{session.liveEvents.length}</span>
                </div>
                <div className="flex justify-between border-b border-slate-800 pb-2">
                  <span>Scorecard</span>
                  <span className="text-slate-200">{session.liveScorecard ? 'Ready' : 'Empty'}</span>
                </div>
                <div className="flex justify-between">
                  <span>Audit</span>
                  <span className="text-slate-200">{session.debrief ? 'Ready' : 'Empty'}</span>
                </div>
              </div>
            </aside>
          )}
        </section>
      </main>
    </div>
  )
}

export default App
