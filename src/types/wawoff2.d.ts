declare module "wawoff2" {
  /** Decompresses a WOFF2 buffer into an SFNT (TTF/OTF) buffer. */
  export function decompress(buffer: Uint8Array): Promise<ArrayBuffer>;
  const wawoff2: { decompress: typeof decompress };
  export default wawoff2;
}
