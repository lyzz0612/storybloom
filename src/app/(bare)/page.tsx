import Landing from "@/components/home/Landing";
import HomeStructuredData from "@/components/home/HomeStructuredData";
import { homeMetadata } from "@/lib/seo";

export const metadata = homeMetadata("zh");

export default function HomePage() {
  return <>
    <HomeStructuredData />
    <Landing locale="zh" />
  </>;
}
