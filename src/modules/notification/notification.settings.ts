import { z } from "zod";
import { getZonedParts } from "../../shared/utils/timezone";
import { phone } from "../../shared/validation/phone";

const clock = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use o formato HH:MM");

export const notificationSettingsSchema = z
  .object({
    ownerWhatsapp: phone.nullable(),
    notifyNewBooking: z.boolean(),
    notifyCancellation: z.boolean(),
    notifyReschedule: z.boolean(),
    dailySummary: z.boolean(),
    dailySummaryTime: clock,
    closingSummaryTime: clock,
    customerReminders: z.boolean(),
    afterServiceMessage: z.boolean(),
    reviewUrl: z.url("reviewUrl deve ser um link").max(500).nullable(),
    returnReminderDays: z.number().int().min(0).max(120),
    quietStart: clock,
    quietEnd: clock,
  })
  .strict();

export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  ownerWhatsapp: null,
  notifyNewBooking: true,
  notifyCancellation: true,
  notifyReschedule: true,
  dailySummary: true,
  dailySummaryTime: "08:00",
  closingSummaryTime: "19:30",
  customerReminders: true,
  afterServiceMessage: true,
  reviewUrl: null,
  returnReminderDays: 30,
  quietStart: "22:00",
  quietEnd: "07:00",
};

// O JSON do banco pode ser antigo ou parcial: o que não validar volta ao padrão.
export function resolveNotificationSettings(
  stored: unknown,
): NotificationSettings {
  const settings = { ...DEFAULT_NOTIFICATION_SETTINGS };
  if (!stored || typeof stored !== "object") return settings;

  const shape = notificationSettingsSchema.shape;
  for (const [key, value] of Object.entries(stored)) {
    const field = shape[key as keyof typeof shape];
    const parsed = field?.safeParse(value);
    if (parsed?.success) Object.assign(settings, { [key]: parsed.data });
  }

  return settings;
}

export function minutesOf(clockValue: string): number {
  const [hours, minutes] = clockValue.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

// Silêncio que atravessa a meia-noite (22:00 às 07:00) também vale.
export function isQuietTime(
  now: Date,
  timezone: string,
  settings: Pick<NotificationSettings, "quietStart" | "quietEnd">,
): boolean {
  const minute = getZonedParts(now, timezone).minuteOfDay;
  const start = minutesOf(settings.quietStart);
  const end = minutesOf(settings.quietEnd);

  if (start === end) return false;
  return start < end
    ? minute >= start && minute < end
    : minute >= start || minute < end;
}
