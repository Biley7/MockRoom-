import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  LoaderCircle,
  LockKeyhole,
  WifiOff,
} from 'lucide-react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import { auth } from '../lib/firebase'
import { evaluateDrillAnswer, runDeepCloudAudit } from '../lib/hybridAI'
import { savePitchSession, subscribeUserSessions } from '../lib/sessions'
import type {
  DebriefAuditResult,
  JudgePersona,
  LiveFeedbackEvent,
  LiveScorecard,
  PitchCritiqueResult,
  PitchSessionRecord,
  TelemetryEntry,
  ToughQuestion,
} from '../types/mockroom'

export interface DebriefStudioProps {
  persona: JudgePersona
  scriptText: string
  critiqueResult: PitchCritiqueResult | null
  liveEvents: LiveFeedbackEvent[]
  liveScores: LiveScorecard | null
  debriefResult: DebriefAuditResult | null
  onDebriefComplete: (result: DebriefAuditResult) => void
  strictLocalOnly: boolean
  onRecordTelemetry: (entry: TelemetryEntry) => void
}

interface DrillCard {
  question: string
  hint?: string
  idealStructure?: string
  aiGenerated: boolean
}

interface DrillEvaluation {
  score: number
  feedback: string
  betterAnswer: string
  source: 'ON_DEVICE' | 'IN_CLOUD' | 'UNKNOWN'
  modelUsed: string
  latencyMs: number
}

const STARTER_QUESTIONS: DrillCard[] = [
  {
    question: 'What makes your solution meaningfully different from existing alternatives?',
    aiGenerated: false,
  },
  {
    question: 'How will you acquire customers and generate sustainable revenue?',
    aiGenerated: false,
  },
  {
    question: 'What is the biggest technical risk in your approach, and how will you mitigate it?',
    aiGenerated: false,
  },
]

function uniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime())
    ? 'Time unavailable'
    : date.toLocaleString([], {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
}

function formatEventTime(timestamp: number): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime())
    ? 'Time unavailable'
    : date.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
}

function personaLabel(persona: JudgePersona): string {
  return persona === 'yc_partner'
    ? 'YC Partner'
    : persona === 'hackathon_judge'
      ? 'Hackathon Judge'
      : 'FAANG Interviewer'
}

function buildTranscript(
  props: DebriefStudioProps,
  notes: string,
): string {
  const sections: string[] = [
    `Pitch Persona: ${personaLabel(props.persona)}`,
    `Pitch Script:\n${props.scriptText.trim() || 'Unavailable: no pitch script was provided.'}`,
  ]

  if (props.critiqueResult) {
    const critique = props.critiqueResult
    sections.push(`Initial Prep Critique:
Clarity score: ${critique.clarityScore}/100
Hook strength: ${critique.hookStrength}/100
Pacing note: ${critique.pacingNote || 'Unavailable'}
Strengths: ${critique.strengths.length ? critique.strengths.join('; ') : 'Unavailable'}
Weaknesses: ${critique.weaknesses.length ? critique.weaknesses.join('; ') : 'Unavailable'}
Jargon flags: ${critique.jargonFlags.length ? critique.jargonFlags.join('; ') : 'Unavailable'}
Improved 15-second hook: ${critique.improvedHook15s || 'Unavailable'}`)
  } else {
    sections.push('Initial Prep Critique: Unavailable')
  }

  if (props.liveScores) {
    sections.push(`Live Pitch Scorecard:
Clarity: ${props.liveScores.clarity}/100
Confidence: ${props.liveScores.confidence}/100
Technical depth: ${props.liveScores.technicalDepth}/100
Persuasion: ${props.liveScores.persuasion}/100`)
  } else {
    sections.push('Live Pitch Scorecard: Unavailable')
  }

  if (props.liveEvents.length) {
    const chronological = [...props.liveEvents].sort(
      (a, b) => a.timestamp - b.timestamp,
    )
    sections.push(`Live Judge Feedback:
${chronological
  .map(
    (event) =>
      `[${formatEventTime(event.timestamp)}] ${event.category} / ${event.severity}: ${event.tip}`,
  )
  .join('\n')}`)
  } else {
    sections.push('Live Judge Feedback: Unavailable')
  }

  sections.push(
    `Additional Session Notes:\n${notes.trim() || 'Unavailable: no additional notes were provided.'}`,
  )
  return sections.join('\n\n')
}

