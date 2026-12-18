import { HeroMotion } from '@/components/HeroMotion'
const agentPaths = [[{ x: 1, y: 2 }, { x: 3, y: 4 }]]
export default function HeroDev() { return <HeroMotion agentPaths={agentPaths} returnPaths={{ a: [{ x: 0, y: 0 }] }} /> }
