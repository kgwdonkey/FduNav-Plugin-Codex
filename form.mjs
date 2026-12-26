// Native panel fields are generated from the settings exposed by the host. All content is plain text.
import source from './native/host.json' with { type: 'json' }

const element = (tag, className = '', text) => {
  const out = document.createElement(tag)
  if (className) out.className = className
  if (text != null) out.textContent = text
  return out
}

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d',source.glyphs[name])
  for (const [key,value] of Object.entries({class:'icon',width:20,height:20,viewBox:'0 0 24 24',
    fill:'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true})) {
    svg.setAttribute(key,value)
  }
  svg.append(path)
  return svg
}

function resetButton(label, onReset) {
  const btn = element('button','icon-button llm-prompt-reset')
  btn.type = 'button'
  btn.title = '恢复默认'
  btn.setAttribute('aria-label', '恢复默认' + label)
  btn.append(icon('reset'))
  btn.onclick = onReset
  return btn
}

export function disclosure(id, label, onReset) {
  const section = element('section','llm-prompt-section')
  const heading = element('div','llm-prompt-heading')
  const h = element('h4')
  const button = element('button','llm-prompt-toggle')
  const body = element('div','llm-prompt-body')
  const title = element('span','',label)
  button.id = id + '-label'
  button.type = 'button'
  body.id = id + '-body'
  button.setAttribute('aria-controls', body.id)
  button.append(icon('chevron'), title)
  h.append(button)
  heading.append(h)
  if (onReset) heading.append(resetButton(label,onReset))
  section.append(heading,body)
  const expand = open => {
    section.classList.toggle('is-expanded',open)
    button.setAttribute('aria-expanded',String(open))
    body.hidden = !open
  }
  expand(false)
  button.onclick = () => expand(body.hidden)
  return {section,button,body,expand,title}
}

// Descriptors specify presentation only. Values and tool names always come from llm.get.
export function sectionsFor(settings) {
  const seen = new Set()
  const visible = []
  for (const item of source.panels) {
    const fields = (item.fields ?? [item]).filter(field => typeof settings[field.key] === 'string')
    if (!fields.length) continue
    for (const field of fields) seen.add(field.key)
    visible.push({ ...item, fields })
  }
  for (const key of Object.keys(settings)) {
    if (!seen.has(key) && /^(?:[a-z][A-Za-z0-9_]*)(?:Prompt|Instructions)$/.test(key) &&
        typeof settings[key] === 'string') visible.push({key,label:key,fields:[{key,label:key,optional:true}]})
  }
  const tools = Object.entries(settings.toolDescriptions ?? {}).filter(([,value])=>typeof value === 'string')
  if (tools.length) visible.push({...source.toolGroup,fields:tools.map(([key],index)=>({
    key, label:key, id:'tool-' + (/^[a-zA-Z0-9_-]+$/.test(key) ? key : ':' + index), tool:true
  }))})
  return visible
}

export function makeEditor(prompts,limit,settings,onEdit,open = new Set()) {
  const entries = []
  limit.min = source.limit.min
  limit.max = source.limit.max
  limit.value = settings.responseLimitMiB ?? source.defaults.responseLimitMiB
  limit.oninput = onEdit
  prompts.replaceChildren()
  for (const item of sectionsFor(settings)) {
    const data = item.fields.map(field => {
      const area = element('textarea')
      area.spellcheck = false
      area.maxLength = field.tool ? source.max.tool : source.max[field.key] ?? source.max.prompt
      if (field.rows) area.rows = field.rows
      const parent = field.tool ? settings.toolDescriptions : settings
      const defaults = field.tool ? source.defaults.toolDescriptions : source.defaults
      area.value = parent[field.key]
      area.oninput = onEdit
      const reset = Object.hasOwn(defaults,field.key) ? () => {
        area.value = defaults[field.key]
        onEdit()
      } : null
      return {area,field,initial:area.value,reset}
    })
    const id = 'llm-' + (item.group ?? item.key)
    const view = disclosure(id,item.label,item.group ? null : data[0].reset)
    if (open.has(view.button.id)) view.expand(true)
    const container = item.group ? element('div','llm-tool-prompts') : view.body
    if (item.group) view.body.append(container)
    for (const entry of data) {
      const {area,field,reset} = entry
      const control = element('div','llm-prompt-control')
      if (item.group) {
        control.classList.add('llm-tool-prompt')
        const bar = element('div','llm-prompt-toolbar')
        const label = element('label','',field.label)
        area.id = 'llm-' + field.id
        label.htmlFor = area.id
        bar.append(label)
        if (reset) bar.append(resetButton(field.label + (field.tool ? ' 提示词' : ''),reset))
        control.append(bar)
      } else area.setAttribute('aria-labelledby',view.button.id)
      control.append(area)
      container.append(control)
      entries.push({...entry,view})
    }
    prompts.append(view.section)
  }
  const dirty = () => (settings.responseLimitMiB !== undefined && limit.valueAsNumber !== settings.responseLimitMiB) ||
    entries.some(({area,initial}) => area.value !== initial)
  function read() {
    const edits = {}
    if (!limit.checkValidity()) {
      limit.reportValidity()
      throw Error('请检查响应上限。')
    }
    if (settings.responseLimitMiB !== undefined && limit.valueAsNumber !== settings.responseLimitMiB) {
      edits.responseLimitMiB = limit.valueAsNumber
    }
    for (const {area,field,initial,view} of entries) {
      if (area.value === initial) continue
      if ((!field.optional && !area.value.trim()) || area.value.length > area.maxLength) {
        view.expand(true)
        area.focus()
        throw Error('请检查「' + field.label + '」的内容和长度。')
      }
      if (field.tool) (edits.toolDescriptions ??= Object.create(null))[field.key] = area.value
      else edits[field.key] = area.value
    }
    return edits
  }
  function setReadOnly(locked) {
    limit.readOnly = locked
    for (const {area} of entries) area.readOnly = locked
    for (const button of prompts.querySelectorAll('.llm-prompt-reset')) button.disabled = locked
  }
  return {dirty, read, setReadOnly}
}
