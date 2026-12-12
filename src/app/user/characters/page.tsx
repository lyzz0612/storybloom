import { requirePageSession } from "@/lib/auth/require-page-session";
import CharactersGate from "./CharactersGate";

export default async function MyCharactersPage() {
  await requirePageSession("/user/characters");
  return <CharactersGate />;
}
