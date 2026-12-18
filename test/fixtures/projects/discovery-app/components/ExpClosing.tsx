import LandingClosing from './LandingClosing'
export function ExpClosing({ variant }: { variant: 'a' | 'b' }) {
  return <div data-variant={variant}><LandingClosing /></div>
}
