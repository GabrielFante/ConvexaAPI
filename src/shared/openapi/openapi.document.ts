import { z } from "zod";
import {
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
} from "../../modules/auth/auth.schema";
import {
  createClosedDaySchema,
  createVacationSchema,
  setBusinessHoursSchema,
  updateBusinessSchema,
} from "../../modules/business/business.schema";
import {
  createServiceSchema,
  listServiceQuerySchema,
  updateServiceSchema,
} from "../../modules/service/service.schema";
import {
  createEmployeeSchema,
  listEmployeeQuerySchema,
  setEmployeeHoursSchema,
  setEmployeeServicesSchema,
  updateEmployeeSchema,
} from "../../modules/employee/employee.schema";
import {
  createCustomerSchema,
  resolveCustomerSchema,
  updateCustomerSchema,
} from "../../modules/customer/customer.schema";
import {
  createTimeBlockSchema,
  listTimeBlocksSchema,
  updateTimeBlockSchema,
} from "../../modules/timeblock/timeblock.schema";
import {
  createAppointmentSchema,
  listAppointmentsSchema,
  rescheduleAppointmentSchema,
} from "../../modules/appointment/appointment.schema";
import { availabilityQuerySchema } from "../../modules/scheduling/scheduling.schema";
import {
  conversationAvailabilitySchema as conversationAvailabilityQuerySchema,
  conversationBookSchema,
  conversationRescheduleSchema,
  conversationSessionSchema as conversationSessionInputSchema,
  conversationWaitlistSchema,
} from "../../modules/conversation/conversation.schema";
import {
  claimSchema,
  markDeliveredSchema,
  markReadSchema,
  panelFeedQuerySchema,
  pendingEventsQuerySchema,
} from "../../modules/notification/notification.schema";
import { notificationSettingsSchema } from "../../modules/notification/notification.settings";
import { botSettingsSchema } from "../../modules/bot/bot.settings";
import {
  consumeQuotaSchema,
  usageQuerySchema,
} from "../../modules/quota/quota.schema";
import { paginationQuerySchema } from "../validation/pagination";
import {
  conversationAppointmentSchema,
  conversationAvailabilitySchema,
  conversationServiceSchema,
  conversationSessionSchema,
  apiErrorSchema,
  appointmentSchema,
  availabilitySchema,
  businessHoursSchema,
  businessSchema,
  closedDaySchema,
  customerSchema,
  employeeSchema,
  healthSchema,
  integrationCredentialsSchema,
  messageUsageSchema,
  pageMetaSchema,
  profileSchema,
  readinessSchema,
  serviceSchema,
  sessionSchema,
  tenantByPhoneNumberIdSchema,
  timeBlockSchema,
  vacationSchema,
} from "./openapi.schemas";

type JsonSchema = Record<string, unknown>;
type Operation = Record<string, unknown>;

function convert(schema: z.ZodType, io: "input" | "output"): JsonSchema {
  const { $schema, ...rest } = z.toJSONSchema(schema, {
    io,
    target: "openapi-3.0",
    unrepresentable: "any",
  }) as JsonSchema;

  void $schema;

  return rest;
}

const input = (schema: z.ZodType) => convert(schema, "input");
const output = (schema: z.ZodType) => convert(schema, "output");

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const json = (schema: JsonSchema | { $ref: string }) => ({
  content: { "application/json": { schema } },
});

const body = (schema: z.ZodType) => ({
  required: true,
  ...json(input(schema)),
});

const arrayOf = (name: string) => ({ type: "array", items: ref(name) });

function pageOfRef(name: string): JsonSchema {
  return {
    type: "object",
    required: ["data", "meta"],
    properties: { data: arrayOf(name), meta: ref("PageMeta") },
  };
}

function queryParams(schema: z.ZodType): Operation[] {
  const converted = input(schema);
  const properties = (converted.properties ?? {}) as Record<string, JsonSchema>;
  const required = (converted.required ?? []) as string[];

  return Object.entries(properties).map(([name, propertySchema]) => ({
    in: "query",
    name,
    required: required.includes(name),
    schema: propertySchema,
  }));
}

const idPath = {
  in: "path",
  name: "id",
  required: true,
  schema: { type: "string", format: "uuid" },
};

const phoneNumberIdPath = {
  in: "path",
  name: "phoneNumberId",
  required: true,
  description: "O phone_number_id da Meta Cloud API que recebeu a mensagem",
  schema: { type: "string" },
};

const error = (description: string) => ({
  description,
  ...json(ref("ApiError")),
});

const VALIDATION = error(
  "Dados de entrada inválidos. O corpo traz issues[] com field e message",
);
const UNAUTHORIZED = error("Token de acesso ausente, inválido ou expirado");
const FORBIDDEN = error("Apenas o papel OWNER pode executar esta ação");
const NOT_FOUND = error("Registro não encontrado neste tenant");
const CONFLICT = error("Conflito de agenda ou violação de restrição");
const RATE_LIMITED = error("Limite de requisições excedido");
const UNAVAILABLE = error("O banco de dados demorou para responder");

const authErrors = {
  "400": VALIDATION,
  "401": UNAUTHORIZED,
  "429": RATE_LIMITED,
  "503": UNAVAILABLE,
};

const protectedErrors = {
  "400": VALIDATION,
  "401": UNAUTHORIZED,
  "429": RATE_LIMITED,
  "503": UNAVAILABLE,
};

const withNotFound = { ...protectedErrors, "404": NOT_FOUND };

const NO_CONTENT = { description: "Removido com sucesso" };

const ok = (description: string, schema: JsonSchema | { $ref: string }) => ({
  description,
  ...json(schema),
});

const created = (description: string, schema: { $ref: string }) => ({
  description,
  ...json(schema),
});

