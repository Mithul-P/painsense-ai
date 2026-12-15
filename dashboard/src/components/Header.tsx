import { Bell, Moon, Sun, Volume2, VolumeX } from 'lucide-react'
import type { ConnectionState } from '../api/backend'
import { demoHref, wardHref } from '../hooks/useHashRoute'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { NURSE_KEY } from './AckControl'
import { ConnectionIndicator } from './ConnectionIndicator'

export type Screen = 'ward' | 'patient' | 'demo'

interface Props {
  screen: Screen
  openCount: number
  conn: ConnectionState
  now: number
  soundOn: boolean
  onToggleSound: () => void
  needsUnlock: boolean
  onUnlock: () => void
  theme: 'dark' | 'light'
  onToggleTheme: () => void
}

const iconButton =
  'press inline-flex h-9 w-9 items-center justify-center rounded-lg text-secondary hover:bg-raised hover:text-primary'

function initials(name: string): string {
  const parts = name.replace(/^(nurse|sister|dr\.?)\s+/i, '').trim().split(/\s+/)
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')
}

// Top bar in the style of a medical streaming app: the mark, the screens as
// tabs with a teal underline on the current one, then live state, the alert
// bell, voice, theme and the nurse on this device.
export function Header({ screen, openCount, conn, now, soundOn, onToggleSound, needsUnlock, onUnlock, theme, onToggleTheme }: Props) {
  const [nurse] = useLocalStorage<string>(NURSE_KEY, '')

  const tab = (href: string, label: string, active: boolean, extra?: React.ReactNode) => (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={[
        'relative flex h-16 items-center gap-1.5 px-1 text-sm transition-colors duration-[var(--dur-feedback)] ease-out',
        'after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:origin-left after:bg-accent after:transition-transform after:duration-[var(--dur-enter)] after:ease-out',
        active ? 'text-primary after:scale-x-100' : 'text-secondary after:scale-x-0 hover:text-primary',
      ].join(' ')}
    >
      {label}
      {extra}
    </a>
  )

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bar/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-6 px-6 lg:px-10">
        <a href={wardHref} className="flex items-center gap-1.5 rounded-md text-[19px] leading-none font-medium tracking-tight">
          <span className="text-[26px] leading-none text-accent-text" aria-hidden="true">
            +
          </span>
          painsense
        </a>

        <nav className="flex items-center gap-6" aria-label="Screens">
          {tab(
            wardHref,
            'Ward',
            screen === 'ward',
            openCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-attention" aria-label={`${openCount} open`} />,
          )}
          {tab(demoHref, 'Demo', screen === 'demo')}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <ConnectionIndicator conn={conn} now={now} />

          {needsUnlock && (
            <button
              type="button"
              onClick={onUnlock}
              className="press inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-medium text-on-accent hover:bg-accent-hover"
            >
              <Volume2 size={16} strokeWidth={1.75} aria-hidden="true" /> Enable sound
            </button>
          )}

          <a href={wardHref} className={`${iconButton} relative`} aria-label={openCount ? `${openCount} open pain alerts` : 'No open alerts'}>
            <Bell size={18} strokeWidth={1.5} aria-hidden="true" />
            {openCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-attention px-1 text-[10px] leading-none font-medium text-on-attention tabular-nums">
                {openCount}
              </span>
            )}
          </a>

          <button
            type="button"
            onClick={onToggleSound}
            aria-pressed={soundOn}
            className={iconButton}
            aria-label={soundOn ? 'Voice alerts on' : 'Voice alerts off'}
            title={soundOn ? 'Voice on' : 'Voice off'}
          >
            {soundOn ? <Volume2 size={18} strokeWidth={1.5} aria-hidden="true" /> : <VolumeX size={18} strokeWidth={1.5} aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className={iconButton}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun size={18} strokeWidth={1.5} aria-hidden="true" /> : <Moon size={18} strokeWidth={1.5} aria-hidden="true" />}
          </button>

          {nurse.trim() && (
            <span className="ml-2 hidden items-center gap-2 text-sm text-secondary sm:inline-flex" title="Nurse on this device">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-raised text-[11px] font-medium text-accent-text">
                {initials(nurse)}
              </span>
              {nurse.trim()}
            </span>
          )}
        </div>
      </div>
    </header>
  )
}
