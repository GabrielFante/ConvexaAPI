import "dotenv/config";
import { z } from "zod";

const originList = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  );

const SECRET_PLACEHOLDER_WORDS = [
  "troque",
  "changeme",
  "secret",
  "senha",
  "password",
  "teste",
  "exemplo",
  "example",
  "convexa",
];

const MIN_DISTINCT_SECRET_CHARS = 12;

const ENCRYPTION_KEY_PATTERN = /^[A-Za-z0-9+/_-]{43}=?$/;

export const PRISMA_TRANSACTION_TIMEOUT_MS = 5000;

const MAX_SANE_POOL_SIZE = 20;

const SECRET_NAMES = ["JWT_SECRET", "INTERNAL_API_KEY"] as const;

function weakSecretMessage(name: string, value: string): string | undefined {
  const normalized = value.toLowerCase();

  if (SECRET_PLACEHOLDER_WORDS.some((word) => normalized.includes(word))) {
    return `${name} parece um valor de exemplo; gere um segredo aleatório`;
  }

  if (new Set(value).size < MIN_DISTINCT_SECRET_CHARS) {
    return `${name} tem pouca variedade de caracteres; gere um segredo aleatório`;
  }

  return undefined;
}

const MAIL_DRIVERS = ["resend", "console"] as const;

type MailConfig = {
  NODE_ENV: "development" | "production" | "test";
  RESEND_API_KEY?: string;
  MAIL_DRIVER?: (typeof MAIL_DRIVERS)[number];
};

function mailConfigIssue(
  data: MailConfig,
): { path: string[]; message: string } | undefined {
  if (data.NODE_ENV === "production" && data.MAIL_DRIVER === "console") {
    return {
      path: ["MAIL_DRIVER"],
      message: "MAIL_DRIVER=console não é permitido quando NODE_ENV=production",
    };
  }

  if (data.RESEND_API_KEY || data.MAIL_DRIVER === "console") {
    return undefined;
  }

  if (data.MAIL_DRIVER === "resend") {
    return {
      path: ["RESEND_API_KEY"],
      message: "RESEND_API_KEY é obrigatória quando MAIL_DRIVER=resend",
    };
  }

  if (data.NODE_ENV === "test") {
    return undefined;
  }

  if (data.NODE_ENV === "production") {
    return {
      path: ["RESEND_API_KEY"],
      message: "RESEND_API_KEY é obrigatória quando NODE_ENV=production",
    };
  }

  return {
    path: ["RESEND_API_KEY"],
    message:
      "RESEND_API_KEY é obrigatória; para desenvolvimento local defina MAIL_DRIVER=console",
  };
}

