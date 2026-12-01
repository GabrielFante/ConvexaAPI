import {
  CONVERSATION_TOKEN_TTL_SECONDS,
  signConversationToken,
} from "../../shared/auth/conversation-token";
import { AppError } from "../../shared/errors/AppError";
import {
  getCurrentConversation,
  runWithTenant,
} from "../../shared/tenant/tenant-context";
import { dayOfWeekOf, parseCalendarDay } from "../../shared/utils/timezone";
import { wallClock, weekdayOf } from "../../shared/utils/wall-clock";
import { MAX_PER_PAGE } from "../../shared/validation/pagination";
import { botService } from "../bot/bot.service";
import { businessService } from "../business/business.service";
import { customerService } from "../customer/customer.service";
import { employeeService } from "../employee/employee.service";
import { notificationService } from "../notification/notification.service";
import { schedulingEngine } from "../scheduling/scheduling.engine";
import { serviceService } from "../service/service.service";
import type {
  ConversationAvailabilityQuery,
  ConversationBookInput,
  ConversationRescheduleInput,
  ConversationSessionInput,
  ConversationWaitlistInput,
} from "./conversation.schema";

const ACTIVE_STATUSES = new Set(["SCHEDULED", "CONFIRMED"]);
// O robô responde "abre dia tal?" com os fechamentos dos próximos 60 dias.
const CLOSED_DAYS_AHEAD_MS = 60 * 24 * 60 * 60 * 1000;

const ALL_ACTIVE = { page: 1, perPage: MAX_PER_PAGE, includeInactive: false };

type EngineAppointment = Awaited<
  ReturnType<typeof schedulingEngine.getAppointment>
>;

function toConversationAppointment(
  appointment: EngineAppointment,
  timezone: string,
) {
  return {
    id: appointment.id,
    status: appointment.status,
    startAt: appointment.startAt,
    endAt: appointment.endAt,
    ...wallClock(appointment.startAt, timezone),
    priceCents: appointment.priceCents,
    durationMinutes: appointment.durationMinutes,
    service: { id: appointment.service.id, name: appointment.service.name },
    employee: { id: appointment.employee.id, name: appointment.employee.name },
  };
}

async function loadOwnAppointment(id: string) {
  const { customerId } = getCurrentConversation();
  const appointment = await schedulingEngine.getAppointment(id);

  if (appointment.customerId !== customerId) {
    throw new AppError(
      "Agendamento não encontrado",
      404,
      "APPOINTMENT_NOT_FOUND",
    );
  }

  return appointment;
}

export const conversationService = {
  async createSession({
    phoneNumberId,
    phone,
    name,
  }: ConversationSessionInput) {
    const tenant =
      await businessService.resolveByMetaPhoneNumberId(phoneNumberId);
    const [customer, business, bot] = await runWithTenant(
      tenant.businessId,
      () =>
        Promise.all([
          customerService.resolve({ phone, name }),
          businessService.get(),
          botService.getSettings(),
        ]),
    );
    const now = wallClock(new Date(), tenant.timezone);
    const until = new Date(Date.now() + CLOSED_DAYS_AHEAD_MS)
      .toISOString()
      .slice(0, 10);
    const clock = (min: number) =>
      `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
    // A aparência é do painel; o robô não precisa.
    const { appearance: _appearance, ...botForChat } = bot;

    return {
      token: signConversationToken({
        customerId: customer.id,
        businessId: tenant.businessId,
        timezone: tenant.timezone,
      }),
      tokenType: "Bearer",
      expiresIn: CONVERSATION_TOKEN_TTL_SECONDS,
      business: {
        id: tenant.businessId,
        name: tenant.name,
        timezone: tenant.timezone,
        bot: botForChat,
        hours: business.hours.map((h) => ({
          dayOfWeek: h.dayOfWeek,
          opensAt: clock(h.opensAt),
          closesAt: clock(h.closesAt),
        })),
        closedDays: business.closedDays
          .map((d) => ({
            date: d.date.toISOString().slice(0, 10),
            reason: d.reason,
          }))
          .filter((d) => d.date >= now.date && d.date <= until),
      },
      customer: { id: customer.id, name: customer.name, phone: customer.phone },
      now,
    };
  },

  async listServices() {
    const { data } = await serviceService.list(ALL_ACTIVE);

    return data.map(({ id, name, durationMinutes, priceCents }) => ({
      id,
      name,
      durationMinutes,
      priceCents,
    }));
  },

  async availability(query: ConversationAvailabilityQuery) {
    const { timezone } = getCurrentConversation();
    const [result, employees] = await Promise.all([
      schedulingEngine.getAvailability(query),
      employeeService.list(ALL_ACTIVE),
    ]);
    const names = new Map(employees.data.map(({ id, name }) => [id, name]));

    return {
      date: result.date,
      weekday: weekdayOf(dayOfWeekOf(parseCalendarDay(result.date))),
      serviceId: result.serviceId,
      durationMinutes: result.durationMinutes,
      totalSlots: result.totalSlots,
      slots: result.slots.map((slot) => ({
        employeeId: slot.employeeId,
        employeeName: names.get(slot.employeeId) ?? null,
        startAt: slot.startAt,
        endAt: slot.endAt,
        time: wallClock(slot.startAt, timezone).time,
      })),
    };
  },

  async listAppointments() {
    const { customerId, timezone } = getCurrentConversation();
    const appointments = await schedulingEngine.listAppointments({
      customerId,
      from: new Date(),
    });

    return appointments
      .filter(({ status }) => ACTIVE_STATUSES.has(status))
      .map((appointment) => toConversationAppointment(appointment, timezone));
  },

  async book(input: ConversationBookInput) {
    const { customerId, timezone } = getCurrentConversation();
    const appointment = await schedulingEngine.createAppointment({
      ...input,
      customerId,
    });

    await notificationService.record("CREATED", "CUSTOMER", appointment.id);
    // Conseguiu horário no dia: sai da lista de espera dele.
    await notificationService.leaveWaitlist(
      customerId,
      wallClock(appointment.startAt, timezone).date,
    );

    return toConversationAppointment(appointment, timezone);
  },

  async cancel(id: string) {
    const { timezone } = getCurrentConversation();

    await loadOwnAppointment(id);

    const cancelled = await schedulingEngine.cancelAppointment(id);
    await notificationService.record("CANCELLED", "CUSTOMER", id);

    return toConversationAppointment(cancelled, timezone);
  },

  async confirm(id: string) {
    const { timezone } = getCurrentConversation();

    await loadOwnAppointment(id);

    const confirmed = await schedulingEngine.confirmAppointment(id);
    await notificationService.record("CONFIRMED", "CUSTOMER", id);

    return toConversationAppointment(confirmed, timezone);
  },

  async reschedule(id: string, input: ConversationRescheduleInput) {
    const { timezone } = getCurrentConversation();

    const before = await loadOwnAppointment(id);

    const rescheduled = await schedulingEngine.rescheduleAppointment(id, input);
    await notificationService.record(
      "RESCHEDULED",
      "CUSTOMER",
      id,
      before.startAt,
    );

    return toConversationAppointment(rescheduled, timezone);
  },

  async joinWaitlist(input: ConversationWaitlistInput) {
    const { customerId } = getCurrentConversation();

    // Serviço precisa existir e estar ativo nesta empresa.
    await serviceService.get(input.serviceId);

    return notificationService.joinWaitlist(customerId, input);
  },
};
