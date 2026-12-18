import type { ButtonHTMLAttributes, ReactNode } from 'react'
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { size?: 'sm' | 'md' | 'lg'; children: ReactNode }
export function FloatingIconButton({ size = 'md', children, ...rest }: Props) {
  return <button className={'icon-btn ' + size} {...rest}>{children}</button>
}
