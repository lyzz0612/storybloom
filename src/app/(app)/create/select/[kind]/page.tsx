import { notFound } from "next/navigation";
import SourcePicker from "@/features/create/hub/SourcePicker";

export default async function SelectSourcePage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (kind !== "inspirations" && kind !== "stories" && kind !== "drafts" && kind !== "books") notFound();
  return <SourcePicker key={kind} kind={kind} />;
}
