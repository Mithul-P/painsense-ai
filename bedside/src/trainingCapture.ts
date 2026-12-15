import type { Signals } from './types';

interface Sample { participant: string; face: number; body: number; sound: number; label: 0 | 1 }

/** Explicit volunteer-only capture. No image, audio, account or patient identifiers. */
export function attachTrainingCapture(getSignals: () => Signals | null) {
  const root = document.getElementById('training-capture');
  if (!root) return;
  root.hidden = false;
  const participant = root.querySelector<HTMLInputElement>('#training-participant')!;
  const consent = root.querySelector<HTMLInputElement>('#training-consent')!;
  const status = root.querySelector<HTMLElement>('#training-message')!;
  const samples: Sample[] = [];
  function record(label: 0 | 1) {
    const code = participant.value.trim();
    if (!consent.checked || !/^V-[a-zA-Z0-9-]{2,24}$/.test(code)) {
      status.textContent = 'Use an assigned volunteer code such as V-001 and confirm consent. Never enter names or patient IDs.';
      return;
    }
    const s = getSignals();
    if (!s) {
      status.textContent = 'Wait for calibration and all three live detection signals.';
      return;
    }
    samples.push({ participant: code, ...s, label });
    status.textContent = samples.length + ' labelled observation(s) stored in this tab.';
  }
  root.querySelector<HTMLButtonElement>('#training-neutral')!.onclick = () => record(0);
  root.querySelector<HTMLButtonElement>('#training-distress')!.onclick = () => record(1);
  root.querySelector<HTMLButtonElement>('#training-export')!.onclick = () => {
    if (!samples.length) { status.textContent = 'Collect observations first.'; return; }
    const csv = ['participant,face,body,sound,label', ...samples.map(s => [s.participant, s.face, s.body, s.sound, s.label].join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a'); a.href = url; a.download = 'painsense-volunteer-observations.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = 'CSV exported. Keep it private; do not upload actual patient data.';
  };
  root.querySelector<HTMLButtonElement>('#training-clear')!.onclick = () => {
    samples.length = 0; status.textContent = 'Observations cleared from this tab.';
  };
}
