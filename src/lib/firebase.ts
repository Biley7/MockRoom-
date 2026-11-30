import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from 'firebase/app'
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check'
import {
  getAuth,
  GoogleAuthProvider,
  signInAnonymously,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type UserCredential,
} from 'firebase/auth'
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore'
import {
  fetchAndActivate,
  getRemoteConfig,
  getValue,
  type RemoteConfig,
} from 'firebase/remote-config'
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai'

const CORE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const

const envValue = (key: string): string =>
  typeof import.meta.env[key as keyof ImportMetaEnv] === 'string'
    ? import.meta.env[key as keyof ImportMetaEnv].trim()
    : ''

export const missingEnvKeys: string[] = CORE_ENV_KEYS.filter(
  (key) => envValue(key).length === 0,
)

export const appCheckDebugTokenConfigured =
  envValue('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN').length > 0

export const coreConfigComplete = missingEnvKeys.length === 0

export type AppCheckStatus =
  | { initialized: true; instance: AppCheck; error: null }
  | { initialized: false; instance: null; error: string }

export type FirestoreStatus =
  | { initialized: true; mode: 'persistent' | 'fallback'; error: string | null }
  | { initialized: false; mode: 'unavailable'; error: string }

export type RemoteModelConfig = {
  cloudFallbackModel: string
  deepAuditModel: string
  source: 'fetched' | 'defaults'
}

export type FirebaseDiagnosticStatus = {
  appInitialized: boolean
  appError: string | null
  appCheck: AppCheckStatus
  firestore: FirestoreStatus
  aiInitialized: boolean
  aiError: string | null
}

const firebaseConfig: FirebaseOptions = {
  apiKey: envValue('VITE_FIREBASE_API_KEY'),
  authDomain: envValue('VITE_FIREBASE_AUTH_DOMAIN'),
  projectId: envValue('VITE_FIREBASE_PROJECT_ID'),
  storageBucket: envValue('VITE_FIREBASE_STORAGE_BUCKET'),
  messagingSenderId: envValue('VITE_FIREBASE_MESSAGING_SENDER_ID'),
  appId: envValue('VITE_FIREBASE_APP_ID'),
}

let app: FirebaseApp | null = null
let appError: string | null = null

if (coreConfigComplete) {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig)
  } catch (error) {
    appError =
      error instanceof Error
        ? `Firebase App initialization failed: ${error.message}`
        : 'Firebase App initialization failed.'
  }
} else {
  appError = 'Firebase App unavailable: required configuration is incomplete.'
}

export const firebaseApp = app
export const appInitialized = app !== null

let appCheckInstance: AppCheck | null = null
let appCheckError: string | null = null

if (app) {
  try {
    if (appCheckDebugTokenConfigured && typeof self !== 'undefined') {
      ;(
        self as unknown as {
          FIREBASE_APPCHECK_DEBUG_TOKEN?: string
        }
      ).FIREBASE_APPCHECK_DEBUG_TOKEN = envValue(
        'VITE_FIREBASE_APPCHECK_DEBUG_TOKEN',
      )
    }

    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(
        '6LeIxAcTAAAAAJcZVRqyHh71UMIEGN_QMXjiZKhI',
      ),
      isTokenAutoRefreshEnabled: true,
    })
  } catch (error) {
    appCheckError =
      error instanceof Error
        ? `App Check initialization failed: ${error.message}`
        : 'App Check initialization failed.'
  }
} else {
  appCheckError = 'App Check unavailable: Firebase App is not initialized.'
}

export const appCheck: AppCheckStatus =
  appCheckInstance !== null
    ? { initialized: true, instance: appCheckInstance, error: null }
    : {
        initialized: false,
        instance: null,
        error: appCheckError ?? 'App Check initialization failed.',
      }

let auth: Auth | null = null
let googleProvider: GoogleAuthProvider | null = null

if (app) {
  try {
    auth = getAuth(app)
    googleProvider = new GoogleAuthProvider()
  } catch {
    auth = null
    googleProvider = null
  }
}

export { auth, googleProvider }

