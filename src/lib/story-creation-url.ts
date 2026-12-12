export const STORY_CREATION_FRAGMENT = "#story-creation?";
const CREATION_PARAMETERS = new Set(["mode", "idea", "personalize"]);

function fragmentParameters(url: URL) {
  return url.hash.startsWith(STORY_CREATION_FRAGMENT)
    ? new URLSearchParams(url.hash.slice(STORY_CREATION_FRAGMENT.length))
    : null;
}

/** Form presets live in the fragment so every preset shares the homepage URL. */
export function storyCreationHref({
  locale = "zh", idea, personalize,
}: {
  locale?: "zh" | "en";
  idea?: string;
  personalize?: string;
} = {}) {
  const parameters = new URLSearchParams();
  if (idea) parameters.set("idea", idea);
  if (personalize) parameters.set("personalize", personalize);
  return `${locale === "en" ? "/en" : "/"}${
    parameters.size ? `${STORY_CREATION_FRAGMENT}${parameters}` : "#story-creation"
  }`;
}

/** Retain query-string compatibility, including existing story/task URLs. */
export function readStoryCreationParameters(url: URL) {
  const parameters = new URLSearchParams(url.search);
  fragmentParameters(url)?.forEach((value, key) => {
    if (!parameters.has(key)) parameters.set(key, value);
  });
  return parameters;
}

/**
 * The retired quick/full mode presets all land on the single creation entry.
 * Anything carrying saved work, a task, or account state stays untouched.
 */
export function legacyStoryCreationRedirect(url: URL) {
  if (url.pathname !== "/" && url.pathname !== "/en") return null;
  if (!url.searchParams.size) return null;
  if ([...url.searchParams.keys()].some((key) => !CREATION_PARAMETERS.has(key))) return null;

  const next = new URL(url);
  const parameters = new URLSearchParams(next.search);
  parameters.delete("mode");
  next.search = "";
  next.hash = parameters.size ? `${STORY_CREATION_FRAGMENT}${parameters}` : "#story-creation";
  return next;
}
