// Regras de quais mensagens programadas estão na hora. Função pura: recebe o
// que o repositório buscou e devolve a lista; o n8n reserva cada chave antes
// de enviar (POST /internal/notifications/claim).
import { formatCalendarDay, getZonedParts } from "../../shared/utils/timezone";
import { minutesOf, type NotificationSettings } from "./notification.settings";

const HOUR_MS = 60 * 60 * 1000;

export type DueAppointment = {
  id: string;
  status: string;
  startAt: Date;
  endAt: Date;
  createdAt: Date;
  priceCents: number;
  customer: { name: string; phone: string };
  employee: { name: string };
  service: { name: string };
};

export type FreedSlot = {
  entryId: string;
  customer: { name: string; phone: string };
  service: { id: string; name: string };
  date: string;
  freedAt: Date;
};

export type DueKind =
  | "lembrete-vespera"
  | "lembrete-2h"
  | "pos-atendimento"
  | "retorno"
  | "resumo-dia"
  | "fechamento"
  | "vaga-aberta";

export type DueItem = {
  key: string;
  kind: DueKind;
  to: "customer" | "owner";
  phone: string;
  appointment?: DueAppointment;
  data?: Record<string, unknown>;
};

export type DueInput = {
  now: Date;
  timezone: string;
  settings: NotificationSettings;
  upcoming: DueAppointment[];
  completedRecently: DueAppointment[];
  returnCandidates: DueAppointment[];
  today: DueAppointment[];
  tomorrowCount: number;
  freedSlots: FreedSlot[];
};

export function dueNotifications(input: DueInput): DueItem[] {
  const { now, settings } = input;
  const items: DueItem[] = [];
  const toCustomer = (kind: DueKind, appointment: DueAppointment) =>
    items.push({
      // Lembrete leva o horário na chave: remarcou, o novo horário tem lembrete próprio.
      // Formato aceito pelo claim: tipo:identificador (só letras, números e hífen).
      key: kind.startsWith("lembrete")
        ? `${kind}:${appointment.id}-${appointment.startAt.getTime()}`
        : `${kind}:${appointment.id}`,
      kind,
      to: "customer",
      phone: appointment.customer.phone,
      appointment,
    });

  if (settings.customerReminders) {
    for (const appointment of input.upcoming) {
      const until = appointment.startAt.getTime() - now.getTime();
      const notice =
        appointment.startAt.getTime() - appointment.createdAt.getTime();
      // Quem marcou em cima da hora não recebe lembrete do que acabou de marcar.
      if (
        until > 3 * HOUR_MS &&
        until <= 24 * HOUR_MS &&
        notice > 24 * HOUR_MS
      ) {
        toCustomer("lembrete-vespera", appointment);
      } else if (until > 0 && until <= 2 * HOUR_MS && notice > 3 * HOUR_MS) {
        toCustomer("lembrete-2h", appointment);
      }
    }
  }

  if (settings.afterServiceMessage) {
    for (const appointment of input.completedRecently) {
      toCustomer("pos-atendimento", appointment);
    }
  }

  if (settings.returnReminderDays > 0) {
    for (const appointment of input.returnCandidates) {
      toCustomer("retorno", appointment);
    }
  }

  for (const slot of input.freedSlots) {
    if (slot.freedAt.getTime() <= now.getTime()) continue;
    items.push({
      key: `vaga-aberta:${slot.entryId}`,
      kind: "vaga-aberta",
      to: "customer",
      phone: slot.customer.phone,
      data: { ...slot },
    });
  }

  const owner = settings.ownerWhatsapp;
  if (settings.dailySummary && owner && input.today.length) {
    const parts = getZonedParts(now, input.timezone);
    const day = formatCalendarDay(parts);
    const opening = minutesOf(settings.dailySummaryTime);
    const closing = minutesOf(settings.closingSummaryTime);

    if (parts.minuteOfDay >= opening && parts.minuteOfDay < closing) {
      items.push({
        key: `resumo-dia:${day}`,
        kind: "resumo-dia",
        to: "owner",
        phone: owner,
        data: { date: day, appointments: input.today },
      });
    } else if (parts.minuteOfDay >= closing) {
      const completed = input.today.filter((a) => a.status === "COMPLETED");
      items.push({
        key: `fechamento:${day}`,
        kind: "fechamento",
        to: "owner",
        phone: owner,
        data: {
          date: day,
          completed: completed.length,
          // Horário que já passou e ninguém marcou como atendido.
          unmarked: input.today.filter(
            (a) =>
              a.status !== "COMPLETED" && a.endAt.getTime() <= now.getTime(),
          ).length,
          revenueCents: completed.reduce((sum, a) => sum + a.priceCents, 0),
          tomorrowCount: input.tomorrowCount,
        },
      });
    }
  }

  return items;
}
