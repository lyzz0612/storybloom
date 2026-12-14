import StoryEditor from "@/features/create/editor/StoryEditor";

export default async function StoryPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ resume?: string; board?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  return <StoryEditor key={id} id={id} board={query.board === "1"} resume={query.resume === "1"} />;
}
