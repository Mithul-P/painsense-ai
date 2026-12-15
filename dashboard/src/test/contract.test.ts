import Ajv2020 from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { describe, expect, it } from 'vitest'
import schema from '@shared/contract.schema.json'
import { MockBackend, SEED_ALERTS, SEED_PATIENTS, SEED_TICKS } from '../mock/mockBackend'
import type { DashboardMessage } from '../types'

// The mock data and everything the mock backend emits must match
// shared/contract.schema.json, or the demo would be lying about the contract.

const ajv = new Ajv2020({ allErrors: true, strict: false })
addFormats(ajv)
ajv.addSchema(schema)
const def = (name: string) => {
  const v = ajv.getSchema(`${schema.$id}#/$defs/${name}`)
  if (!v) throw new Error(`no schema for ${name}`)
  return v
}

function expectValid(name: string, data: unknown) {
  const validate = def(name)
  const ok = validate(data)
  if (!ok) throw new Error(`${name} invalid: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(data)}`)
  expect(ok).toBe(true)
}

describe('shared/mock data matches the contract schema', () => {
  it.each(SEED_PATIENTS.map((p) => [p.patient_id, p]))('patient %s', (_, p) => expectValid('patient', p))
  it.each(SEED_TICKS.map((t, i) => [i, t]))('tick #%s', (_, t) => {
    expectValid('tick', t)
    expectValid('ws_dashboard_message', t)
  })
  it.each(SEED_ALERTS.map((a) => [a.alert_id, a]))('alert %s', (_, a) => expectValid('alert', a))
})

describe('mock backend output matches the contract schema', () => {
  it('snapshot, ticks, alerts, bedside_status and alert_ack all validate', async () => {
    let clock = Date.parse('2026-12-15T21:00:00Z')
    let seed = 42
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const mock = new MockBackend({ now: () => clock, random, latencyMs: 0, backfillS: 5 })

    const seen: DashboardMessage[] = []
    const stop = mock.connect((m) => seen.push(m), () => {})
    stop() // we drive the simulation by hand below
    for (let i = 0; i < 200; i++) {
      clock += 1000
      seen.push(...mock.step())
    }
    const created = seen.filter((m) => m.type === 'alert')
    expect(created.length).toBeGreaterThanOrEqual(3) // about one every 45 s
    expect(seen.some((m) => m.type === 'bedside_status')).toBe(true)
    // Each alert starts unanswered; the patient's answer follows as an update.
    expect(created.every((m) => m.type === 'alert' && m.alert.confirmed === 'pending')).toBe(true)
    expect(seen.some((m) => m.type === 'alert_update' && m.alert.confirmed !== 'pending')).toBe(true)

    // Acking broadcasts alert_ack to connected listeners.
    mock.connect((m) => seen.push(m), () => {})
    const target = created[0].type === 'alert' ? created[0].alert : null
    const acked = await mock.ack(target!.alert_id, 'Nurse Priya')
    expectValid('alert', acked)
    expect(acked.status).toBe('acked')
    expect(seen.some((m) => m.type === 'alert_ack' && m.alert_id === target!.alert_id)).toBe(true)

    const judged = await mock.outcome(target!.alert_id, 'real_pain')
    expectValid('alert', judged)
    expect(judged).toMatchObject({ outcome: 'real_pain', acked_by: 'Nurse Priya' })
    expectValid('outcome_request', { outcome: 'false_alarm' })

    for (const m of seen) expectValid('ws_dashboard_message', m)
    for (const m of seen) if (m.type === 'alert') expectValid('alert', m.alert)
    for (const a of await mock.getAlerts()) expectValid('alert', a)
  })
})
