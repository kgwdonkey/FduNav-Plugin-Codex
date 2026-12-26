// The manifest owns plugin identity. The bundled profile owns provider preferences.
// No provider code, endpoint or command is loaded from messages or remote configuration.
import manifest from './plugin.json' with { type: 'json' }
import runtime from './runtime.json' with { type: 'json' }

export { manifest }
export const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/
export const validModel = value => typeof value === 'string' && modelPattern.test(value)

export function createProfile(spec) {
  if (!/^[a-z][a-z0-9-]*$/.test(spec.transport) || !validModel(spec.preferredModel) ||
      !validModel(spec.automaticModel) || spec.automaticModel === spec.preferredModel) {
    throw Error('无效的模型提供方配置。')
  }
  const choices = ids => [...new Set(Array.isArray(ids) ? ids : [])]
    .filter(item => validModel(item) && item !== spec.automaticModel)
  function label(model) {
    if (Object.hasOwn(spec.labels ?? {},model)) return spec.labels[model]
    return model === spec.automaticModel ? spec.name + ' 自动选择' : model
  }
  function recognize(ids) {
    return Array.isArray(ids) && ids.includes(spec.automaticModel)
  }
  return Object.freeze({ ...spec, choices, label, recognize })
}

export const provider = createProfile(runtime)
export const { id, version } = manifest
export const widgetId = manifest.widgets[0].id
export const modelLabel = provider.label
