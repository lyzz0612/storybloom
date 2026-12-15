/**
 * Built-in illustration style presets. They seed the database once; at runtime
 * the editable rows in `style_presets` are the source of truth.
 */
export interface StylePreset {
  id: string;
  name: string;
  spine: string;
  styleLock: string;
  palette: string;
  sort?: number;
  isBuiltin?: boolean;
  isDefault?: boolean;
}

export const DEFAULT_STYLE_PRESET_ID = "watercolor";

const SPINES: Record<string, string> = {
  watercolor:
    "premium 3D cartoon children's storybook illustration, soft rounded clay-like materials, warm pastel palette, gentle studio lighting, polished animation character render, consistent camera, lighting, material, and color palette across the whole series",
  cartoon:
    "premium 3D cartoon children's storybook illustration, playful rounded shapes, expressive character animation look, clean polished materials, energetic composition, consistent camera, lighting, material, and color palette across the whole series",
  fairytale:
    "premium dreamy 3D cartoon fairytale illustration, whimsical lighting, magical atmosphere, rounded clay-like character materials, elegant storybook scene, consistent camera, lighting, material, and color palette across the whole series",
};

const STYLE_LOCKS: Record<string, string> = {
  watercolor:
    "premium soft 3D children's storybook rendering, rounded clay-like materials, gentle studio lighting, soft edges, and the same polished material response on every page",
  cartoon:
    "premium playful 3D children's animation rendering, rounded forms, clean polished materials, expressive but stable facial design, and the same line and material quality on every page",
  fairytale:
    "premium dreamy 3D fairytale storybook rendering, rounded clay-like materials, whimsical soft lighting, elegant detail, and the same rendering quality on every page",
};

const PALETTE_LOCKS: Record<string, string> = {
  watercolor:
    "warm pastel colors, creamy highlights, muted shadows, and gentle natural skin tones",
  cartoon:
    "bright but controlled colors, warm highlights, clean midtones, and natural skin tones without oversaturation",
  fairytale:
    "dreamy lavender-blue ambience, warm golden highlights, soft shadows, and natural skin tones",
};

export const STYLE_PRESET_SEEDS: readonly StylePreset[] = [
  { id: "watercolor", name: "水彩", spine: SPINES.watercolor, styleLock: STYLE_LOCKS.watercolor, palette: PALETTE_LOCKS.watercolor },
  { id: "cartoon", name: "卡通", spine: SPINES.cartoon, styleLock: STYLE_LOCKS.cartoon, palette: PALETTE_LOCKS.cartoon },
  { id: "fairytale", name: "童话", spine: SPINES.fairytale, styleLock: STYLE_LOCKS.fairytale, palette: PALETTE_LOCKS.fairytale },
];

/** Built-in spine text, kept for seed references and tests. */
export const STYLE_SPINES: Record<string, string> = Object.fromEntries(
  STYLE_PRESET_SEEDS.map((preset) => [preset.id, preset.spine]),
);

export function defaultStylePreset(): StylePreset {
  return STYLE_PRESET_SEEDS.find((preset) => preset.id === DEFAULT_STYLE_PRESET_ID) ?? STYLE_PRESET_SEEDS[0];
}

export function resolveStylePresetSeed(value: unknown): StylePreset {
  return STYLE_PRESET_SEEDS.find((preset) => preset.id === value) ?? defaultStylePreset();
}
