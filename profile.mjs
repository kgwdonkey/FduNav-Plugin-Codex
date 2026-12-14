// The manifest owns plugin identity. The bundled profile owns provider preferences.
// No provider code, endpoint or command is loaded from messages or remote configuration.
import manifest from './plugin.json' with { type: 'json' }
import runtime from './runtime.json' with { type: 'json' }

export { manifest }
export const modelPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/
export const validModel = value => typeof value === 'string' && modelPattern.test(value)

export function localAddress(value) {
  if (typeof value !== 'string') return false
  const match = /^http:\/\/127\.0\.0\.1:(\d{4,5})\/[0-9a-f]{32}\/v1$/.exec(value)
  return !!match && +match[1] >= 1024 && +match[1] <= 65535
}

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
  function initial(ids, settings, url) {
    const available = choices(ids)
    if (localAddress(url) && settings?.baseUrl === url && available.includes(settings.model)) return settings.model
    return available.includes(spec.preferredModel) ? spec.preferredModel : ''
  }
  function recognize(ids) {
    return Array.isArray(ids) && ids.includes(spec.automaticModel)
  }
  function parsePair(item) {
    if (!item || !localAddress(item.address) || !recognize(item.models) ||
        typeof item.session !== 'string' || !item.session) return null
    // Old v1.1 pairs only existed for the original provider. New pairs explicitly identify themselves.
    if (item.protocol == null) {
      if (!spec.acceptLegacyPair || item.transport != null) return null
    } else if (item.protocol !== 1 || item.transport !== spec.transport) return null
    const supportsFolder = spec.capabilities?.workspace === true &&
      (item.protocol == null || item.capabilities?.workspace === true)
    return { address:item.address, session:item.session, models:choices(item.models),
      managedByHelper:item.protocol === 1 && item.managedByHelper === true,
      workspace:supportsFolder ? {name:typeof item.workspace?.name === 'string' ? item.workspace.name : '',
        missing:item.workspace?.missing === true} : null }
  }
  return Object.freeze({ ...spec, choices, label, initial, recognize, parsePair })
}
export const provider = createProfile(runtime)
export const { id, version } = manifest
export const widgetId = manifest.widgets[0].id
export const bridgeKey = provider.storage.pair
export const folderKey = provider.storage.workspace
export const initialModel = provider.initial
export const modelLabel = provider.label
