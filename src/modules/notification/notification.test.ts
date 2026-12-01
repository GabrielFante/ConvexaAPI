import { describe, expect, it, vi } from "vitest";
import { notificationService } from "./notification.service";
import { audienceOf } from "./notification.service";
import {
  dueNotifications,
  type DueAppointment,
  type DueInput,
} from "./notification.due";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  isQuietTime,
  resolveNotificationSettings,
} from "./notification.settings";
import { notificationRepository } from "./notification.repository";
import { claimSchema } from "./notification.schema";

vi.mock("./notification.repository", () => ({
  notificationRepository: { recordEvent: vi.fn(), pendingEvents: vi.fn() },
}));

const HOUR = 60 * 60 * 1000;
const TZ = "America/Sao_Paulo";
// Terça, 24/11/2026, 10:00 em São Paulo.
const now = new Date("2026-11-24T13:00:00.000Z");
const settings = {
  ...DEFAULT_NOTIFICATION_SETTINGS,
  ownerWhatsapp: "+5514998479163",
};

function appointment(
  id: string,
  startInHours: number,
  extra: Partial<DueAppointment> = {},
): DueAppointment {
  const startAt = new Date(now.getTime() + startInHours * HOUR);
  return {
    id,
    status: "SCHEDULED",
    startAt,
    endAt: new Date(startAt.getTime() + HOUR / 2),
    createdAt: new Date(now.getTime() - 3 * 24 * HOUR),
    priceCents: 4500,
    customer: { name: "Carlos", phone: "+5514999990000" },
    employee: { name: "Diego" },
    service: { name: "Corte" },
    ...extra,
  };
}

const base: DueInput = {
  now,
  timezone: TZ,
  settings,
  upcoming: [],
  completedRecently: [],
  returnCandidates: [],
  today: [],
  tomorrowCount: 0,
  freedSlots: [],
};
const kinds = (input: Partial<DueInput>) =>
  dueNotifications({ ...base, ...input }).map((i) => i.key);

describe("mensagens programadas", () => {
  it("lembra na véspera e 2 horas antes, mas não quem acabou de marcar", () => {
    expect(
      kinds({
        upcoming: [
          appointment("a1", 20),
          appointment("a2", 1.5),
          appointment("a3", 20, { createdAt: new Date(now.getTime() - HOUR) }),
          appointment("a4", 2.5),
        ],
      }),
    ).toEqual([
      `lembrete-vespera:a1-${now.getTime() + 20 * HOUR}`,
      `lembrete-2h:a2-${now.getTime() + 1.5 * HOUR}`,
    ]);
  });

  it("toda chave gerada passa na validação da rota de reserva", () => {
    const itens = dueNotifications({
      ...base,
      upcoming: [appointment("a1", 20), appointment("a2", 1.5)],
      completedRecently: [appointment("a3", -3)],
      returnCandidates: [appointment("a4", -24 * 31)],
    });
    expect(itens.length).toBeGreaterThan(0);
    for (const i of itens) {
      expect(
        claimSchema.safeParse({
          businessId: "11111111-1111-4111-8111-111111111111",
          key: i.key,
        }).success,
        i.key,
      ).toBe(true);
    }
  });

  it("remarcou depois do lembrete: o novo horário ganha lembrete próprio", () => {
    const [antes] = kinds({ upcoming: [appointment("a1", 20)] });
    const [depois] = kinds({ upcoming: [appointment("a1", 22)] });
    expect(depois).not.toBe(antes);
  });

  it("respeita o que o dono desligou", () => {
    const off = {
      ...settings,
      customerReminders: false,
      afterServiceMessage: false,
      returnReminderDays: 0,
      dailySummary: false,
    };
    expect(
      kinds({
        settings: off,
        upcoming: [appointment("a1", 20)],
        completedRecently: [appointment("a2", -2, { status: "COMPLETED" })],
        returnCandidates: [
          appointment("a3", -24 * 30, { status: "COMPLETED" }),
        ],
        today: [appointment("a4", 1)],
      }),
    ).toEqual([]);
  });

  it("resumo de manhã, fechamento à noite, só com o número do dono", () => {
    const today = [
      appointment("a1", 1),
      appointment("a2", -2, { status: "COMPLETED" }),
    ];
    expect(kinds({ today })).toEqual(["resumo-dia:2026-11-24"]);
    const night = new Date("2026-11-24T23:00:00.000Z"); // 20:00 em SP
    const [fechamento] = dueNotifications({
      ...base,
      now: night,
      today,
      tomorrowCount: 3,
    });
    expect(fechamento).toMatchObject({
      key: "fechamento:2026-11-24",
      to: "owner",
      data: { completed: 1, unmarked: 1, revenueCents: 4500, tomorrowCount: 3 },
    });
    expect(
      kinds({ today, settings: { ...settings, ownerWhatsapp: null } }),
    ).toEqual([]);
  });

  it("oferece a vaga que abriu, se ainda não passou", () => {
    const slot = {
      entryId: "w1",
      customer: { name: "Ana", phone: "+5514999991111" },
      service: { id: "s1", name: "Barba" },
      date: "2026-11-24",
    };
    expect(
      kinds({
        freedSlots: [
          { ...slot, freedAt: new Date(now.getTime() + HOUR) },
          { ...slot, entryId: "w2", freedAt: new Date(now.getTime() - HOUR) },
        ],
      }),
    ).toEqual(["vaga-aberta:w1"]);
  });
});

