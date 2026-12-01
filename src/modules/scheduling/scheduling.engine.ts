import { AppError } from "../../shared/errors/AppError";
import {
  formatCalendarDay,
  getCalendarDay,
  parseCalendarDay,
  type CalendarDay,
} from "../../shared/utils/timezone";
import { customerService } from "../customer/customer.service";
import { employeeService } from "../employee/employee.service";
import { serviceService } from "../service/service.service";
import { checkSlot, computeAvailability } from "./availability";
import {
  schedulingRepository,
  type AppointmentFilter,
} from "./scheduling.repository";
import type {
  AvailabilitySlot,
  EmployeeSchedule,
  ScheduleConfig,
  ScheduleContext,
  SlotViolation,
} from "./scheduling.types";

const MINUTE_MS = 60_000;

const violationErrors: Record<
  SlotViolation,
  { message: string; status: number }
> = {
  PAST: {
    message: "Não é possível agendar em um horário que já passou",
    status: 400,
  },
  CLOSED_DAY: {
    message: "A empresa não atende nesta data",
    status: 409,
  },
  BUSINESS_VACATION: {
    message: "A empresa está em férias nesta data",
    status: 409,
  },
  EMPLOYEE_VACATION: {
    message: "O funcionário está em férias nesta data",
    status: 409,
  },
  OUTSIDE_BUSINESS_HOURS: {
    message: "Horário fora do funcionamento da empresa",
    status: 409,
  },
  OUTSIDE_EMPLOYEE_HOURS: {
    message: "Horário fora da jornada do funcionário",
    status: 409,
  },
  TIME_BLOCK: {
    message: "Horário indisponível: existe um bloqueio na agenda",
    status: 409,
  },
  APPOINTMENT_CONFLICT: {
    message: "Horário indisponível: conflito com outro agendamento",
    status: 409,
  },
};

export type AvailabilityQuery = {
  serviceId: string;
  date: string;
  employeeId?: string;
  slotIntervalMinutes?: number;
  limit?: number;
};

export type AvailabilityResult = {
  date: string;
  serviceId: string;
  durationMinutes: number;
  totalSlots: number;
  slots: AvailabilitySlot[];
};

export type CreateAppointmentInput = {
  customerId: string;
  serviceId: string;
  employeeId: string;
  startAt: Date;
  notes?: string;
};

export type RescheduleAppointmentInput = {
  startAt: Date;
  employeeId?: string;
};

type EligibleEmployee = {
  id: string;
  hours: { dayOfWeek: number; startsAt: number; endsAt: number }[];
};

async function loadOrFail(id: string) {
  const appointment = await schedulingRepository.findById(id);

  if (!appointment) {
    throw new AppError(
      "Agendamento não encontrado",
      404,
      "APPOINTMENT_NOT_FOUND",
    );
  }

  return appointment;
}

async function loadConfig(): Promise<ScheduleConfig> {
  const config = await schedulingRepository.getConfig();

  if (!config) {
    throw new AppError(
      "Empresa (tenant) não encontrada",
      404,
      "BUSINESS_NOT_FOUND",
    );
  }

  return config;
}

async function loadActiveService(serviceId: string) {
  const service = await serviceService.get(serviceId);

  if (!service.active) {
    throw new AppError("Serviço inativo", 400, "SERVICE_INACTIVE");
  }

  return service;
}

async function loadEligibleEmployees(
  serviceId: string,
  employeeId?: string,
): Promise<EligibleEmployee[]> {
  if (employeeId) {
    const employee = await employeeService.get(employeeId);

    if (!employee.active) {
      throw new AppError("Funcionário inativo", 400, "EMPLOYEE_INACTIVE");
    }
  }

  const employees = await schedulingRepository.listEligibleEmployees(
    serviceId,
    employeeId,
  );

  if (employeeId && !employees.length) {
    throw new AppError(
      "Funcionário não realiza este serviço",
      400,
      "EMPLOYEE_SERVICE_MISMATCH",
    );
  }

  return employees;
}

function toSchedules(employees: EligibleEmployee[]): EmployeeSchedule[] {
  return employees.map((employee) => ({
    employeeId: employee.id,
    hours: employee.hours,
  }));
}

