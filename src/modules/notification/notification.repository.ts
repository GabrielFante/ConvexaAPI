import type { AppointmentEventType, EventActor, Prisma } from "@prisma/client";
import { prisma } from "../../shared/database/prisma";
import { getBusinessId } from "../../shared/tenant/tenant-context";
import { formatCalendarDay, getCalendarDay } from "../../shared/utils/timezone";
import type { FreedSlot } from "./notification.due";

const appointmentSummary = {
  id: true,
  customerId: true,
  status: true,
  startAt: true,
  endAt: true,
  createdAt: true,
  priceCents: true,
  customer: { select: { id: true, name: true, phone: true } },
  employee: { select: { id: true, name: true } },
  service: { select: { id: true, name: true } },
} as const;

const eventFields = {
  id: true,
  type: true,
  actor: true,
  previousStartAt: true,
  createdAt: true,
  readAt: true,
  appointment: { select: appointmentSummary },
} as const;

const businessForNotifications = {
  id: true,
  name: true,
  timezone: true,
  notificationSettings: true,
  botSettings: true,
} as const;

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);

export const notificationRepository = {
  recordEvent(data: {
    appointmentId: string;
    type: AppointmentEventType;
    actor: EventActor;
    previousStartAt?: Date;
  }) {
    return prisma.appointmentEvent.create({
      data: { ...data, businessId: getBusinessId() },
      select: { id: true },
    });
  },

  // Painel: só o que veio do cliente; o que o dono fez ele já sabe.
  listForPanel(since: Date, take: number) {
    return prisma.appointmentEvent.findMany({
      where: {
        businessId: getBusinessId(),
        actor: "CUSTOMER",
        createdAt: { gte: since },
      },
      select: eventFields,
      orderBy: { createdAt: "desc" },
      take,
    });
  },

  countUnread(since: Date) {
    return prisma.appointmentEvent.count({
      where: {
        businessId: getBusinessId(),
        actor: "CUSTOMER",
        readAt: null,
        createdAt: { gte: since },
      },
    });
  },

  async markRead(ids?: string[]) {
    const { count } = await prisma.appointmentEvent.updateMany({
      where: {
        businessId: getBusinessId(),
        readAt: null,
        ...(ids ? { id: { in: ids } } : {}),
      },
      data: { readAt: new Date() },
    });
    return count;
  },

  async getSettings() {
    const business = await prisma.business.findFirst({
      where: { id: getBusinessId() },
      select: { notificationSettings: true },
    });
    return business?.notificationSettings;
  },

  async saveSettings(settings: Prisma.InputJsonObject) {
    await prisma.business.update({
      where: { id: getBusinessId() },
      data: { notificationSettings: settings },
      select: { id: true },
    });
  },

  // n8n (todas as empresas): eventos ainda não avisados, sem os muito antigos.
  pendingEvents(since: Date, take: number) {
    return prisma.appointmentEvent.findMany({
      where: { deliveredAt: null, createdAt: { gte: since } },
      select: {
        ...eventFields,
        business: { select: businessForNotifications },
      },
      orderBy: { createdAt: "asc" },
      take,
    });
  },

  // Marcar é a reserva do envio: só quem mudou de null para agora é enviado.
  async markDelivered(ids: string[]) {
    const marked = await prisma.appointmentEvent.updateManyAndReturn({
      where: { id: { in: ids }, deliveredAt: null },
      data: { deliveredAt: new Date() },
      select: { id: true },
    });
    return marked.map(({ id }) => id);
  },

  async claim(businessId: string, key: string) {
    const { count } = await prisma.notificationClaim.createMany({
      data: [{ businessId, key }],
      skipDuplicates: true,
    });
    return count === 1;
  },

  async claimedKeys(businessId: string, keys: string[]) {
    if (!keys.length) return new Set<string>();
    const rows = await prisma.notificationClaim.findMany({
      where: { businessId, key: { in: keys } },
      select: { key: true },
    });
    return new Set(rows.map(({ key }) => key));
  },

  addToWaitlist(data: { customerId: string; serviceId: string; date: Date }) {
    const businessId = getBusinessId();
    return prisma.waitlistEntry.upsert({
      where: {
        businessId_customerId_date: {
          businessId,
          customerId: data.customerId,
          date: data.date,
        },
      },
      create: { ...data, businessId },
      update: { serviceId: data.serviceId },
      select: { id: true, serviceId: true, date: true },
    });
  },

  removeFromWaitlist(customerId: string, date: Date) {
    return prisma.waitlistEntry.deleteMany({
      where: { businessId: getBusinessId(), customerId, date },
    });
  },

  businesses() {
    return prisma.business.findMany({ select: businessForNotifications });
  },

  // Vaga que abriu (cancelamento ou remarcação saindo do dia) depois que o
  // cliente entrou na lista de espera daquele dia.
  async freedSlots(
    businessId: string,
    timezone: string,
    today: string,
  ): Promise<FreedSlot[]> {
    const entries = await prisma.waitlistEntry.findMany({
      where: { businessId, date: { gte: new Date(`${today}T00:00:00Z`) } },
      select: {
        id: true,
        customerId: true,
        date: true,
        createdAt: true,
        customer: { select: { name: true, phone: true } },
        service: { select: { id: true, name: true } },
      },
    });
    if (!entries.length) return [];

    const oldest = new Date(
      Math.min(...entries.map((e) => e.createdAt.getTime())),
    );
    const events = await prisma.appointmentEvent.findMany({
      where: {
        businessId,
        type: { in: ["CANCELLED", "RESCHEDULED"] },
        createdAt: { gt: oldest },
      },
      select: {
        type: true,
        createdAt: true,
        previousStartAt: true,
        appointment: { select: { startAt: true, customerId: true } },
      },
      orderBy: { createdAt: "asc" },
    });

    return entries.flatMap((entry) => {
      const date = dateOnly(entry.date);
      for (const event of events) {
        const freedAt =
          event.type === "CANCELLED"
            ? event.appointment.startAt
            : event.previousStartAt;
        if (
          freedAt &&
          freedAt > new Date() &&
          event.createdAt > entry.createdAt &&
          event.appointment.customerId !== entry.customerId &&
          formatCalendarDay(getCalendarDay(freedAt, timezone)) === date
        ) {
          return [
            {
              entryId: entry.id,
              customer: entry.customer,
              service: entry.service,
              date,
              freedAt,
            },
          ];
        }
      }
      return [];
    });
  },
};
