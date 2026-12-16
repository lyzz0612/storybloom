import Landing from "@/components/home/Landing";
import HomeStructuredData from "@/components/home/HomeStructuredData";
import { listHomePublicBooks } from "@/lib/books/home-public-books";
import { homeMetadata } from "@/lib/seo";

export const metadata = homeMetadata("en");
// Shared books change at runtime; never freeze the shelf into the build.
export const dynamic = "force-dynamic";

export default function EnglishHomePage() {
  return <>
    <HomeStructuredData locale="en" />
    <Landing locale="en" publicBooks={listHomePublicBooks()} />
  </>;
}
