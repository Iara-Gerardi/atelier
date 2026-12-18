export function FeatureVideo({ basePath, play = false, showVideo = false }: { basePath: string; play?: boolean; showVideo?: boolean }) {
  if (!showVideo) return <img src={`${basePath}-desktop.jpg`} alt="" />
  return <video poster={`${basePath}-desktop.jpg`} src={`${basePath}-desktop.mp4`} autoPlay={play} preload="none" />
}
