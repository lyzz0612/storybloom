import { z } from "zod";

export interface InspirationPhoto {
  id: string;
  name: string;
  url: string;
}

const photo = z.union([
  z.object({ id: z.string().uuid() }),
  z.object({
    name: z.string().trim().max(255).optional(),
    dataUrl: z.string().max(12_000_000).regex(/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/),
  }),
]);

export const inspirationSchema = z.object({
  childName: z.string().trim().min(1).max(40),
  childKey: z.string().trim().min(1).max(120).optional(),
  occurredOn: z.string().date(),
  statement: z.string().trim().min(1).max(300),
  note: z.string().trim().max(2000).default(""),
  facts: z.string().trim().max(1000).default(""),
  allowedImaginations: z.string().trim().max(1000).default(""),
  readingStage: z.enum(["2-3", "4-5", "6-8"]).nullable().default(null),
  photos: z.array(photo).max(6).default([]),
});

export type InspirationInput = z.input<typeof inspirationSchema>;
export type Input = InspirationInput;
export type Inspiration = Omit<z.output<typeof inspirationSchema>, "photos"> & {
  id: string;
  childKey: string;
  photos: InspirationPhoto[];
  createdAt: string;
  updatedAt: string;
};
