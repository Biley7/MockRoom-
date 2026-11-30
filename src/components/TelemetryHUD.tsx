import { useEffect, useRef, useState } from 'react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import {
  Activity,
  Cpu,
  LogOut,
  RefreshCw,
  Radio,
  UserCircle,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import type { TelemetryEntry, TelemetryState } from '../types/mockroom'
import {
  auth,
  coreConfigComplete,
  signInAsGuest,
  signInWithGoogle,
  signOutUser,
} from '../lib/firebase'

export type NanoReadiness =
  | 'checking'
  | 'available'
  | 'downloading'
  | 'unavailable'

export interface TelemetryHUDProps {
  isOnline: boolean
  simulatedOffline: boolean
  strictLocalOnly: boolean
  onToggleOffline: () => void
  telemetry: TelemetryState
  nanoReadiness: NanoReadiness
  onRefreshNano: () => void
}

function authErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return 'Authentication failed. Try again.'
  const code = 'code' in error ? String(error.code) : ''
  if (code === 'auth/popup-blocked') {
    return 'The sign-in popup was blocked. Allow popups and try again.'
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in was cancelled.'
  }
  if (code === 'auth/network-request-failed') {
    return 'Authentication could not reach Firebase. Check your connection.'
  }
  return 'Authentication could not be completed. Try again.'
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime())
    ? 'Unknown time'
    : date.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
}

function sourceLabel(entry: TelemetryEntry): string {
  if (entry.inferenceSource === 'ON_DEVICE') {
    return entry.modelUsed ? `ON-DEVICE · ${entry.modelUsed}` : 'ON-DEVICE'
  }
  if (entry.inferenceSource === 'IN_CLOUD') {
    return entry.modelUsed ? `IN-CLOUD · ${entry.modelUsed}` : 'IN-CLOUD'
  }
  return entry.uiTest ? 'UNKNOWN SOURCE · UI TEST' : 'UNKNOWN SOURCE'
}

