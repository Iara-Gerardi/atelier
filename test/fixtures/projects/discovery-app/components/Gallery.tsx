type Media = { id: string; caption: string; thumb: string; credit: string; width: number; height: number; tags: string[]; author: { id: string; name: string; avatarUrl: string; bio: string } }
type Data = { title: string; subtitle: string; items: Media[]; related: Media[]; cover: { url: string; alt: string; poster: string } }
export function Gallery({ data, videoSrc, posterImage, thumbnailUrl, basePath }: { data: Data; videoSrc: string; posterImage: string; thumbnailUrl: string; basePath: string }) {
  return <div><img src={data.cover.url} alt={data.cover.alt} /><video src={videoSrc} poster={posterImage} /><img src={thumbnailUrl} alt="" /><img src={`${basePath}-desktop.jpg`} alt="" /></div>
}
export function Loose({ value, legacy }: { value: any; legacy: import('./missing').Thing }) { return <p>{String(value)}{String(legacy)}</p> }
