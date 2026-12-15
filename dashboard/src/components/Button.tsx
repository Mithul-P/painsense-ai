import type { ButtonHTMLAttributes } from 'react'

type Kind = 'primary' | 'secondary' | 'bar'
type Size = 'sm' | 'md' | 'lg'

const KIND: Record<Kind, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover',
  secondary: 'bg-card text-primary ring-1 ring-line-strong ring-inset hover:bg-raised',
  // For the navy header, which looks the same in both themes.
  bar: 'text-on-bar hover:bg-bar-raised',
}

// 44px is the smallest comfortable touch target; "sm" is for text-size actions beside others.
const SIZE: Record<Size, string> = {
  sm: 'h-9 px-3 text-sm rounded-lg',
  md: 'h-11 px-4 text-[15px] rounded-[10px]',
  lg: 'h-14 px-5 text-[17px] rounded-xl',
}

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: Kind
  size?: Size
}

export function Button({ kind = 'primary', size = 'md', className = '', type = 'button', ...rest }: Props) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 font-medium whitespace-nowrap transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] disabled:opacity-60 ${KIND[kind]} ${SIZE[size]} ${className}`}
      {...rest}
    />
  )
}
