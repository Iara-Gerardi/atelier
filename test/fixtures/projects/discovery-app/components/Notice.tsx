type Props = { kind: 'link'; href: string; label: string } | { kind: 'action'; onAction: () => void; cta: string }
export function Notice(props: Props) {
  if (props.kind === 'link') return <a href={props.href}>{props.label}</a>
  return <button onClick={props.onAction}>{props.cta}</button>
}