const DESCRIPTION = `
API multi-tenant de agendamento da Convexa. Toda regra de agenda vive aqui: o painel e o n8n apenas consomem estes endpoints.

## Autenticação

Só dois consumidores falam com esta API: o painel e o n8n. A IA vive dentro do n8n e nunca chama a API.

- **\`/api/auth/*\` públicas** — \`register\`, \`login\`, \`refresh\`, \`forgot-password\` e \`reset-password\` não exigem token.
- **\`/api/*\`** — o painel. Exigem \`Authorization: Bearer <accessToken>\`. O \`businessId\` sai do próprio token; **não** existe header de tenant.
- **\`/internal/*\`** — o n8n. Toda rota exige o header \`x-internal-key\`.
- **\`/internal/conversation/*\`** — rotas de agenda do n8n. Exigem a \`x-internal-key\` **e** \`Authorization: Bearer <token>\` com o token de \`POST /internal/conversation/session\`, que o n8n pede a cada mensagem recebida. A chave prova que quem chama é o n8n; o token amarra **o tenant e o cliente da conversa**, então nenhuma chamada informa \`businessId\` nem \`customerId\` e não dá para agir em nome de outra barbearia ou de outro cliente. Um token sem a chave não abre nada. O token do painel não vale aqui, e este não vale em \`/api\`.

O \`accessToken\` expira (veja \`expiresIn\`, em segundos). Renove com \`POST /api/auth/refresh\` usando o \`refreshToken\`, que é rotacionado a cada uso: o token antigo deixa de valer na hora.

## Tempo e fuso

Todo instante trafega em **ISO-8601 com fuso** (\`2026-09-22T13:00:00.000Z\` ou \`-03:00\`). Os campos \`date\`, \`startDate\` e \`endDate\` são dias de calendário e usam \`YYYY-MM-DD\` na entrada.

O cliente **nunca** converte fuso para decidir agenda: mande o instante e deixe a API resolver contra o timezone do negócio.

## Erros

Toda falha responde com o mesmo formato:

\`\`\`json
{ "status": "error", "code": "VALIDATION_ERROR", "message": "Dados de entrada inválidos", "issues": [{ "field": "phone", "message": "..." }] }
\`\`\`

\`issues[]\` só aparece em erro de validação. O \`409 SLOT_CONFLICT\` significa que o horário foi ocupado entre a consulta e a gravação — reconsulte a disponibilidade e ofereça outro horário.

## Rastreamento

Mande \`X-Request-Id\` (até 128 caracteres: letras, números, \`.\`, \`_\`, \`:\` e \`-\`) e a API devolve o mesmo valor no header da resposta e grava em todo log da requisição. Sem o header, ou com valor fora do formato, a API gera um UUID. O erro 500 traz o id também no corpo, em \`requestId\`. No n8n, use o id da execução para cruzar os dois lados.

## Fluxo do n8n

A API não recebe nem envia mensagens e não fala com a IA. O n8n orquestra: a IA, dentro do n8n, só interpreta a mensagem e diz qual ação o cliente quer; quem faz a requisição HTTP é sempre o n8n. A \`x-internal-key\` e o token da conversa nunca entram no prompt nem são enviados ao provedor de IA.

Em produção esta interface fica desligada; o n8n lê a spec em \`GET /internal/docs/openapi.json\` com a \`x-internal-key\`.

Para cada mensagem do WhatsApp, o n8n:

1. Valida o webhook da Meta (assinatura, duplicata, \`statuses[]\`) — tudo no n8n.
2. \`POST /internal/conversation/session\` com \`phoneNumberId\`, telefone e nome de quem escreveu. Guarda o \`token\` (5 minutos) e repassa \`now\` à IA para ela entender "hoje" e "amanhã".
3. Chama as rotas de agenda conforme a intenção, sempre com a \`x-internal-key\` e o token da sessão:
   - \`GET /internal/conversation/services\` — o que a barbearia oferece
   - \`GET /internal/conversation/availability\` — horários livres (\`limit\` default 3; não aumente sem motivo, a Meta cobra por mensagem)
   - \`GET /internal/conversation/appointments\` — próximos agendamentos do cliente
   - \`POST /internal/conversation/appointments\` — agendar
   - \`POST /internal/conversation/appointments/{id}/reschedule\` — remarcar (nunca cancelar + agendar)
   - \`POST /internal/conversation/appointments/{id}/cancel\` — cancelar
4. Antes de responder ao cliente, \`POST /internal/messages/quota\`. Com **402**, não envie.
5. \`GET /internal/integrations/by-phone-number-id/{phoneNumberId}\` e envia à Meta com o \`metaAccessToken\`. Não grave o token no n8n nem deixe aparecer no log da execução.

Como reagir:

| Resposta | O que fazer |
|---|---|
| \`401\` em \`/internal/conversation/*\` | O token expirou: abra outra sessão e repita a chamada |
| \`409\` ao agendar ou remarcar | Horário ocupado: reconsulte \`/internal/conversation/availability\` e ofereça outro |
| \`404\` em \`conversation/session\` ou \`integrations\` | Número sem empresa ou sem token cadastrado: não responda ao cliente e alerte a equipe |
| \`402\` em \`quota\` | Limite do mês atingido: não envie |
| \`5xx\` | Repita com espera; informe o \`requestId\` ao investigar |

## Paginação

\`/customers\`, \`/services\` e \`/employees\` respondem \`{ data, meta }\` com \`page\` (default 1) e \`perPage\` (default 20, máximo 100). As demais listas ainda não paginam.
`.trim();

export function buildOpenApiDocument(serverUrl?: string) {
  return {
    openapi: "3.0.3",
    info: {
      title: "Convexa API",
      version: "1.0.0",
      description: DESCRIPTION,
    },
    servers: [{ url: serverUrl ?? "/", description: "Servidor atual" }],
    tags: [
      { name: "health", description: "Liveness e readiness" },
      { name: "auth", description: "Sessão do painel" },
      { name: "internal", description: "Superfície do n8n (x-internal-key)" },
      {
        name: "notifications",
        description: "Avisos de agendamento para o painel e o WhatsApp",
      },
      {
        name: "bot",
        description: "Robô de WhatsApp: o que ele fala e a conexão do número",
      },
      { name: "business", description: "Empresa, jornada, feriados e férias" },
      { name: "service", description: "Catálogo de serviços" },
      { name: "employee", description: "Funcionários, jornada e serviços" },
      { name: "customer", description: "Clientes finais" },
      { name: "time-block", description: "Bloqueios pontuais de agenda" },
      { name: "appointment", description: "Agendamentos" },
      { name: "scheduling", description: "Consulta de disponibilidade" },
      {
        name: "conversation",
        description:
          "Rotas de agenda do n8n (x-internal-key + token da conversa)",
      },
      {
        name: "quota",
        description: "Cota mensal de mensagens enviadas",
      },
    ],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "accessToken devolvido por /api/auth/login",
        },
        internalKey: {
          type: "apiKey",
          in: "header",
          name: "x-internal-key",
          description: "Chave de serviço do n8n. Não é um JWT",
        },
        conversationToken: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "token devolvido por POST /internal/conversation/session. Vale 5 minutos e só para uma conversa; sempre junto da x-internal-key",
        },
      },
      schemas: {
        ApiError: output(apiErrorSchema),
        PageMeta: output(pageMetaSchema),
        Business: output(businessSchema),
        BusinessHours: output(businessHoursSchema),
        ClosedDay: output(closedDaySchema),
        Vacation: output(vacationSchema),
        TenantByPhoneNumberId: output(tenantByPhoneNumberIdSchema),
        IntegrationCredentials: output(integrationCredentialsSchema),
        Service: output(serviceSchema),
        Employee: output(employeeSchema),
        Customer: output(customerSchema),
        TimeBlock: output(timeBlockSchema),
        Appointment: output(appointmentSchema),
        Availability: output(availabilitySchema),
        Session: output(sessionSchema),
        Profile: output(profileSchema),
        Health: output(healthSchema),
        Readiness: output(readinessSchema),
        ConversationSession: output(conversationSessionSchema),
        ConversationService: output(conversationServiceSchema),
        ConversationAvailability: output(conversationAvailabilitySchema),
        ConversationAppointment: output(conversationAppointmentSchema),
        MessageUsage: output(messageUsageSchema),
      },
    },
    paths: {
      ...healthPaths(),
      ...authPaths(),
      ...internalPaths(),
      ...businessPaths(),
      ...servicePaths(),
      ...employeePaths(),
      ...customerPaths(),
      ...timeBlockPaths(),
      ...appointmentPaths(),
      ...schedulingPaths(),
      ...conversationPaths(),
      ...notificationPaths(),
      ...quotaPaths(),
    },
  };
}

