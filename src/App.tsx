import { useEffect, useState } from 'react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import type { PitchCritiqueResult, HybridResponse } from './types/mockroom'
import {
  checkLocalNanoStatus,
  runHybridCritique,
} from './lib/hybridAI'
import {
  appCheck,
  appCheckDebugTokenConfigured,
  auth,
  coreConfigComplete,
  firebaseApp,
  firebaseDiagnostics,
  firestore,
  loadRemoteModelConfig,
  missingEnvKeys,
  signInAsGuest,
  signInWithGoogle,
  signOutUser,
  type RemoteModelConfig,
} from './lib/firebase'

type AuthStatus = 'loading' | 'signed-out' | 'anonymous' | 'google'

function statusClass(state: 'success' | 'warning' | 'error' | 'neutral') {
  const classes = {
    success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    warning: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    error: 'border-red-500/30 bg-red-500/10 text-red-300',
    neutral: 'border-slate-700 bg-slate-800/60 text-slate-300',
  }
  return classes[state]
}

function StatusRow({
  label,
  value,
  state,
}: {
  label: string
  value: string
  state: 'success' | 'warning' | 'error' | 'neutral'
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-800 py-3 last:border-0">
      <span className="text-sm text-slate-400">{label}</span>
      <span
        className={`max-w-[65%] rounded-md border px-2.5 py-1 text-right text-xs font-medium ${statusClass(state)}`}
      >
        {value}
      </span>
    </div>
  )
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [authStatus, setAuthStatus] = useState<AuthStatus>(
    auth ? 'loading' : 'signed-out',
  )
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState<string | null>(
    auth
      ? null
      : 'Authentication unavailable: Firebase Auth is not initialized.',
  )
  const [remoteConfig, setRemoteConfig] = useState<RemoteModelConfig | null>(
    null,
  )
  const [remoteLoading, setRemoteLoading] = useState(true)
  const [localNanoStatus, setLocalNanoStatus] =
    useState<'available' | 'downloading' | 'unavailable' | 'checking'>(
      'checking',
    )
  const [critiqueLoading, setCritiqueLoading] = useState(false)
  const [critiqueError, setCritiqueError] = useState<string | null>(null)
  const [critiqueResult, setCritiqueResult] =
    useState<HybridResponse<PitchCritiqueResult> | null>(null)

  useEffect(() => {
    if (!auth) {
      return
    }

    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser)
        if (!nextUser) {
          setAuthStatus('signed-out')
        } else if (nextUser.isAnonymous) {
          setAuthStatus('anonymous')
        } else {
          setAuthStatus('google')
        }
      },
      (error) => {
        setAuthStatus('signed-out')
        setAuthError(
          error instanceof Error
            ? `Authentication state error: ${error.message}`
            : 'Authentication state could not be observed.',
        )
      },
    )

    return unsubscribe
  }, [])

  useEffect(() => {
    let mounted = true
    void loadRemoteModelConfig()
      .then((config) => {
        if (mounted) setRemoteConfig(config)
      })
      .finally(() => {
        if (mounted) setRemoteLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    let mounted = true
    void checkLocalNanoStatus()
      .then((status) => {
        if (mounted) setLocalNanoStatus(status)
      })
      .catch(() => {
        if (mounted) setLocalNanoStatus('unavailable')
      })
    return () => {
      mounted = false
    }
  }, [])

  const runSampleCritique = async () => {
    setCritiqueLoading(true)
    setCritiqueError(null)
    setCritiqueResult(null)
    try {
      const result = await runHybridCritique({
        scriptText:
          'Our platform helps neighborhood teams coordinate shared resources and complete more local projects. We use a simple mobile workflow to match available tools, people, and tasks, starting with community repair programs.',
        persona: 'yc_partner',
        strictLocalOnly: false,
      })
      setCritiqueResult(result)
    } catch (error) {
      setCritiqueError(
        error instanceof Error
          ? error.message
          : 'The hybrid critique request failed.',
      )
    } finally {
      setCritiqueLoading(false)
    }
  }

  const runAuthAction = async (action: () => Promise<unknown>) => {
    setAuthLoading(true)
    setAuthError(null)
    try {
      await action()
    } catch (error) {
      setAuthError(
        error instanceof Error
          ? error.message
          : 'Authentication action failed.',
      )
    } finally {
      setAuthLoading(false)
    }
  }

  const authLabel =
    authStatus === 'loading'
      ? 'Loading authentication state'
      : authStatus === 'signed-out'
        ? 'Signed out'
        : authStatus === 'anonymous'
          ? 'Signed in anonymously'
          : 'Signed in with Google'

  const firestoreMode = firestore.initialized
    ? firestore.mode === 'persistent'
      ? 'Persistent local cache initialized'
      : 'Fallback client initialized'
    : 'Unavailable'

  const appCheckLabel = appCheck.initialized
    ? 'Initialization attempted successfully'
    : 'Unavailable or failed'

  const aiLabel = firebaseDiagnostics.aiInitialized
    ? 'GoogleAIBackend client initialized'
    : 'Unavailable'

  const serviceCount = [
    firebaseDiagnostics.appInitialized,
    appCheck.initialized,
    auth !== null,
    firestore.initialized,
    firebaseDiagnostics.aiInitialized,
  ].filter(Boolean).length

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-6 sm:py-12">
      <div className="mx-auto w-full max-w-3xl">
        <header className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-sky-400">
            MockRoom AI
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            Phase 2 Diagnostic Smoke Card
          </h1>
        </header>

        <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900 shadow-xl">
          <div className="grid divide-y divide-slate-800 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            <div className="p-5 sm:p-6">
              <h2 className="text-sm font-semibold text-slate-100">
                A. Environment Configuration
              </h2>
              <div className="mt-2">
                <StatusRow
                  label="Core Firebase keys"
                  value={
                    coreConfigComplete
                      ? 'All six core keys present'
                      : 'Incomplete configuration'
                  }
                  state={coreConfigComplete ? 'success' : 'error'}
                />
                {missingEnvKeys.length > 0 && (
                  <div className="py-3">
                    <p className="text-xs text-slate-400">Missing key names</p>
                    <ul className="mt-2 space-y-1">
                      {missingEnvKeys.map((key) => (
                        <li
                          key={key}
                          className="rounded border border-red-500/20 bg-red-500/5 px-2 py-1 font-mono text-xs text-red-300"
                        >
                          {key}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <StatusRow
                  label="App Check debug token"
                  value={
                    appCheckDebugTokenConfigured
                      ? 'Configured'
                      : 'Not configured'
                  }
                  state={
                    appCheckDebugTokenConfigured ? 'success' : 'warning'
                  }
                />
              </div>

              <h2 className="mt-6 text-sm font-semibold text-slate-100">
                B. Firebase App Check
              </h2>
              <div className="mt-2">
                <StatusRow
                  label="Initialization"
                  value={appCheckLabel}
                  state={appCheck.initialized ? 'success' : 'error'}
                />
                <StatusRow
                  label="Development debug token"
                  value={
                    appCheckDebugTokenConfigured
                      ? 'Configured before initialization'
                      : 'Not configured'
                  }
                  state={
                    appCheckDebugTokenConfigured ? 'success' : 'warning'
                  }
                />
                <StatusRow
                  label="Token verification"
                  value="Not verified by this screen"
                  state="neutral"
                />
                {appCheck.error && (
                  <p className="mt-3 rounded-md border border-red-500/20 bg-red-500/5 p-3 text-xs text-red-300">
                    {appCheck.error}
                  </p>
                )}
              </div>

              <h2 className="mt-6 text-sm font-semibold text-slate-100">
                C. Authentication
              </h2>
              <div className="mt-2">
                <StatusRow
                  label="Current state"
                  value={authLabel}
                  state={
                    authStatus === 'google'
                      ? 'success'
                      : authStatus === 'anonymous'
                        ? 'warning'
                        : authStatus === 'loading'
                          ? 'neutral'
                          : 'neutral'
                  }
                />
                {user && (
                  <StatusRow
                    label="Identity category"
                    value={
                      user.isAnonymous
                        ? 'Anonymous guest'
                        : 'Google-authenticated'
                    }
                    state={user.isAnonymous ? 'warning' : 'success'}
                  />
                )}
                <div className="mt-4 grid gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    disabled={authLoading || authStatus !== 'signed-out'}
                    onClick={() => void runAuthAction(signInAsGuest)}
                    className="rounded-md border border-slate-700 px-3 py-2 text-sm font-medium hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Continue as Guest
                  </button>
                  <button
                    type="button"
                    disabled={authLoading || authStatus !== 'signed-out'}
                    onClick={() => void runAuthAction(signInWithGoogle)}
                    className="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Sign in with Google
                  </button>
                  <button
                    type="button"
                    disabled={authLoading || authStatus === 'signed-out'}
                    onClick={() => void runAuthAction(signOutUser)}
                    className="rounded-md border border-slate-700 px-3 py-2 text-sm font-medium hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Sign Out
                  </button>
                </div>
                {authLoading && (
                  <p className="mt-3 text-xs text-sky-300">
                    Authentication in progress…
                  </p>
                )}
                {authError && (
                  <p className="mt-3 rounded-md border border-red-500/20 bg-red-500/5 p-3 text-xs text-red-300">
                    {authError}
                  </p>
                )}
              </div>
            </div>

            <div className="p-5 sm:p-6">
              <h2 className="text-sm font-semibold text-slate-100">
                D. Cloud Firestore
              </h2>
              <div className="mt-2">
                <StatusRow
                  label="Client status"
                  value={firestore.initialized ? 'Initialized' : 'Unavailable'}
                  state={firestore.initialized ? 'success' : 'error'}
                />
                <StatusRow
                  label="Local cache"
                  value={firestoreMode}
                  state={
                    firestore.mode === 'persistent'
                      ? 'success'
                      : firestore.mode === 'fallback'
                        ? 'warning'
                        : 'error'
                  }
                />
                <StatusRow
                  label="Network connectivity"
                  value="Not verified"
                  state="neutral"
                />
                {firestore.error && (
                  <p className="mt-3 rounded-md border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-300">
                    {firestore.error}
                  </p>
                )}
              </div>

              <h2 className="mt-6 text-sm font-semibold text-slate-100">
                E. Remote Config
              </h2>
              <div className="mt-2">
                {remoteLoading ? (
                  <StatusRow
                    label="Resolution"
                    value="Loading configuration…"
                    state="neutral"
                  />
                ) : remoteConfig ? (
                  <>
                    <StatusRow
                      label="Cloud fallback model"
                      value={remoteConfig.cloudFallbackModel}
                      state="neutral"
                    />
                    <StatusRow
                      label="Deep audit model"
                      value={remoteConfig.deepAuditModel}
                      state="neutral"
                    />
                    <StatusRow
                      label="Source"
                      value={
                        remoteConfig.source === 'fetched'
                          ? 'Fetched Remote Config'
                          : 'Local defaults'
                      }
                      state={
                        remoteConfig.source === 'fetched'
                          ? 'success'
                          : 'warning'
                      }
                    />
                  </>
                ) : (
                  <StatusRow
                    label="Resolution"
                    value="Unavailable"
                    state="error"
                  />
                )}
              </div>

              <h2 className="mt-6 text-sm font-semibold text-slate-100">
                F. Firebase AI Logic
              </h2>
              <div className="mt-2">
                <StatusRow
                  label="Client initialization"
                  value={aiLabel}
                  state={
                    firebaseDiagnostics.aiInitialized ? 'success' : 'error'
                  }
                />
                <StatusRow
                  label="Inference"
                  value="Not performed"
                  state="neutral"
                />
                {firebaseDiagnostics.aiError && (
                  <p className="mt-3 rounded-md border border-red-500/20 bg-red-500/5 p-3 text-xs text-red-300">
                    {firebaseDiagnostics.aiError}
                  </p>
                )}
              </div>

              <h2 className="mt-6 text-sm font-semibold text-slate-100">
                G. Overall Diagnostic Summary
              </h2>
              <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
                <p>
                  Core configuration:{' '}
                  <strong>
                    {coreConfigComplete ? 'complete' : 'incomplete'}
                  </strong>
                </p>
                <p className="mt-2">
                  Firebase services initialized: <strong>{serviceCount}/5</strong>{' '}
                  (App, App Check, Auth, Firestore, AI Logic)
                </p>
                <p className="mt-2">
                  Authentication: <strong>{authLabel.toLowerCase()}</strong>
                </p>
                <p className="mt-2">
                  Remote Config:{' '}
                  <strong>
                    {remoteLoading
                      ? 'loading'
                      : remoteConfig?.source === 'fetched'
                        ? 'fetched'
                        : 'using local defaults'}
                  </strong>
                </p>
              </div>
            </div>
          </div>

          {firebaseApp === null && firebaseDiagnostics.appError && (
            <div className="border-t border-slate-800 px-5 py-4 text-xs text-red-300 sm:px-6">
              {firebaseDiagnostics.appError}
            </div>
          )}
        </section>

          <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-xl sm:p-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-400">
                Phase 3
              </p>
              <h2 className="mt-1 text-lg font-semibold text-slate-100">
                Hybrid Inference Test
              </h2>
            </div>

            <div className="mt-4">
              <StatusRow
                label="Chrome on-device AI"
                value={
                  localNanoStatus === 'checking'
                    ? 'Checking availability'
                    : localNanoStatus === 'available'
                      ? 'Available'
                      : localNanoStatus === 'downloading'
                        ? 'Downloading / downloadable'
                        : 'Unavailable'
                }
                state={
                  localNanoStatus === 'available'
                    ? 'success'
                    : localNanoStatus === 'downloading'
                      ? 'warning'
                      : localNanoStatus === 'unavailable'
                        ? 'error'
                        : 'neutral'
                }
              />
            </div>

            <button
              type="button"
              disabled={critiqueLoading}
              onClick={() => void runSampleCritique()}
              className="mt-4 rounded-md bg-sky-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {critiqueLoading
                ? 'Running sample critique…'
                : 'Run Sample Hybrid Critique'}
            </button>

            {critiqueError && (
              <p className="mt-4 rounded-md border border-red-500/20 bg-red-500/5 p-3 text-xs text-red-300">
                {critiqueError}
              </p>
            )}

            {critiqueResult && (
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <StatusRow
                  label="Actual inference source"
                  value={critiqueResult.inferenceSource}
                  state={
                    critiqueResult.inferenceSource === 'ON_DEVICE'
                      ? 'success'
                      : critiqueResult.inferenceSource === 'IN_CLOUD'
                        ? 'warning'
                        : 'neutral'
                  }
                />
                <StatusRow
                  label="Latency"
                  value={`${Math.round(critiqueResult.latencyMs)} ms`}
                  state="neutral"
                />
                <StatusRow
                  label="Model used"
                  value={critiqueResult.modelUsed}
                  state="neutral"
                />
                <pre className="sm:col-span-3 max-h-96 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs leading-5 text-slate-300">
                  {JSON.stringify(critiqueResult.data, null, 2)}
                </pre>
              </div>
            )}
          </section>
      </div>
    </main>
  )
}

export default App
