import { describe, expect, it } from "vitest";
import { bookImageSize } from "@/lib/book-layout";
import { formatPixelSize, nearestPixelSize, parsePixelSize, resolveGptImageSize } from "@/lib/image-size";

describe("page image sizes", () => {
  it("derives requested sizes from the layout ratios", () => {
    expect(bookImageSize("inner")).toBe("1024x1200");
    expect(bookImageSize("cover")).toBe("1024x1456");
    expect(bookImageSize("back")).toBe("1024x1024");
  });
});

describe("pixel size mapping", () => {
  it("parses x and * separators and rejects junk", () => {
    expect(parsePixelSize("1024x1200")).toEqual({ width: 1024, height: 1200 });
    expect(parsePixelSize("512*512")).toEqual({ width: 512, height: 512 });
    expect(parsePixelSize("1024")).toBeNull();
    expect(parsePixelSize(undefined)).toBeNull();
    expect(formatPixelSize({ width: 1024, height: 1200 }, "*")).toBe("1024*1200");
  });

  it("maps a requested ratio to the nearest gpt-image size", () => {
    expect(resolveGptImageSize("1024x1200")).toBe("1024x1024");
    expect(resolveGptImageSize("1024x1456")).toBe("1024x1536");
    expect(resolveGptImageSize("1536x1024")).toBe("1536x1024");
    expect(resolveGptImageSize(undefined)).toBeUndefined();
    expect(nearestPixelSize({ width: 148, height: 210 })).toEqual({ width: 1024, height: 1536 });
  });
});