function healthPaths() {
  const live = (operationId: string, summary: string) => ({
    get: {
      tags: ["health"],
      summary,
      operationId,
      security: [],
      responses: { "200": ok("Processo no ar", ref("Health")) },
    },
  });

  return {
    "/health": live("health", "Liveness"),
    "/health/live": live("healthLive", "Liveness"),
    "/health/ready": {
      get: {
        tags: ["health"],
        summary: "Readiness",
        description:
          "Pinga o banco com tempo limite de 3s. Responde 503 durante o desligamento gracioso",
        operationId: "healthReady",
        security: [],
        responses: {
          "200": ok("Pronto para receber tráfego", ref("Readiness")),
          "503": ok("Indisponível", ref("Readiness")),
        },
      },
    },
  };
}

function authPaths() {
  return {
    "/api/auth/register": {
      post: {
        tags: ["auth"],
        summary: "Cria a empresa e o usuário OWNER",
        description:
          "Único jeito de criar um tenant. Devolve uma sessão já autenticada",
        operationId: "register",
        security: [],
        requestBody: body(registerSchema),
        responses: {
          "201": created("Empresa e sessão criadas", ref("Session")),
          "409": error("Já existe uma conta com este e-mail"),
          ...authErrors,
        },
      },
    },
    "/api/auth/login": {
      post: {
        tags: ["auth"],
        summary: "Autentica e abre sessão",
        operationId: "login",
        security: [],
        requestBody: body(loginSchema),
        responses: {
          "200": ok("Sessão criada", ref("Session")),
          ...authErrors,
        },
      },
    },
    "/api/auth/refresh": {
      post: {
        tags: ["auth"],
        summary: "Renova o accessToken",
        description:
          "O refreshToken é rotacionado: o token enviado é revogado e um novo volta na resposta. Reenviar um token já usado revoga a sessão inteira",
        operationId: "refresh",
        security: [],
        requestBody: body(refreshSchema),
        responses: {
          "200": ok("Sessão renovada", ref("Session")),
          ...authErrors,
        },
      },
    },
    "/api/auth/forgot-password": {
      post: {
        tags: ["auth"],
        summary: "Envia e-mail de redefinição de senha",
        description:
          "Responde 204 mesmo quando o e-mail não existe, para não revelar cadastro",
        operationId: "forgotPassword",
        security: [],
        requestBody: body(forgotPasswordSchema),
        responses: {
          "204": { description: "Pedido registrado" },
          ...authErrors,
        },
      },
    },
    "/api/auth/reset-password": {
      post: {
        tags: ["auth"],
        summary: "Redefine a senha com o token recebido por e-mail",
        operationId: "resetPassword",
        security: [],
        requestBody: body(resetPasswordSchema),
        responses: { "204": { description: "Senha alterada" }, ...authErrors },
      },
    },
    "/api/auth/me": {
      get: {
        tags: ["auth"],
        summary: "Perfil do usuário autenticado",
        operationId: "me",
        responses: {
          "200": ok("Perfil e empresa", ref("Profile")),
          ...protectedErrors,
        },
      },
    },
    "/api/auth/logout": {
      post: {
        tags: ["auth"],
        summary: "Revoga o refreshToken",
        operationId: "logout",
        requestBody: body(refreshSchema),
        responses: {
          "204": { description: "Sessão encerrada" },
          ...protectedErrors,
        },
      },
    },
  };
}

function internalPaths() {
  return {
    "/internal/tenants/by-phone-number-id/{phoneNumberId}": {
      get: {
        tags: ["internal"],
        summary: "Resolve o tenant pelo número da Meta",
        description:
          "Primeira chamada do fluxo de WhatsApp: descobre de qual empresa é a mensagem antes de existir sessão",
        operationId: "resolveTenantByPhoneNumberId",
        security: [{ internalKey: [] }],
        parameters: [phoneNumberIdPath],
        responses: {
          "200": ok("Tenant encontrado", ref("TenantByPhoneNumberId")),
          "401": error("Chave interna inválida"),
          "404": error("Nenhuma empresa usa este phone_number_id"),
          "429": RATE_LIMITED,
          "503": UNAVAILABLE,
        },
      },
    },
    "/internal/integrations/by-phone-number-id/{phoneNumberId}": {
      get: {
        tags: ["internal"],
        summary: "Entrega as credenciais da Meta ao n8n",
        description:
          "O n8n chama **no momento de enviar** à Meta: a API não envia mensagens, mas é a única que guarda o token de cada empresa. A empresa sai do `phoneNumberId`. A resposta vem com `Cache-Control: no-store` — não grave o token no n8n nem em log. Número não cadastrado e empresa sem token devolvem o mesmo 404",
        operationId: "getIntegrationCredentials",
        security: [{ internalKey: [] }],
        parameters: [phoneNumberIdPath],
        responses: {
          "200": ok("Credenciais da Meta", ref("IntegrationCredentials")),
          "400": VALIDATION,
          "401": error("Chave interna inválida"),
          "404": error("Integração da Meta não encontrada"),
          "429": RATE_LIMITED,
          "503": UNAVAILABLE,
        },
      },
    },
  };
}

