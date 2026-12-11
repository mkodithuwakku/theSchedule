import assert from "node:assert/strict";
import test from "node:test";
import { scheduleLocalMinute, shiftTimeStatus } from "@/lib/shift-timing";
import { dateInTimeZone } from "@/lib/schedule-rollout";

const zone = "America/Edmonton";
const shift = { date: "2026-12-10", startTime: "13:00", endTime: "21:15" };

test("upcoming shifts exclude previous days and today's started or ended shifts", () => {
  const now = scheduleLocalMinute(new Date("2026-12-10T18:00:00Z"), zone);
  assert.equal(now, "2026-12-10T12:00");
  for (const date of ["2026-12-01", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]) {
    assert.equal(shiftTimeStatus({ ...shift, date }, now), "past");
  }
  assert.equal(shiftTimeStatus({ ...shift, startTime: "09:00", endTime: "11:30" }, now), "past");
  assert.equal(shiftTimeStatus({ ...shift, startTime: "11:00" }, now), "in_progress");
  assert.equal(shiftTimeStatus(shift, now), "upcoming");
  assert.equal(shiftTimeStatus({ ...shift, date: "2026-12-11" }, now), "upcoming");
});

test("statuses change at the scheduled start and end, including local midnight", () => {
  assert.equal(shiftTimeStatus(shift, "2026-12-10T12:59"), "upcoming");
  assert.equal(shiftTimeStatus(shift, "2026-12-10T13:00"), "in_progress");
  assert.equal(shiftTimeStatus(shift, "2026-12-10T21:14"), "in_progress");
  assert.equal(shiftTimeStatus(shift, "2026-12-10T21:15"), "past");
  assert.equal(scheduleLocalMinute(new Date("2026-12-11T06:00:00Z"), zone), "2026-12-11T00:00");
  assert.equal(shiftTimeStatus(shift, "2026-12-11T00:00"), "past");
});

test("store time respects Edmonton's date and daylight saving independently of the device", () => {
  assert.equal(scheduleLocalMinute(new Date("2026-12-11T01:00:00Z"), zone), "2026-12-10T19:00");
  assert.equal(scheduleLocalMinute(new Date("2026-03-08T08:59:00Z"), zone), "2026-03-08T01:59");
  assert.equal(scheduleLocalMinute(new Date("2026-03-08T09:00:00Z"), zone), "2026-03-08T03:00");
  assert.equal(scheduleLocalMinute(new Date("2026-11-01T07:30:00Z"), zone), "2026-11-01T01:30");
  assert.equal(scheduleLocalMinute(new Date("2026-11-01T08:30:00Z"), zone), "2026-11-01T02:30");
  assert.equal(scheduleLocalMinute(new Date("2025-11-02T07:30:00Z"), zone), "2025-11-02T01:30");
  assert.equal(scheduleLocalMinute(new Date("2025-11-02T08:30:00Z"), zone), "2025-11-02T01:30");
});

test("the shared UAT date keeps the store's current wall time without rewriting shifts", () => {
  const original = structuredClone(shift);
  const simulated = scheduleLocalMinute(new Date("2026-12-10T18:00:00Z"), zone, "2026-12-11");
  assert.equal(simulated, "2026-12-11T12:00");
  assert.equal(shiftTimeStatus(shift, simulated), "past");
  assert.deepEqual(shift, original);
});

test("server dates and shift clocks agree at Alberta Time midnight after the 2026 transition", () => {
  const beforeMidnight = new Date("2026-12-11T05:59:00Z");
  const midnight = new Date("2026-12-11T06:00:00Z");
  assert.equal(dateInTimeZone(beforeMidnight, zone), "2026-12-10");
  assert.equal(dateInTimeZone(midnight, zone), "2026-12-11");
  assert.equal(scheduleLocalMinute(beforeMidnight, zone).slice(0, 10), dateInTimeZone(beforeMidnight, zone));
  assert.equal(scheduleLocalMinute(midnight, zone).slice(0, 10), dateInTimeZone(midnight, zone));
});

test("the Alberta compatibility rule preserves other store timezones", () => {
  const now = new Date("2026-12-10T19:00:00Z");
  assert.equal(scheduleLocalMinute(now, "UTC"), "2026-12-10T19:00");
  assert.equal(scheduleLocalMinute(now, "Asia/Tokyo"), "2026-12-11T04:00");
});
