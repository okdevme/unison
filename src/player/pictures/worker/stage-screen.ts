import type { Rect, Size } from '@/core/layout/geometry'
import type { Place, StageLayout } from '@/core/layout/stage'
import { fit } from '@/core/layout/geometry'
import { layerAlphas, overlap } from '@/core/layout/stage'

/** What a picture shows right now, and its size. */
export type StageSource = Size & { image: ImageBitmap | OffscreenCanvas }

/**
 * The stage: one canvas under the tiles of the player with all of its pictures, each where its tile is, so that those
 * drawn together also reach the screen together (see `showOnStage`).
 */
export abstract class Stage<Source> {
  places: readonly Place[] = []
  /** Something on it changed since it was drawn. */
  changed = false

  constructor(protected readonly canvas: OffscreenCanvas) {}

  /** `layout`: without a size, the canvas keeps the one it has. */
  arrange({ width, height, places }: StageLayout): void {
    this.places = places
    this.changed = true
    if (width && height && (this.canvas.width !== width || this.canvas.height !== height)) {
      this.canvas.width = width
      this.canvas.height = height
    }
  }

  /** The picture is gone. */
  drop(id: number): void {
    this.places = this.places.filter(place => place.id !== id)
    this.changed = true
  }

  /** Draws all pictures anew, `source`: what each shows right now. */
  draw(source: (id: number) => Source | null): void {
    this.changed = false
    this.paint(this.places.filter(place => place.alpha > 0), source)
  }

  /** `places`: those to be seen, bottom-most first. */
  protected abstract paint(places: readonly Place[], source: (id: number) => Source | null): void
}

/** The stage for bitmaps (Chrome). */
export class BitmapStage extends Stage<StageSource> {
  private readonly context: OffscreenCanvasRenderingContext2D
  private corners: { radius: number, image: OffscreenCanvas, size: number } | null = null
  private helper: OffscreenCanvasRenderingContext2D | null = null

  constructor(canvas: OffscreenCanvas) {
    super(canvas)
    const context = canvas.getContext('2d')
    if (!context)
      throw new Error('OffscreenCanvasRenderingContext2D is not available')
    this.context = context
  }

  /**
   * Draws the top-most picture first and each other one under what is there: rounded corners are cut out of a picture
   * while nothing is below it yet. Where they would be cut out of a picture above as well, the picture is
   * drawn in a canvas of its own first. A clip made Chrome take 40 % more of the GPU, whatever it was for, and has
   * jagged edges in a worker.
   */
  protected paint(places: readonly Place[], source: (id: number) => StageSource | null): void {
    const { context, canvas } = this
    context.clearRect(0, 0, canvas.width, canvas.height)
    for (let i = places.length - 1; i >= 0; i--) {
      const place = places[i]!
      const above = places.slice(i + 1)
      if (cornersOf(place).some(corner => above.some(other => overlap(corner, other)))) {
        const aside = this.aside(place)
        this.drawPicture(aside, { ...place, x: 0, y: 0 }, source(place.id))
        context.globalAlpha = 1
        context.globalCompositeOperation = 'destination-over'
        context.drawImage(aside.canvas, 0, 0, place.w, place.h, place.x, place.y, place.w, place.h)
      }
      else {
        this.drawPicture(context, place, source(place.id))
      }
    }
  }

  private drawPicture(context: OffscreenCanvasRenderingContext2D, place: Place, source: StageSource | null): void {
    const { black, picture } = layerAlphas(place)
    context.globalCompositeOperation = 'destination-over'
    // Where the ratio of a picture changed, its tile follows a moment later: bars fill it until then.
    const inside = source && fit(place, source.w / source.h)
    if (source && inside) {
      context.globalAlpha = picture
      context.drawImage(source.image, place.x + inside.x, place.y + inside.y, inside.w, inside.h)
    }
    if (picture < 1 || source?.w !== place.w || source.h !== place.h) {
      context.globalAlpha = black
      context.fillRect(place.x, place.y, place.w, place.h)
    }
    if (!place.radius)
      return
    const { image, size } = this.mask(place.radius)
    context.globalCompositeOperation = 'destination-out'
    context.globalAlpha = 1
    cornersOf(place).forEach(({ x, y }, i) => {
      context.drawImage(image, i % 2 * size, (i >> 1) * size, size, size, x, y, size, size)
    })
  }

  /** An empty canvas at least as large as `size`. */
  private aside({ w, h }: Size): OffscreenCanvasRenderingContext2D {
    this.helper ??= new OffscreenCanvas(w, h).getContext('2d')!
    const { canvas } = this.helper
    if (canvas.width < w || canvas.height < h) {
      canvas.width = Math.max(canvas.width, w)
      canvas.height = Math.max(canvas.height, h)
    }
    this.helper.clearRect(0, 0, w, h)
    return this.helper
  }

  /** What is outside of the four corners of this radius, in squares of `size` next to each other. */
  private mask(radius: number): { image: OffscreenCanvas, size: number } {
    if (this.corners?.radius !== radius) {
      const size = Math.ceil(radius)
      const image = new OffscreenCanvas(2 * size, 2 * size)
      const context = image.getContext('2d')!
      context.rect(0, 0, 2 * size, 2 * size)
      context.roundRect(0, 0, 2 * size, 2 * size, radius)
      context.fill('evenodd')
      this.corners = { radius, image, size }
    }
    return this.corners
  }
}

/** The squares its rounded corners are in: top left, top right, bottom left, bottom right. */
function cornersOf({ x, y, w, h, radius }: Place): Rect[] {
  const size = Math.ceil(radius)
  return [y, y + h - size].flatMap(top => [x, x + w - size].map(left => ({ x: left, y: top, w: size, h: size })))
}
