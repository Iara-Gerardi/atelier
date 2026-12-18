export function LinkCard({ href, title, avatarUrl, createdAt }: { href: string; title: string; avatarUrl: string; createdAt: string }) {
  return <a href={href}><img src={avatarUrl} alt="" />{title}<time>{createdAt}</time></a>
}