function quotaPaths() {
  return {
    "/internal/messages/quota": {
      post: {
        tags: ["internal", "quota"],
        summary: "Consome a cota antes de enviar mensagem",
        description:
          "O n8n chama **antes de cada envio** à Meta. A empresa sai do `phoneNumberId`. A API soma `count` ao uso do mês (no fuso da empresa) de forma atômica e só se couber no `monthlyMessageLimit` — duas chamadas simultâneas nunca passam juntas do limite. Sem limite cadastrado, só conta. Com 402, **não envie**. A cota conta tentativas: falha no envio à Meta não devolve a unidade. A API não recebe nem guarda o texto",
        operationId: "consumeMessageQuota",
        security: [{ internalKey: [] }],
        requestBody: body(consumeQuotaSchema),
        responses: {
          "200": ok("Cota consumida", ref("MessageUsage")),
          "400": VALIDATION,
          "401": error("Chave interna inválida"),
          "402": error(
            "QUOTA_EXCEEDED — limite mensal atingido; nada foi contado",
          ),
          "404": error("Nenhuma empresa usa este phone_number_id"),
          "429": RATE_LIMITED,
          "503": UNAVAILABLE,
        },
      },
    },
    "/api/messages/usage": {
      get: {
        tags: ["quota"],
        summary: "Uso de mensagens no mês",
        description:
          "Sem `month`, usa o mês corrente no fuso da empresa. `limit` e `remaining` nulos significam sem limite",
        operationId: "getMessageUsage",
        parameters: queryParams(usageQuerySchema),
        responses: {
          "200": ok("Uso do mês", ref("MessageUsage")),
          ...withNotFound,
        },
      },
    },
  };
}

function businessPaths() {
  return {
    "/api/business": {
      get: {
        tags: ["business"],
        summary: "Dados da empresa com jornada, feriados e férias",
        operationId: "getBusiness",
        responses: {
          "200": ok("Empresa do token", ref("Business")),
          ...withNotFound,
        },
      },
      patch: {
        tags: ["business"],
        summary: "Atualiza a empresa",
        description:
          "Apenas OWNER. metaAccessToken e metaAppSecret são aceitos aqui e guardados separados e cifrados — nunca voltam em nenhuma resposta",
        operationId: "updateBusiness",
        requestBody: body(updateBusinessSchema),
        responses: {
          "200": ok("Empresa atualizada", ref("Business")),
          "403": FORBIDDEN,
          "409": CONFLICT,
          ...withNotFound,
        },
      },
      delete: {
        tags: ["business"],
        summary: "Remove a empresa e tudo que pende dela",
        description: "Apenas OWNER. Operação destrutiva e em cascata",
        operationId: "deleteBusiness",
        responses: {
          "204": NO_CONTENT,
          "403": FORBIDDEN,
          ...withNotFound,
        },
      },
    },
    "/api/business/hours": {
      put: {
        tags: ["business"],
        summary: "Substitui a jornada da empresa",
        description:
          "Substitui todas as linhas de uma vez. Várias faixas no mesmo dia da semana são permitidas de propósito: é o que modela jornada partida (8h–12h e 14h–18h). Faixas do mesmo dia não podem se sobrepor. Horários em minuto do dia (0–1440), horário de parede",
        operationId: "setBusinessHours",
        requestBody: body(setBusinessHoursSchema),
        responses: {
          "200": ok("Jornada salva", arrayOf("BusinessHours")),
          ...withNotFound,
        },
      },
    },
    "/api/business/closed-days": {
      get: {
        tags: ["business"],
        summary: "Lista os dias fechados",
        operationId: "listClosedDays",
        responses: {
          "200": ok("Dias fechados", arrayOf("ClosedDay")),
          ...protectedErrors,
        },
      },
      post: {
        tags: ["business"],
        summary: "Fecha um dia inteiro",
        operationId: "addClosedDay",
        requestBody: body(createClosedDaySchema),
        responses: {
          "201": created("Dia fechado", ref("ClosedDay")),
          "409": error("Este dia já está fechado"),
          ...protectedErrors,
        },
      },
    },
    "/api/business/closed-days/{id}": {
      delete: {
        tags: ["business"],
        summary: "Reabre um dia fechado",
        operationId: "deleteClosedDay",
        parameters: [idPath],
        responses: { "204": NO_CONTENT, ...withNotFound },
      },
    },
    "/api/business/vacations": {
      get: {
        tags: ["business"],
        summary: "Lista as férias",
        operationId: "listVacations",
        responses: {
          "200": ok("Férias", arrayOf("Vacation")),
          ...protectedErrors,
        },
      },
      post: {
        tags: ["business"],
        summary: "Cadastra férias",
        description:
          "Sem employeeId, vale para a empresa inteira. Com employeeId, só para aquele funcionário",
        operationId: "addVacation",
        requestBody: body(createVacationSchema),
        responses: {
          "201": created("Férias cadastradas", ref("Vacation")),
          ...withNotFound,
        },
      },
    },
    "/api/business/vacations/{id}": {
      delete: {
        tags: ["business"],
        summary: "Remove férias",
        operationId: "deleteVacation",
        parameters: [idPath],
        responses: { "204": NO_CONTENT, ...withNotFound },
      },
    },
  };
}

function servicePaths() {
  return {
    "/api/services": {
      get: {
        tags: ["service"],
        summary: "Lista os serviços",
        description:
          "Por padrão só os ativos. Use includeInactive=true no painel",
        operationId: "listServices",
        parameters: queryParams(listServiceQuerySchema),
        responses: {
          "200": ok("Página de serviços", pageOfRef("Service")),
          ...protectedErrors,
        },
      },
      post: {
        tags: ["service"],
        summary: "Cria um serviço",
        description:
          "priceCents em centavos, inteiro. durationMinutes maior que zero",
        operationId: "createService",
        requestBody: body(createServiceSchema),
        responses: {
          "201": created("Serviço criado", ref("Service")),
          ...protectedErrors,
        },
      },
    },
    "/api/services/{id}": {
      get: {
        tags: ["service"],
        summary: "Busca um serviço",
        operationId: "getService",
        parameters: [idPath],
        responses: {
          "200": ok("Serviço", ref("Service")),
          ...withNotFound,
        },
      },
      patch: {
        tags: ["service"],
        summary: "Atualiza um serviço",
        description:
          "Mudar preço ou duração não reescreve o histórico: os agendamentos já criados guardam os valores congelados",
        operationId: "updateService",
        parameters: [idPath],
        requestBody: body(updateServiceSchema),
        responses: {
          "200": ok("Serviço atualizado", ref("Service")),
          ...withNotFound,
        },
      },
      delete: {
        tags: ["service"],
        summary: "Remove um serviço",
        operationId: "deleteService",
        parameters: [idPath],
        responses: {
          "204": NO_CONTENT,
          "409": error("Existem agendamentos vinculados a este serviço"),
          ...withNotFound,
        },
      },
    },
  };
}

