import { EventType } from "../types/prisma.js";
import { prisma } from "../config/prisma.js";

export const ALL_EVENT_TYPES = [
  "BARAT",
  "WALIMA",
  "MEHNDI",
  "ENGAGEMENT",
  "PARTY",
  "CORPORATE",
  "OTHER",
] as const;

export type AppEventType = (typeof ALL_EVENT_TYPES)[number];

const NATIVE_PRISMA_EVENT_TYPES = new Set<string>(["BARAT", "WALIMA", "MEHNDI", "OTHER"]);

export function toPrismaEventType(val?: string | null): EventType {
  if (val && NATIVE_PRISMA_EVENT_TYPES.has(val)) {
    return val as EventType;
  }
  return EventType.OTHER;
}

export async function saveEventTypeLabel(bookingId: string, eventType?: string | null): Promise<void> {
  if (!eventType) return;
  await prisma.booking.update({
    where: { id: bookingId },
    data: { eventTypeLabel: eventType },
  });
}

export async function getEventTypeLabelsByBookingIds(
  bookingIds: string[]
): Promise<Record<string, string>> {
  if (!bookingIds || bookingIds.length === 0) return {};
  const rows = await prisma.booking.findMany({
    where: { id: { in: bookingIds }, eventTypeLabel: { not: null } },
    select: { id: true, eventTypeLabel: true },
  });
  const map: Record<string, string> = {};
  for (const row of rows) {
    if (row.eventTypeLabel) {
      map[row.id] = row.eventTypeLabel;
    }
  }
  return map;
}
