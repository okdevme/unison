import type { StageSource } from './stage-screen'
import type { Size } from '@/core/layout/geometry'
import { PackedCanvas, PackedFrame, Uploads } from './packed'

/**
 * The canvas of a picture whose frames may come as bitmaps: showing one hands its texture to the browser's compositor,
 * with nothing drawn. Frames that come packed after all are drawn in a canvas of their own first.
 */
export class BitmapScreen {
  private readonly context: ImageBitmapRenderingContext
  private packed: { canvas: OffscreenCanvas, target: PackedCanvas, uploads: Uploads } | null = null
  /** The latest picture while the stage shows it, which may draw it again. */
  private kept: ImageBitmap | null = null
  private onStage = false

  constructor(private readonly canvas: OffscreenCanvas) {
    const context = canvas.getContext('bitmaprenderer', { alpha: false })
    if (!context)
      throw new Error('ImageBitmapRenderingContext is not available')
    this.context = context
  }

  get uploads(): Uploads {
    if (!this.packed) {
      const canvas = new OffscreenCanvas(1, 1)
      const target = new PackedCanvas(canvas)
      this.packed = {
        canvas,
        target,
        uploads: new Uploads(target),
      }
    }
    return this.packed.uploads
  }

  /** The size of the picture shown, null if it can't be. */
  draw(frame: PackedFrame | ImageBitmap): Size | null {
    let bitmap: ImageBitmap
    if (frame instanceof PackedFrame) {
      const set = frame.upload()
      if (!set)
        return null
      this.packed!.target.show(set)
      frame.close()
      bitmap = this.packed!.canvas.transferToImageBitmap()
    }
    else {
      bitmap = frame
    }
    const { width: w, height: h } = bitmap
    if (this.onStage) {
      this.kept?.close()
      this.kept = bitmap
    }
    else {
      this.transfer(bitmap)
    }
    return { w, h }
  }

  /** Has the stage show the picture, or its own canvas again, which takes the latest one over. */
  moveToStage(on: boolean): void {
    this.onStage = on
    if (!on && this.kept) {
      this.transfer(this.kept)
      this.kept = null
    }
  }

  /** What the stage draws. */
  get source(): StageSource | null {
    const image = this.kept ?? this.canvas
    return image.width && image.height
      ? { image, w: image.width, h: image.height }
      : null
  }

  private transfer(bitmap: ImageBitmap): void {
    const { width, height } = bitmap
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
    this.context.transferFromImageBitmap(bitmap)
  }

  close(): void {
    this.context.transferFromImageBitmap(null)
    this.kept?.close()
    this.packed?.target.close()
  }
}