function employeePaths() {
  return {
    "/api/employees": {
      get: {
        tags: ["employee"],
        summary: "Lista os funcionários",
        operationId: "listEmployees",
        parameters: queryParams(listEmployeeQuerySchema),
        responses: {
          "200": ok("Página de funcionários", pageOfRef("Employee")),
          ...protectedErrors,
        },
      },
      post: {
        tags: ["employee"],
        summary: "Cria um funcionário",
        description:
          "hours e serviceIds são opcionais e podem ser definidos depois pelos endpoints dedicados",
        operationId: "createEmployee",
        requestBody: body(createEmployeeSchema),
        responses: {
          "201": created("Funcionário criado", ref("Employee")),
          ...withNotFound,
        },
      },
    },
    "/api/employees/{id}": {
      get: {
        tags: ["employee"],
        summary: "Busca um funcionário",
        operationId: "getEmployee",
        parameters: [idPath],
        responses: {
          "200": ok("Funcionário", ref("Employee")),
          ...withNotFound,
        },
      },
      patch: {
        tags: ["employee"],
        summary: "Atualiza nome ou status do funcionário",
        operationId: "updateEmployee",
        parameters: [idPath],
        requestBody: body(updateEmployeeSchema),
        responses: {
          "200": ok("Funcionário atualizado", ref("Employee")),
          ...withNotFound,
        },
      },
      delete: {
        tags: ["employee"],
        summary: "Remove um funcionário",
        operationId: "deleteEmployee",
        parameters: [idPath],
        responses: {
          "204": NO_CONTENT,
          "409": error("Existem agendamentos vinculados a este funcionário"),
          ...withNotFound,
        },
      },
    },
    "/api/employees/{id}/services": {
      put: {
        tags: ["employee"],
        summary: "Define quais serviços o funcionário faz",
        description:
          "Substitui a lista inteira. Só aparece na disponibilidade de um serviço quem estiver nesta lista",
        operationId: "setEmployeeServices",
        parameters: [idPath],
        requestBody: body(setEmployeeServicesSchema),
        responses: {
          "200": ok("Serviços definidos", ref("Employee")),
          ...withNotFound,
        },
      },
    },
    "/api/employees/{id}/hours": {
      put: {
        tags: ["employee"],
        summary: "Substitui a jornada do funcionário",
        description:
          "Regra sutil: funcionário **sem nenhuma** hora cadastrada herda o horário da empresa. Funcionário **com** horas, mas nenhuma naquele dia da semana, não trabalha naquele dia. Enviar uma lista vazia devolve o funcionário ao horário da empresa",
        operationId: "setEmployeeHours",
        parameters: [idPath],
        requestBody: body(setEmployeeHoursSchema),
        responses: {
          "200": ok("Jornada salva", ref("Employee")),
          ...withNotFound,
        },
      },
    },
  };
}

function customerPaths() {
  return {
    "/api/customers": {
      get: {
        tags: ["customer"],
        summary: "Lista os clientes",
        operationId: "listCustomers",
        parameters: queryParams(paginationQuerySchema),
        responses: {
          "200": ok("Página de clientes", pageOfRef("Customer")),
          ...protectedErrors,
        },
      },
      post: {
        tags: ["customer"],
        summary: "Cria um cliente",
        description:
          "O telefone é normalizado para E.164 antes de gravar, com Brasil como país padrão: (11) 99999-9999 vira +5511999999999",
        operationId: "createCustomer",
        requestBody: body(createCustomerSchema),
        responses: {
          "201": created("Cliente criado", ref("Customer")),
          "409": error("Já existe um cliente com este telefone"),
          ...protectedErrors,
        },
      },
    },
    "/api/customers/resolve": {
      post: {
        tags: ["customer"],
        summary: "Busca ou cria o cliente pelo telefone",
        description:
          "Para quem só conhece o número de quem mandou mensagem. Idempotente: devolve o cliente existente ou cria um novo. Responde 200 nos dois casos",
        operationId: "resolveCustomer",
        requestBody: body(resolveCustomerSchema),
        responses: {
          "200": ok("Cliente encontrado ou criado", ref("Customer")),
          ...protectedErrors,
        },
      },
    },
    "/api/customers/{id}": {
      get: {
        tags: ["customer"],
        summary: "Busca um cliente",
        operationId: "getCustomer",
        parameters: [idPath],
        responses: {
          "200": ok("Cliente", ref("Customer")),
          ...withNotFound,
        },
      },
      patch: {
        tags: ["customer"],
        summary: "Atualiza um cliente",
        operationId: "updateCustomer",
        parameters: [idPath],
        requestBody: body(updateCustomerSchema),
        responses: {
          "200": ok("Cliente atualizado", ref("Customer")),
          "409": error("Já existe um cliente com este telefone"),
          ...withNotFound,
        },
      },
      delete: {
        tags: ["customer"],
        summary: "Remove um cliente",
        operationId: "deleteCustomer",
        parameters: [idPath],
        responses: {
          "204": NO_CONTENT,
          "409": error("Existem agendamentos vinculados a este cliente"),
          ...withNotFound,
        },
      },
    },
  };
}

