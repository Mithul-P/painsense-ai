import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react'

const BOX = 'h-11 w-full min-w-0 rounded-[10px] border border-line-strong bg-card px-3 text-[15px] font-normal text-primary placeholder:text-muted'

export function Field({ label, hint, ...input }: { label: string; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="grid gap-1 text-[15px] font-medium">
      {label}
      <input className={BOX} {...input} />
      {hint && <span className="text-sm font-normal text-secondary">{hint}</span>}
    </label>
  )
}

export function SelectField({ label, options, ...select }: { label: string; options: Record<string, string> } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="grid gap-1 text-[15px] font-medium">
      {label}
      <select className={BOX} {...select}>
        {Object.entries(options).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}
