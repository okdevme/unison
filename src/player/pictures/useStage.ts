import type { InjectionKey, MaybeRefOrGetter } from 'vue'
import type { Rect } from '@/core/layout/geometry'
import type { Place, StageLayout } from '@/core/layout/stage'
import { computed, inject, onBeforeUnmount, onWatcherCleanup, provide, shallowReactive, toValue, watchPostEffect } from 'vue'
import { cutOut, onPixels, pictureOnPixels } from '@/core/layout/stage'
import { showOnStage, stage, staged } from './picture'

/** What the stage needs to know of a tile beyond its place. */
export type StageTile = Omit<Place, keyof Rect>

/** The slot of a tile, px in the canvas of the layout, and the picture's place in it. */
export interface StageSlot {
  participantId: string | undefined
  rect: Rect
  picture: Rect
}

const TILES: InjectionKey<Map<string, StageTile>> = Symbol('stage')
const EMPTY: StageLayout = { width: 0, height: 0, places: [] }

/**
 * A computed value that stays the same object while it says the same. The hub tells the state of the videos several
 * times a second, and tiles and slots are made anew from that: sent again each time, an arrangement had the stage drawn
 * between two pictures, which made the page change more often and the pictures less even.
 */
function unchanging<T>(get: () => T) {
  return computed<T>((before) => {
    const now = get()
    return before !== undefined && JSON.stringify(before) === JSON.stringify(now)
      ? before
      : now
  })
}

/**
 * Resolves once the canvas is on the screen where it was put last. Drawn anew at the same time, it showed nothing for a
 * frame, whenever the player switched to its editor and back.
 */
let moved: Promise<void> | undefined

function put(canvas: HTMLCanvasElement, host: HTMLElement): void {
  host.append(canvas)
  moved = new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}

/** Modes replace each other's tiles: only what is left once they are done counts. */
let next: { by: object, layout: StageLayout } | null = null
let sending = false

function send(by: object, layout: StageLayout): void {
  next = { by, layout }
  if (sending)
    return
  sending = true
  queueMicrotask(async () => {
    await moved
    sending = false
    showOnStage(next!.layout)
  })
}

/**
 * The stage under the tiles of a layout: with two or more pictures it can show (`RawPicture.id`), one canvas shows them
 * all (`showOnStage`), and their tiles only what belongs over a picture (`useStaged`). `slots`: bottom-most first.
 */
export function useStage(host: MaybeRefOrGetter<HTMLElement | undefined>, size: () => { w: number, h: number }, slots: () => StageSlot[]) {
  const by = {}
  const tiles = shallowReactive(new Map<string, StageTile>())
  provide(TILES, tiles)

  const places = computed(() => slots().map(({ participantId, rect, picture }): Place | null => {
    const tile = participantId && tiles.get(participantId)
    if (!tile)
      return null
    const slot = onPixels(rect, devicePixelRatio)
    const inside = pictureOnPixels(picture, devicePixelRatio)
    return {
      ...tile,
      ...inside,
      x: slot.x + inside.x,
      y: slot.y + inside.y,
      radius: tile.radius * devicePixelRatio,
    }
  }))

  const layout = unchanging<StageLayout>(() => {
    const all = places.value.filter(place => !!place)
    if (all.length < 2)
      return EMPTY
    const { w, h } = size()
    return {
      width: Math.round(w * devicePixelRatio),
      height: Math.round(h * devicePixelRatio),
      places: all,
    }
  })
  watchPostEffect(() => send(by, layout.value))
  watchPostEffect(() => {
    const canvas = stage.value
    const parent = toValue(host)
    if (!canvas || !parent)
      return
    // Until it is drawn for a new size, what it shows is stretched to that.
    canvas.className = 'size-full'
    put(canvas, parent)
    onWatcherCleanup(() => canvas.remove())
  })
  watchPostEffect(() => {
    if (stage.value)
      stage.value.hidden = !layout.value.places.length && !staged.value.size
  })
  onBeforeUnmount(() => {
    if (next?.by === by)
      send(by, EMPTY)
  })

  /** The `clip-path` of each slot, without the pictures on the stage that cover it. */
  const clips = computed(() => slots().map(({ rect }, i) => {
    const ratio = devicePixelRatio
    const slot = onPixels(rect, ratio)
    const holes = places.value.slice(i + 1).filter(place => !!place && place.alpha > 0 && staged.value.has(place.id)) as Place[]
    return cutOut({ w: slot.w / ratio, h: slot.h / ratio }, holes.map(({ x, y, w, h, radius }) => ({
      x: (x - slot.x) / ratio,
      y: (y - slot.y) / ratio,
      w: w / ratio,
      h: h / ratio,
      radius: radius / ratio,
    })))
  }))
  return { clips }
}

/** Whether the stage shows the picture of this tile; `picture`: null while there is none it could show. */
export function useStaged(participantId: () => string, picture: () => number | null, tile: () => Omit<StageTile, 'id'>) {
  const tiles = inject(TILES, null)
  const described = unchanging(() => {
    const id = picture()
    return id === null
      ? null
      : {
          participantId: participantId(),
          tile: {
            id,
            ...tile(),
          },
        }
  })
  watchPostEffect(() => {
    if (!tiles || !described.value)
      return
    const { participantId, tile } = described.value
    tiles.set(participantId, tile)
    onWatcherCleanup(() => tiles.delete(participantId))
  })
  return computed(() => {
    const id = picture()
    return id !== null && staged.value.has(id)
  })
}
