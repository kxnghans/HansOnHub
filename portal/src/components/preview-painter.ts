// Keep the previous pixels visible until the next JPEG has fully decoded.
// At most one decode runs and only the newest waiting frame is retained.
export function createPreviewPainter() {
  let canvas: HTMLCanvasElement | null = null;
  let generation = 0;
  let busy = false;
  let pending: { source: Blob | string; onError?: () => void; onPainted?: () => void } | null = null;

  async function paint() {
    if (!canvas || !pending || busy) return;
    const target = canvas;
    const current = generation;
    const { source, onError, onPainted } = pending;
    pending = null;
    busy = true;
    let bitmap: ImageBitmap | undefined;
    let url: string | undefined;
    try {
      let image: ImageBitmap | HTMLImageElement;
      if (typeof source !== "string" && typeof createImageBitmap === "function") {
        bitmap = await createImageBitmap(source);
        image = bitmap;
      } else {
        image = new Image();
        if (typeof source === "string") image.src = source;
        else image.src = url = URL.createObjectURL(source);
        await image.decode();
      }
      if (generation !== current) return;
      const ctx = target.getContext("2d", { alpha: false });
      if (!ctx) return;
      if (target.width !== image.width) target.width = image.width;
      if (target.height !== image.height) target.height = image.height;
      ctx.drawImage(image, 0, 0);
      onPainted?.();
    } catch {
      if (generation === current && !pending) onError?.();
    } finally {
      bitmap?.close();
      if (url) URL.revokeObjectURL(url);
      busy = false;
      if (pending) void paint();
    }
  }

  function reset() {
    generation++;
    pending = null;
  }

  return {
    reset,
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