async function buildContext(params: {
  config: ScheduleConfig;
  day: CalendarDay;
  durationMinutes: number;
  employees: EligibleEmployee[];
  slotIntervalMinutes?: number;
}): Promise<ScheduleContext> {
  const { config, day, durationMinutes, employees } = params;

  const data = await schedulingRepository.loadScheduleData({
    day,
    timezone: config.timezone,
    employeeIds: employees.map((employee) => employee.id),
    paddingMinutes: config.bufferMinutes + durationMinutes,
  });

  return {
    ...config,
    ...data,
    slotIntervalMinutes:
      params.slotIntervalMinutes ?? config.slotIntervalMinutes,
    employees: toSchedules(employees),
    day,
    durationMinutes,
    now: new Date(),
  };
}

function assertBookable(
  context: ScheduleContext,
  request: {
    employeeId: string;
    startAt: Date;
    endAt: Date;
    ignoreAppointmentId?: string;
  },
) {
  const violation = checkSlot(context, request);

  if (violation) {
    const error = violationErrors[violation];
    throw new AppError(error.message, error.status, violation);
  }
}

function byStartThenEmployee(a: AvailabilitySlot, b: AvailabilitySlot): number {
  return (
    a.startAt.getTime() - b.startAt.getTime() ||
    a.employeeId.localeCompare(b.employeeId)
  );
}

function firstDistinctStarts(
  slots: AvailabilitySlot[],
  limit: number,
): AvailabilitySlot[] {
  const kept = new Set<number>();

  return slots.filter((slot) => {
    const start = slot.startAt.getTime();

    if (kept.has(start)) {
      return true;
    }

    if (kept.size >= limit) {
      return false;
    }

    kept.add(start);
    return true;
  });
}

