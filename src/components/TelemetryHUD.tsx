import { useEffect, useRef, useState } from 'react'
import { Activity, TestTube2, X } from 'lucide-react'
import type { TelemetryEntry, TelemetryState } from '../types/mockroom'

export type NanoReadiness = 'checking' | 'available' | 'downloading' | 'unavailable'

export interface TelemetryHUDProps {
  open?: boolean
  onClose?: () => void
  isOnline: boolean
  simulatedOffline: boolean
  strictLocalOnly: boolean
  onToggleOffline: () => void
  telemetry: TelemetryState
  nanoReadiness: NanoReadiness
  onRefreshNano: () => void
  theme: 'dark' | 'light'
  onThemeToggle: () => void
  onTestPing: () => void
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime())
    ? 'Unknown time'
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export default function TelemetryHUD(props: TelemetryHUDProps) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = props.open ?? internalOpen
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        props.onClose?.()
        setInternalOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, props.onClose])

  if (!open) return null

  const close = () => {
    setInternalOpen(false)
    props.onClose?.()
  }

  return (
    <>
      <button type="button" aria-label="Close telemetry drawer" className="fixed inset-0 z-[60] cursor-default bg-black/20 backdrop-blur-[1px]" onClick={close} />
      <aside role="dialog" aria-label="Telemetry inspector" className="telemetry-drawer">
        <div className="telemetry-drawer-head">
          <div><strong>Telemetry Inspector</strong><span>{props.telemetry.history.length} routing events</span></div>
          <button ref={closeRef} type="button" onClick={close} aria-label="Close telemetry log"><X className="h-4 w-4" /></button>
        </div>
        <button type="button" onClick={props.onTestPing} className="telemetry-ping"><TestTube2 className="h-4 w-4" />Test Telemetry Ping</button>
        <div className="telemetry-list">
          {props.telemetry.history.length === 0 ? (
            <div className="telemetry-empty"><Activity className="h-5 w-5" /><p>No routing events recorded.</p></div>
          ) : props.telemetry.history.map((entry: TelemetryEntry) => (
            <article key={entry.id} className="telemetry-event">
              <div className="telemetry-event-top">
                <strong>{entry.operationLabel ?? 'Inference'}</strong>
                <time>{formatTimestamp(entry.timestamp)}</time>
              </div>
              <div className="telemetry-event-meta">
                <span className={entry.inferenceSource === 'IN_CLOUD' ? 'route-cloud' : 'route-local'}>
                  {entry.inferenceSource}
                </span>
                <span>{Math.round(entry.latencyMs)}ms</span>
                {entry.modelUsed && <span>{entry.modelUsed}</span>}
              </div>
            </article>
          ))}
        </div>
      </aside>
    </>
  )
}
