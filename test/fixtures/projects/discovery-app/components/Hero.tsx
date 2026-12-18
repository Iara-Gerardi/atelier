import { ProgressiveImage } from './ProgressiveImage'
import { FeatureVideo } from './FeatureVideo'
export function Hero() {
  return <section><ProgressiveImage src="/images/hero.jpg" alt="Board" /><FeatureVideo basePath="/landing-demos/en/board" play showVideo /></section>
}
