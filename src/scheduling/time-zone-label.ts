import type { DateTime } from "luxon";

function formatOffsetDifference(offsetMinutes: number): string {
  if (offsetMinutes === 0) {
    return "МСК";
  }

  const sign = offsetMinutes > 0 ? "+" : "-";
  const absoluteMinutes = Math.abs(offsetMinutes);
  const hours = Math.floor(absoluteMinutes / 60);
  const minutes = absoluteMinutes % 60;
  return minutes === 0
    ? `МСК${sign}${hours}`
    : `МСК${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

export function formatTimeZoneLabel(localDateTime: DateTime<true>): string {
  const moscowOffset = localDateTime.setZone("Europe/Moscow").offset;
  return `${localDateTime.zoneName} (${formatOffsetDifference(localDateTime.offset - moscowOffset)})`;
}
