import type { RawFrame } from '@/content/mirror/frame-relay'
import type { Rect, Size } from '@/core/layout/layout'
import type { Place } from '@/core/layout/stage'
import type { RawFormat } from '@/core/pictures/encoding'
import { fit } from '@/core/layout/layout'
import { layerAlphas } from '@/core/layout/stage'
import { rawLayout } from '@/core/pictures/encoding'
import { Stage } from './stage-screen'

const VERTEX = `#version 300 es
uniform vec2 canvas;
uniform vec4 place;
in vec2 corner;
out vec2 at;
void main() {
  at = corner * place.zw;
  vec2 clip = (place.xy + at) / canvas * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`

/**
 * BT.709 in limited range, as `FrameGrabber` packs it: luma from the first texture, chroma from the second (`rgtc`,
 * U and V together) or the second and third (`i420`). Planes of whole blocks reach past the picture: `lumaScale` and
 * `chromaScale` are the share of them it fills. The picture fills `inside` of `place`, black the rest, both as opaque as
 * `alphas` says (`layerAlphas`), and the corners of the place are rounded.
 */
function fragment(format: RawFormat): string {
  const uv = format === 'rgtc'
    ? 'texture(planeU, from * chromaScale).rg'
    : 'vec2(texture(planeU, from * chromaScale).r, texture(planeV, from * chromaScale).r)'
  return `#version 300 es
precision highp float;
uniform sampler2D planeY;
uniform sampler2D planeU;
uniform sampler2D planeV;
uniform vec2 lumaScale;
uniform vec2 chromaScale;
uniform vec4 place;
uniform vec4 inside;
uniform vec2 alphas;
uniform float radius;
in vec2 at;
out vec4 color;
void main() {
  vec2 from = (at - inside.xy) / inside.zw;
  float y = (texture(planeY, from * lumaScale).r * 255.0 - 16.0) / 219.0;
  vec2 c = (${uv} * 255.0 - 128.0) / 224.0;
  vec3 rgb = clamp(vec3(y + 1.5748 * c.y, y - 0.18733 * c.x - 0.46812 * c.y, y + 1.8556 * c.x), 0.0, 1.0);
  float picture = from == clamp(from, 0.0, 1.0) ? alphas.y : 0.0;
  color = vec4(rgb * picture, 1.0 - (1.0 - alphas.x) * (1.0 - picture));
  if (radius > 0.0) {
    vec2 beyond = abs(at - place.zw * 0.5) - place.zw * 0.5 + radius;
    color *= clamp(radius + 0.5 - length(max(beyond, 0.0)), 0.0, 1.0);
  }
}`
}

/** EXT_texture_compression_rgtc */
const COMPRESSED_RED_RGTC1 = 0x8DBB
const COMPRESSED_RED_GREEN_RGTC2 = 0x8DBD

/** Textures holding the planes of a frame, of the format and size they were made for. */
export interface TextureSet {
  planes: WebGLTexture[]
  format: RawFormat
  width: number
  height: number
}

type Uniform = 'canvas' | 'place' | 'inside' | 'alphas' | 'radius' | 'lumaScale' | 'chromaScale'

interface Program {
  program: WebGLProgram
  at: Record<Uniform, WebGLUniformLocation | null>
}

/**
 * A canvas packed frames are drawn into with WebGL: each is uploaded before it is due, so that showing it is only a
 * draw, and the GPU converts it (and decodes the blocks of `rgtc`). Nothing is read back.
 */
export class PackedCanvas {
  readonly gl: WebGL2RenderingContext
  private readonly programs = new Map<RawFormat, Program>()
  /** The formats this canvas can show, the one preferred first. */
  readonly formats: RawFormat[]