function timeBlockPaths() {
  return {
    "/api/time-blocks": {
      get: {
        tags: ["time-block"],
        summary: "Lista os bloqueios",
        description:
          "from e to recortam a janela: traz os bloqueios que cruzam o intervalo, não só os contidos nele",
        operationId: "listTimeBlocks",
        parameters: queryParams(listTimeBlocksSchema),
        responses: {
          "200": ok("Bloqueios", arrayOf("TimeBlock")),
          ...protectedErrors,
        },
      },
      post: {
        tags: ["time-block"],
        summary: "Cria um bloqueio pontual",
        description:
          "Sem employeeId, bloqueia a agenda inteira. Diferente de ClosedDay e Vacation por ser em instantes, não em dias de calendário",
        operationId: "createTimeBlock",
        requestBody: body(createTimeBlockSchema),
        responses: {
          "201": created("Bloqueio criado", ref("TimeBlock")),
          ...withNotFound,
        },
      },
    },
    "/api/time-blocks/{id}": {
      get: {
        tags: ["time-block"],
        summary: "Busca um bloqueio",
        operationId: "getTimeBlock",
        parameters: [idPath],
        responses: {
          "200": ok("Bloqueio", ref("TimeBlock")),
          ...withNotFound,
        },
      },
      patch: {
        tags: ["time-block"],
        summary: "Atualiza um bloqueio",
        operationId: "updateTimeBlock",
        parameters: [idPath],
        requestBody: body(updateTimeBlockSchema),
        responses: {
          "200": ok("Bloqueio atualizado", ref("TimeBlock")),
          ...withNotFound,
        },
      },
      delete: {
        tags: ["time-block"],
        summary: "Remove um bloqueio",
        operationId: "deleteTimeBlock",
        parameters: [idPath],
        responses: { "204": NO_CONTENT, ...withNotFound },
      },
    },
  };
}

function appointmentPaths() {
  return {
    "/api/appointments": {
      get: {
        tags: ["appointment"],
        summary: "Lista os agendamentos",
        description:
          "Sem paginação: use from e to para recortar a janela. Inclui os cancelados, filtre por status quando não quiser",
        operationId: "listAppointments",
        parameters: queryParams(listAppointmentsSchema),
        responses: {
          "200": ok("Agendamentos", arrayOf("Appointment")),
          ...protectedErrors,
        },
      },
      post: {
        tags: ["appointment"],
        summary: "Cria um agendamento",
        description:
          "Passa pelo Scheduling Engine, que valida horário de funcionamento, jornada, folga entre atendimentos, feriados, férias, bloqueios e conflitos antes de gravar. Preço e duração são congelados aqui. Responde 409 se o horário foi ocupado no meio do caminho — reconsulte /availability",
        operationId: "createAppointment",
        requestBody: body(createAppointmentSchema),
        responses: {
          "201": created("Agendamento criado", ref("Appointment")),
          "409": CONFLICT,
          ...withNotFound,
        },
      },
    },
    "/api/appointments/{id}": {
      get: {
        tags: ["appointment"],
        summary: "Busca um agendamento",
        operationId: "getAppointment",
        parameters: [idPath],
        responses: {
          "200": ok("Agendamento", ref("Appointment")),
          ...withNotFound,
        },
      },
    },
    "/api/appointments/{id}/cancel": {
      post: {
        tags: ["appointment"],
        summary: "Cancela um agendamento",
        description:
          "Libera o horário. O registro continua existindo com status CANCELLED",
        operationId: "cancelAppointment",
        parameters: [idPath],
        responses: {
          "200": ok("Agendamento cancelado", ref("Appointment")),
          "409": error(
            "O agendamento não está em um estado que permita cancelar",
          ),
          ...withNotFound,
        },
      },
    },
    "/api/appointments/{id}/confirm": {
      post: {
        tags: ["appointment"],
        summary: "Confirma a presença",
        operationId: "confirmAppointment",
        parameters: [idPath],
        responses: {
          "200": ok("Agendamento confirmado", ref("Appointment")),
          "409": error(
            "O agendamento não está em um estado que permita confirmar",
          ),
          ...withNotFound,
        },
      },
    },
    "/api/appointments/{id}/complete": {
      post: {
        tags: ["appointment"],
        summary: "Marca como atendido",
        operationId: "completeAppointment",
        description:
          "Corpo opcional: extraCents soma ao preço o que foi cobrado a mais no atendimento",
        parameters: [idPath],
        responses: {
          "200": ok("Agendamento concluído", ref("Appointment")),
          "409": error(
            "O agendamento não está em um estado que permita concluir",
          ),
          ...withNotFound,
        },
      },
    },
    "/api/appointments/{id}/no-show": {
      post: {
        tags: ["appointment"],
        summary: "Registra que o cliente não compareceu",
        operationId: "markAppointmentNoShow",
        parameters: [idPath],
        responses: {
          "200": ok("Falta registrada", ref("Appointment")),
          "409": error("O horário não está em aberto"),
          ...withNotFound,
        },
      },
    },
    "/api/appointments/{id}/reschedule": {
      patch: {
        tags: ["appointment"],
        summary: "Reagenda",
        description:
          "Revalida tudo no horário novo, ignorando o próprio agendamento na checagem de conflito. Pode trocar de funcionário junto",
        operationId: "rescheduleAppointment",
        parameters: [idPath],
        requestBody: body(rescheduleAppointmentSchema),
        responses: {
          "200": ok("Agendamento remarcado", ref("Appointment")),
          "409": CONFLICT,
          ...withNotFound,
        },
      },
    },
  };
}

function schedulingPaths() {
  return {
    "/api/availability": {
      get: {
        tags: ["scheduling"],
        summary: "Horários livres de um serviço num dia",
        description:
          "Única fonte de verdade sobre disponibilidade: nem o n8n nem a IA calculam horário por conta própria.\n\n**Atenção ao `limit`, que tem default 3.** O WhatsApp fica no default de propósito, porque a Meta cobra por mensagem e listar o dia inteiro fica caro e ilegível. O painel deve mandar `limit` explícito (máximo 100) para ver o dia todo.\n\n`totalSlots` sempre traz o total real encontrado, mesmo quando `slots` vem recortado pelo `limit`. Sem `employeeId`, devolve os horários de todos os funcionários habilitados para o serviço.",
        operationId: "getAvailability",
        parameters: queryParams(availabilityQuerySchema),
        responses: {
          "200": ok("Horários livres", ref("Availability")),
          ...withNotFound,
        },
      },
    },
  };
}

