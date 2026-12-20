import { z } from 'zod';

const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440, weeks: 10080 } as const;
export type ReminderUnit = keyof typeof UNIT_MINUTES;

export const MAX_REMINDER_MINUTES = 365 * 1440;

/**
 * Flexible reminder specification. Either give raw minutes
 *   { "offsetMinutes": 90 }
 * or a human friendly amount + unit
 *   { "amount": 2, "unit": "weeks" }
 * Both mean "this long BEFORE the event starts".
 */
export const reminderSpecSchema = z
  .object({
    offsetMinutes: z.number().int().positive().optional(),
    amount: z.number().int().positive().optional(),
    unit: z.enum(['minutes', 'hours', 'days', 'weeks']).optional(),
  })
  .refine((v) => v.offsetMinutes !== undefined || (v.amount !== undefined && v.unit !== undefined), {
    message: 'Provide either offsetMinutes, or both amount and unit',
  })
  .refine((v) => specToMinutes(v) <= MAX_REMINDER_MINUTES, {
    message: 'Reminder cannot be more than 365 days before the event',
  });

export type ReminderSpec = z.infer<typeof reminderSpecSchema>;

export function specToMinutes(spec: { offsetMinutes?: number; amount?: number; unit?: ReminderUnit }): number {
  if (spec.offsetMinutes !== undefined) return spec.offsetMinutes;
  return (spec.amount ?? 0) * UNIT_MINUTES[spec.unit ?? 'minutes'];
}

/** Dedupes and sorts (largest lead time first) a list of reminder specs into minute offsets. */
export function normalizeOffsets(specs: ReminderSpec[] | undefined): number[] {
  const set = new Set((specs ?? []).map(specToMinutes));
  return [...set].sort((a, b) => b - a);
}

export function remindAtFor(startsAt: Date, offsetMinutes: number): Date {
  return new Date(startsAt.getTime() - offsetMinutes * 60_000);
}

/** 1500 -> "1 day, 1 hour" style label used in emails/responses. */
export function describeOffset(minutes: number): string {
  const parts: string[] = [];
  let rest = minutes;
  for (const [label, size] of [
    ['week', 10080],
    ['day', 1440],
    ['hour', 60],
    ['minute', 1],
  ] as const) {
    const n = Math.floor(rest / size);
    if (n > 0) {
      parts.push(`${n} ${label}${n > 1 ? 's' : ''}`);
      rest -= n * size;
    }
  }
  return parts.join(', ') || '0 minutes';
}

export const nairaToKobo = (naira: number) => Math.round(naira * 100);
export const koboToNaira = (kobo: number) => kobo / 100;
