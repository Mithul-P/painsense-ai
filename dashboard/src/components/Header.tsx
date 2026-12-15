import { Moon, Sun, Volume2, VolumeX } from 'lucide-react'
import type { ConnectionState } from '../api/backend'
import { demoHref, wardHref } from '../hooks/useHashRoute'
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
}

const quiet =
  'inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-secondary ring-1 ring-line transition-colors duration-150 hover:bg-raised hover:text-primary'

export function Header({ conn, now, soundOn, onToggleSound, needsUnlock, onUnlock, theme, onToggleTheme }: Props) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bar">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-4 px-6 lg:px-8">
        <a href={wardHref} className="flex items-center gap-3 rounded-md">
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
            <rect width="32" height="32" rx="8" className="fill-accent" />
            <path d="M6 17h5l3-7 4 13 3-6h5" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="text-[17px] font-medium">PainSense</span>
          <span className="hidden text-sm text-muted sm:inline">Ward monitor</span>
        </a>

        <nav className="ml-4 flex items-center gap-1 text-sm" aria-label="Screens">
          <a href={wardHref} className="rounded-md px-3 py-2 text-secondary hover:bg-raised hover:text-primary">Ward</a>
          <a href={demoHref} className="rounded-md px-3 py-2 text-secondary hover:bg-raised hover:text-primary">Demo</a>
        </nav>

        <div className="ml-auto flex items-center gap-2">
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
            className={quiet}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} aria-hidden="true" /> : <Moon size={16} strokeWidth={1.5} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  )
}
