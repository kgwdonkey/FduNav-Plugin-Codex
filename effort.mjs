const valid = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value)

export function effortOptions(levels, suggested) {
  if (!Array.isArray(levels)) return
  const supported = [...new Set(levels.filter(valid))]
  if (!supported.length) return
  const fallback = supported.includes('high') ? 'high' :
    supported.includes(suggested) ? suggested : supported[0]
  return { supported, fallback }
}

export function selectedEffort(options, preference) {
  if (!options) return
  return options.supported.includes(preference) ? preference : options.fallback
}

export function effortPreferences(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([model,level]) =>
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model) && valid(level)))
}
