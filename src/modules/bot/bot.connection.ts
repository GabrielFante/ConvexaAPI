import { env } from "../../shared/env";
import { AppError } from "../../shared/errors/AppError";
import { getBusinessId } from "../../shared/tenant/tenant-context";

// Conexão do número do robô pela Evolution API (WhatsApp por QR/código).
// shortcut: uma instância por servidor, vinda do env, presa a uma empresa
// (EVOLUTION_BUSINESS_ID). Para as outras contas a conexão nem existe. Com
// várias empresas, guardar a instância em BusinessIntegration.

type Evolution = { url: string; key: string; instance: string };
// Só os campos da Evolution que o painel usa.
type EvoData = {
  name?: string;
  ownerJid?: string;
  pairingCode?: string;
  base64?: string;
  instance?: { instanceName?: string; owner?: string; state?: string };
};

function config(): Evolution | null {
  const {
    EVOLUTION_URL: url,
    EVOLUTION_API_KEY: key,
    EVOLUTION_INSTANCE: instance,
    EVOLUTION_BUSINESS_ID: owner,
  } = env;
  if (!url || !key || !instance || owner !== getBusinessId()) return null;
  return { url: url.replace(/\/$/, ""), key, instance };
}

function required(): Evolution {
  const evo = config();
  if (!evo) {
    throw new AppError(
      "A conexão do WhatsApp não está configurada neste servidor",
      409,
      "BOT_PROVIDER_NOT_CONFIGURED",
    );
  }
  return evo;
}

async function call(
  evo: Evolution,
  method: string,
  path: string,
  body?: unknown,
) {
  let res: Response;
  try {
    res = await fetch(evo.url + path, {
      method,
      headers: { apikey: evo.key, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(
      "O serviço do WhatsApp não respondeu",
      502,
      "BOT_PROVIDER_UNAVAILABLE",
    );
  }
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new AppError(
      "O serviço do WhatsApp recusou o pedido",
      502,
      "BOT_PROVIDER_ERROR",
    );
  }
  return data as EvoData & EvoData[];
}

const instanceName = (i: EvoData) => i.name ?? i.instance?.instanceName;

export const botConnection = {
  async status() {
    const evo = config();
    if (!evo)
      return {
        provider: "none" as const,
        state: "not_configured",
        number: null,
      };
    const list = await call(evo, "GET", "/instance/fetchInstances").catch(
      () => null,
    );
    if (!Array.isArray(list))
      return {
        provider: "evolution" as const,
        state: "unreachable",
        number: null,
      };
    const found = list.find((i) => instanceName(i) === evo.instance);
    if (!found)
      return {
        provider: "evolution" as const,
        state: "not_created",
        number: null,
      };
    const state = await call(
      evo,
      "GET",
      `/instance/connectionState/${evo.instance}`,
    );
    const owner = String(found.ownerJid ?? found.instance?.owner ?? "");
    return {
      provider: "evolution" as const,
      state: String(state.instance?.state ?? "unknown"),
      number: owner ? owner.split("@")[0] : null,
    };
  },

  async restart() {
    const evo = required();
    await call(evo, "POST", `/instance/restart/${evo.instance}`);
    return botConnection.status();
  },

  async logout() {
    const evo = required();
    await call(evo, "DELETE", `/instance/logout/${evo.instance}`);
    return botConnection.status();
  },

  // Igual ao ambiente-teste/conectar-robo.mjs: cria a instância se faltar,
  // aponta o webhook para o n8n e pede um código de pareamento novo
  // (cada pedido invalida o anterior). O número vem do painel; sem ele, só QR.
  async pair(phone?: string) {
    const evo = required();
    const list = await call(evo, "GET", "/instance/fetchInstances");
    const exists =
      Array.isArray(list) && list.some((i) => instanceName(i) === evo.instance);
    if (!exists) {
      await call(evo, "POST", "/instance/create", {
        instanceName: evo.instance,
        integration: "WHATSAPP-BAILEYS",
        qrcode: true,
        ...(phone && { number: phone }),
        groupsIgnore: true,
        readMessages: false,
        syncFullHistory: false,
      });
    }
    if (env.N8N_WHATSAPP_WEBHOOK_URL) {
      await call(evo, "POST", `/webhook/set/${evo.instance}`, {
        webhook: {
          enabled: true,
          url: env.N8N_WHATSAPP_WEBHOOK_URL,
          byEvents: false,
          base64: true, // o áudio chega junto, para o robô transcrever
          events: ["MESSAGES_UPSERT"],
        },
      });
    }
    const conn = await call(
      evo,
      "GET",
      `/instance/connect/${evo.instance}${phone ? `?number=${phone}` : ""}`,
    );
    return {
      pairingCode: conn.pairingCode ?? null,
      qrBase64: conn.base64 ?? null,
    };
  },
};