function syncLabel(status: PitchSessionRecord['syncedStatus']): {
  label: string
  style: string
} {
  if (status === 'synced') {
    return {
      label: 'Synced to Cloud',
      style: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    }
  }
  if (status === 'cached_offline') {
    return {
      label: 'Cached Offline',
      style: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    }
  }
  return {
    label: 'Pending Sync',
    style: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  }
}

export default function DebriefStudio(props: DebriefStudioProps) {
  const [notes, setNotes] = useState('')
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditError, setAuditError] = useState<string | null>(null)
  const [saveLoading, setSaveLoading] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedRecord, setSavedRecord] = useState<PitchSessionRecord | null>(null)

  const [drillIndex, setDrillIndex] = useState(0)
  const [drillAnswers, setDrillAnswers] = useState<Record<number, string>>({})
  const [drillEvaluation, setDrillEvaluation] =
    useState<DrillEvaluation | null>(null)
  const [drillLoading, setDrillLoading] = useState(false)
  const [drillError, setDrillError] = useState<string | null>(null)

  const [history, setHistory] = useState<PitchSessionRecord[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [selectedHistory, setSelectedHistory] =
    useState<PitchSessionRecord | null>(null)
  const [user, setUser] = useState<User | null>(auth?.currentUser ?? null)

  const saveGuardRef = useRef(false)

  useEffect(() => {
    if (!auth) return
    return onAuthStateChanged(
      auth,
      (nextUser) => setUser(nextUser),
      () => {
        setUser(null)
        setHistoryError('Authentication state could not be observed.')
      },
    )
  }, [])

  useEffect(() => {
    const unsubscribe = subscribeUserSessions(
      user?.uid ?? null,
      (sessions) => {
        setHistory(sessions)
        setHistoryLoading(false)
        setHistoryError(null)
      },
    )
    return unsubscribe
  }, [user?.uid])

  const generatedCards: DrillCard[] =
    props.debriefResult?.toughQuestions.map((item: ToughQuestion) => ({
      question: item.question,
      hint: item.hint,
      idealStructure: item.idealStructure,
      aiGenerated: true,
    })) ?? []
  const drillCards: DrillCard[] = [
    ...generatedCards,
    ...STARTER_QUESTIONS,
  ]
  const selectedCard = drillCards[drillIndex] ?? drillCards[0]

  const generateAudit = async () => {
    if (auditLoading) return
    setAuditError(null)
    if (!props.scriptText.trim() && !props.critiqueResult && !props.liveEvents.length && !props.liveScores) {
      setAuditError('There is no meaningful session content to audit.')
      return
    }
    if (props.strictLocalOnly || !navigator.onLine) {
      setAuditError(
        'The deep audit cannot run in strict local-only or offline mode because this Phase 3 implementation does not support a verified local-only deep audit. Your notes and session data are preserved.',
      )
      return
    }

    setAuditLoading(true)
    const start = performance.now()
    try {
      const transcript = buildTranscript(props, notes)
      const response = await runDeepCloudAudit({
        transcript,
        persona: props.persona,
        preferLocalFallback: true,
      })
      props.onDebriefComplete(response.data)
      props.onRecordTelemetry({
        id: uniqueId('deep-audit'),
        timestamp: Date.now(),
        inferenceSource: response.inferenceSource,
        modelUsed: response.modelUsed,
        latencyMs: response.latencyMs,
        executionMode: 'PREFER_IN_CLOUD',
        success: true,
        operationLabel: 'Deep cloud debrief audit',
        inferenceEvent: true,
      })
    } catch (error) {
      const latency = performance.now() - start
      setAuditError(
        error instanceof Error
          ? error.message
          : 'The deep audit could not be completed.',
      )
      props.onRecordTelemetry({
        id: uniqueId('deep-audit'),
        timestamp: Date.now(),
        inferenceSource: 'UNKNOWN',
        modelUsed: 'unknown',
        latencyMs: latency,
        executionMode: 'PREFER_IN_CLOUD',
        success: false,
        operationLabel: 'Deep cloud debrief audit',
        inferenceEvent: true,
      })
    } finally {
      setAuditLoading(false)
    }
  }

  const saveSession = async () => {
    if (saveGuardRef.current || saveLoading) return
    setSaveError(null)
    if (!props.scriptText.trim()) {
      setSaveError('Add a pitch script before saving this session.')
      return
    }
    saveGuardRef.current = true
    setSaveLoading(true)
    try {
      const saved = await savePitchSession({
        userId: user?.uid ?? 'guest',
        persona: props.persona,
        pitchTitle:
          props.scriptText.trim().split(/\n/)[0]?.slice(0, 80) ||
          'Untitled pitch',
        scriptSnapshot: props.scriptText,
        critique: props.critiqueResult ?? undefined,
        liveEvents: props.liveEvents,
        finalScores: props.liveScores ?? undefined,
        debrief: props.debriefResult ?? undefined,
      })
      setSavedRecord(saved)
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : 'The pitch session could not be saved.',
      )
      saveGuardRef.current = false
    } finally {
      setSaveLoading(false)
    }
  }

  const evaluateAnswer = async () => {
    if (drillLoading) return
    const answer = drillAnswers[drillIndex] ?? ''
    setDrillError(null)
    setDrillEvaluation(null)
    if (!answer.trim()) {
      setDrillError('Enter an answer before evaluating the card.')
      return
    }
    if (props.strictLocalOnly || !navigator.onLine) {
      setDrillError(
        'Local-only and offline drill evaluation is unavailable because no verified Nano execution result was received. The answer is preserved.',
      )
      return
    }

    setDrillLoading(true)
    try {
      const response = await evaluateDrillAnswer(
        selectedCard.question,
        answer.trim(),
      )
      setDrillEvaluation({
        ...response.data,
        source: response.inferenceSource,
        modelUsed: response.modelUsed,
        latencyMs: response.latencyMs,
      })
      props.onRecordTelemetry({
        id: uniqueId('drill-evaluation'),
        timestamp: Date.now(),
        inferenceSource: response.inferenceSource,
        modelUsed: response.modelUsed,
        latencyMs: response.latencyMs,
        executionMode: 'PREFER_ON_DEVICE',
        success: true,
        operationLabel: 'Flashcard answer evaluation',
        inferenceEvent: true,
      })
    } catch (error) {
      setDrillError(
        error instanceof Error
          ? error.message
          : 'The answer could not be evaluated.',
      )
      props.onRecordTelemetry({
        id: uniqueId('drill-evaluation'),
        timestamp: Date.now(),
        inferenceSource: 'UNKNOWN',
        modelUsed: 'unknown',
        latencyMs: 0,
        executionMode: 'PREFER_ON_DEVICE',
        success: false,
        operationLabel: 'Flashcard answer evaluation',
        inferenceEvent: true,
      })
    } finally {
      setDrillLoading(false)
    }
  }

  const audit = props.debriefResult
  const auditStatus = savedRecord
    ? syncLabel(savedRecord.syncedStatus)
    : null

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
              Deep AI Debrief Audit
            </p>
            <h2 className="mt-1 text-xl font-semibold">Pitch readiness review</h2>
          </div>
          {audit && (
            <div className="w-full max-w-xs">
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-400">Overall readiness</span>
                <span className="font-semibold text-slate-100">{audit.overallScore}/100</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-emerald-400"
                  style={{ width: `${Math.max(0, Math.min(100, audit.overallScore))}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Paste additional judge questions, audience reactions, or answers from your pitch session..."
          className="mt-4 min-h-24 w-full resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-slate-500"
        />

        {auditError && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-red-500/25 bg-red-500/5 px-3 py-2 text-xs text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {auditError}
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void generateAudit()}
            disabled={auditLoading}
            className="flex h-10 items-center gap-2 rounded-md border border-violet-500/30 bg-violet-500/10 px-4 text-xs font-semibold text-violet-200 hover:border-violet-400/50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {auditLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Cloud className="h-4 w-4" />}
            {auditLoading ? 'Generating Audit...' : 'Generate Deep Debrief Audit'}
          </button>
        </div>

        {audit ? (
          <div className="mt-5 grid gap-3 lg:grid-cols-2">
            <article className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Executive Summary</h3>
              <p className="mt-2 text-sm leading-6 text-slate-200">{audit.executiveSummary}</p>
            </article>
            <article className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Key Strengths</h3>
              <ul className="mt-2 space-y-2 text-sm text-slate-200">
                {audit.strengths.map((item, index) => (
                  <li key={`${item}-${index}`} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />{item}</li>
                ))}
              </ul>
            </article>
            <article className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 lg:col-span-2">
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-400">Priority Action Items</h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {audit.actionItems.map((item, index) => (
                  <div key={`${item}-${index}`} className="rounded-md border border-slate-800 px-3 py-2 text-sm text-slate-200">{index + 1}. {item}</div>
                ))}
              </div>
            </article>
          </div>
        ) : (
          <div className="mt-5 rounded-lg border border-dashed border-slate-800 px-4 py-6 text-center text-sm text-slate-500">
            Generate an audit to see the readiness score, executive summary, strengths, and priority actions.
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <div>
            {saveError && <p className="mb-2 text-xs text-red-300">{saveError}</p>}
            {auditStatus ? (
              <span className={`inline-flex rounded-md border px-2.5 py-1.5 text-xs font-semibold ${auditStatus.style}`}>
                {auditStatus.label}
              </span>
            ) : (
              <span className="text-xs text-slate-500">Not yet saved</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void saveSession()}
            disabled={saveLoading || Boolean(savedRecord)}
            className="flex h-10 items-center gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 px-4 text-xs font-semibold text-sky-200 hover:border-sky-400/50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saveLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Archive className="h-4 w-4" />}
            {savedRecord ? 'Pitch Session Saved' : 'Save Pitch Session'}
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Offline-First Q&amp;A Practice</p>
            <h2 className="mt-1 text-xl font-semibold">Flashcard Drills</h2>
          </div>
          <span className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400">{drillIndex + 1} / {drillCards.length}</span>
        </div>

        {selectedCard && (
          <div className="mt-4">
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className={`rounded border px-2 py-1 text-[10px] font-semibold ${selectedCard.aiGenerated ? 'border-violet-500/30 text-violet-300' : 'border-slate-700 text-slate-400'}`}>
                  {selectedCard.aiGenerated ? 'From Deep Audit' : 'Starter Question'}
                </span>
                {props.strictLocalOnly && <span className="flex items-center gap-1 text-[10px] text-amber-300"><LockKeyhole className="h-3 w-3" /> Strict local</span>}
              </div>
              <h3 className="mt-3 text-base font-semibold leading-6 text-slate-100">{selectedCard.question}</h3>
              {selectedCard.hint && <p className="mt-3 text-sm text-slate-400"><strong className="text-slate-300">Hint:</strong> {selectedCard.hint}</p>}
              {selectedCard.idealStructure && <p className="mt-2 text-sm text-slate-400"><strong className="text-slate-300">Ideal structure:</strong> {selectedCard.idealStructure}</p>}
            </div>

            <textarea
              value={drillAnswers[drillIndex] ?? ''}
              onChange={(event) => setDrillAnswers((current) => ({ ...current, [drillIndex]: event.target.value }))}
              placeholder="Draft a concise answer..."
              className="mt-3 min-h-28 w-full resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-slate-500"
            />

            {drillError && <div className="mt-3 flex items-start gap-2 text-xs text-red-300"><AlertCircle className="h-4 w-4 shrink-0" />{drillError}</div>}

            {drillEvaluation && (
              <div className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-lg text-emerald-300">{drillEvaluation.score}/100</strong>
                  <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">
                    {drillEvaluation.source} · {drillEvaluation.modelUsed} · {Math.round(drillEvaluation.latencyMs)} ms
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-200"><strong>Feedback:</strong> {drillEvaluation.feedback}</p>
                <p className="mt-2 text-sm text-slate-300"><strong>Stronger answer:</strong> {drillEvaluation.betterAnswer}</p>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setDrillEvaluation(null)
                  setDrillError(null)
                  setDrillIndex((current) => Math.max(0, current - 1))
                }}
                disabled={drillIndex === 0}
                className="flex h-9 items-center gap-1 rounded-md border border-slate-700 px-3 text-xs text-slate-300 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" /> Previous
              </button>
              <button
                type="button"
                onClick={() => void evaluateAnswer()}
                disabled={drillLoading}
                className="flex h-10 items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 text-xs font-semibold text-emerald-200 disabled:opacity-60"
              >
                {drillLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <LockKeyhole className="h-4 w-4" />}
                {drillLoading ? 'Evaluating...' : 'Evaluate Answer Locally ($0)'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrillEvaluation(null)
                  setDrillError(null)
                  setDrillIndex((current) => Math.min(drillCards.length - 1, current + 1))
                }}
                disabled={drillIndex === drillCards.length - 1}
                className="flex h-9 items-center gap-1 rounded-md border border-slate-700 px-3 text-xs text-slate-300 disabled:opacity-40"
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Saved Pitch History</p>
            <h2 className="mt-1 text-xl font-semibold">{user ? 'Your sessions' : 'Guest sessions'}</h2>
          </div>
          {!navigator.onLine && <span className="flex items-center gap-1 text-xs text-amber-300"><WifiOff className="h-4 w-4" /> Offline</span>}
        </div>

        {selectedHistory ? (
          <div className="mt-4">
            <button type="button" onClick={() => setSelectedHistory(null)} className="mb-3 text-xs text-sky-300">← Return to current history</button>
            <article className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded border border-slate-700 px-2 py-1 text-[10px] text-slate-300">{personaLabel(selectedHistory.persona)}</span>
                <span className="text-xs text-slate-500">{formatTimestamp(selectedHistory.createdAt)}</span>
              </div>
              {selectedHistory.debrief ? (
                <div className="mt-3">
                  <strong className="text-lg text-slate-100">{selectedHistory.debrief.overallScore}/100 readiness</strong>
                  <p className="mt-2 text-sm leading-6 text-slate-300">{selectedHistory.debrief.executiveSummary}</p>
                </div>
              ) : <p className="mt-3 text-sm text-slate-500">No completed debrief is stored for this session.</p>}
              {selectedHistory.finalScores && <p className="mt-3 text-xs text-slate-400">Clarity {selectedHistory.finalScores.clarity} · Confidence {selectedHistory.finalScores.confidence} · Technical depth {selectedHistory.finalScores.technicalDepth} · Persuasion {selectedHistory.finalScores.persuasion}</p>}
            </article>
          </div>
        ) : (
          <>
            {historyLoading && <p className="mt-4 text-sm text-slate-500">Loading saved sessions...</p>}
            {historyError && <p className="mt-4 text-sm text-red-300">{historyError}</p>}
            {!historyLoading && history.length === 0 && <p className="mt-4 rounded-lg border border-dashed border-slate-800 py-6 text-center text-sm text-slate-500">No pitch sessions saved yet.</p>}
            <div className="mt-4 space-y-2">
              {history.map((record) => {
                const status = syncLabel(record.syncedStatus)
                return (
                  <button
                    key={record.id}
                    type="button"
                    onClick={() => setSelectedHistory(record)}
                    className="flex w-full items-center gap-3 rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-3 text-left hover:border-slate-700"
                  >
                    <span className="rounded border border-slate-700 px-2 py-1 text-[10px] text-slate-300">{personaLabel(record.persona)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-200">{record.pitchTitle}</span>
                      <span className="mt-0.5 block text-[10px] text-slate-500">{formatTimestamp(record.createdAt)}</span>
                    </span>
                    {record.debrief && <span className="text-sm font-semibold text-slate-200">{record.debrief.overallScore}/100</span>}
                    <span className={`rounded border px-2 py-1 text-[10px] ${status.style}`}>{status.label}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
