import { Moon, Sun, Volume2, VolumeX } from 'lucide-react'
import type { ConnectionState } from '../api/backend'
import { wardHref } from '../hooks/useHashRoute'
import { ConnectionIndicator } from './ConnectionIndicator'

interface Props {
  conn: ConnectionState
  now: number
  soundOn: boolean
  onToggleSound: () => void
  needsUnlock: boolean
  onUnlock: () => void
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  accountName?: string
  onSignOut?: () => void
}

const quiet =
  'inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-secondary ring-1 ring-line transition-colors duration-150 hover:bg-raised hover:text-primary'

export function Header({ conn, now, soundOn, onToggleSound, needsUnlock, onUnlock, theme, onToggleTheme, accountName, onSignOut }: Props) {
  return (
    <header className="ward-top sticky top-0 z-20 border-b border-line bg-bar">
      <div className="mx-auto flex min-h-16 max-w-[1600px] flex-wrap items-center gap-2 px-4 py-2 sm:gap-4 sm:px-6 lg:px-8">
        <a href={wardHref} className="flex items-center gap-3 rounded-md">
          <svg viewBox="0 0 32 32" width="36" height="36" aria-hidden="true">
            <rect width="32" height="32" rx="8" className="fill-accent" />
            <path d="M6 17h5l3-7 4 13 3-6h5" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="text-[19px] font-semibold tracking-tight">PainSense AI</span>
          <span className="hidden text-sm text-muted sm:inline">Care coordination</span>
        </a>

        <div className="ward-controls ml-auto flex flex-wrap items-center gap-2">
          <ConnectionIndicator conn={conn} now={now} />

          {needsUnlock && (
            <button
              type="button"
              onClick={onUnlock}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-medium text-on-accent transition-colors duration-150 hover:bg-accent-hover"
            >
              <Volume2 size={16} strokeWidth={1.75} aria-hidden="true" /> Enable sound
            </button>
          )}

          <button type="button" onClick={onToggleSound} aria-pressed={soundOn} className={quiet}>
            {soundOn ? <Volume2 size={16} strokeWidth={1.5} aria-hidden="true" /> : <VolumeX size={16} strokeWidth={1.5} aria-hidden="true" />}
            <span className="hidden md:inline">{soundOn ? 'Voice on' : 'Voice off'}</span>
            <span className="sr-only md:hidden">{soundOn ? 'Voice alerts on' : 'Voice alerts off'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="theme-control"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}<span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          {accountName && <span className="ward-account-name text-sm text-secondary">{accountName}</span>}
          {onSignOut && <button type="button" onClick={onSignOut} className={quiet}>Sign out</button>}
        </div>
      </div>
    </header>
  )
}
