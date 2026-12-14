import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ScoreGauge } from '../components/ScoreGauge'
import { bandFor, formatScore } from './bands'

describe('score bands', () => {
  it.each([
    [0, 'calm'],
    [3.9, 'calm'],
    [4, 'watch'],
    [5.9, 'watch'],
    [6, 'pain'],
    [10, 'pain'],
  ] as const)('%d is %s', (score, band) => {
    expect(bandFor(score)).toBe(band)
  })

  it('formats with one decimal and clamps to 0-10', () => {
    expect(formatScore(6.44)).toBe('6.4')
    expect(formatScore(12)).toBe('10.0')
    expect(formatScore(-1)).toBe('0.0')
  })
})

describe('ScoreGauge', () => {
  it('shows the score and the band in words, not only colour', () => {
    render(<ScoreGauge score={7.1} />)
    const meter = screen.getByRole('meter', { name: 'Pain score' })
    expect(meter).toHaveAttribute('aria-valuetext', 'Pain score 7.1 out of 10, Pain')
    expect(screen.getByText('7.1')).toBeInTheDocument()
    expect(screen.getByText('Pain')).toBeInTheDocument()
  })

  it('shows Watch and Calm labels', () => {
    const { rerender } = render(<ScoreGauge score={4.5} />)
    expect(screen.getByText('Watch')).toBeInTheDocument()
    rerender(<ScoreGauge score={1} />)
    expect(screen.getByText('Calm')).toBeInTheDocument()
  })

  it('says when there is no data yet', () => {
    render(<ScoreGauge score={null} />)
    expect(screen.getByText('Waiting for data')).toBeInTheDocument()
  })
})