function conversationPaths() {
  const conversationSecurity = [{ internalKey: [], conversationToken: [] }];
  const conversationErrors = {
    "400": VALIDATION,
    "401": error(
      "Chave interna ou token da conversa ausente, inválido ou expirado",
    ),
    "429": RATE_LIMITED,
    "503": UNAVAILABLE,
  };

  return {
    "/internal/conversation-memory": {
      get: {
        tags: ["internal", "conversation"],
        summary: "Lê a memória do robô para um telefone",
        description:
          "O que o robô ofereceu e que resposta espera daquele telefone. Vem `{}` quando não há memória",
        operationId: "getConversationMemory",
        security: [{ internalKey: [] }],
        responses: {
          "200": ok("Memória", { type: "object" }),
          "400": VALIDATION,
          "401": error("Chave interna inválida"),
          "429": RATE_LIMITED,
        },
      },
      put: {
        tags: ["internal", "conversation"],
        summary: "Grava a memória do robô para um telefone",
        description:
          "Corpo `{ businessId, phone, data }`, até 20 mil caracteres em `data`",
        operationId: "saveConversationMemory",
        security: [{ internalKey: [] }],
        responses: {
          "204": { description: "Gravada" },
          "400": VALIDATION,
          "401": error("Chave interna inválida"),
          "429": RATE_LIMITED,
        },
      },
    },
    "/internal/conversation/session": {
      post: {
        tags: ["internal", "conversation"],
        summary: "Abre a sessão da conversa para uma mensagem recebida",
        description:
          'Chamada pelo n8n a cada mensagem do WhatsApp. Resolve o tenant pelo `phoneNumberId` da Meta, faz o upsert do cliente pelo telefone de quem escreveu e devolve um token de 5 minutos que amarra os dois. Traz também o `now` já no fuso da empresa, para a IA interpretar "amanhã" sem converter fuso',
        operationId: "createConversationSession",
        security: [{ internalKey: [] }],
        requestBody: body(conversationSessionInputSchema),
        responses: {
          "201": created("Sessão criada", ref("ConversationSession")),
          "400": VALIDATION,
          "401": error("Chave interna inválida"),
          "404": error("Nenhuma empresa usa este phone_number_id"),
          "429": RATE_LIMITED,
          "503": UNAVAILABLE,
        },
      },
    },
    "/internal/conversation/services": {
      get: {
        tags: ["conversation"],
        summary: "Catálogo de serviços ativos",
        operationId: "conversationListServices",
        security: conversationSecurity,
        responses: {
          "200": ok("Serviços ativos", arrayOf("ConversationService")),
          ...conversationErrors,
        },
      },
    },
    "/internal/conversation/availability": {
      get: {
        tags: ["conversation"],
        summary: "Horários livres de um serviço num dia",
        description:
          "Mesma regra de `/api/availability`, com `limit` default 3 e **máximo 10** — a Meta cobra por mensagem. Cada slot já vem com `time` no fuso da empresa e o nome do funcionário",
        operationId: "conversationGetAvailability",
        security: conversationSecurity,
        parameters: queryParams(conversationAvailabilityQuerySchema),
        responses: {
          "200": ok("Horários livres", ref("ConversationAvailability")),
          "404": NOT_FOUND,
          ...conversationErrors,
        },
      },
    },
    "/internal/conversation/appointments": {
      get: {
        tags: ["conversation"],
        summary: "Próximos agendamentos ativos do cliente da conversa",
        operationId: "conversationListAppointments",
        security: conversationSecurity,
        responses: {
          "200": ok("Agendamentos", arrayOf("ConversationAppointment")),
          ...conversationErrors,
        },
      },
      post: {
        tags: ["conversation"],
        summary: "Agenda para o cliente da conversa",
        description:
          "Passa pelo Scheduling Engine como qualquer agendamento. O cliente sai do token, não do corpo. Responde 409 se o horário foi ocupado — reconsulte `/internal/conversation/availability`",
        operationId: "conversationBookAppointment",
        security: conversationSecurity,
        requestBody: body(conversationBookSchema),
        responses: {
          "201": created("Agendamento criado", ref("ConversationAppointment")),
          "404": NOT_FOUND,
          "409": CONFLICT,
          ...conversationErrors,
        },
      },
    },
    "/internal/conversation/appointments/{id}/cancel": {
      post: {
        tags: ["conversation"],
        summary: "Cancela um agendamento do cliente da conversa",
        description:
          "Agendamento de outro cliente responde 404, igual a um id inexistente",
        operationId: "conversationCancelAppointment",
        security: conversationSecurity,
        parameters: [idPath],
        responses: {
          "200": ok("Agendamento cancelado", ref("ConversationAppointment")),
          "404": NOT_FOUND,
          "409": error(
            "O agendamento não está em um estado que permita cancelar",
          ),
          ...conversationErrors,
        },
      },
    },
    "/internal/conversation/appointments/{id}/reschedule": {
      post: {
        tags: ["conversation"],
        summary: "Reagenda um agendamento do cliente da conversa",
        description:
          "Move o agendamento numa única operação, sem soltar o horário antigo antes de garantir o novo — não use cancelar + agendar para isso. Mantém serviço, preço e duração congelados; sem `employeeId`, fica com o mesmo funcionário. Agendamento de outro cliente responde 404. Responde 409 se o novo horário foi ocupado — reconsulte `/internal/conversation/availability`",
        operationId: "conversationRescheduleAppointment",
        security: conversationSecurity,
        parameters: [idPath],
        requestBody: body(conversationRescheduleSchema),
        responses: {
          "200": ok("Agendamento reagendado", ref("ConversationAppointment")),
          "404": NOT_FOUND,
          "409": error(
            "Horário ocupado ou agendamento em estado que não permite reagendar",
          ),
          ...conversationErrors,
        },
      },
    },
    "/internal/conversation/appointments/{id}/confirm": {
      post: {
        tags: ["conversation"],
        summary: "Cliente confirma presença (resposta ao lembrete)",
        description:
          "Agendamento de outro cliente responde 404. Gera evento CONFIRMED com autor CUSTOMER, que aparece nas notificações do painel",
        operationId: "conversationConfirmAppointment",
        security: conversationSecurity,
        parameters: [idPath],
        responses: {
          "200": ok("Agendamento confirmado", ref("ConversationAppointment")),
          "404": NOT_FOUND,
          "409": error("Já confirmado, cancelado ou concluído"),
          ...conversationErrors,
        },
      },
    },
    "/internal/conversation/waitlist": {
      post: {
        tags: ["conversation"],
        summary: "Põe o cliente na lista de espera de um dia",
        description:
          "Um registro por cliente e dia; pedir de novo troca o serviço. Quando um horário daquele dia cancela ou é remarcado para outro dia, `GET /internal/notifications/due` traz um item `vaga-aberta` para o cliente. Agendar no dia tira o cliente da lista",
        operationId: "conversationJoinWaitlist",
        security: conversationSecurity,
        requestBody: body(conversationWaitlistSchema),
        responses: {
          "201": ok("Cliente na lista de espera", { type: "object" }),
          "404": NOT_FOUND,
          ...conversationErrors,
        },
      },
    },
  };
}