  constructor(private readonly canvas: OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
    })
    if (!gl)
      throw new Error('WebGL 2 is not available')
    this.gl = gl
    this.formats = gl.getExtension('EXT_texture_compression_rgtc')
      ? ['rgtc', 'i420']
      : ['i420']
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.clearColor(0, 0, 0, 1)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }

  private resize({ width, height }: TextureSet): void {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width
      this.canvas.height = height
    }
  }

  clear(): void {
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    this.gl.clear(this.gl.COLOR_BUFFER_BIT)
  }

  /** Has the canvas show the frame in `set`, as large as it is. */
  show(set: TextureSet): void {
    this.resize(set)
    this.clear()
    this.draw(set, {
      x: 0,
      y: 0,
      w: set.width,
      h: set.height,
      radius: 0,
      alpha: 1,
      dim: 1,
    })
  }

  /** Draws the frame in `set` in `place`, over what is there. Without one, the place is black. */
  draw(set: TextureSet | null, place: Omit<Place, 'id'>): void {
    const { gl } = this
    const format = set?.format ?? this.formats[0]!
    const { program, at } = this.program(format)
    const { black, picture } = layerAlphas(place)
    // Pixel for pixel, if it is as large as its place. Where its ratio changed, the tile follows a moment later.
    const inside: Rect = set && (set.width !== place.w || set.height !== place.h)
      ? fit(place, set.width / set.height)
      : { ...place, x: 0, y: 0 }
    gl.useProgram(program)
    gl.uniform2f(at.canvas, this.canvas.width, this.canvas.height)
    gl.uniform4f(at.place, place.x, place.y, place.w, place.h)
    gl.uniform4f(at.inside, inside.x, inside.y, inside.w, inside.h)
    gl.uniform2f(at.alphas, black, set
      ? picture
      : 0)
    gl.uniform1f(at.radius, place.radius)
    if (set) {
      const [luma, chroma] = rawLayout(format, set).planes
      gl.uniform2f(at.lumaScale, set.width / luma!.width, set.height / luma!.height)
      gl.uniform2f(at.chromaScale, set.width / 2 / chroma!.width, set.height / 2 / chroma!.height)
    }
    for (let i = 0; i < 3; i++) {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, set?.planes[i] ?? null)
    }
    gl.activeTexture(gl.TEXTURE0)
    if (place.radius || place.alpha < 1)
      gl.enable(gl.BLEND)
    else
      gl.disable(gl.BLEND)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /** Free the GPU's memory: the worker lives on for other pictures. */
  close(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  private program(format: RawFormat): Program {
    const known = this.programs.get(format)
    if (known)
      return known
    const { gl } = this
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      return s
    }
    const program = gl.createProgram()
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment(format)))
    gl.bindAttribLocation(program, 0, 'corner')
    gl.linkProgram(program)
    gl.useProgram(program)
    ;['planeY', 'planeU', 'planeV'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, name), i))
    const names: Uniform[] = [
      'canvas',
      'place',
      'inside',
      'alphas',
      'radius',
      'lumaScale',
      'chromaScale',
    ]
    const made = {
      program,
      at: Object.fromEntries(names.map(name => [
        name,
        gl.getUniformLocation(program, name),
      ])) as Program['at'],
    }
    this.programs.set(format, made)
    return made
  }
}

/**
 * The textures of a canvas the frames of one picture are uploaded to: as many sets as frames wait to be shown at once
 * (`Painter` limits them), and one for the frame shown. With a fixed number, a frame that found none left was lost.
 */
export class Uploads {
  private readonly free: TextureSet[] = []
  private closed = false

  constructor(private readonly target: PackedCanvas) {}

  /** The textures with the frame, to be given back (`release`), or null if the canvas can't show its format. */
  upload({ format, width, height, data }: RawFrame): TextureSet | null {
    if (!this.target.formats.includes(format))
      return null
    const set = this.free.pop() ?? {
      planes: [],
      format,
      width: 0,
      height: 0,
    }
    const { gl } = this.target
    const { planes } = rawLayout(format, { width, height })
    if (set.format !== format || set.width !== width || set.height !== height) {
      this.clear(set)
      set.planes = planes.map((plane, i) => this.texture(format, i, plane.width, plane.height))
      set.format = format
      set.width = width
      set.height = height
    }
    planes.forEach((plane, i) => {
      gl.bindTexture(gl.TEXTURE_2D, set.planes[i]!)
      const bytes = new Uint8Array(data, plane.offset, plane.bytes)
      if (format === 'rgtc') {
        gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, plane.width, plane.height, i === 0
          ? COMPRESSED_RED_RGTC1
          : COMPRESSED_RED_GREEN_RGTC2, bytes)
      }
      else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, plane.width, plane.height, gl.RED, gl.UNSIGNED_BYTE, bytes)
      }
    })
    return set
  }

  release(set: TextureSet): void {
    if (this.closed)
      this.clear(set)
    else
      this.free.push(set)
  }

  /** Frees the memory of its textures, of those still in use once they are given back. */
  close(): void {
    this.closed = true
    for (const set of this.free.splice(0))
      this.clear(set)
  }

  private clear(set: TextureSet): void {
    for (const texture of set.planes)
      this.target.gl.deleteTexture(texture)
    Object.assign(set, { planes: [], width: 0, height: 0 })
  }

  private texture(format: RawFormat, plane: number, width: number, height: number): WebGLTexture {
    const { gl } = this.target
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    const internal = format === 'i420'
      ? gl.R8
      : plane === 0
        ? COMPRESSED_RED_RGTC1
        : COMPRESSED_RED_GREEN_RGTC2
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, width, height)
    // Shown pixel for pixel (`VideoTile`); chroma is interpolated between its samples.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }
}

