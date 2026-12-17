export function previewFont(name: string) {
  const fontFamily = name.replaceAll('_', ' ')
  const className = 'atelier-font-' + name
  return (options: { variable?: string } = {}) => {
    const variable = options.variable ? className + '-variable' : ''
    if (typeof document !== 'undefined' && !document.getElementById(className)) {
      const style = document.createElement('style')
      style.id = className
      const family = JSON.stringify(fontFamily)
      style.textContent = '.' + className + ' { font-family: ' + family + ' }'
      if (options.variable && /^--[\w-]+$/.test(options.variable)) {
        style.textContent += '.' + variable + ' { ' + options.variable + ': ' + family + ' }'
      }
      document.head.append(style)
    }
    return { className, variable, style: { fontFamily } }
  }
}
