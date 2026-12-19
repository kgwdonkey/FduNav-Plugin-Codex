import {useLayoutEffect} from 'react'

function palette(inset: number) {
    const probe = document.createElement('span')
    probe.hidden = true
    document.body.append(probe)
    const color = (key: string) => {
        probe.style.color = 'var(--' + key + ')'
        const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(getComputedStyle(probe).color)
        return rgb && '#' + rgb.slice(1).map(value => Number(value).toString(16).padStart(2, '0')).join('')
    }
    try {
        const style = getComputedStyle(document.documentElement)
        const radius = (key: string) => parseFloat(style.getPropertyValue(key)) || 0
        return {
            surface: color('panel-bg'), text: color('color-text-primary'), accent: color('color-accent'),
            square: radius('--button-radius') <= 4, inset
        }
    } finally {
        probe.remove()
    }
}

export function usePluginAppearance(pluginId?: string, inset = 0) {
    useLayoutEffect(() => {
        if (!pluginId || window === parent) return
        const loopback = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/
        const mobile = loopback.test(location.origin)
        const request = 'fdunav:appearance:request:1' + (mobile ? ':' + pluginId : '')
        function respond(event: MessageEvent) {
            if (!event.isTrusted || event.data !== request || event.ports.length ||
                !event.source || !('parent' in event.source) || event.source.parent !== parent ||
                event.source === window || event.origin === location.origin) return
            if (mobile ? !loopback.test(event.origin) : event.origin !== 'fdunav-plugin://' + pluginId) return
            event.source.postMessage({type: 'fdunav:appearance:1', ...palette(inset)}, event.origin)
        }
        window.addEventListener('message', respond)
        return () => window.removeEventListener('message', respond)
    }, [pluginId, inset])
}
