import { useCallback, useEffect, useState } from 'react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import {
  Aperture,
  ArrowRight,
  BarChart3,
  ChevronRight,
  Cloud,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Mic2,
  Sparkles,
  Volume2,
} from 'lucide-react'
import TelemetryHUD, { type NanoReadiness } from './components/TelemetryHUD'
import PrepVault from './components/PrepVault'
import LivePitchRoom from './components/LivePitchRoom'
import DebriefStudio from './components/DebriefStudio'
import {
  auth,
  signInAsGuest,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase'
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

const TABS = [
  { id: 'prep' as const, number: '01', title: 'Prep Vault', subtitle: 'Local-First', purpose: 'Iterate scripts privately before going live', icon: ShieldCheck },
  { id: 'live' as const, number: '02', title: 'Live Pitch Room', subtitle: 'Voice + Cam', purpose: 'Pitch in real time to an active AI judge panel', icon: Mic2 },
  { id: 'debrief' as const, number: '03', title: 'Deep Debrief', subtitle: 'Audit + Drills', purpose: 'Review the verdict and sharpen objections', icon: Sparkles },
]

const PERSONAS: { id: JudgePersona; label: string; flavor: string }[] = [
  { id: 'yc_partner', label: 'YC Partner', flavor: 'Market size, traction & sharp hooks' },
  { id: 'hackathon_judge', label: 'Hackathon Judge', flavor: 'Architecture, demo clarity & impact' },
  { id: 'faang_interviewer', label: 'FAANG Interviewer', flavor: 'System depth, trade-offs & precision' },
]

function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path fill="#4285F4" d="M21.35 12.2c0-.74-.07-1.45-.2-2.14H12v4.04h5.24a4.48 4.48 0 0 1-1.94 2.94v2.52h3.14c1.84-1.7 2.91-4.2 2.91-7.36Z"/>
      <path fill="#34A853" d="M12 22c2.62 0 4.82-.87 6.43-2.44l-3.14-2.52c-.87.58-1.98.93-3.29.93-2.53 0-4.67-1.71-5.44-4.01H3.31v2.59A10 10 0 0 0 12 22Z"/>
      <path fill="#FBBC05" d="M6.56 13.96A6 6 0 0 1 6.24 12c0-.68.12-1.34.32-1.96V7.45H3.31A10 10 0 0 0 2 12c0 1.62.39 3.16 1.31 4.55l3.25-2.59Z"/>
      <path fill="#EA4335" d="M12 5.03c1.43 0 2.7.49 3.71 1.45l2.78-2.78A9.6 9.6 0 0 0 12 1.96a10 10 0 0 0-8.69 5.49l3.25 2.59C7.33 6.74 9.47 5.03 12 5.03Z"/>
    </svg>
  )
}

