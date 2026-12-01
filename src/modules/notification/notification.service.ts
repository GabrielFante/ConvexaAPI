import type { AppointmentEventType, EventActor } from "@prisma/client";
import { env } from "../../shared/env";
import { logger } from "../../shared/logger/logger";
import { runWithTenant } from "../../shared/tenant/tenant-context";
import {
  addCalendarDays,
  formatCalendarDay,
  getCalendarDay,
  zonedDayToUtc,
} from "../../shared/utils/timezone";
import { wallClock } from "../../shared/utils/wall-clock";
import { resolveBotSettings } from "../bot/bot.settings";
import { schedulingEngine } from "../scheduling/scheduling.engine";
import { dueNotifications } from "./notification.due";
import { notificationRepository } from "./notification.repository";
import {
  isQuietTime,
  resolveNotificationSettings,
  type NotificationSettings,
} from "./notification.settings";

const DAY_MS = 24 * 60 * 60 * 1000;
const PANEL_WINDOW_DAYS = 14;
const PENDING_MAX_AGE_DAYS = 2;
const PENDING_SCAN_LIMIT = 500;
// Mensagens programadas que vão para o dono; as outras vão para o cliente.
const OWNER_KINDS = new Set(["resumo-dia", "fechamento"]);

// Quem precisa saber de cada mudança. O que o dono fez no painel vai para o
// cliente; o que o cliente fez vai para o dono, se ele quiser receber.
export function audienceOf(
  event: { type: AppointmentEventType; actor: EventActor },
  settings: NotificationSettings,
) {
  if (event.actor === "PANEL") {
    return { customer: event.type !== "COMPLETED", owner: false };
  }
  const wants = {
    CREATED: settings.notifyNewBooking,
    CANCELLED: settings.notifyCancellation,
    RESCHEDULED: settings.notifyReschedule,
    CONFIRMED: false,
    COMPLETED: false,
  }[event.type];
  return { customer: false, owner: Boolean(wants && settings.ownerWhatsapp) };
}

// Os agendamentos que as regras de notification.due precisam, lidos pelo
// Scheduling Engine dentro do tenant. shortcut: o retorno lê tudo que veio
// depois do atendimento antigo; com agenda muito cheia, filtrar no banco.
async function appointmentsForDue(
  now: Date,
  timezone: string,
  returnDays: number,
) {
  const ms = now.getTime();
  const today = getCalendarDay(now, timezone);
  const todayStart = zonedDayToUtc(today, 0, timezone);
  const tomorrowStart = zonedDayToUtc(addCalendarDays(today, 1), 0, timezone);
  const afterTomorrow = zonedDayToUtc(addCalendarDays(today, 2), 0, timezone);
  const recentFrom = new Date(Math.min(ms - DAY_MS, todayStart.getTime()));
  const oldFrom = new Date(ms - (returnDays + 2) * DAY_MS);
  const oldTo = new Date(ms - returnDays * DAY_MS);

  const [window, old] = await Promise.all([
    schedulingEngine.listAppointments({ from: recentFrom, to: afterTomorrow }),
    returnDays > 0
      ? schedulingEngine.listAppointments({ from: oldFrom })
      : Promise.resolve([]),
  ]);
  const active = (a: { status: string }) => a.status !== "CANCELLED";
  const between = (d: Date, from: Date, to: Date) => d >= from && d < to;

  const completedOld = old.filter(
    (a) => a.status === "COMPLETED" && between(a.endAt, oldFrom, oldTo),
  );
  const returnCandidates = completedOld.filter(
    (a) =>
      !old.some(
        (l) =>
          l.customerId === a.customerId && active(l) && l.startAt > a.endAt,
      ),
  );

  return {
    todayDate: formatCalendarDay(today),
    upcoming: window.filter(
      (a) =>
        (a.status === "SCHEDULED" || a.status === "CONFIRMED") &&
        a.startAt.getTime() > ms &&
        a.startAt.getTime() <= ms + DAY_MS,
    ),
    completedRecently: window.filter(
      (a) =>
        a.status === "COMPLETED" &&
        between(a.endAt, new Date(ms - DAY_MS), now),
    ),
    returnCandidates: [
      ...new Map(returnCandidates.map((a) => [a.customerId, a])).values(),
    ],
    today: window.filter(
      (a) => active(a) && between(a.startAt, todayStart, tomorrowStart),
    ),
    tomorrowCount: window.filter(
      (a) => active(a) && between(a.startAt, tomorrowStart, afterTomorrow),
    ).length,
  };
}

// Avisa o n8n que tem evento novo; se falhar, ele busca sozinho a cada minuto.
function pingN8n() {
  const url = env.N8N_EVENTS_WEBHOOK_URL;
  if (!url) return;
  fetch(url, { method: "POST", signal: AbortSignal.timeout(2000) }).catch(
    (error: unknown) =>
      logger.warn("n8n não recebeu o aviso de evento", { err: String(error) }),
  );
}

