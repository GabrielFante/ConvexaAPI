import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const mocks = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock("./auth.service", async (original) => ({
  authService: {
    ...(await original<{ authService: object }>()).authService,
    register: mocks.register,
  },
}));

import { app } from "../../app";
import { env } from "../../shared/env";

const body = {
  business: { name: "Barbearia Nova", slug: "barbearia-nova" },
  owner: { name: "Dono", email: "dono@nova.com", password: "senha-forte-1" },
};

beforeEach(() => {
  mocks.register
    .mockReset()
    .mockResolvedValue({ accessToken: "a", refreshToken: "r" });
  delete (env as { PUBLIC_SIGNUP_ENABLED?: string }).PUBLIC_SIGNUP_ENABLED;
});

describe("POST /api/auth/register", () => {
  it("sem a chave interna, ninguém cria conta", async () => {
    const res = await request(app).post("/api/auth/register").send(body);
    expect(res.status).toBe(401);
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("a equipe cria a conta com a chave interna", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .set("x-internal-key", env.INTERNAL_API_KEY)
      .send(body);
    expect(res.status).toBe(201);
    expect(mocks.register).toHaveBeenCalledOnce();
  });

  it("com PUBLIC_SIGNUP_ENABLED=true o cadastro volta a ser aberto", async () => {
    (env as { PUBLIC_SIGNUP_ENABLED?: string }).PUBLIC_SIGNUP_ENABLED = "true";
    const res = await request(app).post("/api/auth/register").send(body);
    expect(res.status).toBe(201);
  });
});