function App() {
  const [entered, setEntered] = useState(false)
  const [activeTab, setActiveTab] = useState<ActiveTab>('prep')
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('mockroom-theme') === 'dark' ? 'dark' : 'light',
  )
  const [selectedPersona, setSelectedPersona] = useState<JudgePersona>('yc_partner')
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine)
  const [simulatedOffline, setSimulatedOffline] = useState(false)
  const [nanoReadiness, setNanoReadiness] = useState<NanoReadiness>('checking')
  const [telemetryLogOpen, setTelemetryLogOpen] = useState(false)
  const [user, setUser] = useState<User | null>(auth?.currentUser ?? null)
  const [authLoading, setAuthLoading] = useState(false)
  const strictLocalOnly = simulatedOffline || !isOnline
  const [session, setSession] = useState<SessionState>({
    pitchScript: '', critique: null, liveEvents: [], liveScorecard: null, debrief: null,
  })
  const [telemetry, setTelemetry] = useState<TelemetryState>({
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
    simulatedOffline: false,
    lastInferenceSource: 'UNKNOWN',
    lastModelUsed: null,
    lastLatencyMs: null,
    localCallsSavedCount: 0,
    cloudCallsCount: 0,
    history: [],
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('mockroom-theme', theme)
  }, [theme])

  useEffect(() => {
    if (!auth) return
    return onAuthStateChanged(auth, setUser)
  }, [])

  useEffect(() => {
    const handleOnline = () => { setIsOnline(true); setTelemetry(c => ({ ...c, isOnline: true })) }
    const handleOffline = () => { setIsOnline(false); setTelemetry(c => ({ ...c, isOnline: false })) }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => { window.removeEventListener('online', handleOnline); window.removeEventListener('offline', handleOffline) }
  }, [])

  const refreshNano = useCallback(async () => {
    try { setNanoReadiness(await checkLocalNanoStatus()) } catch { setNanoReadiness('unavailable') }
  }, [])

  useEffect(() => { void refreshNano() }, [refreshNano])

  const recordTelemetry = useCallback((entry: TelemetryEntry) => {
    setTelemetry(current => {
      if (current.history.some(item => item.id === entry.id)) return current
      const local = entry.inferenceEvent !== false && !entry.uiTest && entry.success && entry.inferenceSource === 'ON_DEVICE'
      const cloud = entry.inferenceEvent !== false && !entry.uiTest && entry.success && entry.inferenceSource === 'IN_CLOUD'
      return {
        ...current,
        lastInferenceSource: entry.uiTest ? 'UNKNOWN' : entry.inferenceSource,
        lastModelUsed: entry.uiTest ? null : entry.modelUsed || null,
        lastLatencyMs: entry.latencyMs,
        localCallsSavedCount: current.localCallsSavedCount + (local ? 1 : 0),
        cloudCallsCount: current.cloudCallsCount + (cloud ? 1 : 0),
        history: [entry, ...current.history].slice(0, 100),
      }
    })
  }, [])

  const sendTelemetryPing = () => recordTelemetry({
    id: uniqueId('ui-test'), timestamp: Date.now(), inferenceSource: 'UNKNOWN',
    modelUsed: '', latencyMs: 0, executionMode: 'PREFER_ON_DEVICE',
    success: true, operationLabel: 'UI/test telemetry ping', uiTest: true,
  })

  const toggleOffline = () => setSimulatedOffline(current => {
    const next = !current
    setTelemetry(c => ({ ...c, simulatedOffline: next }))
    return next
  })

  const runAuthAction = async (action: () => Promise<unknown>) => {
    if (!auth) return
    setAuthLoading(true)
    try { await action(); setEntered(true) } finally { setAuthLoading(false) }
  }

  const active = TABS.find(tab => tab.id === activeTab)!
  const latestModelIdle = telemetry.history.length === 0 || telemetry.history.every(entry => entry.uiTest)
  const statusLabel = latestModelIdle
    ? 'Idle · Ready'
    : `${telemetry.lastInferenceSource === 'IN_CLOUD' ? 'IN_CLOUD' : telemetry.lastInferenceSource === 'ON_DEVICE' ? 'ON_DEVICE' : 'UNKNOWN'} · ${Math.round(telemetry.lastLatencyMs ?? 0)}ms`

  if (!entered) {
    return (
      <main className="landing-page relative min-h-screen overflow-hidden">
        <div className="landing-glow" />
        <header className="relative z-10 mx-auto flex h-20 max-w-6xl items-center px-6">
          <button className="flex items-center gap-2.5" onClick={() => setEntered(false)} aria-label="MockRoom AI home">
            <span className="brand-mark"><Aperture className="h-5 w-5" /></span>
            <span className="text-sm font-bold">MockRoom AI</span>
          </button>
          <div className="ml-auto flex items-center gap-2">
            <div className="nano-pill hidden sm:flex"><span className="led" />{nanoReadiness === 'available' ? 'Nano 4 Ready' : 'Hybrid Engine'}</div>
            <button className="icon-button" onClick={() => setTheme(current => current === 'light' ? 'dark' : 'light')} aria-label="Toggle theme">
              {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
            <button className="ghost-button hidden sm:inline-flex" onClick={() => void runAuthAction(signInWithGoogle)}>Sign in</button>
          </div>
        </header>

        <section className="relative z-10 mx-auto flex max-w-6xl flex-col items-center px-6 pt-[clamp(28px,7vh,72px)] text-center">
          <div className="eyebrow-pill">Hybrid AI Pitch & Interview Studio <span>·</span> Nano 4 + Gemini 3.x</div>
          <h1 className="landing-title mt-6 max-w-4xl">Rehearse like the room is real.</h1>
          <p className="mt-5 max-w-3xl text-base leading-7 text-[var(--text-secondary)] sm:text-lg">
            Draft privately 100% offline with built-in Gemini Nano 4, pitch live to a multimodal AI judge panel, and walk away with an executive rubric debrief.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <button className="primary-cta" disabled={authLoading} onClick={() => void runAuthAction(signInAsGuest)}>
              Continue as Guest <ArrowRight className="h-4 w-4" />
            </button>
            <button className="secondary-cta" disabled={authLoading} onClick={() => void runAuthAction(signInWithGoogle)}>
              <GoogleMark /> Sign in with Google
            </button>
          </div>

          <div className="mt-[clamp(28px,6vh,52px)] grid w-full grid-cols-1 gap-4 text-left md:grid-cols-3">
            <article className="pipeline-card">
              <div className="pipeline-card-top"><span>01</span><span className="route-pill local"><ShieldCheck className="h-3.5 w-3.5" />100% Local · $0</span></div>
              <h2>Private Prep Vault</h2><p>Iterate scripts & slides offline on Gemini Nano 4 with zero cloud egress.</p>
            </article>
            <article className="pipeline-card">
              <div className="pipeline-card-top"><span>02</span><span className="route-pill cloud"><Volume2 className="h-3.5 w-3.5" />Voice + Camera</span></div>
              <h2>Live Pitch Room</h2><p>Real-time AI judge panel with live rubric scoring & timestamped coaching.</p>
            </article>
            <article className="pipeline-card">
              <div className="pipeline-card-top"><span>03</span><span className="route-pill neutral"><Cloud className="h-3.5 w-3.5" />Cloud + Sync</span></div>
              <h2>Deep Debrief & Drills</h2><p>Executive scorecard, synced history, and offline Q&A rebuttal flashcards.</p>
            </article>
          </div>
        </section>
      </main>
    )
  }

  return (
    <div className="studio-shell h-screen overflow-hidden">
      {strictLocalOnly && <div aria-hidden="true" className="offline-airgap-hairline" />}
      <aside className="studio-sidebar">
        <button className="sidebar-brand" onClick={() => setEntered(false)}>
          <span className="brand-mark"><Aperture className="h-5 w-5" /></span>
          <span><strong>MockRoom AI</strong><small>Hybrid Studio</small></span>
        </button>

        <nav className="sidebar-nav" aria-label="Studio stages">
          <p className="sidebar-label">Studio Pipeline</p>
          {TABS.map(tab => {
            const Icon = tab.icon
            const selected = tab.id === activeTab
            return (
              <button key={tab.id} className={`stage-nav ${selected ? 'active' : ''}`} onClick={() => setActiveTab(tab.id)} aria-current={selected ? 'page' : undefined}>
                {selected && <span className="active-indicator" />}
                <span className="stage-number">{tab.number}</span>
                <Icon className="h-4 w-4" />
                <span className="stage-name"><strong>{tab.title}</strong><small>{tab.subtitle}</small></span>
                <ChevronRight className="ml-auto h-3.5 w-3.5 stage-chevron" />
              </button>
            )
          })}
        </nav>

        <div className="persona-section">
          <p className="sidebar-label">Active Judge Persona</p>
          {PERSONAS.map(persona => (
            <button key={persona.id} className={`persona-card ${selectedPersona === persona.id ? 'active' : ''}`} onClick={() => setSelectedPersona(persona.id)} aria-pressed={selectedPersona === persona.id}>
              <span className="persona-dot" />
              <span><strong>{persona.label}</strong><small>{persona.flavor}</small></span>
            </button>
          ))}
        </div>

        <div className="sidebar-bottom">
          <div className="engine-card">
            <p className="sidebar-label">Hybrid Engine Status</p>
            <div className="engine-row"><span className="led" /><strong>{isOnline ? 'Online' : 'Offline'}</strong><button role="switch" aria-checked={simulatedOffline} onClick={toggleOffline} className={`switch ${simulatedOffline ? 'on' : ''}`}><span /></button></div>
            {strictLocalOnly && <div className="airgap-pill">Air-Gapped Local Mode</div>}
            <div className="engine-row"><span className="led" /><strong>{nanoReadiness === 'available' ? 'Nano 4 Ready' : nanoReadiness === 'downloading' ? 'Nano 4 Downloading' : 'Cloud Fallback'}</strong><button className="micro-icon" onClick={() => void refreshNano()} aria-label="Refresh engine status"><RefreshCw className="h-3.5 w-3.5" /></button></div>
            <div className="savings-row">$0 Local · {telemetry.localCallsSavedCount} cloud calls saved</div>
          </div>
          <div className="user-chip">
            <span className="avatar">{user?.photoURL ? <img src={user.photoURL} alt="" /> : <span>{user?.isAnonymous ? 'G' : 'U'}</span>}</span>
            <span><strong>{user?.displayName ?? (user?.isAnonymous ? 'Guest' : 'Unsigned User')}</strong><small>{user?.isAnonymous ? 'Local session' : 'Signed in'}</small></span>
            {user ? <button className="micro-icon" onClick={() => void signOutUser()} aria-label="Sign out">↗</button> : <button className="upgrade-button" onClick={() => void runAuthAction(signInWithGoogle)}>Upgrade</button>}
          </div>
        </div>
      </aside>

      <div className="studio-main">
        <header className="utility-bar">
          <div className="utility-title"><strong>{active.title}</strong><span>· {active.purpose}</span></div>
          <div className="utility-actions">
            <button className={`execution-badge ${telemetry.lastInferenceSource === 'IN_CLOUD' ? 'cloud' : telemetry.lastInferenceSource === 'ON_DEVICE' ? 'local' : ''}`}>
              <span className="led" />{statusLabel}
            </button>
            <button className="telemetry-button" onClick={() => setTelemetryLogOpen(true)}><BarChart3 className="h-4 w-4" /><span>Telemetry Log</span><b>{telemetry.history.length}</b></button>
            <button className="icon-button" onClick={() => setTheme(current => current === 'light' ? 'dark' : 'light')} aria-label="Toggle theme">{theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}</button>
          </div>
        </header>
        <main className="workspace">
          {activeTab === 'prep' && (
            <PrepVault scriptText={session.pitchScript} onScriptChange={pitchScript => setSession(c => ({ ...c, pitchScript }))} persona={selectedPersona} onPersonaChange={setSelectedPersona} strictLocalOnly={strictLocalOnly} critiqueResult={session.critique} onCritiqueComplete={critique => setSession(c => ({ ...c, critique }))} onRecordTelemetry={recordTelemetry} onProceedToLive={() => setActiveTab('live')} />
          )}
          {activeTab === 'live' && (
            <LivePitchRoom persona={selectedPersona} onPersonaChange={setSelectedPersona} scriptText={session.pitchScript} critiqueResult={session.critique} strictLocalOnly={strictLocalOnly} liveEvents={session.liveEvents} onAddLiveEvent={event => setSession(c => ({ ...c, liveEvents: [event, ...c.liveEvents].slice(0, 100) }))} liveScores={session.liveScorecard} onUpdateLiveScores={liveScorecard => setSession(c => ({ ...c, liveScorecard }))} onRecordTelemetry={recordTelemetry} onProceedToDebrief={() => setActiveTab('debrief')} onDisableOfflineSimulation={simulatedOffline ? toggleOffline : undefined} onProceedToPrep={() => setActiveTab('prep')} />
          )}
          {activeTab === 'debrief' && (
            <DebriefStudio persona={selectedPersona} scriptText={session.pitchScript} critiqueResult={session.critique} liveEvents={session.liveEvents} liveScores={session.liveScorecard} debriefResult={session.debrief} onDebriefComplete={debrief => setSession(c => ({ ...c, debrief }))} strictLocalOnly={strictLocalOnly} onRecordTelemetry={recordTelemetry} />
          )}
        </main>
      </div>

      <TelemetryHUD open={telemetryLogOpen} onClose={() => setTelemetryLogOpen(false)} isOnline={isOnline} simulatedOffline={simulatedOffline} strictLocalOnly={strictLocalOnly} onToggleOffline={toggleOffline} telemetry={telemetry} nanoReadiness={nanoReadiness} onRefreshNano={() => void refreshNano()} theme={theme} onThemeToggle={() => setTheme(c => c === 'light' ? 'dark' : 'light')} onTestPing={sendTelemetryPing} />
    </div>
  )
}

export default App
