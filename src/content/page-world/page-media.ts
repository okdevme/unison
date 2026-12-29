import type { Adapter, AdapterFactory } from './adapters/types'
import type { MediaRequest, ProbeResponse, StateResponse } from '@/core/page/media-protocol'
import { MEDIA_REQUEST, MEDIA_RESPONSE } from '@/core/page/media-protocol'
import { avia } from './adapters/avia'
import { disney } from './adapters/disney'
import { hulu } from './adapters/hulu'
import { netflix } from './adapters/netflix'
import { patched } from './adapters/patched'

const INSTALLED = Symbol.for('unison.page-media')

const FACTORIES: AdapterFactory[] = [netflix, disney, avia, hulu, patched]

/**
 * Runs in the page's main world, where players keep their APIs. Answers the content script about the videos it asks
 * for (see `src/core/page/media-protocol.ts`).
 */
export function installPageMedia(): void {
  const w = window as Window & { [INSTALLED]?: true }
  if (w[INSTALLED])
    return
  w[INSTALLED] = true
  const adapters = new Map<string, Adapter>()
  const reply = (response: unknown) => {
    document.dispatchEvent(new CustomEvent(MEDIA_RESPONSE, {
      detail: JSON.stringify(response),
    }))
  }
  window.addEventListener(MEDIA_REQUEST, (event) => {
    let request: MediaRequest
    try {
      request = JSON.parse(String((event as CustomEvent<unknown>).detail)) as MediaRequest
    }
    catch {
      return
    }
    switch (request.op) {
      case 'probe': {
        const target = event.composedPath()[0]
        let adapter: Adapter | null = null
        if (target instanceof HTMLVideoElement) {
          for (const factory of FACTORIES) {
            try {
              adapter = factory(target)
            }
            catch {
              adapter = null
            }
            if (adapter)
              break
          }
        }
        if (adapter)
          adapters.set(request.id, adapter)
        return reply((adapter
          ? { ok: true, adapter: adapter.name }
          : { ok: false }) satisfies ProbeResponse)
      }
      case 'state': {
        const state = adapters.get(request.id)?.state()
        return reply((state
          ? { ok: true, state }
          : { ok: false }) satisfies StateResponse)
      }
      case 'seek':
        return reply({ ok: adapters.get(request.id)?.seek(request.time) ?? false })
      case 'play':
        return reply({ ok: adapters.get(request.id)?.play() ?? false })
      case 'pause':
        return reply({ ok: adapters.get(request.id)?.pause() ?? false })
      case 'release':
        adapters.delete(request.id)
        return reply({ ok: true })
    }
  }, true)
}
