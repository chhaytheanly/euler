import { z } from "zod";

export const browserNavigateSchema = z.object({
    sessionId: z.string(),
    url: z.string().url(),
});

export const browserClickSchema = z.object({
    sessionId: z.string(),
    selector: z.string(),
});

export const browserFillSchema = z.object({
    sessionId: z.string(),
    selector: z.string(),
    value: z.string(),
});

export const browserSnapshotSchema = z.object({
    sessionId: z.string(),
});

export const browserScreenshotSchema = z.object({
    sessionId: z.string(),
    path: z.string().optional(),
});

export const browserPressKeySchema = z.object({
    sessionId: z.string(),
    key: z.string(),
});
