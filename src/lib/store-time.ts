const ALBERTA_PERMANENT_TIME_START = Date.parse("2026-11-01T08:00:00Z");

export function storeTimeZoneForDate(date: Date, timeZone: string) {
  // Alberta remains at UTC-6 after November 1, 2026. Older Node/browser ICU
  // databases still fall back to UTC-7; use an established fixed-offset zone.
  // https://www.alberta.ca/albertas-new-time-system-abt
  return timeZone === "America/Edmonton" && date.getTime() >= ALBERTA_PERMANENT_TIME_START
    ? "Etc/GMT+6" // IANA Etc/GMT signs are reversed: +6 means UTC-6.
    : timeZone;
}
