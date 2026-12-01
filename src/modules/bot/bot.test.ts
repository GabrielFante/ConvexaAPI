import { afterEach, describe, expect, it, vi } from "vitest";
import { botConnection } from "./bot.connection";
import {
  DEFAULT_BOT_SETTINGS,
  botSettingsSchema,
  pairSchema,
  resolveBotSettings,
} from "./bot.settings";
import { notificationService } from "../notification/notification.service";
import { notificationRepository } from "../notification/notification.repository";
import { runWithTenant } from "../../shared/tenant/tenant-context";

const EMPRESA = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";

const fakeEnv = vi.hoisted(() => ({}) as Record<string, string | undefined>);
vi.mock("../../shared/env", async (original) => ({
  ...(await original<object>()),
  env: fakeEnv,
}));
vi.mock("../notification/notification.repository", () => ({
  notificationRepository: { pendingEvents: vi.fn() },
}));

afterEach(() => {
  for (const k of Object.keys(fakeEnv)) delete fakeEnv[k];
  vi.unstubAllGlobals();
});

describe("configuração do robô", () => {
  it("sem nada salvo, vale o padrão (robô ligado, assistente Lia)", () => {
    expect(resolveBotSettings(null)).toEqual(DEFAULT_BOT_SETTINGS);
  });

  it("campo inválido volta ao padrão e o resto é mantido", () => {
    const s = resolveBotSettings({
      enabled: false,
      assistantName: "",
      segment: "pet",
      promotions: "x",
    });
    expect(s.enabled).toBe(false);
    expect(s.segment).toBe("pet");
    expect(s.assistantName).toBe("Lia");
    expect(s.promotions).toEqual([]);
  });

  it("o PUT exige o objeto inteiro e recusa campo desconhecido", () => {
    expect(botSettingsSchema.safeParse(DEFAULT_BOT_SETTINGS).success).toBe(
      true,
    );
    expect(
      botSettingsSchema.safeParse({ ...DEFAULT_BOT_SETTINGS, token: "x" })
        .success,
    ).toBe(false);
    const promo = {
      title: "Terça do combo",
      description: null,
      discountPercent: 95,
      weekdays: [2],
      serviceIds: [],
      active: true,
    };
    expect(
      botSettingsSchema.safeParse({
        ...DEFAULT_BOT_SETTINGS,
        promotions: [promo],
      }).success,
    ).toBe(false);
  });
});

describe("conexão do WhatsApp", () => {
  it("sem Evolution configurada, mostra 'não configurado' e recusa as ações", async () => {
    await runWithTenant(EMPRESA, async () => {
      await expect(botConnection.status()).resolves.toMatchObject({
        provider: "none",
        state: "not_configured",
      });
      await expect(botConnection.pair()).rejects.toMatchObject({
        code: "BOT_PROVIDER_NOT_CONFIGURED",
      });
    });
  });

  it("outra empresa não vê nem mexe na conexão do número", async () => {
    Object.assign(fakeEnv, {
      EVOLUTION_URL: "http://evo.test",
      EVOLUTION_API_KEY: "k",
      EVOLUTION_INSTANCE: "robo",
      EVOLUTION_BUSINESS_ID: EMPRESA,
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await runWithTenant(OUTRA, async () => {
      await expect(botConnection.status()).resolves.toMatchObject({
        provider: "none",
      });
      await expect(botConnection.logout()).rejects.toMatchObject({
        code: "BOT_PROVIDER_NOT_CONFIGURED",
      });
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("parear cria a instância, aponta o webhook e devolve o código", async () => {
    Object.assign(fakeEnv, {
      EVOLUTION_URL: "http://evo.test",
      EVOLUTION_API_KEY: "k",
      EVOLUTION_INSTANCE: "robo",
      N8N_WHATSAPP_WEBHOOK_URL: "http://n8n.test/webhook/convexa-whatsapp",
      EVOLUTION_BUSINESS_ID: EMPRESA,
    });
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push(`${init.method} ${url.replace("http://evo.test", "")}`);
        const body = url.includes("fetchInstances")
          ? []
          : url.includes("/connect/")
            ? { pairingCode: "ABCD1234" }
            : {};
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    await expect(
      runWithTenant(EMPRESA, () => botConnection.pair("5514999990000")),
    ).resolves.toEqual({ pairingCode: "ABCD1234", qrBase64: null });
    expect(calls).toEqual([
      "GET /instance/fetchInstances",
      "POST /instance/create",
      "POST /webhook/set/robo",
      "GET /instance/connect/robo?number=5514999990000",
    ]);
  });

  it("o pedido de pareamento aceita só número completo do painel", () => {
    expect(pairSchema.parse({ phone: "+55 (14) 99999-0000" })).toEqual({
      phone: "5514999990000",
    });
    expect(pairSchema.parse(undefined)).toBeUndefined();
    expect(() => pairSchema.parse({ phone: "9999-0000" })).toThrow();
  });
});

describe("robô desligado", () => {
  const event = (botSettings: unknown) => ({
    id: "e1",
    type: "CANCELLED",
    actor: "PANEL",
    previousStartAt: null,
    business: {
      id: "b1",
      name: "Barbearia",
      timezone: "America/Sao_Paulo",
      notificationSettings: null,
      botSettings,
    },
    appointment: {
      id: "a1",
      startAt: new Date("2026-11-27T15:00:00Z"),
      status: "CANCELLED",
      priceCents: 4500,
      customer: { id: "c1", name: "Ana", phone: "+5514999990000" },
      employee: { id: "f1", name: "Diego" },
      service: { id: "s1", name: "Corte" },
    },
  });

  it("o cliente não recebe aviso do painel enquanto o robô está desligado", async () => {
    vi.mocked(notificationRepository.pendingEvents).mockResolvedValue([
      event({ enabled: false }),
    ] as never);
    const [ligado] = await notificationService.pending(10);
    expect(ligado?.notify.customer).toBe(false);

    vi.mocked(notificationRepository.pendingEvents).mockResolvedValue([
      event(null),
    ] as never);
    const [padrao] = await notificationService.pending(10);
    expect(padrao?.notify.customer).toBe(true);
  });
});
