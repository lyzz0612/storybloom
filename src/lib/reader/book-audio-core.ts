export interface BookAudio {
  url: string;
  pageStarts: number[];
  duration: number;
  contentHash: string;
}

export function pageAtTime(starts: number[], seconds: number): number {
  let page = 0;
  for (let i = 1; i < starts.length && seconds >= starts[i]; i++) page = i;
  return page;
}