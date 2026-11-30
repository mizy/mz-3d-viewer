import { PRESSURE_COLORS } from "../postprocessing/presentation/pressureScale";

export type PressureCaption = { unit: string; low: string; high: string; reading: string; constant: boolean };
const width = 220;
const height = 80;

/** Render an export-only label using the browser's native HTML-in-Canvas paint lifecycle. */
async function htmlCaption(output: CanvasRenderingContext2D, caption: PressureCaption): Promise<boolean> {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d") as (CanvasRenderingContext2D & {
    drawElementImage?: (element: HTMLElement, x: number, y: number, width: number, height: number) => void
  }) | null;
  if (!ctx?.drawElementImage) return false;
  canvas.setAttribute("content", "drawable");
  const scale = output.getTransform().a;
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none";
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  canvas.setAttribute("aria-hidden", "true");
  const badge = document.createElement("div");
  badge.setAttribute("drawable", "");
  badge.style.cssText = `box-sizing:border-box;width:${width}px;height:${height}px;padding:6px 10px;background:#18222c;color:white;font:13px/19px system-ui;overflow:hidden`;
  const title = `压力 · ${caption.unit}`;
  badge.append(document.createTextNode(title));
  const bar = document.createElement("div");
  bar.style.height = "7px";
  bar.style.background = caption.constant ? PRESSURE_COLORS[1] : `linear-gradient(to right in srgb-linear,${PRESSURE_COLORS.join(",")})`;
  const range = document.createElement("div");
  range.style.cssText = "display:flex;justify-content:space-between";
  range.append(document.createTextNode(caption.low));
  if (!caption.constant) {
    const high = document.createElement("span");
    high.textContent = caption.high;
    range.append(high);
  }
  badge.append(bar, range, document.createTextNode(caption.reading));
  canvas.append(badge);
  document.body.append(canvas);
  try {
    await new Promise<void>(resolve => {
      const timeout = window.setTimeout(resolve, 120);
      canvas.addEventListener("paint", () => { clearTimeout(timeout); resolve(); }, { once: true });
    });
    ctx.scale(scale, scale);
    ctx.drawElementImage(badge, 0, 0, width, height);
    if (!ctx.getImageData(1, 1, 1, 1).data[3]) return false;
    output.drawImage(canvas, 0, 0, width, height);
    return true;
  } catch { return false; }
  finally { canvas.remove(); }
}

function drawCaption(ctx: CanvasRenderingContext2D, caption: PressureCaption): void {
  const title = `压力 · ${caption.unit}`;
  ctx.fillStyle = "#18222c";
  ctx.fillRect(0, 0, width, height);
  ctx.font = "13px system-ui";
  ctx.fillStyle = "white";
  ctx.fillText(title, 10, 20);
  ctx.fillText(caption.low, 10, 49);
  if (!caption.constant) {
    ctx.textAlign = "right";
    ctx.fillText(caption.high, width - 10, 49);
    ctx.textAlign = "left";
  }
  ctx.fillText(caption.reading, 10, 67);
  const ramp = ctx.createLinearGradient(10, 0, width - 10, 0);
  PRESSURE_COLORS.forEach((color, i) => ramp.addColorStop(i / 2, color));
  if (CSS.supports("color", "color-mix(in srgb-linear, red, blue)")) {
    for (let i = 0; i < 2; i++) for (let step = 1; step < 16; step++) {
      ramp.addColorStop((i + step / 16) / 2,
        `color-mix(in srgb-linear, ${PRESSURE_COLORS[i]}, ${PRESSURE_COLORS[i + 1]} ${100 * step / 16}%)`);
    }
  }
  ctx.fillStyle = caption.constant ? PRESSURE_COLORS[1] : ramp;
  ctx.fillRect(10, 25, width - 20, 7);
}

/** @entry Compose the full-resolution GPU frame and its pressure scale only on a screenshot request. */
export async function capturePressureFrame(frame: string, caption: PressureCaption, cssWidth: number): Promise<string> {
  const image = new Image();
  image.src = frame;
  await image.decode();
  const result = document.createElement("canvas");
  result.width = image.width;
  result.height = image.height;
  const ctx = result.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const ratio = Math.min(image.width / Math.max(1, cssWidth), image.width / (width + 24), image.height / (height + 24));
  ctx.setTransform(ratio, 0, 0, ratio, 12 * ratio, image.height - (height + 12) * ratio);
  if (!await htmlCaption(ctx, caption)) drawCaption(ctx, caption);
  return result.toDataURL("image/png");
}
