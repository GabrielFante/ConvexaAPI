import { Router } from "express";
import { appointmentController } from "./appointment.controller";

export const appointmentRoutes = Router();

appointmentRoutes.get("/appointments", appointmentController.list);
appointmentRoutes.get("/appointments/:id", appointmentController.get);
appointmentRoutes.post("/appointments", appointmentController.create);
appointmentRoutes.post(
  "/appointments/:id/cancel",
  appointmentController.cancel,
);
appointmentRoutes.post(
  "/appointments/:id/confirm",
  appointmentController.confirm,
);
appointmentRoutes.post(
  "/appointments/:id/complete",
  appointmentController.complete,
);
appointmentRoutes.post(
  "/appointments/:id/no-show",
  appointmentController.noShow,
);
appointmentRoutes.patch(
  "/appointments/:id/reschedule",
  appointmentController.reschedule,
);
