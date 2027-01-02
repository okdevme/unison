import { describe, expect, it, vi } from 'vitest'
import { acceptWhenReady } from '@/background/early-port'
import { fakePort } from '../helpers/ports'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => (resolve = r))
  return { promise, resolve }
}

describe('acceptWhenReady', () => {
  it('passes along messages received before ready, then stops holding them', async () => {
    const { port, onMessage } = fakePort()
    const ready = deferred<string>()
    const accept = vi.fn()
    acceptWhenReady(port, ready.promise, accept)

    onMessage.emit({ type: 'subscribe', windowId: 1 })
    onMessage.emit({ type: 'play' })
    expect(accept).not.toHaveBeenCalled()

    ready.resolve('hub')
    await ready.promise
    expect(accept).toHaveBeenCalledExactlyOnceWith('hub', [
      { type: 'subscribe', windowId: 1 },
      { type: 'play' },
    ])
    expect(onMessage.hasListeners()).toBe(false)
  })

  it('accepts right away with no early messages when already ready', async () => {
    const { port } = fakePort()
    const ready = Promise.resolve('hub')
    const accept = vi.fn()
    acceptWhenReady(port, ready, accept)
    await ready
    expect(accept).toHaveBeenCalledExactlyOnceWith('hub', [])
  })

  it('skips ports closed before ready', async () => {
    const { port, onMessage, onDisconnect } = fakePort()
    const ready = deferred<string>()
    const accept = vi.fn()
    acceptWhenReady(port, ready.promise, accept)

    onMessage.emit({ type: 'subscribe', windowId: 1 })
    onDisconnect.emit(port)
    ready.resolve('hub')
    await ready.promise
    expect(accept).not.toHaveBeenCalled()
    expect(onMessage.hasListeners()).toBe(false)
    expect(onDisconnect.hasListeners()).toBe(false)
  })
})