describe("preferências e destino dos avisos", () => {
  it("valor inválido no banco volta ao padrão sem perder o resto", () => {
    const resolved = resolveNotificationSettings({
      quietStart: "25:00",
      notifyNewBooking: false,
      extra: 1,
    });
    expect(resolved.quietStart).toBe("22:00");
    expect(resolved.notifyNewBooking).toBe(false);
    expect(resolved).not.toHaveProperty("extra");
  });

  it("silêncio que passa da meia-noite", () => {
    const quiet = { quietStart: "22:00", quietEnd: "07:00" };
    expect(isQuietTime(new Date("2026-11-25T02:00:00.000Z"), TZ, quiet)).toBe(
      true,
    ); // 23:00
    expect(isQuietTime(new Date("2026-11-25T09:30:00.000Z"), TZ, quiet)).toBe(
      true,
    ); // 06:30
    expect(isQuietTime(now, TZ, quiet)).toBe(false); // 10:00
  });

  it("painel avisa o cliente; cliente avisa o dono se ele quiser", () => {
    expect(
      audienceOf({ type: "RESCHEDULED", actor: "PANEL" }, settings),
    ).toEqual({ customer: true, owner: false });
    expect(audienceOf({ type: "COMPLETED", actor: "PANEL" }, settings)).toEqual(
      { customer: false, owner: false },
    );
    expect(
      audienceOf({ type: "CREATED", actor: "CUSTOMER" }, settings),
    ).toEqual({ customer: false, owner: true });
    expect(
      audienceOf(
        { type: "CREATED", actor: "CUSTOMER" },
        { ...settings, notifyNewBooking: false },
      ).owner,
    ).toBe(false);
    expect(
      audienceOf(
        { type: "CANCELLED", actor: "CUSTOMER" },
        { ...settings, ownerWhatsapp: null },
      ).owner,
    ).toBe(false);
  });

  it("aviso adiado pelo silêncio não trava a fila dos outros", async () => {
    // 23h em São Paulo: horário de silêncio padrão (22h às 7h).
    const noite = new Date("2026-11-25T02:00:00.000Z");
    const evento = (id: string, actor: "PANEL" | "CUSTOMER") => ({
      id,
      type: "CANCELLED",
      actor,
      previousStartAt: null,
      business: {
        id: "b1",
        name: "Barbearia",
        timezone: TZ,
        notificationSettings: { ownerWhatsapp: "+5514998479163" },
        botSettings: null,
      },
      appointment: {
        id: `ag-${id}`,
        startAt: new Date("2026-11-26T15:00:00Z"),
        status: "CANCELLED",
        priceCents: 4500,
        customer: { id: "c", name: "Ana", phone: "+5514999990000" },
        employee: { id: "f", name: "Diego" },
        service: { id: "s", name: "Corte" },
      },
    });
    const adiados = Array.from({ length: 3 }, (_, i) =>
      evento(`dono-${i}`, "CUSTOMER"),
    );
    vi.mocked(notificationRepository.pendingEvents).mockResolvedValueOnce([
      ...adiados,
      evento("cliente", "PANEL"),
    ] as never);
    const saida = await notificationService.pending(2, noite);
    expect(saida.map((e) => e.id)).toEqual(["cliente"]);
  });

  it("falha ao gravar o evento não derruba o agendamento", async () => {
    vi.mocked(notificationRepository.recordEvent).mockRejectedValueOnce(
      new Error("banco fora"),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      notificationService.record("CREATED", "CUSTOMER", "a1"),
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });
});
