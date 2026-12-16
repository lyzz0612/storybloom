declare module "subset-font" {
  export interface SubsetFontOptions {
    targetFormat?: "woff2" | "truetype";
    preserveNameIds?: number[];
    variationAxes?: Record<string, number | { min: number; max: number; default: number }>;
  }
  /** Subsets `font` to the characters in `text` and returns the encoded font. */
  export default function subsetFont(
    font: Buffer | Uint8Array,
    text: string,
    options?: SubsetFontOptions,
  ): Promise<Buffer>;
}
