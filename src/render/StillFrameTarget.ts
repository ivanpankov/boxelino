import { type ColorSpace, WebGLRenderTarget, type WebGLRenderer } from 'three';

/** three's hook for externally managed framebuffers (used by WebXR); present in three but not in its type definitions. */
type WithFramebufferHook = WebGLRenderer & {
  setRenderTargetFramebuffer(target: WebGLRenderTarget, framebuffer: WebGLFramebuffer): void;
};

/**
 * Where still frames are drawn: a framebuffer the viewport owns, with multisampled colour and
 * depth renderbuffers, blitted to the canvas once per frame (a still view is antialiased). The canvas
 * itself has no antialiasing, so moving frames, drawn straight to it, skip the cost of MSAA.
 *
 * three draws into it through `setRenderTargetFramebuffer`, its hook for externally managed
 * framebuffers, on a target with no samples of its own, so three never resolves it: the single
 * blit in `end` is the only resolve, as with an antialiased canvas. (three's own MSAA render target
 * resolves colour and depth after every `render()` call, three per frame here.) The target is
 * marked the way three marks WebXR's framebuffers, so three writes sRGB-encoded colours and applies
 * tone mapping exactly as it does on the canvas, with the same shader programs.
 */
export class StillFrameTarget {
  /** Samples per pixel: 4, as an antialiased canvas has, or fewer if the GPU allows fewer. */
  readonly samples: number;
  private readonly target: WebGLRenderTarget;
  private framebuffer: WebGLFramebuffer | null = null;
  private renderbuffers: WebGLRenderbuffer[] = [];
  private width = 0;
  private height = 0;
  /**
   * The multisampled framebuffer cannot be built here (software WebGL reports it unsupported):
   * still frames are drawn straight to the canvas, without the extra antialiasing.
   */
  private unsupported = false;

  constructor(private readonly renderer: WebGLRenderer) {
    const gl = this.gl;
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.target = new WebGLRenderTarget(1, 1, {
      depthBuffer: false,
      colorSpace: renderer.outputColorSpace as ColorSpace,
    });
    // three keys output colour space and tone mapping on this flag (WebGLPrograms, WebGLRenderer);
    // `tests/renderer.test.ts` checks that it still does.
    (this.target as { isXRRenderTarget?: boolean }).isXRRenderTarget = true;
  }

  private get gl(): WebGL2RenderingContext {
    return this.renderer.getContext() as WebGL2RenderingContext;
  }

  /**
   * Makes the next draws go to the multisampled framebuffer, sized to the canvas's drawing buffer.
   * False when it cannot be built: the draws then go to the canvas, and `end` must not be called.
   */
  begin(): boolean {
    if (this.unsupported) return false;
    const gl = this.gl;
    if (!this.framebuffer || gl.drawingBufferWidth !== this.width || gl.drawingBufferHeight !== this.height)
      this.allocate(gl.drawingBufferWidth, gl.drawingBufferHeight);
    if (this.unsupported) return false;
    this.renderer.setRenderTarget(this.target);
    return true;
  }

  /** Resolves the frame onto the canvas (one blit) and makes the canvas the target again. */
  end(): void {
    const gl = this.gl;
    this.renderer.setRenderTarget(null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // The bindings above bypassed three's state cache.
    this.renderer.resetState();
  }

  /**
   * The WebGL context was lost and has been restored: the framebuffer and renderbuffers belonged to
   * the old context, so they are forgotten (not deleted) and rebuilt on the next `begin`, which also
   * tries the multisampled framebuffer again, as the new context may support it.
   */
  contextRestored(): void {
    this.framebuffer = null;
    this.renderbuffers = [];
    this.width = 0;
    this.height = 0;
    this.unsupported = false;
  }

  dispose(): void {
    this.release();
    this.target.dispose();
  }

  private allocate(width: number, height: number): void {
    const gl = this.gl;
    this.release();
    const storage = (format: number) => {
      const buffer = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, format, width, height);
      this.renderbuffers.push(buffer);
      return buffer;
    };
    this.framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, storage(gl.RGBA8));
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, storage(gl.DEPTH_COMPONENT24));
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      // Drawing into it would show nothing: fall back to the canvas for good, and say so once.
      console.warn(
        `Still frames are drawn without extra antialiasing: the multisampled framebuffer is unsupported here (0x${status.toString(16)}).`,
      );
      this.release();
      this.renderer.resetState();
      this.unsupported = true;
      return;
    }
    this.renderer.resetState();
    this.width = width;
    this.height = height;
    this.target.setSize(width, height); // three takes the viewport and scissor from the target
    (this.renderer as WithFramebufferHook).setRenderTargetFramebuffer(this.target, this.framebuffer!);
  }

  private release(): void {
    const gl = this.gl;
    for (const buffer of this.renderbuffers) gl.deleteRenderbuffer(buffer);
    this.renderbuffers = [];
    if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
    this.framebuffer = null;
  }
}