export async function signInWithGoogle(): Promise<UserCredential | null> {
  if (!auth || !googleProvider) {
    throw new Error('Google sign-in is unavailable without Firebase Auth.')
  }

  try {
    return await signInWithPopup(auth, googleProvider)
  } catch (error) {
    const code =
      error instanceof Error && 'code' in error
        ? String(error.code)
        : ''

    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request'
    ) {
      await signInWithRedirect(auth, googleProvider)
      return null
    }

    throw error
  }
}

export async function signInAsGuest(): Promise<UserCredential> {
  if (!auth) {
    throw new Error('Anonymous sign-in is unavailable without Firebase Auth.')
  }
  return signInAnonymously(auth)
}

export async function signOutUser(): Promise<void> {
  if (!auth) {
    throw new Error('Sign-out is unavailable without Firebase Auth.')
  }
  await signOut(auth)
}

let db: Firestore | null = null
let firestoreStatus: FirestoreStatus

if (app) {
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    })
    firestoreStatus = {
      initialized: true,
      mode: 'persistent',
      error: null,
    }
  } catch (error) {
    try {
      db = getFirestore(app)
      firestoreStatus = {
        initialized: true,
        mode: 'fallback',
        error:
          error instanceof Error
            ? `Persistent cache unavailable; used Firestore fallback: ${error.message}`
            : 'Persistent cache unavailable; used Firestore fallback.',
      }
    } catch (fallbackError) {
      db = null
      firestoreStatus = {
        initialized: false,
        mode: 'unavailable',
        error:
          fallbackError instanceof Error
            ? `Firestore initialization failed: ${fallbackError.message}`
            : 'Firestore initialization failed.',
      }
    }
  }
} else {
  firestoreStatus = {
    initialized: false,
    mode: 'unavailable',
    error: 'Firestore unavailable: Firebase App is not initialized.',
  }
}

export { db }
export const firestore = firestoreStatus

const DEFAULT_CLOUD_FALLBACK_MODEL = 'gemini-3.5-flash-lite'
const DEFAULT_DEEP_AUDIT_MODEL = 'gemini-3.8-flash'

let remoteConfig: RemoteConfig | null = null

if (app) {
  try {
    remoteConfig = getRemoteConfig(app)
    remoteConfig.settings.minimumFetchIntervalMillis = 60000
    remoteConfig.defaultConfig = {
      cloud_fallback_model: DEFAULT_CLOUD_FALLBACK_MODEL,
      deep_audit_model: DEFAULT_DEEP_AUDIT_MODEL,
    }
  } catch {
    remoteConfig = null
  }
}

export { remoteConfig }

export async function loadRemoteModelConfig(): Promise<RemoteModelConfig> {
  const defaults: RemoteModelConfig = {
    cloudFallbackModel: DEFAULT_CLOUD_FALLBACK_MODEL,
    deepAuditModel: DEFAULT_DEEP_AUDIT_MODEL,
    source: 'defaults',
  }

  if (!remoteConfig) {
    return defaults
  }

  const activatedValues: RemoteModelConfig = {
    cloudFallbackModel: getValue(
      remoteConfig,
      'cloud_fallback_model',
    ).asString(),
    deepAuditModel: getValue(
      remoteConfig,
      'deep_audit_model',
    ).asString(),
    source: 'defaults',
  }

  try {
    const activated = await fetchAndActivate(remoteConfig)
    if (!activated) {
      return activatedValues
    }

    return {
      cloudFallbackModel: getValue(
        remoteConfig,
        'cloud_fallback_model',
      ).asString(),
      deepAuditModel: getValue(
        remoteConfig,
        'deep_audit_model',
      ).asString(),
      source: 'fetched',
    }
  } catch {
    return activatedValues
  }
}

let ai: AI | null = null
let aiError: string | null = null

if (app) {
  try {
    ai = getAI(app, { backend: new GoogleAIBackend() })
  } catch (error) {
    aiError =
      error instanceof Error
        ? `Firebase AI Logic initialization failed: ${error.message}`
        : 'Firebase AI Logic initialization failed.'
  }
} else {
  aiError = 'Firebase AI Logic unavailable: Firebase App is not initialized.'
}

export { ai }

export const firebaseDiagnostics: FirebaseDiagnosticStatus = {
  appInitialized,
  appError,
  appCheck,
  firestore,
  aiInitialized: ai !== null,
  aiError,
}