export const schedulingEngine = {
  async getAvailability(query: AvailabilityQuery): Promise<AvailabilityResult> {
    const service = await loadActiveService(query.serviceId);
    const employees = await loadEligibleEmployees(
      query.serviceId,
      query.employeeId,
    );
    const day = parseCalendarDay(query.date);

    const result: AvailabilityResult = {
      date: formatCalendarDay(day),
      serviceId: service.id,
      durationMinutes: service.durationMinutes,
      totalSlots: 0,
      slots: [],
    };

    if (!employees.length) {
      return result;
    }

    const config = await loadConfig();
    const context = await buildContext({
      config,
      day,
      durationMinutes: service.durationMinutes,
      employees,
      slotIntervalMinutes: query.slotIntervalMinutes,
    });

    const slots = computeAvailability(context).sort(byStartThenEmployee);

    result.totalSlots = slots.length;
    result.slots =
      query.limit === undefined
        ? slots
        : firstDistinctStarts(slots, query.limit);

    return result;
  },

  getAppointment(id: string) {
    return loadOrFail(id);
  },

  listAppointments(filter: AppointmentFilter) {
    return schedulingRepository.list(filter);
  },

  async createAppointment(input: CreateAppointmentInput) {
    await customerService.get(input.customerId);

    const service = await loadActiveService(input.serviceId);
    const employees = await loadEligibleEmployees(
      input.serviceId,
      input.employeeId,
    );

    const config = await loadConfig();
    const startAt = input.startAt;
    const endAt = new Date(
      startAt.getTime() + service.durationMinutes * MINUTE_MS,
    );

    const context = await buildContext({
      config,
      day: getCalendarDay(startAt, config.timezone),
      durationMinutes: service.durationMinutes,
      employees,
    });

    assertBookable(context, { employeeId: input.employeeId, startAt, endAt });

    const appointment = await schedulingRepository.create(
      {
        customerId: input.customerId,
        employeeId: input.employeeId,
        serviceId: input.serviceId,
        startAt,
        endAt,
        priceCents: service.priceCents,
        durationMinutes: service.durationMinutes,
        notes: input.notes,
      },
      config.bufferMinutes,
    );

    if (!appointment) {
      const conflict = violationErrors.APPOINTMENT_CONFLICT;
      throw new AppError(
        conflict.message,
        conflict.status,
        "APPOINTMENT_CONFLICT",
      );
    }

    return appointment;
  },

  async cancelAppointment(id: string) {
    const appointment = await loadOrFail(id);

    if (appointment.status === "CANCELLED") {
      throw new AppError(
        "Agendamento já está cancelado",
        409,
        "ALREADY_CANCELLED",
      );
    }

    if (appointment.status === "COMPLETED") {
      throw new AppError(
        "Não é possível cancelar um agendamento já concluído",
        409,
        "INVALID_STATUS_TRANSITION",
      );
    }

    return schedulingRepository.updateStatus(id, "CANCELLED");
  },

  async confirmAppointment(id: string) {
    const appointment = await loadOrFail(id);

    if (appointment.status === "CONFIRMED") {
      throw new AppError(
        "Agendamento já está confirmado",
        409,
        "ALREADY_CONFIRMED",
      );
    }

    if (appointment.status !== "SCHEDULED") {
      throw new AppError(
        appointment.status === "CANCELLED"
          ? "Não é possível confirmar um agendamento cancelado"
          : "Não é possível confirmar um agendamento já concluído",
        409,
        "INVALID_STATUS_TRANSITION",
      );
    }

    return schedulingRepository.updateStatus(id, "CONFIRMED");
  },

  /** `extraCents`: valor cobrado a mais no balcão (ex.: barba no fim do corte). */
  async completeAppointment(id: string, extraCents = 0) {
    const appointment = await loadOrFail(id);

    if (appointment.status === "COMPLETED") {
      throw new AppError(
        "Agendamento já está concluído",
        409,
        "ALREADY_COMPLETED",
      );
    }

    if (appointment.status === "CANCELLED") {
      throw new AppError(
        "Não é possível concluir um agendamento cancelado",
        409,
        "INVALID_STATUS_TRANSITION",
      );
    }

    return extraCents > 0
      ? schedulingRepository.updateStatus(
          id,
          "COMPLETED",
          appointment.priceCents + extraCents,
        )
      : schedulingRepository.updateStatus(id, "COMPLETED");
  },

  /** Cliente não veio: só horário ainda em aberto (marcado ou confirmado). */
  async markNoShow(id: string) {
    const appointment = await loadOrFail(id);

    if (appointment.status === "NO_SHOW") {
      throw new AppError("Falta já registrada", 409, "ALREADY_NO_SHOW");
    }

    if (
      appointment.status !== "SCHEDULED" &&
      appointment.status !== "CONFIRMED"
    ) {
      throw new AppError(
        "Só é possível registrar falta em um horário em aberto",
        409,
        "INVALID_STATUS_TRANSITION",
      );
    }

    return schedulingRepository.updateStatus(id, "NO_SHOW");
  },

  async rescheduleAppointment(id: string, input: RescheduleAppointmentInput) {
    const appointment = await loadOrFail(id);

    if (
      appointment.status !== "SCHEDULED" &&
      appointment.status !== "CONFIRMED"
    ) {
      throw new AppError(
        "Só é possível reagendar um agendamento ativo",
        409,
        "INVALID_STATUS_TRANSITION",
      );
    }

    const employeeId = input.employeeId ?? appointment.employeeId;
    const employees = await loadEligibleEmployees(
      appointment.serviceId,
      employeeId,
    );

    const config = await loadConfig();
    const startAt = input.startAt;
    const endAt = new Date(
      startAt.getTime() + appointment.durationMinutes * MINUTE_MS,
    );

    const context = await buildContext({
      config,
      day: getCalendarDay(startAt, config.timezone),
      durationMinutes: appointment.durationMinutes,
      employees,
    });

    assertBookable(context, {
      employeeId,
      startAt,
      endAt,
      ignoreAppointmentId: id,
    });

    const rescheduled = await schedulingRepository.reschedule(
      id,
      {
        employeeId,
        startAt,
        endAt,
      },
      config.bufferMinutes,
    );

    if (!rescheduled) {
      const conflict = violationErrors.APPOINTMENT_CONFLICT;
      throw new AppError(
        conflict.message,
        conflict.status,
        "APPOINTMENT_CONFLICT",
      );
    }

    return rescheduled;
  },
};
