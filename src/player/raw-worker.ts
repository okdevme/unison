import type { RawFormat } from '@/core/encoding'
import type { RelayOutput } from '@/entrypoints/relay/worker'
import { rawLayout } from '@/core/encoding'
import { FrameSchedule } from '@/core/pacing'
import { Painter, rtpOf } from './painter'

/** Messages to the worker of a `RawPicture`. */
export type RawInput
  = | { type: 'init', canvas: OffscreenCanvas }
    /**
     * A frame in `format`, its planes one after the other (`rawLayout`); `timestamp`: when the tab showed it, µs of its
     * clock.
     */
    | { type: 'frame', timestamp: number, width: number, height: number, format: RawFormat, data: ArrayBuffer }
    | { type: 'hidden', hidden: boolean }
    /** A port frames come through as well (`relayPort`), as `frame` messages without their type. */
    | { type: 'port', port: MessagePort }

/** Pictures shown so far, and the size of the last; frames taken in (shown or not), for the tab to send more. */
export type RawOutput
  = | { type: 'shown', shown: number, width: number, height: number }
    | { type: 'ack', timestamp: number }

/** The worker's global scope (the DOM typings don't include workers'). */
const scope = globalThis as unknown as {
  postMessage: (message: RawOutput) => void
  addEventListener: (type: 'message', listener: (e: MessageEvent<RawInput>) => void) => void
}

/** Frames uploaded and waiting to be shown, at most (`Painter` keeps fewer). */
const SETS = 4

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 at;
void main() {
  at = vec2(corner.x + 1.0, 1.0 - corner.y) * 0.5;
  gl_Position = vec4(corner, 0.0, 1.0);
}`

/**
 * BT.709 in limited range, as `FrameGrabber` packs it: luma from the first texture, chroma from the second (`rgtc`,
 * U and V together) or the second and third (`i420`). Planes of whole blocks reach past the picture: `lumaScale` and
 * `chromaScale` are the share of them it fills.
 */
function fragment(format: RawFormat): string {
  const uv = format === 'rgtc'
    ? 'texture(planeU, at * chromaScale).rg'
    : 'vec2(texture(planeU, at * chromaScale).r, texture(planeV, at * chromaScale).r)'
  return `#version 300 es
