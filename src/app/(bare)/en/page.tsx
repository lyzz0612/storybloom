import Landing from "@/components/home/Landing";
import HomeStructuredData from "@/components/home/HomeStructuredData";
import { homeMetadata } from "@/lib/seo";

export const metadata = homeMetadata("en");

export default function EnglishHomePage() {
  return <>
    <HomeStructuredData locale="en" />
    <Landing locale="en" />
  </>;
}
