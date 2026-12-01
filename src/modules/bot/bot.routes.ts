import { Router } from "express";
import { requireRole } from "../../shared/middleware/auth";
import { botController } from "./bot.controller";

export const botRoutes = Router();

botRoutes.get("/business/bot-settings", botController.getSettings);
botRoutes.put(
  "/business/bot-settings",
  requireRole("OWNER"),
  botController.saveSettings,
);

// Ligar o número ao WhatsApp é coisa do dono.
botRoutes.get(
  "/bot/connection",
  requireRole("OWNER"),
  botController.connection,
);
botRoutes.post(
  "/bot/connection/restart",
  requireRole("OWNER"),
  botController.restart,
);
botRoutes.post(
  "/bot/connection/pair",
  requireRole("OWNER"),
  botController.pair,
);
botRoutes.post(
  "/bot/connection/logout",
  requireRole("OWNER"),
  botController.logout,
);