precision highp float;
uniform sampler2D planeY;
uniform sampler2D planeU;
uniform sampler2D planeV;
uniform vec2 lumaScale;
uniform vec2 chromaScale;
in vec2 at;
out vec4 color;
void main() {
  float y = (texture(planeY, at * lumaScale).r * 255.0 - 16.0) / 219.0;
  vec2 c = (${uv} * 255.0 - 128.0) / 224.0;
  color = vec4(clamp(vec3(y + 1.5748 * c.y, y - 0.18733 * c.x - 0.46812 * c.y, y + 1.8556 * c.x), 0.0, 1.0), 1.0);
}`
}

/** EXT_texture_compression_rgtc */
const COMPRESSED_RED_RGTC1 = 0x8DBB
const COMPRESSED_RED_GREEN_RGTC2 = 0x8DBD

/** Textures holding the planes of a frame, of the format and size they were made for. */
interface TextureSet {
  planes: WebGLTexture[]
  format: RawFormat
  width: number
  height: number
}

/** A frame uploaded to a texture set, waiting to be shown. */
class Frame {
  private released = false
  constructor(readonly set: TextureSet, private readonly free: TextureSet[]) {}
  close(): void {
    if (!this.released) {
      this.released = true
      this.free.push(this.set)
    }
  }
}

/**
 * Draws frames into the canvas with WebGL: each is uploaded as it comes, so that showing it is only a draw, and the
 * GPU converts it (and decodes the blocks of `rgtc`). Nothing is read back.
 */
class Renderer {
  private readonly gl: WebGL2RenderingContext
  private readonly free: TextureSet[]
  private readonly programs = new Map<RawFormat, WebGLProgram>()
  private width = 0
  private height = 0

  /** The formats this worker can show, the one preferred first. */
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
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    this.free = Array.from({ length: SETS }, () => ({
      planes: [],
      format: 'i420',
      width: 0,
      height: 0,
    }))
  }

  /** The frame uploaded, or null while every texture set waits to be shown. */
  upload(format: RawFormat, width: number, height: number, data: ArrayBuffer): Frame | null {
    if (!this.formats.includes(format))
      return null
    const set = this.free.pop()
    if (!set)
      return null
    const gl = this.gl
    const { planes } = rawLayout(format, { width, height })
    if (set.format !== format || set.width !== width || set.height !== height) {
      for (const texture of set.planes)
        gl.deleteTexture(texture)
      set.planes = planes.map(plane => this.texture(format, planes.indexOf(plane), plane.width, plane.height))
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
    return new Frame(set, this.free)
  }

  draw({ set }: Frame): void {
    const gl = this.gl
    if (set.width !== this.width || set.height !== this.height) {
      this.width = set.width
      this.height = set.height
      this.canvas.width = set.width
      this.canvas.height = set.height
    }
    const program = this.program(set.format)
    gl.useProgram(program)
    const [luma, chroma] = rawLayout(set.format, set)
      .planes
    gl.uniform2f(gl.getUniformLocation(program, 'lumaScale'), set.width / luma!.width, set.height / luma!.height)
    gl.uniform2f(gl.getUniformLocation(program, 'chromaScale'), set.width / 2 / chroma!.width, set.height / 2 / chroma!.height)
    set.planes.forEach((texture, i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, texture)
    })
    gl.activeTexture(gl.TEXTURE0)
    gl.viewport(0, 0, set.width, set.height)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private texture(format: RawFormat, plane: number, width: number, height: number): WebGLTexture {
    const gl = this.gl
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

  private program(format: RawFormat): WebGLProgram {
    let program = this.programs.get(format)
    if (program)
      return program
    const gl = this.gl
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      return s
    }
    program = gl.createProgram()
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment(format)))
    gl.bindAttribLocation(program, 0, 'corner')
    gl.linkProgram(program)
    gl.useProgram(program)
    ;['planeY', 'planeU', 'planeV'].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program!, name), i))
    this.programs.set(format, program)
    return program
  }
}

let hidden = false
let renderer: Renderer | null = null
let painter: Painter<Frame> | null = null

/** Uploads a frame to be shown when due, and tells the tab it was taken in. */
function take({ timestamp, width, height, format, data }: Omit<Extract<RawInput, { type: 'frame' }>, 'type'>): void {
  const frame = renderer?.upload(format, width, height, data)
  if (frame)
    painter?.push(frame, rtpOf(timestamp))
  scope.postMessage({ type: 'ack', timestamp })
}

/** Takes the frames coming through `port`, and through the ports handed on through it (`RelayOutput`). */
function listen(port: MessagePort): void {
  port.onmessage = ({ data }: MessageEvent<RelayOutput>) => {
    if ('source' in data)
      listen(data.source)
    else
      take(data)
  }
}

/**
 * Shows the frames of a `RawPicture` in its canvas, paced like a received track's (`Painter`), in its own worker: its
 * animation frames come on time whatever the page is busy with.
 */
scope.addEventListener('message', (e) => {
  const message = e.data
  switch (message.type) {
    case 'init': {
      const r = renderer = new Renderer(message.canvas)
      const p: Painter<Frame> = painter = new Painter((frame) => {
        r.draw(frame)
        frame.close()
        scope.postMessage({
          type: 'shown',
          shown: p.shown,
          width: frame.set.width,
          height: frame.set.height,
        })
      }, () => hidden, new FrameSchedule('raw'))
      break
    }
    case 'frame':
      take(message)
      break
    case 'port':
      listen(message.port)
      break
    case 'hidden':
      hidden = message.hidden
      break
  }
})
