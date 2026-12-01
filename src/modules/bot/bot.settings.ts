import { z } from "zod";

const text = (max: number) => z.string().trim().max(max).nullable();

export const SEGMENTS = [
  "barbearia",
  "salao",
  "manicure",
  "estetica",
  "clinica",
  "pet",
  "tatuagem",
  "outro",
] as const;

const promotionSchema = z
  .object({
    title: z.string().trim().min(1).max(60),
    description: text(200),
    discountPercent: z.number().int().min(0).max(90),
    // Vazio vale para todos os dias / todos os serviços.
    weekdays: z.array(z.number().int().min(0).max(6)).max(7),
    serviceIds: z.array(z.uuid()).max(50),
    active: z.boolean(),
  })
  .strict();

const faqSchema = z
  .object({
    keywords: z.string().trim().min(1).max(200),
    answer: z.string().trim().min(1).max(500),
  })
  .strict();

const appearanceSchema = z
  .object({
    palette: text(30),
    primaryColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, "Use a cor no formato #RRGGBB")
      .nullable(),
    logoUrl: z.url("logoUrl deve ser um link").max(500).nullable(),
    displayName: text(60),
  })
  .strict();

// O que o robô fala e como o painel se apresenta. O robô lê na sessão da conversa.
export const botSettingsSchema = z
  .object({
    enabled: z.boolean(),
    assistantName: z.string().trim().min(1).max(40),
    ownerName: text(60),
    segment: z.enum(SEGMENTS),
    greeting: text(300),
    address: text(300),
    addressReference: text(300),
    openingHoursText: text(300),
    payment: text(300),
    parking: text(300),
    instagram: text(300),
    discountPolicy: text(300),
    upsell: z.boolean(),
    promotions: z.array(promotionSchema).max(20),
    faq: z.array(faqSchema).max(30),
    appearance: appearanceSchema,
  })
  .strict();

export type BotSettings = z.infer<typeof botSettingsSchema>;

export const DEFAULT_BOT_SETTINGS: BotSettings = {
  enabled: true,
  assistantName: "Lia",
  ownerName: null,
  segment: "barbearia",
  greeting: null,
  address: null,
  addressReference: null,
  openingHoursText: null,
  payment: null,
  parking: null,
  instagram: null,
  discountPolicy: null,
  upsell: true,
  promotions: [],
  faq: [],
  appearance: {
    palette: null,
    primaryColor: null,
    logoUrl: null,
    displayName: null,
  },
};

// Mesmo critério das preferências de aviso: campo que não valida volta ao padrão.
export function resolveBotSettings(stored: unknown): BotSettings {
  const settings: BotSettings = structuredClone(DEFAULT_BOT_SETTINGS);
  if (!stored || typeof stored !== "object") return settings;

  const shape = botSettingsSchema.shape;
  for (const [key, value] of Object.entries(stored)) {
    const field = shape[key as keyof typeof shape];
    const parsed = field?.safeParse(value);
    if (parsed?.success) Object.assign(settings, { [key]: parsed.data });
  }

  return settings;
}

/** Número do robô digitado no painel: só dígitos, com DDI e DDD (5514999990000). */
export const pairSchema = z
  .object({
    phone: z
      .string()
      .transform((v) => v.replace(/\D/g, ""))
      .pipe(
        z
          .string()
          .regex(/^\d{12,13}$/, "Número com DDI e DDD, ex.: 5514999990000"),
      ),
  })
  .partial()
  .optional();
