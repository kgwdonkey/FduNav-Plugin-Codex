import {useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react'
import type {PluginClient, PluginSettingRoute, PluginViewState} from '@host/plugin-sdk'
import {usePluginAppearance} from './pluginAppearance'

type Props = {client: PluginClient; route: PluginSettingRoute; active: boolean; children: ReactNode}

export function SettingSlot({client, route, active, children}: Props) {
    const ref = useRef<HTMLDivElement>(null)
    const [state, setState] = useState<PluginViewState>(client.state)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        const unsubscribe = client.onState(setState)
        setState(client.state)
        return unsubscribe
    }, [client])
    const owner = client.capabilities?.settings ? state.settings?.find(item => item.route === route)?.pluginId : undefined
    const mounted = active && !!owner && !failed
    usePluginAppearance(mounted ? owner : undefined)
    useLayoutEffect(() => {
        const node = ref.current
        if (!mounted || !node) return
        let open = false, disposed = false, frame = 0
        let previous = ''
        function close() {
            if (open) void client.settings.close().catch(() => undefined)
            open = false
            previous = ''
        }
        function update() {
            frame = 0
            if (disposed || !node) return
            const rect = node.getBoundingClientRect()
            const x = Math.ceil(Math.max(0, rect.left)), y = Math.ceil(Math.max(0, rect.top))
            const width = Math.floor(Math.min(innerWidth, rect.right)) - x
            const height = Math.floor(Math.min(innerHeight, rect.bottom)) - y
            if (width <= 0 || height <= 0) return close()
            const region = {x, y, width, height}
            const key = JSON.stringify(region)
            if (key === previous) return
            previous = key
            const request = open ? client.settings.setRegion(region) : client.settings.mount(route, region)
            open = true
            void request.catch(() => { if (!disposed) setFailed(true) })
        }
        function schedule() {
            if (!frame) frame = requestAnimationFrame(update)
        }
        const resize = new ResizeObserver(schedule)
        resize.observe(node)
        for (let p = node.parentElement; p; p = p.parentElement) resize.observe(p)
        window.addEventListener('resize', schedule)
        window.addEventListener('scroll', schedule, true)
        document.addEventListener('transitionend', schedule, true)
        update()
        return () => {
            disposed = true
            resize.disconnect()
            cancelAnimationFrame(frame)
            window.removeEventListener('resize', schedule)
            window.removeEventListener('scroll', schedule, true)
            document.removeEventListener('transitionend', schedule, true)
            close()
        }
    }, [client, mounted, owner, route])

    if (!owner || failed) return <>
        {owner && failed && <button type="button" className="secondary-button"
            onClick={() => setFailed(false)}>重新载入扩展设置</button>}
        {children}
    </>
    return <div ref={ref} className="setting-slot" style={{height: '100%', minWidth: 0}}/>
}
