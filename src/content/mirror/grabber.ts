import type { RawFormat, Size } from '@/core/pictures/encoding'
import { rawLayout } from '@/core/pictures/encoding'

/**
 * A picture read back from the GPU, in `format` (BT.709 in limited range): its planes one after the other
 * (`rawLayout`); `data` goes on after them up to a whole row of the packed texture.
 */
export interface Grab {
  data: Uint8Array
  size: Size
  format: RawFormat
  /** Release the buffer for the next grab, unless its bytes were moved elsewhere. */
  release: () => void
}

/** Pixels in a row of the packed texture: 4 bytes each. */
const PACKED_WIDTH = 1024
const ROW_BYTES = PACKED_WIDTH * 4

const VERTEX = `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`

/**
 * Scales the video to the target size, each pixel the mean of the source pixels it covers (a box filter, as WebRTC
 * scales with libyuv in Chrome): bilinear sampling skips source pixels from half the size down and blurs a picture
 * scaled a little, and mipmaps blur it more. Rows count from the top of the picture, as in the texture the video is
 * uploaded to and in the buffer read back: nothing is flipped anywhere.
 */
const SCALE = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D video;
uniform vec2 scale;
uniform ivec2 source;
// The target's rows if they count from the bottom (a canvas), else 0.
uniform int flip;
out vec4 color;
void main() {
  vec2 at = gl_FragCoord.xy;
  if (flip > 0)
    at.y = float(flip) - at.y;
  vec2 a = (at - 0.5) * scale;
  vec2 b = a + scale;
  ivec2 lo = ivec2(floor(a));
  ivec2 hi = min(ivec2(ceil(b - 1e-4)), source);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int y = lo.y; y < hi.y; y++) {
    float wy = min(b.y, float(y + 1)) - max(a.y, float(y));
    for (int x = lo.x; x < hi.x; x++) {
      float w = (min(b.x, float(x + 1)) - max(a.x, float(x))) * wy;
      sum += texelFetch(video, ivec2(x, y), 0).rgb * w;
      total += w;
    }
  }
  color = vec4(sum / max(total, 1e-6), 1.0);
}`

/**
 * Packs the scaled picture into I420, four bytes to a pixel of the packed texture: Y, then U, then V, each plane's
 * rows one after the other with nothing between. Chroma is the mean of its 2 × 2 pixels. BT.709 in limited range, as
 * the player converts it back (`raw-worker.ts`).
 */
const PACK = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
uniform int width;
uniform int rows;
out vec4 color;
const int PACKED = ${PACKED_WIDTH};
vec3 rgb(int x, int y) { return texelFetch(picture, ivec2(x, y), 0).rgb; }
float luma(vec3 c) { return (16.0 + dot(vec3(46.559, 156.629, 15.812), c)) / 255.0; }
float chroma(int plane, int x, int y) {
  vec3 c = (rgb(2 * x, 2 * y) + rgb(2 * x + 1, 2 * y) + rgb(2 * x, 2 * y + 1) + rgb(2 * x + 1, 2 * y + 1)) * 0.25;
  return (128.0 + dot(plane == 0 ? vec3(-25.664, -86.336, 112.0) : vec3(112.0, -101.737, -10.263), c)) / 255.0;
}
float sampleAt(int i) {
  int lumaBytes = width * rows;
  if (i < lumaBytes) {
    int y = i / width;
    return luma(rgb(i - y * width, y));
  }
  i -= lumaBytes;
  int chromaWidth = width / 2;
  int planeBytes = chromaWidth * (rows / 2);
  if (i >= 2 * planeBytes)
    return 0.0;
  int plane = i < planeBytes ? 0 : 1;
  i -= plane * planeBytes;
  int y = i / chromaWidth;
  return chroma(plane, i - y * chromaWidth, y);
}
void main() {
  int i = (int(gl_FragCoord.y) * PACKED + int(gl_FragCoord.x)) * 4;
  color = vec4(sampleAt(i), sampleAt(i + 1), sampleAt(i + 2), sampleAt(i + 3));
}`

