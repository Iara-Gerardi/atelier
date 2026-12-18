async function load(token: string) { const r = await fetch('http://localhost:4000/view/' + token); return r.json() as Promise<{ title: string }> }
export async function PublicCanvas({ token }: { token: string }) {
  const data = await load(token)
  return <h1>{data.title}</h1>
}
