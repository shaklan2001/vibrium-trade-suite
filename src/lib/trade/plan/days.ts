/** Whole-day arithmetic on ISO days (YYYY-MM-DD), in UTC. */
import type { IsoDay } from "./types";

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const ms = (day: IsoDay) => Date.parse(`${day}T00:00:00Z`);

export function addDays(day: IsoDay, n: number): IsoDay {
  return new Date(ms(day) + n * DAY).toISOString().slice(0, 10);
}

/** A real calendar day in YYYY-MM-DD form ("2026-02-30" is not). */
export function isIsoDay(value: unknown): value is IsoDay {
  return typeof value === "string" && ISO.test(value) && !Number.isNaN(ms(value)) && addDays(value, 0) === value;
}

/** a − b, in days. */
export function daysBetween(a: IsoDay, b: IsoDay): number {
  return Math.round((ms(a) - ms(b)) / DAY);
}

/** The day part of an ISO day or timestamp. */
export const dayOf = (stamp: string): IsoDay => stamp.slice(0, 10);

/** "2026-01-19" → "19 Jan" */
export function dayLabel(day: IsoDay): string {
  const d = new Date(ms(day));
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
