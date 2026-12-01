import { z } from "zod";
import {
  createAppointmentSchema,
  rescheduleAppointmentSchema,
} from "../appointment/appointment.schema";
import { resolveCustomerSchema } from "../customer/customer.schema";
import { availabilityQuerySchema } from "../scheduling/scheduling.schema";
import { calendarDate, uuid } from "../../shared/validation/common";

export const CONVERSATION_MAX_SLOTS = 10;

export const conversationSessionSchema = resolveCustomerSchema.extend({
  phoneNumberId: z
    .string()
    .trim()
    .min(1, "phoneNumberId é obrigatório")
    .max(64, "phoneNumberId deve ter no máximo 64 caracteres"),
});

export const conversationAvailabilitySchema = availabilityQuerySchema
  .omit({ slotIntervalMinutes: true })
  .extend({
    limit: z.coerce
      .number()
      .int()
      .min(1, `limit deve estar entre 1 e ${CONVERSATION_MAX_SLOTS}`)
      .max(
        CONVERSATION_MAX_SLOTS,
        `limit deve estar entre 1 e ${CONVERSATION_MAX_SLOTS}`,
      )
      .default(3),
  });

export const conversationBookSchema = createAppointmentSchema.omit({
  customerId: true,
});

export const conversationRescheduleSchema = rescheduleAppointmentSchema;

// Memória do robô (rota interna do n8n). O conteúdo é do robô; a API só guarda.
export const conversationMemoryKeySchema = z.object({
  businessId: uuid,
  phone: z
    .string()
    .trim()
    .regex(/^\+\d{8,15}$/, "phone no formato +5514999990000"),
});

export const conversationMemoryBodySchema = conversationMemoryKeySchema.extend({
  data: z
    .record(z.string(), z.unknown())
    .refine((d) => JSON.stringify(d).length <= 20_000, "memória grande demais"),
});

export const conversationWaitlistSchema = z.object({
  serviceId: uuid,
  date: calendarDate,
});

export type ConversationSessionInput = z.infer<
  typeof conversationSessionSchema
>;
export type ConversationAvailabilityQuery = z.infer<
  typeof conversationAvailabilitySchema
>;
export type ConversationBookInput = z.infer<typeof conversationBookSchema>;
export type ConversationRescheduleInput = z.infer<
  typeof conversationRescheduleSchema
>;
export type ConversationWaitlistInput = z.infer<
  typeof conversationWaitlistSchema
>;
