import { z } from "zod";
import { uuid } from "../../shared/validation/common";

export const panelFeedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const markReadSchema = z.object({
  // Sem ids, marca todas como lidas.
  ids: z.array(uuid).min(1).max(100).optional(),
});

export const pendingEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const markDeliveredSchema = z.object({
  ids: z.array(uuid).min(1).max(100),
});

export const claimSchema = z.object({
  businessId: uuid,
  key: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]+:[A-Za-z0-9-]+$/, "key no formato tipo:identificador")
    .max(120),
});

export type MarkReadInput = z.infer<typeof markReadSchema>;