export const notificationService = {
  // Não derruba a operação: o agendamento já foi feito, falta só o aviso.
  async record(
    type: AppointmentEventType,
    actor: EventActor,
    appointmentId: string,
    previousStartAt?: Date,
  ) {
    try {
      await notificationRepository.recordEvent({
        appointmentId,
        type,
        actor,
        previousStartAt,
      });
      pingN8n();
    } catch (error) {
      logger.error("Falha ao registrar evento de agendamento", error, {
        appointmentId,
        type,
        actor,
      });
    }
  },

  async panelFeed(limit: number) {
    const since = new Date(Date.now() - PANEL_WINDOW_DAYS * DAY_MS);
    const [data, unread] = await Promise.all([
      notificationRepository.listForPanel(since, limit),
      notificationRepository.countUnread(since),
    ]);
    return { unread, data };
  },

  async markRead(ids?: string[]) {
    return { updated: await notificationRepository.markRead(ids) };
  },

  async getSettings() {
    return resolveNotificationSettings(
      await notificationRepository.getSettings(),
    );
  },

  async saveSettings(settings: NotificationSettings) {
    await notificationRepository.saveSettings(settings);
    return settings;
  },

  joinWaitlist(customerId: string, input: { serviceId: string; date: string }) {
    return notificationRepository
      .addToWaitlist({
        customerId,
        serviceId: input.serviceId,
        date: new Date(`${input.date}T00:00:00Z`),
      })
      .then((entry) => ({ ...entry, date: input.date }));
  },

  async leaveWaitlist(customerId: string, date: string) {
    try {
      await notificationRepository.removeFromWaitlist(
        customerId,
        new Date(`${date}T00:00:00Z`),
      );
    } catch (error) {
      logger.error("Falha ao tirar cliente da lista de espera", error, {
        customerId,
      });
    }
  },

  // n8n: eventos a avisar, já com destino. Aviso só para o dono espera o
  // fim do horário de silêncio.
  async pending(limit: number, now = new Date()) {
    // Busca além do limite: avisos do dono adiados pelo silêncio ficam na fila e
    // não podem tomar o lugar dos que já podem sair.
    const events = await notificationRepository.pendingEvents(
      new Date(now.getTime() - PENDING_MAX_AGE_DAYS * DAY_MS),
      PENDING_SCAN_LIMIT,
    );

    return events
      .flatMap(({ business, appointment, ...event }) => {
        const settings = resolveNotificationSettings(
          business.notificationSettings,
        );
        const notify = audienceOf(event, settings);
        // Robô desligado: o número pode estar com uma pessoa atendendo; cliente não recebe nada.
        if (!resolveBotSettings(business.botSettings).enabled)
          notify.customer = false;
        if (
          !notify.customer &&
          notify.owner &&
          isQuietTime(now, business.timezone, settings)
        ) {
          return [];
        }
        return [
          {
            ...event,
            notify: {
              ...notify,
              ownerWhatsapp: notify.owner ? settings.ownerWhatsapp : null,
            },
            business: {
              id: business.id,
              name: business.name,
              timezone: business.timezone,
            },
            previous: event.previousStartAt
              ? wallClock(event.previousStartAt, business.timezone)
              : null,
            appointment: {
              ...appointment,
              ...wallClock(appointment.startAt, business.timezone),
            },
          },
        ];
      })
      .slice(0, limit);
  },

  async markDelivered(ids: string[]) {
    return { delivered: await notificationRepository.markDelivered(ids) };
  },

  async claim(businessId: string, key: string) {
    return { claimed: await notificationRepository.claim(businessId, key) };
  },

  // Mensagens programadas na hora, de todas as empresas, sem as já enviadas.
  // shortcut: uma rodada de consultas por empresa; com centenas de empresas,
  // trocar por consultas agrupadas.
  async due(now = new Date()) {
    const businesses = await notificationRepository.businesses();
    const all = [];

    for (const business of businesses) {
      const settings = resolveNotificationSettings(
        business.notificationSettings,
      );
      const { id: businessId, timezone } = business;
      // De madrugada ninguém recebe nada; o que for da manhã sai quando o silêncio acabar.
      if (isQuietTime(now, timezone, settings)) continue;
      const input = await runWithTenant(businessId, () =>
        appointmentsForDue(now, timezone, settings.returnReminderDays),
      );
      const freedSlots = await notificationRepository.freedSlots(
        businessId,
        timezone,
        input.todayDate,
      );

      const items = dueNotifications({
        now,
        timezone,
        settings,
        ...input,
        freedSlots,
      });
      const claimed = await notificationRepository.claimedKeys(
        businessId,
        items.map((i) => i.key),
      );

      const botOn = resolveBotSettings(business.botSettings).enabled;
      for (const item of items) {
        if (claimed.has(item.key)) continue;
        if (!botOn && !OWNER_KINDS.has(item.kind)) continue;
        all.push({
          ...item,
          business: { id: businessId, name: business.name, timezone },
          reviewUrl: settings.reviewUrl,
          appointment: item.appointment && {
            ...item.appointment,
            ...wallClock(item.appointment.startAt, timezone),
          },
        });
      }
    }

    return all;
  },
};
