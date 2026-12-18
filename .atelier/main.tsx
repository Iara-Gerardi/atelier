// The workbench shell and the documents that run project code share this
// entry. Nothing is imported statically: each branch loads only what its
// document needs, and project-code documents install their guards first.
const params = new URLSearchParams(location.search)
const runsProjectCode = ['atelier-frame', 'atelier-manifest', 'atelier-stage'].some((mode) => params.has(mode))

if (runsProjectCode) void import('./runtime/document').then(({ startDocument }) => startDocument())
else void import('./shell').then(({ startShell }) => startShell())
