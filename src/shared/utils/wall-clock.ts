import { formatCalendarDay, getZonedParts } from "./timezone";

const WEEKDAYS = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
] as const;

export function weekdayOf(dayOfWeek: number): string {
  return WEEKDAYS[dayOfWeek] ?? "";
}

// Data, dia da semana e hora no fuso da empresa, como o n8n fala com o cliente.
export function wallClock(instant: Date, timezone: string) {
  const parts = getZonedParts(instant, timezone);
  const hours = String(Math.floor(parts.minuteOfDay / 60)).padStart(2, "0");
  const minutes = String(parts.minuteOfDay % 60).padStart(2, "0");

  return {
    date: formatCalendarDay(parts),
    weekday: weekdayOf(parts.dayOfWeek),
    time: `${hours}:${minutes}`,
  };
}
