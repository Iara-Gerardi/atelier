import type { HTMLAttributes } from 'react'
export function FloatingPanel({ children, className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={'panel ' + (className ?? '')} {...rest}>{children}</div>
}
