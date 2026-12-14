import { nanoid } from "nanoid";

export function createWorkspaceId(prefix: string) {
  return `${prefix}_${nanoid()}`;
}
