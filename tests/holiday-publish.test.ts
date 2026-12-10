import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createDefaultTestState } from "@/lib/test-state";
import { generateDefaultShifts, type SchedulePeriod } from "@/lib/demo-data";

const loadModule = createRequire(import.meta.url);

test("publication API enforces holiday closures and custom hours, and publishes a valid holiday schedule", async (t) => {
  const state = createDefaultTestState();
  state.workspaceVersion = 10;
  state.period = { ...state.period, id: "december", startDate: "2026-12-16", endDate: "2026-12-31",
    mallHoursOverrides: { "2026-12-25": { closed: true }, "2026-12-26": { openTime: "08:00", closeTime: "16:00" } } };
  state.availability = [];
  let writes = 0;
  let emails = 0;
  let latest = structuredClone(state);
  function replace(path: string, exports: object) {
    const id = loadModule.resolve(path);
    loadModule(id);
    const cached = loadModule.cache[id]!;
    const original = cached.exports;
    cached.exports = exports;
    t.after(() => { cached.exports = original; });
  }
  replace("../src/lib/access", { getCurrentAccess: async () => ({ role: "manager", storeId: "test", email: state.people[0].email }), normalizeEmail: (value: string) => value.toLowerCase() });
  const realWorkspace = loadModule("../src/lib/workspace-state");
  replace("../src/lib/workspace-state", { ...realWorkspace, readWorkspaceState: async () => structuredClone(state),
    writeWorkspaceState: async (_store: string, value: typeof state) => { writes++; latest = value; return value; },
    updateWorkspaceState: async (_store: string, _run: string, update: (value: typeof state) => typeof state) => update(latest) });
  replace("../src/lib/prisma", { prisma: { auditLog: { create: async () => ({}) } } });
  replace("../src/lib/schedule-notifications", { sendPublishedScheduleNotifications: async () => { emails++; return []; } });
  const routeId = loadModule.resolve("../src/app/api/schedule/publish/route");
  const { POST } = loadModule(routeId);
  t.after(() => { delete loadModule.cache[routeId]; });
  const publish = (shifts: typeof state.shifts, period: SchedulePeriod = state.period) => POST(new Request("http://localhost/api/schedule/publish", {
    method: "POST", body: JSON.stringify({ uatRunId: state.uatRunId, workspaceVersion: 10, period, shifts })
  }));
  for (const [date, startTime, endTime] of [["2026-12-25", "10:00", "16:00"], ["2026-12-26", "15:15", "21:15"], ["2026-12-26", "07:30", "12:00"], ["2027-01-01", "10:00", "16:00"]]) {
    const response = await publish([{ id: "bad", schedulePeriodId: state.period.id, date, startTime, endTime, externalAssigneeName: "Cover" }]);
    assert.equal(response.status, 400);
    assert((await response.json()).issues.some((issue: { code: string }) => issue.code === "mall_hours_conflict"));
  }
  const valid = generateDefaultShifts(state.period).map((shift) => ({ ...shift, externalAssigneeName: "Cover" }));
  const invalidOverride = await publish(valid, { ...state.period, mallHoursOverrides: { "2026-12-26": { openTime: "16:00", closeTime: "08:00" } } });
  assert.equal(invalidOverride.status, 400);
  assert.match((await invalidOverride.json()).error, /valid mall hours/);
  assert.equal(writes, 0);
  assert.equal(emails, 0);
  assert.equal(valid.some((shift) => shift.date === "2026-12-25"), false);
  const published = await publish(valid);
  assert.equal(published.status, 200);
  const body = await published.json();
  assert.equal(body.state.period.status, "published");
  assert.deepEqual(body.state.period.mallHoursOverrides, state.period.mallHoursOverrides);
  assert.equal(body.state.shifts.some((shift: { date: string }) => shift.date === "2026-12-25"), false);
  assert.equal(writes, 1);
  assert.equal(emails, 1);
  const emptyOpen = await publish([]);
  assert.equal(emptyOpen.status, 400);
  const allClosed = { ...state.period, mallHoursOverrides: Object.fromEntries(
    Array.from({ length: 16 }, (_, index) => [`2026-12-${16 + index}`, { closed: true as const }])
  ) };
  const emptyHoliday = await publish([], allClosed);
  assert.equal(emptyHoliday.status, 200);
});
