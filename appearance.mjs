// This optional exchange is limited to visual tokens. No service port or user data is shared.
function lightness(color) {
  const [r,g,b] = color.slice(1).match(/../g).map(part => {
    const x = parseInt(part,16) / 255
    return x <= 0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4
  })
  return 0.2126*r + 0.7152*g + 0.0722*b
}

export function appearance(data) {
  if (!data || data.type !== 'fdunav:appearance:1') return
  const {surface,text,accent,square,inset} = data
  if (![surface,text,accent].every(value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) ||
      typeof square !== 'boolean' || !Number.isInteger(inset) || inset < 0 || inset > 24) return
  const bg = lightness(surface) + 0.05
  const contrast = color => Math.max(bg/(lightness(color)+0.05),(lightness(color)+0.05)/bg)
  if (contrast(text) < 4.5 || contrast(accent) < 3) return
  return {surface,text,accent,square,inset,scheme: lightness(text) > lightness(surface) ? 'dark' : 'light'}
}

export function followAppearance() {
  if (window === parent || location.protocol !== 'fdunav-plugin:') return
  const siblings = []
  for (let i = 0; i < parent.length; i++) {
    if (parent[i] !== window) siblings.push(parent[i])
  }
  if (!siblings.length) return
  function receive(event) {
    if (!siblings.includes(event.source) || !/^fdunav-plugin:\/\/[a-z0-9.-]+$/i.test(event.origin) ||
        event.ports.length || !event.isTrusted) return
    const values = appearance(event.data)
    if (!values) return
    stop()
    const root = document.documentElement
    root.style.colorScheme = values.scheme
    root.style.setProperty('--panel-bg',values.surface)
    root.style.setProperty('--color-bg-surface',values.surface)
    root.style.setProperty('--color-text-primary',values.text)
    root.style.setProperty('--color-accent',values.accent)
    root.style.setProperty('--setting-inset',values.inset+'px')
    root.dataset.appearance = values.square ? 'compact' : 'standard'
  }
  function stop() {
    clearTimeout(timer)
    window.removeEventListener('message',receive)
  }
  const timer = setTimeout(stop,2500)
  window.addEventListener('message',receive)
  // The discovery message is a public constant. Only the active theme knows the destination origin.
  for (const target of siblings) target.postMessage('fdunav:appearance:request:1','*')
}
