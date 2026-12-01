import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const mocks = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock("./conversation.memory.repository", () => ({
  conversationMemoryRepository: mocks,
}));

import { app } from "../../app";
import { env } from "../../shared/env";

const empresa = "11111111-1111-4111-8111-111111111111";
const chave = () => ({ "x-internal-key": env.INTERNAL_API_KEY });

beforeEach(() => {
  mocks.get.mockReset().mockResolvedValue({ aguardando: "data" });
  mocks.save.mockReset().mockResolvedValue(undefined);
});

describe("memória da conversa (rota interna do robô)", () => {
  it("sem a chave interna, ninguém lê nem grava", async () => {
    expect(
      (
        await request(app).get(
          `/internal/conversation-memory?businessId=${empresa}&phone=%2B5514999990000`,
        )
      ).status,
    ).toBe(401);
    expect(
      (await request(app).put("/internal/conversation-memory").send({})).status,
    ).toBe(401);
  });

  it("lê a memória do telefone daquela empresa", async () => {
    const res = await request(app)
      .get(
        `/internal/conversation-memory?businessId=${empresa}&phone=%2B5514999990000`,
      )
      .set(chave());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { aguardando: "data" } });
    expect(mocks.get).toHaveBeenCalledWith(empresa, "+5514999990000");
  });

  it("grava a memória e recusa telefone fora do padrão ou conteúdo grande demais", async () => {
    const ok = await request(app)
      .put("/internal/conversation-memory")
      .set(chave())
      .send({
        businessId: empresa,
        phone: "+5514999990000",
        data: { aguardando: "escolha" },
      });
    expect(ok.status).toBe(204);
    expect(mocks.save).toHaveBeenCalledWith(empresa, "+5514999990000", {
      aguardando: "escolha",
    });

    const telefone = await request(app)
      .put("/internal/conversation-memory")
      .set(chave())
      .send({ businessId: empresa, phone: "14 99999", data: {} });
    expect(telefone.status).toBe(400);
    const grande = await request(app)
      .put("/internal/conversation-memory")
      .set(chave())
      .send({
        businessId: empresa,
        phone: "+5514999990000",
        data: { x: "a".repeat(21_000) },
      });
    expect(grande.status).toBe(400);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });
});
