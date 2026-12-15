/** Pixel-size parsing and provider size mapping for image generation. */
export type PixelSize = { width: number; height: number };

export function parsePixelSize(value: unknown): PixelSize | null {
  if (typeof value !== "string") return null;
  const match = /^\s*(\d{2,5})\s*[x*×]\s*(\d{2,5})\s*$/i.exec(value);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

export function formatPixelSize(size: PixelSize, separator: "x" | "*" = "x") {
  return `${size.width}${separator}${size.height}`;
}

/** Sizes accepted by the gpt-image family (also used by CPA/OpenAI/Orbitix). */
export const GPT_IMAGE_SIZES: readonly PixelSize[] = [
  { width: 1024, height: 1024 },
  { width: 1024, height: 1536 },
  { width: 1536, height: 1024 },
];

/** Picks the supported size whose aspect ratio is closest to the target. */
export function nearestPixelSize(target: PixelSize, supported: readonly PixelSize[] = GPT_IMAGE_SIZES) {
  const targetRatio = Math.log(target.width / target.height);
  let best = supported[0];
  let bestDistance = Infinity;
  for (const size of supported) {
    const distance = Math.abs(Math.log(size.width / size.height) - targetRatio);
    if (distance < bestDistance) {
      best = size;
      bestDistance = distance;
    }
  }
  return best;
}

/** Maps a requested size to a gpt-image size; undefined when no request was made. */
export function resolveGptImageSize(requested: unknown): string | undefined {
  const size = parsePixelSize(requested);
  return size ? formatPixelSize(nearestPixelSize(size)) : undefined;
}
