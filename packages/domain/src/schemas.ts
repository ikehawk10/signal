import { z } from "zod";

export const EpistemicLabelSchema = z.enum([
  "fact",
  "interpretation",
  "opinion",
  "speculation",
  "prediction",
  "unknown",
]);
export type EpistemicLabel = z.infer<typeof EpistemicLabelSchema>;

export const EditorialLeanSchema = z.enum([
  "left",
  "center_left",
  "center",
  "center_right",
  "right",
  "unknown",
]);
export type EditorialLean = z.infer<typeof EditorialLeanSchema>;

export const FramingToneSchema = z.enum([
  "neutral",
  "alarmist",
  "optimistic",
  "adversarial",
  "sympathetic",
  "unknown",
]);
export type FramingTone = z.infer<typeof FramingToneSchema>;

export const CitationSchema = z.object({
  articleId: z.string().min(1),
  url: z.string().url(),
  publisher: z.string().min(1),
  quoteSpan: z.string().optional(),
  title: z.string().optional(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const EpistemicClaimSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  label: EpistemicLabelSchema,
  citations: z.array(CitationSchema).default([]),
  uncertaintyNote: z.string().optional(),
});
export type EpistemicClaim = z.infer<typeof EpistemicClaimSchema>;

export const FramingAnalysisSchema = z.object({
  tone: FramingToneSchema.default("unknown"),
  emotionalLanguage: z.array(z.string()).default([]),
  selectiveEmphasis: z.array(z.string()).default([]),
  coverageDifferences: z
    .array(
      z.object({
        publisher: z.string(),
        emphasis: z.string(),
      }),
    )
    .default([]),
  summary: z.string().default(""),
  confidence: z.enum(["low", "medium", "high", "unknown"]).default("unknown"),
  evidence: z.array(z.string()).default([]),
});
export type FramingAnalysis = z.infer<typeof FramingAnalysisSchema>;

export const SourceLeanIndicatorSchema = z.object({
  publisher: z.string(),
  lean: EditorialLeanSchema.default("unknown"),
  reliabilityNote: z
    .string()
    .default("Political lean is not a proxy for factual reliability."),
  evidence: z.array(z.string()).default([]),
  documented: z.boolean().default(false),
});
export type SourceLeanIndicator = z.infer<typeof SourceLeanIndicatorSchema>;

export const StoryAnalysisSchema = z.object({
  whatHappened: z.string().min(1),
  whyItMatters: z.string().min(1),
  implications: z.string().min(1),
  claims: z.array(EpistemicClaimSchema).min(1),
  framing: FramingAnalysisSchema,
  sourceLeans: z.array(SourceLeanIndicatorSchema).default([]),
  horizonNotes: z
    .object({
      facts: z.array(z.string()).default([]),
      expertPredictions: z.array(z.string()).default([]),
      aiAnalysis: z.array(z.string()).default([]),
      competingPerspectives: z.array(z.string()).default([]),
      uncertainty: z.array(z.string()).default([]),
    })
    .optional(),
  discoveryAngle: z
    .object({
      whyOverlooked: z.string(),
      curiosityHook: z.string(),
      positiveOrConstructive: z.boolean().default(false),
    })
    .optional(),
  analysisMode: z.enum(["llm", "heuristic", "fixture"]).default("heuristic"),
  warnings: z.array(z.string()).default([]),
});
export type StoryAnalysis = z.infer<typeof StoryAnalysisSchema>;

export const InterestCategorySchema = z.enum([
  "world",
  "politics",
  "business",
  "technology",
  "science",
  "climate",
  "health",
  "culture",
  "security",
  "local",
]);
export type InterestCategory = z.infer<typeof InterestCategorySchema>;

export const PreferencesSchema = z.object({
  categories: z
    .array(
      z.object({
        category: InterestCategorySchema,
        weight: z.number().min(0).max(1).default(0.5),
      }),
    )
    .default([]),
  briefingLength: z.number().int().min(5).max(10).default(8),
  depth: z.enum(["short", "standard"]).default("standard"),
  followedNarrativeIds: z.array(z.string()).default([]),
  notifications: z
    .object({
      inAppMeaningfulUpdates: z.boolean().default(true),
      preparePushLater: z.boolean().default(false),
    })
    .default({}),
  timezone: z.string().default("America/Chicago"),
});
export type Preferences = z.infer<typeof PreferencesSchema>;

export const NormalizedArticleSchema = z.object({
  externalId: z.string(),
  url: z.string().url(),
  title: z.string().min(1),
  snippet: z.string().default(""),
  publisher: z.string().min(1),
  author: z.string().optional(),
  publishedAt: z.string().datetime().optional(),
  language: z.string().default("en"),
  topics: z.array(z.string()).default([]),
  contentHash: z.string(),
  rawPayload: z.record(z.unknown()).optional(),
  isFixture: z.boolean().default(false),
});
export type NormalizedArticle = z.infer<typeof NormalizedArticleSchema>;
