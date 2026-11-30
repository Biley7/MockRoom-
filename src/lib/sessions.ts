import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type DocumentData,
  type QueryDocumentSnapshot,
  type SnapshotMetadata,
} from 'firebase/firestore'
import { auth, db } from './firebase'
import type { PitchSessionRecord } from '../types/mockroom'

const GUEST_SESSIONS_KEY = 'mockroom_guest_sessions_v1'
const GUEST_SESSIONS_CHANGED = 'mockroom_guest_sessions_changed'

function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPitchSession(value: unknown): value is PitchSessionRecord {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    typeof value.userId === 'string' &&
    typeof value.createdAt === 'number' &&
    typeof value.persona === 'string' &&
    typeof value.pitchTitle === 'string' &&
    typeof value.scriptSnapshot === 'string' &&
    Array.isArray(value.liveEvents) &&
    (value.syncedStatus === 'synced' ||
      value.syncedStatus === 'pending_sync' ||
      value.syncedStatus === 'cached_offline')
  )
}

function readGuestRecords(): PitchSessionRecord[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(GUEST_SESSIONS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isPitchSession)
  } catch {
    return []
  }
}

function writeGuestRecords(records: PitchSessionRecord[]): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    localStorage.setItem(GUEST_SESSIONS_KEY, JSON.stringify(records))
    return true
  } catch {
    return false
  }
}

function removeGuestRecords(ids: Set<string>): void {
  const remaining = readGuestRecords().filter((record) => !ids.has(record.id))
  writeGuestRecords(remaining)
}

function sortedNewestFirst(records: PitchSessionRecord[]): PitchSessionRecord[] {
  return [...records].sort((a, b) => b.createdAt - a.createdAt)
}

export function mapSyncedStatus(
  documentMetadata: SnapshotMetadata,
  hasPendingWrites: boolean,
): PitchSessionRecord['syncedStatus'] {
  if (hasPendingWrites) return 'pending_sync'
  if (documentMetadata.fromCache) return 'cached_offline'
  return 'synced'
}

function firestoreRecord(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): PitchSessionRecord {
  const data = snapshot.data()
  const createdAtValue = data.createdAt
  const createdAt =
    createdAtValue &&
    typeof createdAtValue === 'object' &&
    'toMillis' in createdAtValue &&
    typeof createdAtValue.toMillis === 'function'
      ? createdAtValue.toMillis()
      : typeof data.createdAt === 'number'
        ? data.createdAt
        : 0

  const status = mapSyncedStatus(
    snapshot.metadata,
    snapshot.metadata.hasPendingWrites,
  )
  return {
    ...data,
    id: snapshot.id,
    createdAt,
    liveEvents: Array.isArray(data.liveEvents) ? data.liveEvents : [],
    syncedStatus: status,
  } as PitchSessionRecord
}

export async function savePitchSession(
  session: Omit<
    PitchSessionRecord,
    'id' | 'createdAt' | 'syncedStatus'
  >,
): Promise<PitchSessionRecord> {
  const currentUser = auth?.currentUser

  if (currentUser && db) {
    const sessionId = uniqueId('pitch')
    const record: PitchSessionRecord = {
      ...session,
      id: sessionId,
      userId: currentUser.uid,
      createdAt: Date.now(),
      liveEvents: session.liveEvents ?? [],
      syncedStatus: 'pending_sync',
    }
    const ref = doc(db, 'users', currentUser.uid, 'sessions', sessionId)
    await setDoc(ref, {
      ...session,
      userId: currentUser.uid,
      createdAt: serverTimestamp(),
      syncedStatus: 'pending_sync',
      liveEvents: session.liveEvents ?? [],
    })
    return record
  }

  const sessionId = uniqueId('guest-pitch')
  const record: PitchSessionRecord = {
    ...session,
    id: sessionId,
    userId: 'guest',
    createdAt: Date.now(),
    liveEvents: session.liveEvents ?? [],
    syncedStatus: 'pending_sync',
  }
  const records = readGuestRecords()
  const next = [record, ...records.filter((item) => item.id !== sessionId)]
  if (!writeGuestRecords(next)) {
    throw new Error('The session could not be saved to local browser storage.')
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('mockroom_guest_sessions_changed'))
  }
  return record
}

export async function migrateGuestSessions(uid: string): Promise<void> {
  if (!db) throw new Error('Firestore is unavailable.')
  const guestRecords = readGuestRecords()

  for (const record of guestRecords) {
    const ref = doc(db, 'users', uid, 'sessions', record.id)
    await setDoc(ref, {
      ...record,
      userId: uid,
      createdAt:
        typeof record.createdAt === 'number'
          ? record.createdAt
          : serverTimestamp(),
      syncedStatus: 'pending_sync',
    })
  }
}

export function subscribeUserSessions(
  uid: string | null,
  onUpdate: (sessions: PitchSessionRecord[]) => void,
): () => void {
  if (!uid) {
    const sendGuestUpdate = () =>
      onUpdate(sortedNewestFirst(readGuestRecords()))
    sendGuestUpdate()

    if (typeof window === 'undefined') return () => undefined
    const handleStorage = (event: StorageEvent) => {
      if (event.key === GUEST_SESSIONS_KEY) sendGuestUpdate()
    }
    const handleLocalChange = () => sendGuestUpdate()
    window.addEventListener('storage', handleStorage)
    window.addEventListener(GUEST_SESSIONS_CHANGED, handleLocalChange)
    return () => {
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener(GUEST_SESSIONS_CHANGED, handleLocalChange)
    }
  }

  if (!db) {
    onUpdate([])
    return () => undefined
  }

  void migrateGuestSessions(uid).catch((error) => {
    console.error(
      'Guest session migration failed:',
      error instanceof Error ? error.message : 'Unknown error',
    )
  })

  const sessionsQuery = query(
    collection(db, 'users', uid, 'sessions'),
    orderBy('createdAt', 'desc'),
    limit(50),
  )
  return onSnapshot(
    sessionsQuery,
    (snapshot) => {
      const records = snapshot.docs.map(firestoreRecord)
      onUpdate(sortedNewestFirst(records))

      if (!snapshot.metadata.fromCache) {
        const confirmedIds = new Set(
          snapshot.docs
            .filter((item) => !item.metadata.hasPendingWrites)
            .map((item) => item.id),
        )
        if (confirmedIds.size > 0) removeGuestRecords(confirmedIds)
      }
    },
    (error) => {
      console.error(
        'Session history listener failed:',
        error instanceof Error ? error.message : 'Unknown error',
      )
      onUpdate([])
    },
  )
}