/**
 * Packs the scaled picture into BC4 blocks of luma and BC5 blocks of chroma (`rgtc`), four bytes to a pixel of the
 * packed texture, as `rawLayout` lays them out: each block takes the lowest and highest of its 16 samples as its ends
 * and gives each sample the nearest of the 8 levels from one to the other. The samples are those `PACK` makes.
 */
const PACK_RGTC = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
uniform ivec2 size;
uniform ivec2 lumaBlocks;
uniform ivec2 chromaBlocks;
out vec4 color;
const int PACKED = ${PACKED_WIDTH};
vec3 rgb(ivec2 p) { return texelFetch(picture, clamp(p, ivec2(0), size - 1), 0).rgb; }
float sampleOf(int plane, ivec2 p) {
  if (plane < 0)
    return 16.0 + dot(vec3(46.559, 156.629, 15.812), rgb(p));
  ivec2 q = 2 * clamp(p, ivec2(0), size / 2 - 1);
  vec3 c = (rgb(q) + rgb(q + ivec2(1, 0)) + rgb(q + ivec2(0, 1)) + rgb(q + ivec2(1, 1))) * 0.25;
  return 128.0 + dot(plane == 0 ? vec3(-25.664, -86.336, 112.0) : vec3(112.0, -101.737, -10.263), c);
}
// Bytes 4 * part to 4 * part + 3 of the BC4 block of samples of plane (-1: luma, 0: U, 1: V) at block.
vec4 bc4(int plane, ivec2 block, int part) {
  float v[16];
  float lo = 255.0;
  float hi = 0.0;
  for (int i = 0; i < 16; i++) {
    float s = clamp(sampleOf(plane, block * 4 + ivec2(i & 3, i >> 2)), 0.0, 255.0);
    v[i] = s;
    lo = min(lo, s);
    hi = max(hi, s);
  }
  int e0 = int(round(hi));
  int e1 = int(round(lo));
  int first = 0;
  int second = 0;
  if (e0 > e1) {
    float steps = 7.0 / float(e0 - e1);
    for (int i = 0; i < 16; i++) {
      // 7 steps from e1 up to e0: index 0 is e0, 1 is e1, 2 to 7 the levels from e0 down.
      int q = int(clamp(round((v[i] - float(e1)) * steps), 0.0, 7.0));
      int index = q == 7 ? 0 : q == 0 ? 1 : 8 - q;
      if (i < 8)
        first |= index << (3 * i);
      else
        second |= index << (3 * (i - 8));
    }
  }
  ivec4 b = part == 0
    ? ivec4(e0, e1, first & 255, (first >> 8) & 255)
    : ivec4((first >> 16) & 255, second & 255, (second >> 8) & 255, (second >> 16) & 255);
  return vec4(b) / 255.0;
}
void main() {
  int t = int(gl_FragCoord.y) * PACKED + int(gl_FragCoord.x);
  int lumaTexels = lumaBlocks.x * lumaBlocks.y * 2;
  if (t < lumaTexels) {
    int b = t >> 1;
    color = bc4(-1, ivec2(b % lumaBlocks.x, b / lumaBlocks.x), t & 1);
    return;
  }
  t -= lumaTexels;
  int b = t >> 2;
  if (b >= chromaBlocks.x * chromaBlocks.y) {
    color = vec4(0.0);
    return;
  }
  // A BC5 block is the BC4 block of U, then the one of V.
  color = bc4((t >> 1) & 1, ivec2(b % chromaBlocks.x, b / chromaBlocks.x), t & 1);
}`

interface Target {
  texture: WebGLTexture
  framebuffer: WebGLFramebuffer
  width: number
  height: number
}

interface Pending {
  fence: WebGLSync
  buffer: WebGLBuffer
  bytes: number
  size: Size
  format: RawFormat
  resolve: (grab: Grab | null) => void
}

/**
 * Reads pictures of a video on the GPU: scaled to the size they are sent at and converted to I420 there, then read
 * back without waiting for the GPU. Firefox reads a video's own frame back slowly (65 to 100 ms for
 * 1440p, on the thread that encodes it, which then fell behind); a frame of the sent size packed into a third of the
 * bytes takes 3 to 8 ms.
 *
 * Reading the picture of a video also keeps Firefox from suspending its decoding in a background tab.
 */
export class FrameGrabber {
  private readonly canvas = new OffscreenCanvas(1, 1)
  private readonly gl: WebGL2RenderingContext
  private readonly scale: WebGLProgram
  private readonly pack: WebGLProgram
  private readonly packRgtc: WebGLProgram
  private readonly video: WebGLTexture
  private scaled: Target | null = null
  private packed: Target | null = null
  private readonly free: WebGLBuffer[] = []
  private readonly pending: Pending[] = []
  private bufferBytes = 0
  private readonly spare: Uint8Array[] = []
  private lost = false

  /** Throws where WebGL 2 isn't available. */
  constructor() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    })
    if (!gl)
      throw new Error('WebGL 2 is not available')
    this.gl = gl
    this.canvas.addEventListener('webglcontextlost', () => this.lost = true)
    this.scale = this.program(SCALE)
    this.pack = this.program(PACK)
    this.packRgtc = this.program(PACK_RGTC)
    const corners = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, corners)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    this.video = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.video)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1)
  }

  get contextLost(): boolean {
    return this.lost || this.gl.isContextLost()
  }

  /** Grabs being read back. */
  get busy(): number {
    return this.pending.length
  }

  /**
   * Start reading the current picture of `video` at `size` (even sides), packed in `format`. Resolves once it is read
   * back by `poll`, or null if it was dropped. Throws a SecurityError for a cross-origin video.
   */
  grab(video: HTMLVideoElement | VideoFrame, size: Size, format: RawFormat = 'i420'): Promise<Grab | null> {
    const gl = this.gl
    const { width, height } = size
    const source = this.upload(video)

    // At native size the packing shader can read the video texture directly.
    let picture = this.video
    if (width !== source.width || height !== source.height) {
      this.scaled = this.target(this.scaled, width, height)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scaled.framebuffer)
      this.drawScaled(source, size, false)
      picture = this.scaled.texture
    }

    const rows = Math.ceil(rawLayout(format, size).bytes / ROW_BYTES)
    this.packed = this.target(this.packed, PACKED_WIDTH, rows)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.packed.framebuffer)
    gl.viewport(0, 0, PACKED_WIDTH, rows)
    gl.bindTexture(gl.TEXTURE_2D, picture)
    if (format === 'rgtc') {
      const pack = this.packRgtc
      const blocks = (side: number) => Math.ceil(side / 4)
      gl.useProgram(pack)
      gl.uniform1i(gl.getUniformLocation(pack, 'picture'), 0)
      gl.uniform2i(gl.getUniformLocation(pack, 'size'), width, height)
      gl.uniform2i(gl.getUniformLocation(pack, 'lumaBlocks'), blocks(width), blocks(height))
      gl.uniform2i(gl.getUniformLocation(pack, 'chromaBlocks'), blocks(width / 2), blocks(height / 2))
    }
    else {
      gl.useProgram(this.pack)
      gl.uniform1i(gl.getUniformLocation(this.pack, 'picture'), 0)
      gl.uniform1i(gl.getUniformLocation(this.pack, 'width'), width)
      gl.uniform1i(gl.getUniformLocation(this.pack, 'rows'), height)
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    const bytes = rows * ROW_BYTES
    if (bytes !== this.bufferBytes) {
      for (const buffer of this.free.splice(0))
        gl.deleteBuffer(buffer)
      this.spare.length = 0
      this.bufferBytes = bytes
    }
    const buffer = this.free.pop() ?? this.newBuffer(bytes)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
    gl.readPixels(0, 0, PACKED_WIDTH, rows, gl.RGBA, gl.UNSIGNED_BYTE, 0)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!
    gl.flush()
    return new Promise((resolve) => {
      this.pending.push({
        fence,
        buffer,
        bytes,
        size: { width, height },
        format,
        resolve,
      })
    })
  }

  /**
   * The current picture of `video` at `size`, as a bitmap that stays on the GPU: posted to another process, Chrome
   * passes only a handle of its texture. Throws a SecurityError for a cross-origin video.
   */
  bitmap(video: HTMLVideoElement | VideoFrame, size: Size): ImageBitmap {
    const { gl, canvas } = this
    if (canvas.width !== size.width || canvas.height !== size.height) {
      canvas.width = size.width
      canvas.height = size.height
    }
    const source = this.upload(video)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.drawScaled(source, size, true)
    return canvas.transferToImageBitmap()
  }

  /** Copies the picture of `video` into the video texture, on the GPU. Its size. */
  private upload(video: HTMLVideoElement | VideoFrame): Size {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.video)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
    return 'videoWidth' in video
      ? { width: video.videoWidth, height: video.videoHeight }
      : { width: video.displayWidth, height: video.displayHeight }
  }

  /** Draws the video texture into the bound framebuffer at `size`, its rows from the bottom if `flipped`. */
  private drawScaled(source: Size, { width, height }: Size, flipped: boolean): void {
    const gl = this.gl
    const uniform = (name: string) => gl.getUniformLocation(this.scale, name)
    gl.viewport(0, 0, width, height)
    gl.useProgram(this.scale)
    gl.uniform1i(uniform('video'), 0)
    gl.uniform1i(uniform('flip'), flipped
      ? height
      : 0)
    gl.uniform2f(uniform('scale'), source.width / width, source.height / height)
    gl.uniform2i(uniform('source'), source.width, source.height)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /** Read back the grabs the GPU has finished, in order. Call often (every few ms) while `busy`. */
  poll(): void {
    const gl = this.gl
    while (this.pending.length) {
      const next = this.pending[0]!
      const status = gl.clientWaitSync(next.fence, 0, 0)
      if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) {
        if (status === gl.WAIT_FAILED || this.contextLost)
          this.dropAll()
        return
      }
      this.pending.shift()
      gl.deleteSync(next.fence)
      if (next.bytes !== this.bufferBytes) {
        gl.deleteBuffer(next.buffer)
        next.resolve(null)
        continue
      }
      const data = this.spare.pop() ?? new Uint8Array(next.bytes)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, next.buffer)
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      this.free.push(next.buffer)
      let released = false
      next.resolve({
        data,
        size: next.size,
        format: next.format,
        release: () => {
          if (released)
            return
          released = true
          if (data.byteLength === this.bufferBytes)
            this.spare.push(data)
        },
      })
    }
  }

  dispose(): void {
    this.dropAll()
    const ext = this.gl.getExtension('WEBGL_lose_context')
    ext?.loseContext()
  }

  private dropAll(): void {
    for (const p of this.pending.splice(0)) {
      this.gl.deleteSync(p.fence)
      this.gl.deleteBuffer(p.buffer)
      p.resolve(null)
    }
  }

  private newBuffer(bytes: number): WebGLBuffer {
    const gl = this.gl
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    return buffer
  }

  private target(current: Target | null, width: number, height: number): Target {
    if (current && current.width === width && current.height === height)
      return current
    const gl = this.gl
    if (current) {
      gl.deleteFramebuffer(current.framebuffer)
      gl.deleteTexture(current.texture)
    }
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    const framebuffer = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D, this.video)
    return { texture, framebuffer, width, height }
  }

  private program(fragment: string): WebGLProgram {
    const gl = this.gl
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      return s
    }
    const program = gl.createProgram()
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment))
    gl.bindAttribLocation(program, 0, 'corner')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program) ?? 'program')
    return program
  }
}
