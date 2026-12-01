import { notificationService } from "../notification/notification.service";
import { schedulingEngine } from "../scheduling/scheduling.engine";
import type {
  CreateAppointmentInput,
  ListAppointmentsFilter,
  RescheduleAppointmentInput,
} from "./appointment.schema";

// Toda mudança feita pelo painel vira evento: o n8n avisa o cliente.
export const appointmentService = {
  list(filter: ListAppointmentsFilter) {
    return schedulingEngine.listAppointments(filter);
  },

  get(id: string) {
    return schedulingEngine.getAppointment(id);
  },

  async create(data: CreateAppointmentInput) {
    const appointment = await schedulingEngine.createAppointment(data);
    await notificationService.record("CREATED", "PANEL", appointment.id);
    return appointment;
  },

  async cancel(id: string) {
    const appointment = await schedulingEngine.cancelAppointment(id);
    await notificationService.record("CANCELLED", "PANEL", id);
    return appointment;
  },

  async confirm(id: string) {
    const appointment = await schedulingEngine.confirmAppointment(id);
    await notificationService.record("CONFIRMED", "PANEL", id);
    return appointment;
  },

  noShow(id: string) {
    return schedulingEngine.markNoShow(id);
  },

  async complete(id: string, extraCents?: number) {
    const appointment = await schedulingEngine.completeAppointment(
      id,
      extraCents,
    );
    await notificationService.record("COMPLETED", "PANEL", id);
    return appointment;
  },

  async reschedule(id: string, data: RescheduleAppointmentInput) {
    const before = await schedulingEngine.getAppointment(id);
    const appointment = await schedulingEngine.rescheduleAppointment(id, data);
    await notificationService.record(
      "RESCHEDULED",
      "PANEL",
      id,
      before.startAt,
    );
    return appointment;
  },
};
