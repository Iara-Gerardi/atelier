export function Greeting({ name, tone = 'casual' }: { name: string; tone?: 'formal' | 'casual' }) {
  return <h1>{tone === 'formal' ? 'Good day' : 'Hi'}, {name}</h1>
}