export default function TelemetryHUD(props: TelemetryHUDProps) {
  const [logOpen, setLogOpen] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState<string | null>(
    auth ? null : 'Firebase Auth is unavailable.',
  )
  const logButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!auth) return
    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser)
        setAuthError(null)
      },
      () => {
        setUser(null)
        setAuthError('Authentication state could not be observed.')
      },
    )
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!logOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLogOpen(false)
        logButtonRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [logOpen])

  const runAuthAction = async (action: () => Promise<unknown>) => {
    if (!auth) {
      setAuthError(
        coreConfigComplete
          ? 'Authentication is unavailable.'
          : 'Add Firebase configuration to enable authentication.',
      )
      return
    }
    setAuthLoading(true)
    setAuthError(null)
    try {
      await action()
    } catch (error) {
      setAuthError(authErrorMessage(error))
    } finally {
      setAuthLoading(false)
    }
  }

  const nanoLabel =
    props.nanoReadiness === 'available'
      ? 'Nano 4 Ready'
      : props.nanoReadiness === 'downloading'
        ? 'Downloading'
        : props.nanoReadiness === 'unavailable'
          ? props.strictLocalOnly
            ? 'Unavailable · Local only'
            : 'Cloud Fallback'
          : 'Checking'
  const latestModelIsIdle =
    props.telemetry.history.length === 0 ||
    props.telemetry.history.every((entry) => entry.uiTest === true)

  const latestLabel =
    props.telemetry.lastInferenceSource === 'ON_DEVICE'
      ? props.telemetry.lastModelUsed
        ? `ON-DEVICE · ${props.telemetry.lastModelUsed}`
        : 'ON-DEVICE'
      : props.telemetry.lastInferenceSource === 'IN_CLOUD'
        ? props.telemetry.lastModelUsed
          ? `IN-CLOUD · ${props.telemetry.lastModelUsed}`
          : 'IN-CLOUD'
        : 'UNKNOWN SOURCE'

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-900/90 backdrop-blur">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5 pr-3">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-emerald-400/30 bg-emerald-400/10 text-emerald-300">
            <Radio className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-100">MockRoom AI</div>
            <div className="hidden text-[10px] font-medium text-slate-500 sm:block">
              #BuildHybridAI 2026
            </div>
          </div>
        </div>

        <div className="hidden h-7 border-l border-slate-800 lg:block" />
        <div className="flex items-center gap-2 border-l border-slate-800 pl-3">
          {props.isOnline ? (
            <Wifi className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          ) : (
            <WifiOff className="h-4 w-4 text-amber-400" aria-hidden="true" />
          )}
          <div>
            <div className="text-[10px] text-slate-500">NETWORK</div>
            <div className={`text-xs font-semibold ${props.isOnline ? 'text-emerald-300' : 'text-amber-300'}`}>
              {props.isOnline ? 'ONLINE' : 'OFFLINE'}
            </div>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={props.simulatedOffline}
          onClick={props.onToggleOffline}
          className={`flex h-9 items-center gap-2 rounded-md border px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
            props.simulatedOffline
              ? 'border-amber-400/40 bg-amber-400/10 text-amber-200'
              : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-600'
          }`}
        >
          {props.simulatedOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
          Simulate Offline
        </button>

        <div className="flex min-w-[150px] items-center gap-2 border-l border-slate-800 pl-3">
          <Cpu
            className={`h-4 w-4 ${props.nanoReadiness === 'available' ? 'text-emerald-400' : props.strictLocalOnly ? 'text-amber-400' : 'text-slate-400'}`}
          />
          <div className="min-w-0">
            <div className="text-[10px] text-slate-500">LOCAL ENGINE</div>
            <div className={`truncate text-xs font-semibold ${props.nanoReadiness === 'available' ? 'text-emerald-300' : props.strictLocalOnly ? 'text-amber-300' : 'text-slate-300'}`}>
              {nanoLabel}
            </div>
            {props.strictLocalOnly && props.nanoReadiness !== 'available' && (
              <div className="text-[10px] text-amber-300/80">Strict local: Nano unavailable</div>
            )}
          </div>
          <button
            type="button"
            onClick={props.onRefreshNano}
            aria-label="Refresh local Gemini Nano readiness"
            className="ml-auto rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex min-w-[180px] items-center gap-2 border-l border-slate-800 pl-3">
          <Activity className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <div>
            <div className="text-[10px] text-slate-500">LATEST EXECUTION</div>
            <div className="max-w-[240px] truncate text-xs font-semibold text-slate-200">
              {latestModelIsIdle ? 'IDLE' : latestLabel}
            </div>
            <div className="text-[10px] text-slate-400">
              {props.telemetry.lastLatencyMs === null ? 'No latency' : `${Math.round(props.telemetry.lastLatencyMs)} ms`}
              <span className="mx-1 text-slate-700">·</span>
              {props.telemetry.localCallsSavedCount} saved <span className="mx-1 text-slate-700">·</span> $0 Local
            </div>
          </div>
        </div>

        <div className="relative ml-auto flex items-center gap-2">
          <button
            ref={logButtonRef}
            type="button"
            aria-expanded={logOpen}
            aria-haspopup="dialog"
            onClick={() => setLogOpen((open) => !open)}
            className="flex h-9 items-center gap-2 rounded-md border border-slate-700 px-2.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <Activity className="h-3.5 w-3.5" />
            Telemetry Log
            {props.telemetry.history.length > 0 && (
              <span className="rounded bg-slate-700 px-1.5 text-[10px]">{props.telemetry.history.length}</span>
            )}
          </button>

          {logOpen && (
            <div
              role="dialog"
              aria-label="Recent telemetry entries"
              className="fixed right-3 top-16 z-50 max-h-[70vh] w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-slate-700 bg-slate-950 shadow-2xl sm:absolute sm:right-0 sm:top-11 sm:w-[390px]"
            >
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
                <div><div className="text-xs font-semibold">Telemetry Log</div><div className="text-[10px] text-slate-500">Newest entries first</div></div>
                <button type="button" onClick={() => setLogOpen(false)} aria-label="Close telemetry log" className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-[58vh] overflow-y-auto p-2">
                {props.telemetry.history.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-slate-500">No telemetry recorded.</p>
                ) : (
                  [...props.telemetry.history].sort((a, b) => b.timestamp - a.timestamp).slice(0, 20).map((entry) => (
                    <div key={entry.id} className="border-b border-slate-800 px-2 py-2.5 last:border-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 truncate text-xs font-medium text-slate-200">
                          {entry.operationLabel ?? sourceLabel(entry)}
                        </div>
                        <div className={`shrink-0 text-[10px] font-semibold ${entry.success ? 'text-emerald-400' : 'text-red-400'}`}>
                          {entry.success ? 'SUCCESS' : 'ERROR'}
                        </div>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-slate-400">
                        <span>{formatTimestamp(entry.timestamp)}</span>
                        <span>{Math.round(entry.latencyMs)} ms</span>
                        {entry.modelUsed && <span>{entry.modelUsed}</span>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {user ? (
            <div className="flex items-center gap-2 border-l border-slate-800 pl-2">
              {user.photoURL ? (
                <img src={user.photoURL} alt="" className="h-8 w-8 rounded-full border border-slate-700 object-cover" />
              ) : (
                <div className="grid h-8 w-8 place-items-center rounded-full border border-slate-700 bg-slate-800">
                  <UserCircle className="h-4 w-4 text-slate-400" />
                </div>
              )}
              <div className="hidden max-w-28 lg:block">
                <div className="truncate text-xs font-medium text-slate-200">
                  {user.displayName ?? (user.isAnonymous ? 'Guest Judge' : 'Judge')}
                </div>
              </div>
              <button type="button" disabled={authLoading} onClick={() => void runAuthAction(signOutUser)} aria-label="Sign out" className="rounded-md border border-slate-700 p-2 text-slate-300 hover:bg-slate-800 disabled:opacity-50">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              <button type="button" disabled={authLoading || !auth} onClick={() => void runAuthAction(signInAsGuest)} className="h-9 rounded-md border border-slate-700 px-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50">
                Continue as Guest
              </button>
              <button type="button" disabled={authLoading || !auth} onClick={() => void runAuthAction(signInWithGoogle)} className="h-9 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 text-xs font-medium text-sky-200 disabled:opacity-50">
                Sign in with Google
              </button>
            </>
          )}
        </div>
      </div>
      {authError && <div className="border-t border-amber-500/20 bg-amber-500/5 px-3 py-1.5 text-xs text-amber-300 sm:px-5">{authError}</div>}
      {props.strictLocalOnly && (
        <div className="border-t border-amber-500/20 bg-amber-500/5 px-3 py-1 text-center text-[11px] font-medium text-amber-300">
          STRICT LOCAL MODE — cloud inference is restricted
        </div>
      )}
    </header>
  )
}
