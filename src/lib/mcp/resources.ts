import "server-only";

import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildBookArchive } from "@/lib/books/book-export";
import { buildBookPdf } from "@/lib/books/book-pdf";
import { listBooks } from "@/lib/books/book-store";
import { listMediaObjects, readMediaObject, type MediaBucket } from "@/lib/media/media-store";
import type { McpPrincipal } from "./credential-store";

const MAX_RESOURCE_BYTES = 64 * 1024 * 1024;
const MAX_LISTED_MEDIA = 1000;
const USER_MEDIA_BUCKETS: MediaBucket[] = [
  "books",
  "drafts",
  "story-archive",
  "growth-record-photos",
  "inspiration-photos",
  "family-photos",
  "character-references",
  "family-voice-samples",
];

function encodePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function assertBytes(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_RESOURCE_BYTES) throw new Error("资源超过 64MB，无法通过 MCP 返回。");
  return Buffer.from(bytes).toString("base64");
}

export function registerMcpResources(server: McpServer, principal: McpPrincipal) {
  // Administrator keys manage the console, not a user's private creative files.
  if (principal.role !== "user") return;
  const userId = principal.user.id;
  const mediaTemplate = new ResourceTemplate("storybloom://media/{bucket}/{+path}", {
    list: async () => {
      const resources = [];
      for (const bucket of USER_MEDIA_BUCKETS) {
        for (const file of await listMediaObjects(bucket, userId)) {
          resources.push({
            uri: `storybloom://media/${bucket}/${encodePath(file.path)}`,
            name: file.name,
          });
          if (resources.length >= MAX_LISTED_MEDIA) return { resources };
        }
      }
      return { resources };
    },
  });
  server.registerResource("private-media", mediaTemplate, {
    title: "StoryBloom 私有媒体",
    description: "当前用户的草稿、绘本、角色与灵感媒体；每次读取都重新检查路径归属。",
  }, async (uri, variables) => {
    const bucket = typeof variables.bucket === "string" ? variables.bucket : "";
    const storagePath = typeof variables.path === "string" ? variables.path : "";
    if (!storagePath.startsWith(`${userId}/`)) throw new Error("找不到该媒体，或你无权访问。");
    const media = await readMediaObject(bucket, storagePath);
    if (!media) throw new Error("找不到该媒体，或你无权访问。");
    return {
      contents: [{
        uri: uri.href,
        mimeType: media.contentType,
        blob: assertBytes(media.data),
      }],
    };
  });

  const exportTemplate = new ResourceTemplate("storybloom://book/{bookId}/{format}", {
    list: async () => ({
      resources: listBooks(userId).flatMap(book => [
        { uri: `storybloom://book/${encodeURIComponent(book.id)}/pdf`, name: `${book.title}.pdf`, mimeType: "application/pdf" },
        { uri: `storybloom://book/${encodeURIComponent(book.id)}/zip`, name: `${book.title}.zip`, mimeType: "application/zip" },
      ]),
    }),
  });
  server.registerResource("book-export", exportTemplate, {
    title: "绘本 PDF 与 ZIP",
    description: "按当前用户身份实时生成已发布绘本的 PDF 或完整 ZIP。",
  }, async (uri, variables) => {
    const bookId = typeof variables.bookId === "string" ? variables.bookId : "";
    const format = typeof variables.format === "string" ? variables.format : "";
    if (format === "pdf") {
      const { pdf } = await buildBookPdf(userId, bookId);
      return { contents: [{ uri: uri.href, mimeType: "application/pdf", blob: assertBytes(pdf) }] };
    }
    if (format === "zip") {
      const { archive } = await buildBookArchive(userId, bookId);
      return { contents: [{ uri: uri.href, mimeType: "application/zip", blob: assertBytes(archive) }] };
    }
    throw new Error("只支持 pdf 或 zip 资源。");
  });
}
