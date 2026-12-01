import { z } from "zod";

const id = z.uuid();
const instant = z.iso.datetime();

export const apiErrorSchema = z.object({
  status: z.literal("error"),
  code: z.string().optional(),
  message: z.string(),
  issues: z
    .array(z.object({ field: z.string(), message: z.string() }))
    .optional(),
  requestId: z
    .string()
    .optional()
    .describe("Só no erro 500: o mesmo valor do header X-Request-Id"),
});

export const pageMetaSchema = z.object({
  page: z.int(),
  perPage: z.int(),
  total: z.int(),
  totalPages: z.int(),
});

export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({ data: z.array(item), meta: pageMetaSchema });
}

export const businessHoursSchema = z.object({
  id,
  dayOfWeek: z.int().min(0).max(6),
  opensAt: z.int().min(0).max(1440),
  closesAt: z.int().min(0).max(1440),
});

export const closedDaySchema = z.object({
  id,
  date: instant,
  reason: z.string().nullable(),
});

export const vacationSchema = z.object({
  id,
  employeeId: id.nullable(),
  startDate: instant,
  endDate: instant,
  reason: z.string().nullable(),
});

export const businessSchema = z.object({
  id,
  name: z.string(),
  slug: z.string(),
  timezone: z.string(),
  phone: z.string().nullable(),
  metaPhoneNumberId: z.string().nullable(),
  metaWabaId: z.string().nullable(),
  slotIntervalMinutes: z.int(),
  bufferMinutes: z.int(),
  createdAt: instant,
  updatedAt: instant,
  hours: z.array(businessHoursSchema),
  closedDays: z.array(closedDaySchema),
  vacations: z.array(vacationSchema),
});

export const tenantByPhoneNumberIdSchema = z.object({
  businessId: id,
  name: z.string(),
  timezone: z.string(),
});

export const integrationCredentialsSchema = z.object({
  businessId: id,
  metaAccessToken: z.string(),
  metaAppSecret: z.string().nullable(),
});

export const serviceSchema = z.object({
  id,
  name: z.string(),
  durationMinutes: z.int(),
  priceCents: z.int(),
  active: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
});

export const employeeHoursSchema = z.object({
  id,
  dayOfWeek: z.int().min(0).max(6),
  startsAt: z.int().min(0).max(1440),
  endsAt: z.int().min(0).max(1440),
});

export const employeeSchema = z.object({
  id,
  name: z.string(),
  active: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
  services: z.array(z.object({ serviceId: id })),
  hours: z.array(employeeHoursSchema),
});

export const customerSchema = z.object({
  id,
  name: z.string(),
  phone: z.string(),
  notes: z.string().nullable(),
  createdAt: instant,
  updatedAt: instant,
});

export const timeBlockSchema = z.object({
  id,
  employeeId: id.nullable(),
  startAt: instant,
  endAt: instant,
  reason: z.string().nullable(),
});

export const appointmentStatusSchema = z.enum([
  "SCHEDULED",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
]);

export const appointmentSchema = z.object({
  id,
  customerId: id,
  employeeId: id,
  serviceId: id,
  startAt: instant,
  endAt: instant,
  status: appointmentStatusSchema,
  priceCents: z.int(),
  durationMinutes: z.int(),
  notes: z.string().nullable(),
  createdAt: instant,
  updatedAt: instant,
  customer: z.object({ id, name: z.string(), phone: z.string() }),
  employee: z.object({ id, name: z.string() }),
  service: z.object({ id, name: z.string(), durationMinutes: z.int() }),
});

export const availabilitySlotSchema = z.object({
  employeeId: id,
  startAt: instant,
  endAt: instant,
});

export const availabilitySchema = z.object({
  date: z.string(),
  serviceId: id,
  durationMinutes: z.int(),
  totalSlots: z.int(),
  slots: z.array(availabilitySlotSchema),
});

export const sessionUserSchema = z.object({
  id,
  name: z.string(),
  email: z.email(),
  role: z.enum(["OWNER", "STAFF"]),
});

export const sessionBusinessSchema = z.object({
  id,
  name: z.string(),
  slug: z.string(),
  timezone: z.string(),
});

export const sessionSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.int(),
  user: sessionUserSchema,
  business: sessionBusinessSchema,
});

export const profileSchema = z.object({
  id,
  name: z.string(),
  email: z.email(),
  role: z.enum(["OWNER", "STAFF"]),
  active: z.boolean(),
  business: sessionBusinessSchema,
});

export const healthSchema = z.object({
  status: z.literal("ok"),
  uptime: z.number(),
  timestamp: instant,
});

export const readinessSchema = z.object({
  status: z.enum(["ok", "unavailable"]),
  code: z.enum(["SHUTTING_DOWN", "DATABASE_UNAVAILABLE"]).optional(),
});

const wallClockFields = {
  date: z.string().describe("Dia no fuso do negócio, YYYY-MM-DD"),
  weekday: z.string().describe("Dia da semana por extenso, em português"),
  time: z.string().describe("Hora de parede no fuso do negócio, HH:MM"),
};

export const conversationSessionSchema = z.object({
  token: z.string(),
  tokenType: z.literal("Bearer"),
  expiresIn: z.int(),
  business: z.object({
    id,
    name: z.string(),
    timezone: z.string(),
    bot: z
      .record(z.string(), z.unknown())
      .describe("Configuração do robô (bot-settings sem a aparência)"),
    hours: z.array(
      z.object({
        dayOfWeek: z.int(),
        opensAt: z.string(),
        closesAt: z.string(),
      }),
    ),
    closedDays: z
      .array(z.object({ date: z.string(), reason: z.string().nullable() }))
      .describe("Próximos 60 dias"),
  }),
  customer: z.object({ id, name: z.string(), phone: z.string() }),
  now: z.object(wallClockFields),
});

export const conversationServiceSchema = z.object({
  id,
  name: z.string(),
  durationMinutes: z.int(),
  priceCents: z.int(),
});

export const conversationAvailabilitySchema = z.object({
  date: z.string(),
  weekday: z.string(),
  serviceId: id,
  durationMinutes: z.int(),
  totalSlots: z.int(),
  slots: z.array(
    z.object({
      employeeId: id,
      employeeName: z.string().nullable(),
      startAt: instant,
      endAt: instant,
      time: wallClockFields.time,
    }),
  ),
});

export const conversationAppointmentSchema = z.object({
  id,
  status: appointmentStatusSchema,
  startAt: instant,
  endAt: instant,
  ...wallClockFields,
  priceCents: z.int(),
  durationMinutes: z.int(),
  service: z.object({ id, name: z.string() }),
  employee: z.object({ id, name: z.string() }),
});

export const messageUsageSchema = z.object({
  month: z.string(),
  sent: z.int(),
  limit: z.int().nullable(),
  remaining: z.int().nullable(),
});
