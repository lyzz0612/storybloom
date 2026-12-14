import { InspirationPage } from "@/features/inspirations/Entry";

export default async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InspirationPage key={id} id={id} />;
}