function notificationPaths() {
  const anyObject = { type: "object" } as const;
  return {
    "/api/notifications": {
      get: {
        tags: ["notifications"],
        summary: "Notificações do painel: o que o cliente fez pelo WhatsApp",
        description:
          "Eventos com autor CUSTOMER dos últimos 14 dias, do mais novo para o mais antigo, com o agendamento. `unread` conta os não lidos",
        operationId: "listNotifications",
        parameters: queryParams(panelFeedQuerySchema),
        responses: { "200": ok("Notificações", anyObject), ...protectedErrors },
      },
    },
    "/api/notifications/read": {
      post: {
        tags: ["notifications"],
        summary: "Marca notificações como lidas",
        description: "Sem `ids`, marca todas",
        operationId: "markNotificationsRead",
        requestBody: { required: false, ...json(input(markReadSchema)) },
        responses: {
          "200": ok("Quantas mudaram", anyObject),
          ...protectedErrors,
        },
      },
    },
    "/api/business/notification-settings": {
      get: {
        tags: ["notifications"],
        summary: "Preferências de aviso do dono",
        description: "O que não foi salvo vem com o valor padrão",
        operationId: "getNotificationSettings",
        responses: { "200": ok("Preferências", anyObject), ...protectedErrors },
      },
      put: {
        tags: ["notifications"],
        summary: "Salva as preferências de aviso (só o dono)",
        description:
          "Objeto completo. `ownerWhatsapp` é o número que recebe os avisos; horários em HH:MM no fuso da empresa",
        operationId: "saveNotificationSettings",
        requestBody: body(notificationSettingsSchema),
        responses: {
          "200": ok("Preferências salvas", anyObject),
          ...protectedErrors,
        },
      },
    },
    "/api/business/bot-settings": {
      get: {
        tags: ["bot"],
        summary: "Configuração do robô e aparência do painel",
        description:
          "Robô ligado ou não, nome da assistente, dados da loja, promoções e perguntas frequentes. O que não foi salvo vem no padrão",
        operationId: "getBotSettings",
        responses: { "200": ok("Configuração", anyObject), ...protectedErrors },
      },
      put: {
        tags: ["bot"],
        summary: "Salva a configuração do robô (só o dono)",
        description:
          "Objeto completo. Com `enabled: false` o robô para de responder e de mandar aviso para cliente",
        operationId: "saveBotSettings",
        requestBody: body(botSettingsSchema),
        responses: {
          "200": ok("Configuração salva", anyObject),
          ...protectedErrors,
        },
      },
    },
    "/api/bot/connection": {
      get: {
        tags: ["bot"],
        summary: "Estado da conexão do número do robô (só o dono)",
        description:
          "`provider` none quando o servidor não tem Evolution configurada. `state`: open, connecting, close, not_created, unreachable",
        operationId: "getBotConnection",
        responses: { "200": ok("Estado", anyObject), ...protectedErrors },
      },
    },
    "/api/bot/connection/restart": {
      post: {
        tags: ["bot"],
        summary: "Reinicia a conexão do robô (só o dono)",
        operationId: "restartBotConnection",
        responses: {
          "200": ok("Estado depois de reiniciar", anyObject),
          ...protectedErrors,
        },
      },
    },
    "/api/bot/connection/pair": {
      post: {
        tags: ["bot"],
        summary:
          "Gera código de pareamento e QR para ligar o número (só o dono)",
        description:
          "Cada pedido invalida o código anterior. O código vale por poucos minutos",
        operationId: "pairBotConnection",
        responses: { "200": ok("Código e QR", anyObject), ...protectedErrors },
      },
    },
    "/api/bot/connection/logout": {
      post: {
        tags: ["bot"],
        summary: "Desconecta o número do robô (só o dono)",
        operationId: "logoutBotConnection",
        responses: {
          "200": ok("Estado depois de desconectar", anyObject),
          ...protectedErrors,
        },
      },
    },
    "/internal/events/pending": {
      get: {
        tags: ["internal", "notifications"],
        summary: "Eventos de agendamento ainda não avisados no WhatsApp",
        description:
          "De todas as empresas, dos últimos 2 dias, do mais antigo para o mais novo. `notify` diz quem avisar: o cliente, quando o dono mudou pelo painel; o dono, quando o cliente mudou e ele quer receber. Aviso só para o dono fica de fora no horário de silêncio. Reserve com `POST /internal/events/delivered` antes de enviar",
        operationId: "listPendingEvents",
        security: [{ internalKey: [] }],
        parameters: queryParams(pendingEventsQuerySchema),
        responses: {
          "200": ok("Eventos", anyObject),
          "401": error("Chave interna inválida"),
        },
      },
    },
    "/internal/events/delivered": {
      post: {
        tags: ["internal", "notifications"],
        summary: "Reserva eventos para envio",
        description:
          "Devolve só os ids que ainda não estavam marcados: envie apenas esses. Duas execuções ao mesmo tempo nunca mandam o mesmo aviso",
        operationId: "markEventsDelivered",
        security: [{ internalKey: [] }],
        requestBody: body(markDeliveredSchema),
        responses: {
          "200": ok("Ids reservados", anyObject),
          "400": VALIDATION,
          "401": error("Chave interna inválida"),
        },
      },
    },
    "/internal/notifications/due": {
      get: {
        tags: ["internal", "notifications"],
        summary: "Mensagens programadas na hora",
        description:
          "Lembrete na véspera e 2 horas antes, pós-atendimento, retorno, vaga aberta da lista de espera, resumo do dia e fechamento para o dono. Respeita as preferências de cada empresa e tira o que já foi reservado",
        operationId: "listDueNotifications",
        security: [{ internalKey: [] }],
        responses: {
          "200": ok("Mensagens", anyObject),
          "401": error("Chave interna inválida"),
        },
      },
    },
    "/internal/notifications/claim": {
      post: {
        tags: ["internal", "notifications"],
        summary: "Reserva uma mensagem programada antes de enviar",
        description: "`claimed: false` quando ela já foi reservada: não envie",
        operationId: "claimNotification",
        security: [{ internalKey: [] }],
        requestBody: body(claimSchema),
        responses: {
          "200": ok("Resultado", anyObject),
          "400": VALIDATION,
          "401": error("Chave interna inválida"),
        },
      },
    },
  };
}
