import { Router } from "express";
import { requireRole } from "../../shared/middleware/auth";
import { notificationController } from "./notification.controller";

export const notificationRoutes = Router();

notificationRoutes.get("/notifications", notificationController.feed);
notificationRoutes.post("/notifications/read", notificationController.markRead);
notificationRoutes.get(
  "/business/notification-settings",
  notificationController.getSettings,
);
// O número que recebe os avisos é do dono: só ele troca.
notificationRoutes.put(
  "/business/notification-settings",
  requireRole("OWNER"),
  notificationController.saveSettings,
);

export const notificationInternalRoutes = Router();

notificationInternalRoutes.get(
  "/events/pending",
  notificationController.pending,
);
notificationInternalRoutes.post(
  "/events/delivered",
  notificationController.markDelivered,
);
notificationInternalRoutes.get(
  "/notifications/due",
  notificationController.due,
);
notificationInternalRoutes.post(
  "/notifications/claim",
  notificationController.claim,
);