/** A packed frame, uploaded between two draws (`uploadLater`), or when it is shown if that comes first. */
export class PackedFrame {
  private uploaded: { uploads: Uploads, set: TextureSet } | null = null
  private closed = false

  /** `screen`: tells where the frame is uploaded to, which changes when its picture moves to the stage or back. */
  constructor(private readonly raw: RawFrame, private readonly screen: { readonly uploads: Uploads }) {}

  /** Its textures for the canvas that shows its picture now, null if it can't show its format. */
  upload(): TextureSet | null {
    const { uploads } = this.screen
    if (this.closed)
      return null
    if (this.uploaded?.uploads !== uploads) {
      this.release()
      const set = uploads.upload(this.raw)
      this.uploaded = set && { uploads, set }
    }
    return this.uploaded?.set ?? null
  }

  /** Gives its textures back: shown again, it is uploaded again. */
  release(): void {
    this.uploaded?.uploads.release(this.uploaded.set)
    this.uploaded = null
  }

  /**
   * Its bytes are freed at once: left to garbage collection, 200 MB a second had Firefox stop the worker for that three
   * times a second, for up to 7 ms, and pictures due then came late or got lost.
   */
  close(): void {
    if (this.closed)
      return
    this.closed = true
    this.release()
    this.raw.data.transfer?.(0)
  }
}

/** Shows the packed frames of one picture in a canvas of its own, or on the stage. */
export class PackedScreen {
  private readonly own: { canvas: PackedCanvas, uploads: Uploads }
  /** Its textures on the stage, while that shows it. */
  private onStage: Uploads | null = null
  /** The latest frame shown, for the other canvas to show it too. */
  private latest: PackedFrame | null = null

  constructor(canvas: OffscreenCanvas) {
    const own = new PackedCanvas(canvas)
    this.own = {
      canvas: own,
      uploads: new Uploads(own),
    }
  }

  /** Where frames are uploaded to now. */
  get uploads(): Uploads {
    return this.onStage ?? this.own.uploads
  }

  /** Shows `frame`, on the stage once that is drawn. Its size, null if it can't be shown. */
  draw(frame: PackedFrame): Size | null {
    const set = frame.upload()
    if (!set)
      return null
    if (frame !== this.latest)
      this.latest?.close()
    this.latest = frame
    const { width, height } = set
    if (!this.onStage) {
      this.own.canvas.show(set)
      frame.release()
    }
    return { w: width, h: height }
  }

  /** Has `stage` show the picture from now on, or its own canvas again, which takes the latest frame over. */
  moveToStage(stage: PackedStage | null): void {
    if (!stage === !this.onStage)
      return
    const before = this.onStage
    this.onStage = stage && new Uploads(stage.target)
    if (this.latest)
      this.draw(this.latest)
    before?.close()
  }

  /** What the stage draws. */
  get source(): TextureSet | null {
    return this.onStage && (this.latest?.upload() ?? null)
  }

  close(): void {
    this.latest?.close()
    this.onStage?.close()
    this.own.canvas.close()
  }
}

/** The stage for packed frames, which are uploaded to its own canvas: Firefox, and Chrome without a GPU. */
export class PackedStage extends Stage<TextureSet> {
  readonly target: PackedCanvas

  constructor(canvas: OffscreenCanvas) {
    super(canvas)
    this.target = new PackedCanvas(canvas)
  }

  protected paint(places: readonly Place[], source: (id: number) => TextureSet | null): void {
    this.target.clear()
    for (const place of places)
      this.target.draw(source(place.id), place)
  }
}
