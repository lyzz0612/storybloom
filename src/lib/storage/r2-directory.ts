/**
 * R2 has no directories, only object-key prefixes. The admin calls this path
 * "目录" anyway; normalize it once here so every consumer builds the same keys.
 */
export class R2DirectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "R2DirectoryError";
  }
}

export function normalizeR2Directory(input: string | null | undefined): string {
  const raw = (input ?? "").trim();
  if (!raw) return "";
  const stripped = raw.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!stripped) return "";
  if (stripped.includes("\\")) {
    throw new R2DirectoryError("R2 目录不能包含反斜杠。");
  }
  const segments = stripped.split("/");
  if (segments.some((segment) => segment === "" || segment === "..")) {
    throw new R2DirectoryError("R2 目录不能包含空路径段或 ..。");
  }
  return segments.join("/");
}
