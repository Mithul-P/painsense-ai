import type { Scenario } from './engine'

// Three short stories, one per thing the Track 03 judges look for:
//   1. pain noticed in real time, with a reason, confirmed by the patient
//   2. reliability: a single grimace does not raise an alarm
//   3. real care settings: the face is not always visible
// Patients come from shared/mock/patients.json.

export const SCENARIOS: Scenario[] = [
  {
    id: 'confirmed',
    patientId: 'bed-01',
    title: 'Pain, noticed and confirmed',
    summary: 'Lakshmi has dementia and speaks Tamil. She is in pain and cannot say so.',
    takeaway:
      'Noticed in real time, explained in words a nurse can check, confirmed by the patient, and the score falls after care. That fall is our relief-rate measure.',
    segments: [
      {
        seconds: 7,
        to: { face: 0.04, body: 0.05, sound: 0.02 },
        reasons: [],
        caption:
          'Lakshmi has dementia. She cannot tell anyone she is in pain, so today it goes unnoticed until someone happens to check. A phone by her bed watches quietly. Video never leaves the phone.',
        area: 'problem',
      },
      {
        seconds: 6,
        to: { face: 0.8, body: 0.22, sound: 0.08 },
        rampS: 5,
        reasons: ['brow_lowering', 'eye_tightening'],
        caption:
          'Her brows pull down and her eyes squeeze. MediaPipe measures these face movements every frame: the same cues nurses use on the PAINAD pain scale.',
        area: 'ai',
      },
      {
        seconds: 26,
        to: { face: 0.82, body: 0.45, sound: 0.85 },
        rampS: 3,
        reasons: ['brow_lowering', 'eye_tightening', 'restlessness', 'groaning'],
        caption:
          'She starts groaning and shifting. YAMNet hears the groan, the pose model sees the restlessness, and the three signals are fused into one score.',
        area: 'ai',
      },
    ],
    blinksAt: [2, 4],
    relief: [
      {
        seconds: 10,
        to: { face: 0.05, body: 0.06, sound: 0.02 },
        rampS: 8,
        reasons: [],
        caption:
          'The nurse comes and gives pain relief. The score falls back to calm: the system shows that the care worked.',
        area: 'impact',
      },
    ],
  },
  {
    id: 'no-false-alarm',
    patientId: 'bed-02',
    title: 'A grimace is not an alarm',
    summary: 'Ramesh had a stroke. He winces once while coughing. That is not ongoing pain.',
    takeaway:
      'The raw score crossed 6, but the alert needs the smoothed score held for 10 seconds. No false alarm, so nurses keep trusting the alerts they do get.',
    segments: [
      {
        seconds: 6,
        to: { face: 0.05, body: 0.05, sound: 0.02 },
        reasons: [],
        caption:
          'Ramesh had a stroke and has trouble speaking. Caregivers ignore systems that cry wolf, so false alarms matter as much as missed pain.',
        area: 'problem',
      },
      {
        seconds: 6,
        to: { face: 0.95, body: 0.5, sound: 0.6 },
        rampS: 1,
        reasons: ['brow_lowering', 'eye_tightening', 'restlessness', 'heavy_breathing'],
        caption: 'He coughs and winces sharply. The raw score jumps above 6.',
        area: 'feasibility',
      },
      {
        seconds: 14,
        to: { face: 0.05, body: 0.06, sound: 0.03 },
        rampS: 2,
        reasons: [],
        caption:
          'It passes. The score is averaged over 5 seconds and must stay above 6 for 10 seconds, so one wince never pages a nurse at 3 a.m.',
        area: 'impact',
      },
    ],
    blinksAt: [],
    relief: [],
  },
  {
    id: 'face-away',
    patientId: 'bed-03',
    title: 'Face turned away',
    summary: 'Arjun is autistic and non-verbal. He turns to the wall, rocking and crying.',
    takeaway:
      'Even with no face in view, body movement and sound raised the alert, and it honestly says there was no blink response, so the nurse knows to go and check.',
    segments: [
      {
        seconds: 6,
        to: { face: 0.05, body: 0.08, sound: 0.03 },
        reasons: [],
        caption:
          'Arjun is autistic and non-verbal. In a real ward, patients do not keep facing the camera.',
        area: 'problem',
      },
      {
        seconds: 30,
        to: { face: 0, body: 0.85, sound: 0.8 },
        rampS: 5,
        faceVisible: false,
        reasons: ['restlessness', 'rocking', 'crying'],
        caption:
          'He turns to the wall, rocking and crying. With no face in view, the face weight is shared between body and sound, so the alert can still fire.',
        area: 'feasibility',
      },
    ],
    blinksAt: [],
    relief: [
      {
        seconds: 10,
        to: { face: 0.05, body: 0.1, sound: 0.03 },
        rampS: 8,
        reasons: [],
        caption: 'A caregiver comforts him and he settles. The score returns to calm.',
        area: 'impact',
      },
    ],
  },
]
