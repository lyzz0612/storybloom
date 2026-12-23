import { NextRequest, NextResponse } from "next/server";
import { AuthenticationError, requireAuthenticatedUser } from "@/lib/auth/session";
import { BookPdfError, buildBookPdf } from "@/lib/books/book-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    // `booklet` prints A4 sheets that fold into a booklet; `duplex` only flips
    // the back faces, so it is never a user-facing decision.
    const query = request.nextUrl.searchParams;
    const duplex: "short" | "long" = query.get("duplex") === "long" ? "long" : "short";
    const booklet = query.get("layout") === "booklet" ? { duplex } : undefined;
    const { fileName, pdf, fontWarnings } = await buildBookPdf(user.id, id, { booklet });

    const asciiName = `storybloom-book-${id}${booklet ? "-booklet" : ""}.pdf`;
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Content-Length": String(pdf.byteLength),
        // Fonts that fell back to the default stack; the export itself succeeds.
        ...(fontWarnings.length
          ? { "X-Storybloom-Font-Warnings": encodeURIComponent(fontWarnings.join(" / ")) }
          : {}),
      },
    });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json(
        { error: error.message },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }
    if (error instanceof BookPdfError) {
      return NextResponse.json(
        { error: error.message },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    console.error("[books] pdf export failed", error);
    return NextResponse.json(
      { error: "绘本暂时无法导出为 PDF，请稍后再试。" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
