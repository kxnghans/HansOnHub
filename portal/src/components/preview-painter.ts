// Keep the previous pixels visible until the next image has fully decoded.
// At most one decode runs, only the newest waiting frame is retained, and live
// blits align to requestAnimationFrame for tear-free 60/120 Hz pacing with 1-bitmap VRAM.
export function createPreviewPainter() {
  let canvas: HTMLCanvasElement | null = null;
  let generation = 0;
  let busy = false;
  let pending: { source: Blob | string; onError?: () => void; onPainted?: () => void } | null = null;
  let readyFrame: {
    target: HTMLCanvasElement;
    image: ImageBitmap | HTMLImageElement;
    bitmap?: ImageBitmap;
    url?: string;
    onPainted?: () => void;
  } | null = null;
  let rafId: number | null = null;

  function releaseFrame(frame: typeof readyFrame) {
    if (!frame) return;
    frame.bitmap?.close();
    if (frame.url) URL.revokeObjectURL(frame.url);
  }

  function flushFrame() {
    rafId = null;
    const frame = readyFrame;
    readyFrame = null;
    if (!frame) return;
    try {
      if (canvas !== frame.target) return;
      const ctx = frame.target.getContext("2d", { alpha: false });
      if (!ctx) return;
      if (frame.target.width !== frame.image.width) frame.target.width = frame.image.width;
      if (frame.target.height !== frame.image.height) frame.target.height = frame.image.height;
      ctx.drawImage(frame.image, 0, 0);
      frame.onPainted?.();
    } finally {
      releaseFrame(frame);
    }
  }

  function scheduleBlit(frame: NonNullable<typeof readyFrame>) {
    // Supersede any unblitted frame immediately so VRAM stays bounded at 1 bitmap.
    releaseFrame(readyFrame);
    readyFrame = frame;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function" && !document.hidden) {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushFrame);
      }
    } else {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      flushFrame();
    }
  }

  async function paint() {
    if (!canvas || !pending || busy) return;
    const target = canvas;
    const current = generation;
    const { source, onError, onPainted } = pending;
    pending = null;
    busy = true;
    let bitmap: ImageBitmap | undefined;
    let url: string | undefined;
    let handedOff = false;
    try {
      let image: ImageBitmap | HTMLImageElement;
      if (typeof source !== "string" && typeof createImageBitmap === "function") {
        try {
          bitmap = await createImageBitmap(source);
        } catch {
          // Some WebKit versions can render a Blob via <img> but reject the bitmap decoder.
          if (generation !== current || pending) return;
        }
      }
      if (bitmap) {
        image = bitmap;
      } else {
        image = new Image();
        if (typeof source === "string") image.src = source;
        else image.src = url = URL.createObjectURL(source);
        await image.decode();
      }
      if (generation !== current) return;
      handedOff = true;
      scheduleBlit({ target, image, bitmap, url, onPainted });
    } catch {
      if (generation === current && !pending) onError?.();
    } finally {
      if (!handedOff) {
        bitmap?.close();
        if (url) URL.revokeObjectURL(url);
      }
      busy = false;
      if (pending) void paint();
    }
  }

  function reset() {
    generation++;
    pending = null;
    if (rafId !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(rafId);
    }
    rafId = null;
    releaseFrame(readyFrame);
    readyFrame = null;
  }

  return {
    reset,
    video(source: HTMLVideoElement) {
      if (!canvas || !source.videoWidth) return;
      reset();
      if (canvas.width !== source.videoWidth) canvas.width = source.videoWidth;
      if (canvas.height !== source.videoHeight) canvas.height = source.videoHeight;
      canvas.getContext("2d",{alpha:false})?.drawImage(source,0,0);
    },
    attach(node: HTMLCanvasElement | null) {
      canvas = node;
      if (!node) reset();
      else void paint();
    },
    push(source: Blob | string, onError?: () => void, onPainted?: () => void) {
      pending = { source, onError, onPainted };
      void paint();
    },
  };
}
