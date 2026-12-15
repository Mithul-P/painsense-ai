import { LogOut, Moon, Sun, Volume2, VolumeX } from 'lucide-react'
import type { ConnectionState } from '../api/backend'
import { demoHref, wardHref } from '../hooks/useHashRoute'
import { Button } from './Button'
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
  /** The signed-in nurse, and how to sign out. */
  nurse?: string
  onSignOut?: () => void
}

export function Header({ conn, now, soundOn, onToggleSound, needsUnlock, onUnlock, theme, onToggleTheme, nurse, onSignOut }: Props) {
  const SoundIcon = soundOn ? Volume2 : VolumeX
  const ThemeIcon = theme === 'dark' ? Sun : Moon
  return (
    <header className="sticky top-0 z-20 bg-bar text-on-bar">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-2 px-4 sm:px-6 lg:px-8">
        <a href={wardHref} className="mr-auto flex items-center gap-3 rounded-md">
          <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
            <rect width="32" height="32" rx="8" className="fill-brand" />
            <path d="M6 17h5l3-7 4 13 3-6h5" fill="none" className="stroke-on-brand" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="text-lg font-semibold">PainSense</span>
        </a>

        <nav className="mr-2 hidden items-center sm:flex" aria-label="Pages">
          {[
            ['Ward', wardHref],
            ['Demo', demoHref],
          ].map(([label, href]) => (
            <a key={href} href={href} className="inline-flex h-11 items-center rounded-[10px] px-3 text-[15px] font-medium hover:bg-bar-raised">
              {label}
            </a>
          ))}
        </nav>
        <ConnectionIndicator conn={conn} now={now} />

        {needsUnlock ? (
          // The browser keeps the page silent until someone clicks once.
          <button
            type="button"
            onClick={onUnlock}
            className="inline-flex h-11 items-center gap-2 rounded-[10px] bg-brand px-3 text-[15px] font-semibold whitespace-nowrap text-on-brand sm:px-4"
          >
            <Volume2 size={18} strokeWidth={2} aria-hidden="true" /> Turn on sound
          </button>
        ) : (
          <Button kind="bar" onClick={onToggleSound} aria-pressed={soundOn} aria-label={soundOn ? 'Voice alerts on' : 'Voice alerts off'}>
            <SoundIcon size={20} strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden md:inline">{soundOn ? 'Voice on' : 'Voice off'}</span>
          </Button>
        )}

        <Button kind="bar" onClick={onToggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
          <ThemeIcon size={20} strokeWidth={1.75} aria-hidden="true" />
        </Button>

        {nurse && (
          <Button kind="bar" onClick={onSignOut} aria-label={`Sign out ${nurse}`}>
            <LogOut size={20} strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden lg:inline">Sign out {nurse}</span>
          </Button>
        )}
      </div>
    </header>
  )
}