export const envSchema = z
  .object({
    DATABASE_URL: z.url("DATABASE_URL deve ser uma URL de conexão válida"),
    DIRECT_URL: z
      .url("DIRECT_URL deve ser uma URL de conexão válida")
      .optional(),
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().min(1).default("0.0.0.0"),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(5),
    DATABASE_POOL_CONNECTION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(2000),
    DATABASE_STATEMENT_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(3000),
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),
    JWT_SECRET: z
      .string()
      .min(32, "JWT_SECRET deve ter no mínimo 32 caracteres"),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    INTERNAL_API_KEY: z
      .string()
      .min(32, "INTERNAL_API_KEY deve ter no mínimo 32 caracteres"),
    CREDENTIALS_ENCRYPTION_KEY: z
      .string()
      .regex(
        ENCRYPTION_KEY_PATTERN,
        "CREDENTIALS_ENCRYPTION_KEY deve ter 32 bytes em base64; gere com randomBytes(32)",
      ),
    CORS_ORIGINS: originList,
    APP_URL: z
      .url("APP_URL deve ser a URL do painel web")
      .default("http://localhost:5173"),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(30),
    RESEND_API_KEY: z.string().trim().min(1).optional(),
    MAIL_DRIVER: z
      .enum(MAIL_DRIVERS, "MAIL_DRIVER deve ser resend ou console")
      .optional(),
    MAIL_FROM: z
      .string()
      .trim()
      .min(1)
      .default("Convexa <onboarding@resend.dev>"),
    DOCS_ENABLED: z.enum(["true", "false"], "Use true ou false").optional(),
    // Padrão fechado: só a equipe (chave interna) cria conta.
    PUBLIC_SIGNUP_ENABLED: z
      .enum(["true", "false"], "Use true ou false")
      .optional(),
    // Webhook do n8n avisado a cada evento de agendamento; sem ele, o n8n busca a cada minuto.
    N8N_EVENTS_WEBHOOK_URL: z
      .url("N8N_EVENTS_WEBHOOK_URL deve ser uma URL")
      .optional(),
    // Conexão do número do robô (Evolution). Sem elas, o painel mostra "não configurado".
    EVOLUTION_URL: z.url("EVOLUTION_URL deve ser uma URL").optional(),
    EVOLUTION_API_KEY: z.string().min(1).optional(),
    EVOLUTION_INSTANCE: z.string().min(1).optional(),
    // Empresa dona do número do robô: só ela vê e controla a conexão.
    EVOLUTION_BUSINESS_ID: z
      .uuid("EVOLUTION_BUSINESS_ID deve ser o id da empresa")
      .optional(),
    BOT_PHONE: z
      .string()
      .regex(/^\d{10,15}$/, "BOT_PHONE só com dígitos, com DDI")
      .optional(),
    N8N_WHATSAPP_WEBHOOK_URL: z
      .url("N8N_WHATSAPP_WEBHOOK_URL deve ser uma URL")
      .optional(),
  })
  .superRefine((data, ctx) => {
    const mailIssue = mailConfigIssue(data);

    if (mailIssue) {
      ctx.addIssue({ code: "custom", ...mailIssue });
    }

    if (data.DATABASE_STATEMENT_TIMEOUT_MS >= PRISMA_TRANSACTION_TIMEOUT_MS) {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_STATEMENT_TIMEOUT_MS"],
        message: `DATABASE_STATEMENT_TIMEOUT_MS deve ser menor que ${PRISMA_TRANSACTION_TIMEOUT_MS}ms, o tempo limite da transação do Prisma. Sendo maior, o Prisma desiste primeiro e o ROLLBACK fica na fila atrás da query em andamento, prendendo a conexão`,
      });
    }

    if (data.DATABASE_POOL_MAX > MAX_SANE_POOL_SIZE) {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_POOL_MAX"],
        message: `DATABASE_POOL_MAX acima de ${MAX_SANE_POOL_SIZE} não aumenta throughput: as transações do agendamento são Serializable, e mais concorrência na mesma agenda vira mais conflito e mais retry`,
      });
    }

    if (
      data.CREDENTIALS_ENCRYPTION_KEY === data.JWT_SECRET ||
      data.CREDENTIALS_ENCRYPTION_KEY === data.INTERNAL_API_KEY
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["CREDENTIALS_ENCRYPTION_KEY"],
        message:
          "CREDENTIALS_ENCRYPTION_KEY não pode repetir o JWT_SECRET nem a INTERNAL_API_KEY",
      });
    }

    if (data.NODE_ENV !== "production") {
      return;
    }

    if (data.DATABASE_POOL_MAX < 2) {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_POOL_MAX"],
        message:
          "DATABASE_POOL_MAX deve ser no mínimo 2 em produção: com 1, o healthcheck disputa a única conexão com as requisições e derruba a instância sob carga",
      });
    }

    if (data.CORS_ORIGINS.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["CORS_ORIGINS"],
        message: "CORS_ORIGINS é obrigatória quando NODE_ENV=production",
      });
    }

    for (const name of SECRET_NAMES) {
      const message = weakSecretMessage(name, data[name]);

      if (message) {
        ctx.addIssue({ code: "custom", path: [name], message });
      }
    }

    if (data.JWT_SECRET === data.INTERNAL_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["INTERNAL_API_KEY"],
        message: "INTERNAL_API_KEY não pode ser igual ao JWT_SECRET",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function docsEnabled(
  config: Pick<Env, "NODE_ENV" | "DOCS_ENABLED">,
): boolean {
  if (config.DOCS_ENABLED) {
    return config.DOCS_ENABLED === "true";
  }

  return config.NODE_ENV !== "production";
}

export class InvalidEnvError extends Error {
  constructor(readonly issues: string[]) {
    super(`Variáveis de ambiente inválidas:\n${issues.join("\n")}`);
    this.name = "InvalidEnvError";
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    throw new InvalidEnvError(
      parsed.error.issues.map(
        (issue) => `  • ${issue.path.join(".")}: ${issue.message}`,
      ),
    );
  }

  return parsed.data;
}

export const env = loadEnv();
