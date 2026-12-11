import HomeExperience from "@/components/home/HomeExperience";
import HomeIntroduction from "@/components/home/HomeIntroduction";
import HomeStructuredData from "@/components/home/HomeStructuredData";
import { homeMetadata } from "@/lib/seo";

export const metadata = homeMetadata("en");

export default function EnglishHomePage() {
  return <>
    <HomeStructuredData locale="en" />
    <HomeExperience key="en" initialLocale="en">
      <HomeIntroduction locale="en" />
    </HomeExperience>
  </>;
}