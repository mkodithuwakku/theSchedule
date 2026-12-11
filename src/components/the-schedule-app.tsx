"use client";

import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  Clock,
  Download,
  FileText,
  LogOut,
  Mail,
  Moon,
  Plus,
  Printer,
  RefreshCw,
  Repeat2,
  Send,
  Settings,
  ShieldCheck,
  Sun,
  UserPlus,
  Users,
  X
} from "lucide-react";
import { signOut } from "next-auth/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { allWorkspaceShifts, assignWorkspaceShifts, publishedScheduleWindows, createNextSchedulePeriod } from "@/lib/schedule-progression";
import { pendingCoverageForShift } from "@/lib/coverage-policy";
import { mallHoursForDate, updateMallHours, validTimeRange } from "@/lib/schedule-hours";
import { isEntireScheduleClosed, regularMallHoursForDate, type MallHours } from "@/lib/mall-hours";
import { scheduleLocalMinute, shiftTimeStatus } from "@/lib/shift-timing";
import { correctWorkedShift } from "@/lib/worked-shift-correction";
import type { AppAccess } from "@/lib/access-shared";
import { actionNotificationEmail, ownerAlertEmail } from "@/lib/email-templates";
import { availabilityReminderDate, dateInTimeZone } from "@/lib/schedule-rollout";
import { shouldSuppressShiftNotification } from "@/lib/shift-notification-policy";
import {
  type AuditEntry,
  type AvailabilitySubmission,
  type CoverageRequest,
  type Employee,
  type SchedulePeriod,
  type Shift,
  type SwapRequest,
  type Unavailability,
  type UnavailableType,
  buildHoursCsv,
  calculateHours,
  availabilitySubmissions,
  coverageRequests,
  employees,
  formatTime,
  generateDefaultShifts,
  getDatesInPeriod,
  getDayName,
  initialAuditLog,
  initialShifts,
  isEmployeeUnavailable,
  schedulePeriod,
  shiftDurationHours,
  shiftTemplates,
  swapRequests,
  store,
  storeHours,
  templatePatternForDate,
  toMinutes,
  type NotificationEntry
} from "@/lib/demo-data";
import {
  autoAssignDraftShifts,
  getScheduleBlockingIssues,
  isEmployeeAssignedOnDate,
  isShiftFilled,
  type ScheduleBlockingIssue
} from "@/lib/schedule-builder";
import {
  DEFAULT_UAT_RUN_ID,
  STORAGE_KEY,
  TEST_TODAY,
  type InviteAcceptance,
  type ArchivedSchedule,
  type DayProgressionState,
  type StoredTestState,
  type ThemePreference,
  type UatIssue,
  type UatIssueCategory,
  type UserPreference
} from "@/lib/test-state-shared";
import {
  UAT_CHECKLIST_GROUPS,
  UAT_CHECKLIST_ITEMS,
  type UatCheckStatus
} from "@/lib/uat-checklist";
import {
  GUIDED_UAT_ACCOUNTS,
  GUIDED_UAT_PHASES,
  GUIDED_UAT_STEPS
} from "@/lib/guided-uat";
import { CLEAN_RUN_CONFIRMATION } from "@/lib/uat-reset-shared";
import {
  RESTORE_WORKSPACE_CONFIRMATION,
  type WorkspaceBackupStatus
} from "@/lib/workspace-backup-shared";
import {
  hasWorkspaceStateChanged,
  MANAGER_WORKSPACE_REFRESH_MS,
  EMPLOYEE_WORKSPACE_REFRESH_MS,
  WORKSPACE_SAVE_DEBOUNCE_MS,
  workspaceStateFingerprint
} from "@/lib/workspace-sync";

import { createWorkspacePoller } from "@/lib/workspace-polling";
import { DEFAULT_WORKSPACE_VIEW, workspaceViewUrl, type WorkspaceView, type WorkspaceViewState } from "@/lib/workspace-view";

type TabId =
  | "dashboard"
  | "employees"
  | "availability"
  | "builder"
  | "requests"
  | "reports"
  | "settings"
  | "uat-plan"
  | "issues"
  | "notifications"
  | "my-shifts"
  | "team"
  | "submit";

type EmployeeForm = {
  firstName: string;
  lastName: string;
  email: string;
};

type PersistenceStatus = "loading" | "saving" | "saved" | "local" | "error";
type ScenarioPreset = "fresh" | "availability" | "draft" | "published";
type DayProgressionAction = "start_next_cycle" | "advance_day" | "jump_to_reminder" | "stop_simulation";

const issueCategories: Array<{ id: UatIssueCategory; label: string }> = [
  { id: "ui", label: "UI" },
  { id: "calendar", label: "Calendar" },
  { id: "availability", label: "Availability" },
  { id: "schedule_builder", label: "Schedule builder" },
  { id: "notifications", label: "Notifications" },
  { id: "employee_invite", label: "Employee invite" },
  { id: "mobile", label: "Mobile" },
  { id: "other", label: "Other" }
];

const buttonBase =
  "inline-flex h-9 items-center justify-center gap-2 rounded-md border px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50";
const inputBase =
  "h-9 w-full rounded-md border border-line bg-white px-3 text-sm text-ink shadow-sm placeholder:text-ink/35";
const DEFAULT_AUDIT_LOG: AuditEntry[] = [
  {
    ...initialAuditLog[0],
    summary: `Test run opened on ${TEST_TODAY}, before the ${schedulePeriod.releaseDate} release.`
  }
];

function cx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function parseLocalDate(date: string) {
  return new Date(`${date}T12:00:00`);
}

function dateToIso(date: Date) {
  return date.toISOString().slice(0, 10);
}

function shortDayLabel(date: string) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short" }).format(parseLocalDate(date));
}

function weekdayLong(date: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(parseLocalDate(date));
}

function employeeNameParts(name: string): Pick<EmployeeForm, "firstName" | "lastName"> {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] ?? "", lastName: "" };
  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts.at(-1) ?? ""
  };
}

function employeeFullName(form: EmployeeForm) {
  return `${form.firstName.trim()} ${form.lastName.trim()}`.trim();
}

function isValidTimeRange(startTime?: string, endTime?: string) {
  if (!startTime || !endTime) return false;
  return toMinutes(endTime) > toMinutes(startTime);
}

function sortUnavailableEntries(entries: Unavailability[]) {
  return [...entries].sort((a, b) => `${a.date}${a.startTime ?? ""}`.localeCompare(`${b.date}${b.startTime ?? ""}`));
}

function addDays(date: string, days: number) {
  const next = parseLocalDate(date);
  next.setDate(next.getDate() + days);
  return dateToIso(next);
}

function availabilityDeadlineForReleaseDate(releaseDate: string) {
  return addDays(releaseDate, -2);
}

function buildCalendarWeeks(
  period: SchedulePeriod,
  shiftsByDate: Array<{ date: string; shifts: Shift[] }>
) {
  const shiftsByDateMap = new Map(shiftsByDate.map((entry) => [entry.date, entry.shifts]));
  const periodStart = parseLocalDate(period.startDate);
  const periodEnd = parseLocalDate(period.endDate);
  const cursor = new Date(periodStart);
  cursor.setDate(cursor.getDate() - cursor.getDay());

  const calendarEnd = new Date(periodEnd);
  calendarEnd.setDate(calendarEnd.getDate() + (6 - calendarEnd.getDay()));

  const weeks: Array<
    Array<{
      date: string;
      inPeriod: boolean;
      mallHours: MallHours;
      customMallHours: boolean;
      shifts: Shift[];
    }>
  > = [];

  while (cursor <= calendarEnd) {
    const week = [];
    for (let index = 0; index < 7; index += 1) {
      const date = dateToIso(cursor);
      week.push({
        date,
        mallHours: mallHoursForDate(period, date),
        customMallHours: !!period.mallHoursOverrides?.[date],
        inPeriod: cursor >= periodStart && cursor <= periodEnd,
        shifts: shiftsByDateMap.get(date) ?? []
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }

  return weeks;
}

function sanitizeFilename(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "schedule";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function bytesFromString(value: string) {
  return Uint8Array.from(value, (char) => char.charCodeAt(0));
}

function bytesFromDataUrl(dataUrl: string) {
  const base64 = dataUrl.split(",")[1] ?? "";
  const binary = window.atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function concatBytes(chunks: Uint8Array[]) {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  chunks.forEach((chunk) => {
    output.set(chunk, offset);
    offset += chunk.length;
  });
  return output;
}

function buildPdfFromJpeg(jpegBytes: Uint8Array, widthPx: number, heightPx: number) {
  const widthPt = Math.max(1, Math.round(widthPx * 0.75));
  const heightPt = Math.max(1, Math.round(heightPx * 0.75));
  const objects: Uint8Array[] = [];

  const content = `q\n${widthPt} 0 0 ${heightPt} 0 0 cm\n/Im0 Do\nQ\n`;
  objects.push(bytesFromString("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"));
  objects.push(bytesFromString("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"));
  objects.push(bytesFromString(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>\nendobj\n`));
  objects.push(bytesFromString(`4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`));
  objects.push(concatBytes([
    bytesFromString(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`),
    jpegBytes,
    bytesFromString("\nendstream\nendobj\n")
  ]));

  const chunks: Uint8Array[] = [bytesFromString("%PDF-1.4\n")];
  const offsets = [0];
  objects.forEach((object) => {
    offsets.push(chunks.reduce((total, chunk) => total + chunk.length, 0));
    chunks.push(object);
  });
  const xrefOffset = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const xrefRows = offsets
    .map((offset, index) => (index === 0 ? "0000000000 65535 f \n" : `${String(offset).padStart(10, "0")} 00000 n \n`))
    .join("");
  chunks.push(bytesFromString(`xref\n0 ${objects.length + 1}\n${xrefRows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`));

  return new Blob([concatBytes(chunks)], { type: "application/pdf" });
}

function shiftAssigneeLabel(shift: Shift, people: Employee[]) {
  return shift.externalAssigneeName?.trim() || people.find((employee) => employee.id === shift.employeeId)?.name || "Unassigned";
}

function drawRoundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(x + width - radius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + radius);
  context.lineTo(x + width, y + height - radius);
  context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  context.lineTo(x + radius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - radius);
  context.lineTo(x, y + radius);
  context.quadraticCurveTo(x, y, x + radius, y);
  context.closePath();
}

function drawText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number) {
  const trimmed = text.length > 42 ? `${text.slice(0, 39)}...` : text;
  context.fillText(trimmed, x, y, maxWidth);
}

function renderScheduleCanvas(title: string, calendarWeeks: ReturnType<typeof buildCalendarWeeks>, people: Employee[]) {
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const width = 1400;
  const headerHeight = 92;
  const dayHeaderHeight = 34;
  const cellWidth = width / 7;
  const cellHeight = 190;
  const height = headerHeight + dayHeaderHeight + calendarWeeks.length * cellHeight + 28;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Unable to create schedule export.");
  context.scale(scale, scale);

  context.fillStyle = "#f6f8fc";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#ffffff";
  drawRoundedRect(context, 18, 18, width - 36, height - 36, 8);
  context.fill();
  context.strokeStyle = "#d7dee8";
  context.lineWidth = 1;
  context.stroke();

  context.fillStyle = "#141822";
  context.font = "800 26px Arial, sans-serif";
  context.fillText(title, 42, 54);
  context.font = "600 14px Arial, sans-serif";
  context.fillStyle = "#667085";
  context.fillText("The Schedule", 42, 78);

  const weekdayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  context.fillStyle = "#0f62a3";
  context.fillRect(18, headerHeight, width - 36, dayHeaderHeight);
  weekdayLabels.forEach((label, index) => {
    context.fillStyle = "#ffffff";
    context.font = "800 13px Arial, sans-serif";
    context.fillText(label.toUpperCase(), 34 + index * cellWidth, headerHeight + 22);
  });

  calendarWeeks.forEach((week, weekIndex) => {
    week.forEach((day, dayIndex) => {
      const x = 18 + dayIndex * cellWidth;
      const y = headerHeight + dayHeaderHeight + weekIndex * cellHeight;
      context.fillStyle = day.inPeriod ? "#ffffff" : "#f1f4f8";
      context.fillRect(x, y, cellWidth, cellHeight);
      context.strokeStyle = "#d7dee8";
      context.strokeRect(x, y, cellWidth, cellHeight);

      context.fillStyle = day.inPeriod ? "#141822" : "#98a2b3";
      context.font = "800 16px Arial, sans-serif";
      context.fillText(shortDayLabel(day.date), x + 12, y + 24);

      if (day.inPeriod) {
        context.fillStyle = "#667085";
        context.font = "600 11px Arial, sans-serif";
        drawText(context, day.mallHours.closed ? "Holiday / closed" : `${formatTime(day.mallHours.openTime)}-${formatTime(day.mallHours.closeTime)}`, x + 12, y + 40, cellWidth - 24);
      }

      day.shifts.slice(0, 4).forEach((shift, shiftIndex) => {
        const chipY = y + 48 + shiftIndex * 31;
        context.fillStyle = shift.employeeId || shift.externalAssigneeName ? "#e9f8f5" : "#f6f8fc";
        drawRoundedRect(context, x + 10, chipY, cellWidth - 20, 27, 6);
        context.fill();
        context.strokeStyle = shift.externalAssigneeName ? "#f5ab45" : shift.employeeId ? "#6dd78d" : "#d7dee8";
        context.stroke();

        context.fillStyle = "#141822";
        context.font = "800 11px Arial, sans-serif";
        drawText(context, `${formatTime(shift.startTime)}-${formatTime(shift.endTime)}`, x + 18, chipY + 11, cellWidth - 36);
        context.fillStyle = "#475467";
        context.font = "600 11px Arial, sans-serif";
        drawText(context, shiftAssigneeLabel(shift, people), x + 18, chipY + 23, cellWidth - 36);
      });

      if (day.shifts.length > 4) {
        context.fillStyle = "#667085";
        context.font = "700 11px Arial, sans-serif";
        context.fillText(`+${day.shifts.length - 4} more`, x + 14, y + 180);
      }
    });
  });

  return canvas;
}

async function downloadScheduleSnapshot(title: string, calendarWeeks: ReturnType<typeof buildCalendarWeeks>, people: Employee[], format: "png" | "pdf") {
  await document.fonts?.ready;
  const canvas = renderScheduleCanvas(title, calendarWeeks, people);
  const filename = sanitizeFilename(title);

  if (format === "png") {
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, `${filename}.png`);
    }, "image/png");
    return;
  }

  const jpegUrl = canvas.toDataURL("image/jpeg", 0.94);
  downloadBlob(buildPdfFromJpeg(bytesFromDataUrl(jpegUrl), canvas.width, canvas.height), `${filename}.pdf`);
}

function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "good" | "warn" | "danger" }) {
  return (
    <span
      className={cx(
        "inline-flex min-h-6 items-center rounded-md border px-2 text-xs font-semibold",
        tone === "neutral" && "border-line bg-white text-ink",
        tone === "good" && "border-approve/30 bg-approve/10 text-approve",
        tone === "warn" && "border-warn/35 bg-warn/10 text-warn",
        tone === "danger" && "border-red-500/40 bg-red-500/10 text-danger"
      )}
    >
      {children}
    </span>
  );
}

function Button({
  children,
  variant = "primary",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
}) {
  return (
    <button
      className={cx(
        buttonBase,
        variant === "primary" && "border-brand bg-brand text-white hover:bg-brand/90",
        variant === "secondary" && "border-line bg-white text-ink hover:bg-paper",
        variant === "danger" && "border-red-600 bg-red-600 text-white hover:bg-red-700",
        variant === "ghost" && "border-transparent bg-transparent text-ink hover:bg-paper",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

function Field({
  label,
  children
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1 text-xs font-semibold uppercase tracking-normal text-ink/60">
      {label}
      {children}
    </label>
  );
}

function Section({
  title,
  icon,
  action,
  children,
  className,
  captureRef
}: {
  title: string;
  icon: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  captureRef?: React.RefObject<HTMLElement | null>;
}) {
  return (
    <section ref={captureRef} className={cx("print-surface min-w-0 rounded-lg border border-line bg-white shadow-panel", className)}>
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-mall/10 text-mall">{icon}</span>
          <h2 className="truncate text-base font-bold text-ink">{title}</h2>
        </div>
        {action ? <div className="no-export">{action}</div> : null}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function ScheduleErrors({ issues, onSelectShift }: {
  issues: ScheduleBlockingIssue[];
  onSelectShift: (shiftId: string) => void;
}) {
  const collapsible = issues.length > 3;
  const Container = collapsible ? "details" : "div";
  const Heading = collapsible ? "summary" : "div";

  return (
    <Section title="Schedule Errors" icon={<AlertTriangle size={18} />}>
      <Container className="group rounded-lg border border-warn bg-warn/10 p-4">
        <Heading className={cx("flex flex-wrap items-center justify-between gap-2 font-black text-warn", collapsible && "cursor-pointer list-none rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-mall [&::-webkit-details-marker]:hidden")}>
          <span>Resolve {issues.length} blocking error{issues.length === 1 ? "" : "s"} before publishing</span>
          {collapsible && (
            <span className="flex items-center gap-2 text-sm">
              <span className="group-open:hidden">Show errors</span>
              <span className="hidden group-open:inline">Hide errors</span>
              <ChevronDown size={18} aria-hidden="true" className="transition-transform group-open:rotate-180" />
            </span>
          )}
        </Heading>
        <p className="mt-1 text-sm text-ink/70">
          Review highlighted shifts for valid mall hours and assignments. Auto-complete leaves slots empty when their times are outside mall hours or no eligible employee remains. Fix the times, choose an available employee, or enter manual cover as appropriate.
        </p>
        <div className={cx("mt-3 grid gap-2", collapsible && "max-h-80 overflow-y-auto pr-1")}>
          {issues.map((issue, index) => (
            <button
              className="rounded-md border border-warn/40 bg-white p-3 text-left text-sm font-semibold text-ink transition hover:border-warn"
              key={`${issue.code}:${issue.shiftId}:${index}`}
              onClick={() => onSelectShift(issue.shiftId)}
              type="button"
            >
              <span className="mr-2 font-black text-warn">Error</span>
              {issue.message}
            </button>
          ))}
        </div>
      </Container>
    </Section>
  );
}

function Metric({
  label,
  value,
  detail,
  tone = "neutral"
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "neutral" | "good" | "warn";
}) {
  return (
    <div className="rounded-lg border border-line bg-white p-4 shadow-panel">
      <div className="text-xs font-semibold uppercase tracking-normal text-ink/55">{label}</div>
      <div className={cx("mt-2 text-2xl font-black", tone === "good" && "text-approve", tone === "warn" && "text-warn")}>
        {value}
      </div>
      <div className="mt-1 text-sm text-ink/65">{detail}</div>
    </div>
  );
}

function ScheduleExportButtons({
  title,
  calendarWeeks,
  people
}: {
  title: string;
  calendarWeeks: ReturnType<typeof buildCalendarWeeks>;
  people: Employee[];
}) {
  const [exporting, setExporting] = useState<"png" | "pdf" | null>(null);

  async function exportSchedule(format: "png" | "pdf") {
    setExporting(format);
    try {
      await downloadScheduleSnapshot(title, calendarWeeks, people, format);
    } catch {
      window.alert("The schedule export could not be created. Try again after the schedule finishes rendering.");
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => void exportSchedule("png")} disabled={exporting !== null}>
        <Download size={16} />
        {exporting === "png" ? "Exporting" : "Image"}
      </Button>
      <Button variant="secondary" onClick={() => void exportSchedule("pdf")} disabled={exporting !== null}>
        <FileText size={16} />
        {exporting === "pdf" ? "Exporting" : "PDF"}
      </Button>
    </div>
  );
}

export function TheScheduleApp({
  currentUser,
  activeMemberEmails
}: {
  currentUser: AppAccess;
  activeMemberEmails: string[];
}) {
  const isManager = currentUser.role === "manager";
  const isDevelopmentTestMode = process.env.NODE_ENV !== "production";
  const [clockNow, setClockNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [mode, setMode] = useState<"manager" | "employee">(isManager ? "manager" : "employee");
  const [activeTab, setActiveTab] = useState<TabId>("dashboard");
  const [people, setPeople] = useState<Employee[]>([{
    id: `account_${currentUser.userId}`, name: currentUser.name, email: currentUser.email,
    role: currentUser.role, active: true
  }]);
  const [uatRunId, setUatRunId] = useState(DEFAULT_UAT_RUN_ID);
  const [period, setPeriod] = useState<SchedulePeriod>(schedulePeriod);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [availability, setAvailability] = useState<AvailabilitySubmission[]>([]);
  const [coverage, setCoverage] = useState<CoverageRequest[]>([]);
  const [swaps, setSwaps] = useState<SwapRequest[]>([]);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [notifications, setNotifications] = useState<NotificationEntry[]>([]);
  const [availabilityDrafts, setAvailabilityDrafts] = useState<Record<string, Unavailability[]>>({});
  const [preferences, setPreferences] = useState<Record<string, UserPreference>>({});
  const [uatIssues, setUatIssues] = useState<UatIssue[]>([]);
  const [inviteAcceptances, setInviteAcceptances] = useState<InviteAcceptance[]>([]);
  const [uatChecklist, setUatChecklist] = useState<Record<string, UatCheckStatus>>({});
  const [dayProgression, setDayProgression] = useState<DayProgressionState>({
    enabled: false,
    currentDate: schedulePeriod.availabilityOpenAt,
    cycleNumber: 1
  });
  const [selectedPublishedPeriodId, setSelectedPublishedPeriodId] = useState("");
  const [selectedReportPeriodId, setSelectedReportPeriodId] = useState("");
  const [workedCorrection, setWorkedCorrection] = useState({ shiftId: "", employeeId: "", startTime: "", endTime: "", reason: "" });
  const [workedCorrectionMessage, setWorkedCorrectionMessage] = useState("");
  const [scheduleHistory, setScheduleHistory] = useState<ArchivedSchedule[]>([]);
  const [dayProgressionAction, setDayProgressionAction] = useState<DayProgressionAction | null>(null);
  const [dayProgressionMessage, setDayProgressionMessage] = useState("");
  const [hasLoadedStoredState, setHasLoadedStoredState] = useState(false);
  const [persistenceError, setPersistenceError] = useState("");
  const [serverActionPending, setServerActionPending] = useState(false);
  const [persistenceStatus, setPersistenceStatus] = useState<PersistenceStatus>("loading");
  const [testEmailStatus, setTestEmailStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [testEmailMessage, setTestEmailMessage] = useState("");
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);
  const [showOnlyUnassigned, setShowOnlyUnassigned] = useState(false);
  const [showIssueReporter, setShowIssueReporter] = useState(false);
  const [showPublishReview, setShowPublishReview] = useState(false);
  const [publishStatus, setPublishStatus] = useState<"idle" | "publishing" | "error">("idle");
  const [uatSearch, setUatSearch] = useState("");
  const [hidePassedUat, setHidePassedUat] = useState(false);
  const [cleanResetConfirmation, setCleanResetConfirmation] = useState("");
  const [cleanResetStatus, setCleanResetStatus] = useState<"idle" | "resetting" | "error">("idle");
  const [backupStatus, setBackupStatus] = useState<WorkspaceBackupStatus | null>(null);
  const [backupAction, setBackupAction] = useState<"idle" | "backing_up" | "restoring" | "error">("idle");
  const [restoreConfirmation, setRestoreConfirmation] = useState("");
  const [availabilityForm, setAvailabilityForm] = useState({
    date: period.startDate,
    unavailableType: "full_day" as UnavailableType,
    shiftTemplateId: "tpl_weekday_open",
    startTime: "09:00",
    endTime: "14:00",
    note: ""
  });
  const [swapForm, setSwapForm] = useState({
    requesterShiftId: "",
    targetShiftId: "",
    reason: ""
  });
  const [newEmployee, setNewEmployee] = useState<EmployeeForm>({
    firstName: "",
    lastName: "",
    email: ""
  });
  const [editingEmployeeId, setEditingEmployeeId] = useState<string | null>(null);
  const [savingEmployeeId, setSavingEmployeeId] = useState<string | null>(null);
  const [resendingInviteId, setResendingInviteId] = useState<string | null>(null);
  const [inviteActionFeedback, setInviteActionFeedback] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [employeeEdit, setEmployeeEdit] = useState<EmployeeForm>({
    firstName: "",
    lastName: "",
    email: ""
  });
  const [issueForm, setIssueForm] = useState({
    category: "ui" as UatIssueCategory,
    note: ""
  });
  const viewRef = useRef<WorkspaceView>({ ...DEFAULT_WORKSPACE_VIEW });
  const revisionTokenRef = useRef("");
  const [historyTotals, setHistoryTotals] = useState({ audit: 0, notifications: 0, schedules: 0 });
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<{ kind: keyof WorkspaceView; message: string } | null>(null);
  const lastSyncedStateRef = useRef<string | null>(null);
  const refreshRequestRef = useRef<AbortController | null>(null);
  const workspaceVersionRef = useRef<number | undefined>(undefined);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const saveBlockedRef = useRef(false);
  const serverActionRef = useRef(false);
  const unsavedSnapshotRef = useRef<StoredTestState | null>(null);
  const saveSequenceRef = useRef(0);
  const savePendingRef = useRef(false);
  const skipNextPersistenceRef = useRef(false);

  const nameFor = (id?: string) => id === "owner_alert" ? "Application Owner" : people.find((employee) => employee.id === id)?.name ?? "Unassigned";
  const signedInEmployee = people.find((employee) => employee.email.toLowerCase() === currentUser.email);
  const managerIdentity = isManager ? signedInEmployee : people.find((employee) => employee.role === "manager");
  const activeEmployee = signedInEmployee ?? {
    id: `account_${currentUser.userId}`,
    name: currentUser.name,
    email: currentUser.email,
    role: currentUser.role,
    active: true
  };
  const activeEmployees = people.filter((employee) => employee.active);
  const inactiveEmployeeIds = new Set(people.filter((employee) => !employee.active).map((employee) => employee.id));
  const visibleNotifications = notifications.filter((entry) => !entry.userId || !inactiveEmployeeIds.has(entry.userId));
  const visibleAuditLog = auditLog.filter((entry) => !inactiveEmployeeIds.has(entry.actorId) && !inactiveEmployeeIds.has(entry.entityId));
  const activeMemberEmailSet = new Set(activeMemberEmails.map((email) => email.toLowerCase()));
  const dates = useMemo(() => getDatesInPeriod(period), [period]);
  const shiftsByDate = useMemo(
    () =>
      dates.map((date) => ({
        date,
        shifts: shifts
          .filter((shift) => shift.date === date)
          .sort((a, b) => a.startTime.localeCompare(b.startTime))
      })),
    [dates, shifts]
  );
  const calendarWeeks = useMemo(() => buildCalendarWeeks(period, shiftsByDate), [period, shiftsByDate]);
  const finalHours = useMemo(() => calculateHours(people, shifts, false), [people, shifts]);
  const periodAvailability = availability.filter((submission) => submission.schedulePeriodId === period.id);
  const activeSubmission = periodAvailability.find((submission) => submission.userId === activeEmployee.id);
  const activeAvailabilityDraft = sortUnavailableEntries(availabilityDrafts[activeEmployee.id] ?? []);
  const submittedIds = new Set(periodAvailability.filter((submission) => submission.submittedAt).map((submission) => submission.userId));
  const hasAcceptedInvite = (employeeId: string) => inviteAcceptances.some((acceptance) => acceptance.employeeId === employeeId);
  const hasInviteSent = (employeeId: string) =>
    notifications.some((entry) => entry.type === "employee_invited" && entry.userId === employeeId);
  const inviteStatusFor = (employee: Employee) => {
    if (!employee.active) return "inactive" as const;
    // Employee responses contain only active members; their emails stay private.
    if (!isManager && employee.id !== activeEmployee.id && employee.active) return "active" as const;
    if (activeMemberEmailSet.has(employee.email.toLowerCase()) || hasAcceptedInvite(employee.id)) return "active" as const;
    if (hasInviteSent(employee.id) || employee.active) return "invited" as const;
    return "inactive" as const;
  };
  const activeInviteStatus = inviteStatusFor(activeEmployee);
  const activeInviteAccepted = activeInviteStatus === "active";
  const schedulableEmployees = activeEmployees.filter((employee) => inviteStatusFor(employee) === "active");
  const schedulableSubmittedIds = new Set(
    periodAvailability
      .filter((submission) => submission.submittedAt && schedulableEmployees.some((employee) => employee.id === submission.userId))
      .map((submission) => submission.userId)
  );
  const missingAvailability = schedulableEmployees.filter((employee) => !submittedIds.has(employee.id));
  const activeEmployeeNeedsAvailability = activeInviteAccepted && !submittedIds.has(activeEmployee.id);
  const todayIso = dayProgression.enabled
    ? dayProgression.currentDate
    : isDevelopmentTestMode
      ? dateToIso(new Date(TEST_TODAY))
      : dateInTimeZone(clockNow, store.timezone);
  const shiftLocalMinute = scheduleLocalMinute(clockNow, store.timezone, todayIso);
  const publishedWindows = publishedScheduleWindows({ period, shifts, scheduleHistory });
  const publishedShifts = publishedWindows.filter((window) => window.period.endDate >= todayIso).flatMap((window) => window.shifts);
  const allShifts = allWorkspaceShifts({ shifts, scheduleHistory });
  const reportWindows = [{ period, shifts }, ...scheduleHistory.filter((entry) => entry.period.id !== period.id)];
  const reportWindow = reportWindows.find((window) => window.period.id === selectedReportPeriodId) ?? reportWindows[0];
  const reportFinalHours = calculateHours(people, reportWindow.shifts);
  const reportInitialHours = calculateHours(people, reportWindow.shifts, true);
  const viewedPublishedWindow = publishedWindows.find((window) => window.period.id === selectedPublishedPeriodId)
    ?? publishedWindows.find((window) => window.period.endDate >= todayIso)
    ?? publishedWindows.at(-1);
  const publishedWeeks = viewedPublishedWindow ? buildCalendarWeeks(viewedPublishedWindow.period,
    getDatesInPeriod(viewedPublishedWindow.period).map((date) => ({ date,
      shifts: viewedPublishedWindow.shifts.filter((shift) => shift.date === date)
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
    }))) : [];
  const nextScheduleWindow = createNextSchedulePeriod(period);
  const myShifts = publishedShifts
    .filter((shift) => shift.employeeId === activeEmployee.id)
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));
  const upcomingShifts = myShifts.filter((shift) => shiftTimeStatus(shift, shiftLocalMinute) === "upcoming");
  const openCoverage = coverage.filter((request) => request.status === "open" || request.status === "offered");
  const pendingManagerRequests =
    coverage.filter((request) => request.status === "offered").length +
    swaps.filter((request) => request.status === "pending_manager_approval").length;
  const employeeCoverageAlerts = openCoverage.filter((request) => {
    const shift = allShifts.find((item) => item.id === request.shiftId);
    return shift && request.requestedById !== activeEmployee.id && shift.employeeId !== activeEmployee.id;
  });
  const employeeSwapAlerts = swaps.filter(
    (request) => request.targetEmployeeId === activeEmployee.id && request.status === "pending_employee_response"
  );
  const activeEmployeeRequestCount = employeeCoverageAlerts.length + employeeSwapAlerts.length;
  const selectedShift = shifts.find((shift) => shift.id === selectedShiftId) ?? null;
  const unassignedShifts = shifts.filter((shift) => !isShiftFilled(shift));
  const assignedPendingInviteShifts = shifts.filter((shift) => {
    const employee = shift.employeeId ? people.find((person) => person.id === shift.employeeId) : undefined;
    return employee ? inviteStatusFor(employee) !== "active" : false;
  });
  const assignedConflictShifts = shifts.filter((shift) =>
    shift.employeeId ? isEmployeeUnavailable(shift.employeeId, shift, availability) : false
  );
  const scheduleBlockingIssues = useMemo(
    () => getScheduleBlockingIssues(shifts, availability, people, period),
    [availability, people, shifts, period]
  );
  const allDatesClosed = isEntireScheduleClosed(period);
  const blockingShiftIds = useMemo(
    () => new Set(scheduleBlockingIssues.map((issue) => issue.shiftId)),
    [scheduleBlockingIssues]
  );
  const openUatIssues = uatIssues.filter((issue) => issue.status === "open");
  const resolvedUatIssues = uatIssues.filter((issue) => issue.status === "resolved");
  const availableShiftTemplates = useMemo(
    () => shiftTemplates.filter((template) => template.dayPattern === templatePatternForDate(availabilityForm.date) && template.active),
    [availabilityForm.date]
  );
  const reminderEmailDate = availabilityReminderDate(period.releaseDate);
  const currentPeriodReminderEmails = notifications.filter(
    (notification) => notification.type === "availability_reminder" && notification.id.includes(`:${period.id}:`)
  );
  const currentPeriodPublishedEmails = notifications.filter(
    (notification) => notification.type === "schedule_published" && notification.id.includes(`:${period.id}:`)
  );
  const availabilityHasOpened = parseLocalDate(todayIso) >= parseLocalDate(period.availabilityOpenAt);
  const availabilityDeadlinePassed = parseLocalDate(todayIso) > parseLocalDate(period.availabilityDeadlineAt);
  const canChangeAvailability = availabilityHasOpened && !availabilityDeadlinePassed;
  const canAutoAssignSchedule = schedulableEmployees.length > 0 && missingAvailability.length === 0;
  const publishWarnings = [
    missingAvailability.length > 0 ? `${missingAvailability.length} employee${missingAvailability.length === 1 ? " has" : "s have"} not submitted availability.` : "",
    assignedPendingInviteShifts.length > 0 ? `${assignedPendingInviteShifts.length} shift${assignedPendingInviteShifts.length === 1 ? " is" : "s are"} assigned to invited employees.` : ""
  ].filter(Boolean);
  const completedUatItems = UAT_CHECKLIST_ITEMS.filter((item) => uatChecklist[item.id] === "passed").length;
  const failedUatItems = UAT_CHECKLIST_ITEMS.filter((item) => uatChecklist[item.id] === "failed").length;
  const blockedUatItems = UAT_CHECKLIST_ITEMS.filter((item) => uatChecklist[item.id] === "blocked").length;
  const completedGuidedUatItems = GUIDED_UAT_STEPS.filter((item) => uatChecklist[item.id] === "passed").length;
  const failedGuidedUatItems = GUIDED_UAT_STEPS.filter((item) => uatChecklist[item.id] === "failed").length;
  const blockedGuidedUatItems = GUIDED_UAT_STEPS.filter((item) => uatChecklist[item.id] === "blocked").length;
  const notRunGuidedUatItems =
    GUIDED_UAT_STEPS.length - completedGuidedUatItems - failedGuidedUatItems - blockedGuidedUatItems;
  const normalizedUatSearch = uatSearch.trim().toLowerCase();
  const filteredUatGroups = UAT_CHECKLIST_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (hidePassedUat && uatChecklist[item.id] === "passed") return false;
      if (!normalizedUatSearch) return true;
      return [group.title, group.description, item.title, item.actor, item.expected, ...item.steps]
        .join(" ")
        .toLowerCase()
        .includes(normalizedUatSearch);
    })
  })).filter((group) => group.items.length > 0);
  const currentIdentity = mode === "manager" ? managerIdentity ?? activeEmployee : activeEmployee;
  const currentTheme: ThemePreference = preferences[currentIdentity?.id ?? "default"]?.theme ?? "light";
  const notificationPreviews = [
    {
      type: "employee_invited",
      subject: "You've been invited to The Schedule",
      recipient: "New employee",
      body: "Invitation action and fallback link."
    },
    {
      type: "availability_submitted",
      subject: `${activeEmployee.name} submitted availability`,
      recipient: "Manager",
      body: "Submission alert."
    },
    {
      type: "availability_reminder",
      subject: `Availability due ${period.availabilityDeadlineAt}`,
      recipient: "Employees",
      body: `Reminder before the ${period.releaseDate} schedule due date.`
    },
    {
      type: "schedule_published",
      subject: `New schedule published: ${period.name}`,
      recipient: "Assigned employees",
      body: "Schedule and shift details."
    },
    {
      type: "coverage_opened",
      subject: "A shift is open for coverage",
      recipient: "Other employees",
      body: "Open coverage alert."
    },
    {
      type: "swap_requested",
      subject: `${activeEmployee.name} requested a shift swap`,
      recipient: "Target employee",
      body: "Accept or decline request."
    },
    {
      type: "manager_review",
      subject: "A request needs manager review",
      recipient: "Manager",
      body: "Approval needed."
    },
    {
      type: "uat_issue_reported",
      subject: "[The Schedule] UAT issue reported",
      recipient: "Application owner",
      body: "Owner alert."
    },
    {
      type: "software_outage",
      subject: "[The Schedule] Software needs attention",
      recipient: "Application owner",
      body: "Delivery failure alert."
    }
  ];
  const testStep =
    period.status === "published"
      ? "Schedule published"
      : shifts.length > 0
        ? "Manager builds draft"
        : missingAvailability.length < schedulableEmployees.length
          ? "Collecting availability"
          : "Waiting for employee availability";
  const persistenceLabel =
    persistenceStatus === "loading"
      ? "Loading"
      : persistenceStatus === "saving"
        ? "Saving"
        : persistenceStatus === "saved"
          ? "Saved"
          : persistenceStatus === "local"
            ? "Local"
            : "Error";
  const persistenceTone = persistenceStatus === "saved" ? "good" : persistenceStatus === "error" ? "danger" : "warn";

  useEffect(() => {
    if (availabilityForm.unavailableType !== "shift_template") return;
    if (availableShiftTemplates.some((template) => template.id === availabilityForm.shiftTemplateId)) return;
    setAvailabilityForm((current) => ({
      ...current,
      shiftTemplateId: availableShiftTemplates[0]?.id ?? current.shiftTemplateId
    }));
  }, [availabilityForm.shiftTemplateId, availabilityForm.unavailableType, availableShiftTemplates]);

  useEffect(() => {
    setSwapForm({ requesterShiftId: "", targetShiftId: "", reason: "" });
  }, [activeEmployee.id]);

  const applyStoredState = useCallback((stored: Partial<WorkspaceViewState>) => {
    setHistoryTotals(stored.historyTotals ?? {
      audit: stored.auditLog?.length ?? 0,
      notifications: stored.notifications?.length ?? 0,
      schedules: stored.scheduleHistory?.length ?? 0
    });
    workspaceVersionRef.current = stored.workspaceVersion;
    if (stored.uatRunId) setUatRunId(stored.uatRunId);
    if (stored.people) {
      const hasSignedInPerson = stored.people.some((employee) => employee.email.toLowerCase() === currentUser.email);
      setPeople(
        hasSignedInPerson
          ? stored.people
          : [
              ...stored.people,
              {
                id: `account_${currentUser.userId}`,
                name: currentUser.name,
                email: currentUser.email,
                role: currentUser.role,
                active: true
              }
            ]
      );
    }
    if (stored.period) {
      setPeriod(stored.period);
      setAvailabilityForm((current) => ({ ...current, date: current.date >= stored.period!.startDate && current.date <= stored.period!.endDate ? current.date : stored.period!.startDate }));
    }
    if (stored.shifts) {
      setShifts(stored.shifts);
    }
    if (stored.availability) setAvailability(stored.availability);
    if (stored.coverage) setCoverage(stored.coverage);
    if (stored.swaps) setSwaps(stored.swaps);
    if (stored.auditLog) setAuditLog(stored.auditLog);
    if (stored.notifications) setNotifications(stored.notifications);
    if (stored.availabilityDrafts) setAvailabilityDrafts(stored.availabilityDrafts);
    if (stored.preferences) setPreferences(stored.preferences);
    if (stored.uatIssues) setUatIssues(stored.uatIssues);
    if (stored.inviteAcceptances) setInviteAcceptances(stored.inviteAcceptances);
    if (stored.uatChecklist) setUatChecklist(stored.uatChecklist);
    if (stored.dayProgression) setDayProgression(stored.dayProgression);
    if (stored.scheduleHistory) setScheduleHistory(stored.scheduleHistory);
  }, [currentUser.email, currentUser.name, currentUser.role, currentUser.userId]);

  useEffect(() => {
    let cancelled = false;
    // Remove previous releases' workspace caches. Same-origin storage is shared
    // across logins, so even user-prefixed keys are unsuitable for private records.
    for (const key of Object.keys(window.localStorage)) {
      if (key === STORAGE_KEY || key.startsWith(`${STORAGE_KEY}:`)) window.localStorage.removeItem(key);
    }

    async function loadSavedState() {
      try {
        const response = await fetch(workspaceViewUrl(viewRef.current), { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to load server test state.");
        const stored = (await response.json()) as WorkspaceViewState;
        if (cancelled) return;
        revisionTokenRef.current = response.headers.get("X-Workspace-Revision") ?? "";

        skipNextPersistenceRef.current = true;
        applyStoredState(stored);
        lastSyncedStateRef.current = workspaceStateFingerprint(stored);

        setPersistenceStatus("saved");
      } catch {
        // Never resurrect a previous identity's cached workspace or demo data on auth/network failure.
        saveBlockedRef.current = true;
        setPersistenceError("The schedule could not be loaded. Check your connection and sign in again, then reload.");
        setPersistenceStatus("error");
      } finally {
        if (!cancelled) setHasLoadedStoredState(true);
      }
    }

    void loadSavedState();

    return () => {
      cancelled = true;
    };
  }, [applyStoredState]);

  useEffect(() => {
    if (!hasLoadedStoredState) return;
    let cancelled = false;

    async function refreshSavedState() {
      if (cancelled || refreshRequestRef.current || savePendingRef.current || saveBlockedRef.current || serverActionRef.current) return true;
      const controller = new AbortController();
      refreshRequestRef.current = controller;
      try {
        const response = await fetch(workspaceViewUrl(viewRef.current), {
          cache: "no-store", signal: controller.signal,
          headers: { "X-Workspace-Revision": revisionTokenRef.current }
        });
        if (!response.ok) throw new Error("Unable to refresh server test state.");
        if (response.status === 204) {
          if (!cancelled && !controller.signal.aborted && !savePendingRef.current && !saveBlockedRef.current && !serverActionRef.current) setPersistenceStatus("saved");
          return true;
        }
        const stored = (await response.json()) as WorkspaceViewState;
        if (cancelled || controller.signal.aborted || savePendingRef.current || saveBlockedRef.current || serverActionRef.current) return true;
        revisionTokenRef.current = response.headers.get("X-Workspace-Revision") ?? "";
        if (hasWorkspaceStateChanged(stored, lastSyncedStateRef.current)) {
          skipNextPersistenceRef.current = true;
          applyStoredState(stored);
          lastSyncedStateRef.current = workspaceStateFingerprint(stored);
        }
        setPersistenceStatus("saved");
        return true;
      } catch (error) {
        if (cancelled || (error instanceof DOMException && error.name === "AbortError")) return true;
        if (!savePendingRef.current && !saveBlockedRef.current) setPersistenceStatus("local");
        return false;
      } finally {
        if (refreshRequestRef.current === controller) refreshRequestRef.current = null;
      }
    }

    const poller = createWorkspacePoller({
      interval: isManager ? MANAGER_WORKSPACE_REFRESH_MS : EMPLOYEE_WORKSPACE_REFRESH_MS,
      refresh: refreshSavedState,
      visible: () => document.visibilityState !== "hidden",
      online: () => navigator.onLine
    });
    const activityEvents = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"] as const;
    for (const event of activityEvents) window.addEventListener(event, poller.activity, { passive: true });
    window.addEventListener("focus", poller.resume);
    window.addEventListener("online", poller.resume);
    window.addEventListener("offline", poller.resume);
    document.addEventListener("visibilitychange", poller.resume);
    return () => {
      cancelled = true;
      poller.stop();
      for (const event of activityEvents) window.removeEventListener(event, poller.activity);
      window.removeEventListener("focus", poller.resume);
      window.removeEventListener("online", poller.resume);
      window.removeEventListener("offline", poller.resume);
      document.removeEventListener("visibilitychange", poller.resume);
      refreshRequestRef.current?.abort();
      refreshRequestRef.current = null;
    };
  }, [applyStoredState, hasLoadedStoredState, isManager]);

  useEffect(() => {
    if (!hasLoadedStoredState) return;
    if (skipNextPersistenceRef.current) {
      skipNextPersistenceRef.current = false;
      savePendingRef.current = false;
      return;
    }

    const snapshot: StoredTestState = {
      uatRunId,
      people,
      period,
      shifts,
      availability,
      coverage,
      swaps,
      auditLog,
      notifications,
      availabilityDrafts,
      preferences,
      uatIssues,
      inviteAcceptances,
      uatChecklist,
      dayProgression,
      scheduleHistory
    };

    unsavedSnapshotRef.current = snapshot;
    if (saveBlockedRef.current || serverActionRef.current) return;
    refreshRequestRef.current?.abort();
    const saveSequence = ++saveSequenceRef.current;
    savePendingRef.current = true;
    setPersistenceStatus("saving");
    const saveTimer = window.setTimeout(() => {
      // Serialize this browser's saves. Aborting fetch does not undo a database write.
      saveChainRef.current = saveChainRef.current.then(async () => {
        if (saveBlockedRef.current || serverActionRef.current || saveSequence !== saveSequenceRef.current) return;
        try {
          const response = await fetch("/api/test-state", {
            method: "PUT",
            headers: { "Content-Type": "application/json", "X-Workspace-View": "compact" },
            body: JSON.stringify({ ...snapshot, workspaceVersion: workspaceVersionRef.current })
          });
          const result = await response.json() as StoredTestState & { error?: string };
          if (!response.ok) throw new Error(result.error ?? "The save could not be confirmed. Reload before editing again.");
          revisionTokenRef.current = "";
          workspaceVersionRef.current = result.workspaceVersion;
          lastSyncedStateRef.current = workspaceStateFingerprint(result);

          if (saveSequence === saveSequenceRef.current) {
            unsavedSnapshotRef.current = null;
            setPersistenceStatus("saved");
          }
        } catch (error) {
          saveBlockedRef.current = true;
          setPersistenceStatus("error");
          setPersistenceError(error instanceof Error ? error.message : "The save could not be confirmed. Reload before editing again.");
        } finally {
          if (saveSequence === saveSequenceRef.current) savePendingRef.current = false;
        }
      });
    }, WORKSPACE_SAVE_DEBOUNCE_MS);

    return () => window.clearTimeout(saveTimer);
  }, [auditLog, availability, availabilityDrafts, coverage, dayProgression, hasLoadedStoredState, inviteAcceptances, notifications, people, period, preferences, scheduleHistory, shifts, swaps, uatChecklist, uatIssues, uatRunId]);

  function beginServerAction() {
    if (savePendingRef.current || saveBlockedRef.current || serverActionRef.current || !workspaceVersionRef.current) {
      throw new Error("Wait for Saved before continuing. If saving is paused, reload the latest schedule first.");
    }
    serverActionRef.current = true;
    refreshRequestRef.current?.abort();
    setServerActionPending(true);
    return { uatRunId, workspaceVersion: workspaceVersionRef.current };
  }

  function endServerAction() {
    serverActionRef.current = false;
    setServerActionPending(false);
  }

  function acceptServerState(state: StoredTestState) {
    revisionTokenRef.current = "";
    skipNextPersistenceRef.current = true;
    applyStoredState(state);
    lastSyncedStateRef.current = workspaceStateFingerprint(state);
    unsavedSnapshotRef.current = null;

    setPersistenceStatus("saved");
  }

  async function loadHistory(kind: keyof WorkspaceView) {
    if (savePendingRef.current || saveBlockedRef.current || serverActionRef.current) {
      setHistoryError({ kind, message: "Wait for Saved before loading history. If saving is paused, reload the schedule first." });
      return;
    }
    setHistoryError(null);
    setHistoryLoading(true);
    // Edits and server actions abort this read just like a background refresh.
    const sequence = saveSequenceRef.current;
    const nextView = { ...viewRef.current, [kind]: true };
    refreshRequestRef.current?.abort();
    const controller = new AbortController();
    refreshRequestRef.current = controller;
    try {
      const response = await fetch(workspaceViewUrl(nextView), { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("History could not be loaded. Please try again.");
      const state = await response.json() as WorkspaceViewState;
      if (controller.signal.aborted || saveSequenceRef.current !== sequence || unsavedSnapshotRef.current) {
        throw new Error("Your edits were kept. Save them before loading history again.");
      }
      viewRef.current = nextView;
      acceptServerState(state);
      revisionTokenRef.current = response.headers.get("X-Workspace-Revision") ?? "";
    } catch (error) {
      setHistoryError({ kind, message: error instanceof DOMException && error.name === "AbortError"
        ? "History loading paused to keep your changes. Try again after Saved."
        : error instanceof Error ? error.message : "History could not be loaded." });
    } finally {
      if (refreshRequestRef.current === controller) refreshRequestRef.current = null;
      setHistoryLoading(false);
    }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = currentTheme;
    window.localStorage.setItem("the-schedule-theme", currentTheme);
  }, [currentTheme]);

  useEffect(() => {
    if (!isManager) return;
    let cancelled = false;

    void fetch("/api/backups/workspace", { cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as { backup?: WorkspaceBackupStatus; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Unable to load backup status.");
        if (!cancelled) setBackupStatus(result.backup ?? { exists: false });
      })
      .catch(() => {
        if (!cancelled) setBackupAction("error");
      });

    return () => {
      cancelled = true;
    };
  }, [isManager]);

  function addAudit(action: string, entityType: string, entityId: string, summary: string, actorId = "emp_manager") {
    setAuditLog((current) => [
      {
        id: `audit_${Date.now()}`,
        actorId,
        action,
        entityType,
        entityId,
        summary,
        createdAt: new Date().toISOString()
      },
      ...current
    ]);
  }

  function setThemePreference(theme: ThemePreference) {
    const identityId = currentIdentity?.id ?? "default";
    setPreferences((current) => ({
      ...current,
      [identityId]: {
        ...(current[identityId] ?? {}),
        theme
      }
    }));
  }

  function submitUatIssue() {
    const note = issueForm.note.trim();
    if (!note) return;

    const issue: UatIssue = {
      id: `uat_${Date.now()}`,
      category: issueForm.category,
      note,
      status: "open",
      reportedById: currentIdentity?.id,
      role: mode,
      activeEmployeeId: mode === "employee" ? activeEmployee.id : undefined,
      activeTab,
      storeName: store.name,
      theme: currentTheme,
      createdAt: new Date().toISOString()
    };

    setUatIssues((current) => [issue, ...current]);
    setIssueForm({ category: "ui", note: "" });
    setShowIssueReporter(false);
    addAudit("uat_issue_reported", "UatIssue", issue.id, `Reported ${issueCategories.find((item) => item.id === issue.category)?.label ?? issue.category} issue.`);
    sendOwnerAlert(
      "uat_issue_reported",
      "UAT issue reported",
      [
        { label: "Category", value: issueCategories.find((item) => item.id === issue.category)?.label ?? issue.category },
        { label: "Reporter", value: currentIdentity?.name ?? "Unknown user" },
        { label: "Mode", value: mode },
        { label: "Employee", value: issue.activeEmployeeId ? nameFor(issue.activeEmployeeId) : "Manager" },
        { label: "Active tab", value: issue.activeTab },
        { label: "Theme", value: issue.theme },
        { label: "Store", value: issue.storeName },
        { label: "Issue", value: issue.note },
        { label: "Reported at", value: issue.createdAt }
      ]
    );
  }

  function setUatIssueStatus(issueId: string, status: UatIssue["status"]) {
    setUatIssues((current) =>
      current.map((issue) =>
        issue.id === issueId
          ? {
              ...issue,
              status,
              resolvedAt: status === "resolved" ? new Date().toISOString() : undefined
            }
          : issue
      )
    );
  }

  function exportUatIssues(format: "csv" | "json") {
    const filename = `the-schedule-uat-issues.${format}`;
    const content =
      format === "json"
        ? JSON.stringify(uatIssues, null, 2)
        : [
            ["Status", "Category", "Note", "Role", "Active employee", "Tab", "Theme", "Created", "Resolved"],
            ...uatIssues.map((issue) => [
              issue.status,
              issue.category,
              issue.note,
              issue.role,
              issue.activeEmployeeId ? nameFor(issue.activeEmployeeId) : "",
              issue.activeTab,
              issue.theme,
              issue.createdAt,
              issue.resolvedAt ?? ""
            ])
          ]
            .map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","))
            .join("\n");
    const url = URL.createObjectURL(new Blob([content], { type: format === "json" ? "application/json" : "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function setUatCheckStatus(itemId: string, status: UatCheckStatus) {
    setUatChecklist((current) => {
      if (status === "not_run") {
        const next = { ...current };
        delete next[itemId];
        return next;
      }
      return { ...current, [itemId]: status };
    });
  }

  function exportUatChecklist(format: "csv" | "json") {
    const rows = UAT_CHECKLIST_GROUPS.flatMap((group) =>
      group.items.map((item) => ({
        group: group.title,
        id: item.id,
        title: item.title,
        actor: item.actor,
        status: uatChecklist[item.id] ?? "not_run",
        critical: Boolean(item.critical),
        cleanRunRecommended: Boolean(item.cleanRunRecommended),
        steps: item.steps,
        expected: item.expected
      }))
    );
    const content =
      format === "json"
        ? JSON.stringify({ exportedAt: new Date().toISOString(), results: rows }, null, 2)
        : [
            ["Group", "ID", "Test", "Actor", "Status", "Critical", "Clean run recommended", "Steps", "Expected result"],
            ...rows.map((row) => [
              row.group,
              row.id,
              row.title,
              row.actor,
              row.status,
              row.critical ? "Yes" : "No",
              row.cleanRunRecommended ? "Yes" : "No",
              row.steps.map((step, index) => `${index + 1}. ${step}`).join(" "),
              row.expected
            ])
          ]
            .map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","))
            .join("\n");
    downloadBlob(
      new Blob([content], { type: format === "json" ? "application/json" : "text/csv;charset=utf-8" }),
      `the-schedule-production-uat.${format}`
    );
  }

  function acceptInviteForActiveEmployee() {
    if (activeInviteAccepted) return;

    const acceptance: InviteAcceptance = {
      id: `invite_acceptance_${Date.now()}`,
      employeeId: activeEmployee.id,
      acceptedAt: new Date().toISOString(),
      email: activeEmployee.email,
      name: activeEmployee.name
    };

    setInviteAcceptances((current) => [acceptance, ...current]);
    addNotification(
      "employee_invite_accepted",
      `${activeEmployee.name} accepted the invite`,
      "emp_manager",
      buildNotificationHtml(`${activeEmployee.name} accepted the invite`, `${activeEmployee.name} confirmed access to ${store.name}.`)
    );
    addAudit("employee_invite_accepted", "User", activeEmployee.id, `${activeEmployee.name} accepted the employee invite.`, activeEmployee.id);
  }

  function buildNotificationHtml(subject: string, detail: string, actionLabel = "Open The Schedule") {
    return actionNotificationEmail(subject, detail, actionLabel, window.location.origin).html;
  }

  function buildOwnerAlertHtml(title: string, rows: Array<{ label: string; value: string }>) {
    return ownerAlertEmail(title, rows, window.location.origin).html;
  }

  function sendOwnerAlert(type: string, title: string, rows: Array<{ label: string; value: string }>) {
    const id = `owner_alert_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const subject = `[The Schedule] ${title}`;

    setNotifications((current) => [
      {
        id,
        userId: "owner_alert",
        type,
        subject,
        status: "queued",
        createdAt: new Date().toISOString()
      },
      ...current
    ]);

    void fetch("/api/notifications/test-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        ownerAlert: true,
        type,
        subject,
        html: buildOwnerAlertHtml(title, rows),
        skipLog: true
      })
    })
      .then((response) => {
        if (!response.ok) throw new Error("Unable to queue owner alert.");
        return response.json() as Promise<{ notification: NotificationEntry }>;
      })
      .then((result) => {
        setNotifications((current) =>
          current.map((entry) => (entry.id === id ? { ...entry, status: result.notification.status } : entry))
        );
      })
      .catch(() => {
        setNotifications((current) => current.map((entry) => (entry.id === id ? { ...entry, status: "failed" } : entry)));
      });
  }

  function addNotification(
    type: string,
    subject: string,
    userId?: string,
    html?: string,
    directRecipient?: { to: string; recipientName: string },
    sendEmail = true
  ) {
    if (shouldSuppressShiftNotification(type, period.status)) return;

    const id = `note_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    setNotifications((current) => [
      {
        id,
        userId,
        type,
        subject,
        status: "queued",
        createdAt: new Date().toISOString()
      },
      ...current
    ]);

    if (!sendEmail) return id;

    void fetch("/api/notifications/test-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        userId,
        to: directRecipient?.to,
        recipientName: directRecipient?.recipientName,
        schedulePeriodId: period.id,
        type,
        subject,
        html:
          html ??
          buildNotificationHtml(
            subject,
            `${currentIdentity?.name ?? "The manager"} sent this ${type.replaceAll("_", " ")} notification for ${period.name}.`
          ),
        skipLog: true
      })
    })
      .then((response) => {
        if (!response.ok) throw new Error("Unable to queue Gmail notification.");
        return response.json() as Promise<{ notification: NotificationEntry; suppressed?: boolean }>;
      })
      .then((result) => {
        setNotifications((current) =>
          result.suppressed
            ? current.filter((entry) => entry.id !== id)
            : current.map((entry) => (entry.id === id ? { ...entry, status: result.notification.status } : entry))
        );
      })
      .catch(() => {
        setNotifications((current) => current.map((entry) => (entry.id === id ? { ...entry, status: "failed" } : entry)));
        sendOwnerAlert("software_outage", "Notification API unavailable", [
          { label: "Notification type", value: type },
          { label: "Subject", value: subject },
          { label: "Recipient", value: directRecipient ? directRecipient.to : userId ? nameFor(userId) : currentIdentity?.name ?? "Unknown recipient" },
          { label: "Schedule period", value: period.name },
          { label: "Detected at", value: new Date().toISOString() }
        ]);
      });

    return id;
  }

  async function sendTestEmail(userId = currentIdentity?.id) {
    if (!userId) return;

    setTestEmailStatus("sending");
    setTestEmailMessage("");
    try {
      const response = await fetch("/api/notifications/test-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          subject: `Test notification for ${period.name}`
        })
      });
      if (!response.ok) throw new Error("Unable to send test notification.");

      const result = (await response.json()) as {
        notification: NotificationEntry;
        provider?: { status: NotificationEntry["status"]; reason?: string | null };
      };
      setNotifications((current) => [result.notification, ...current.filter((entry) => entry.id !== result.notification.id)]);
      addAudit("test_email_sent", "NotificationLog", result.notification.id, `Test email ${result.notification.status} for ${nameFor(userId)}.`);
      if (result.provider?.status !== "sent") {
        throw new Error(result.provider?.reason || "The email provider did not confirm delivery.");
      }
      setTestEmailStatus("sent");
      setTestEmailMessage("Email sent. Check the recipient inbox.");
    } catch (error) {
      setTestEmailStatus("error");
      setTestEmailMessage(error instanceof Error ? error.message : "Notification failed.");
      sendOwnerAlert("software_outage", "Test notification failed", [
        { label: "Recipient", value: userId ? nameFor(userId) : "Unknown recipient" },
        { label: "Schedule period", value: period.name },
        { label: "Detected at", value: new Date().toISOString() }
      ]);
    }
  }

  function assignShift(shiftId: string, employeeId: string) {
    const target = shifts.find((shift) => shift.id === shiftId);
    if (!target) return;

    if (!employeeId) {
      setShifts((current) => current.map((shift) => (shift.id === shiftId ? { ...shift, employeeId: undefined, externalAssigneeName: undefined } : shift)));
      addAudit("shift_unassigned", "Shift", shiftId, `Unassigned ${getDayName(target.date)} ${formatTime(target.startTime)}.`);
      if (target.employeeId) {
        addNotification(
          "shift_unassigned",
          `Shift removed: ${getDayName(target.date)}`,
          target.employeeId,
          buildNotificationHtml(
            `Shift removed: ${getDayName(target.date)}`,
            `Your ${formatTime(target.startTime)}-${formatTime(target.endTime)} shift was removed from ${period.name}.`
          )
        );
      }
      return;
    }

    const selected = schedulableEmployees.find((employee) => employee.id === employeeId);
    if (!selected || !selected.active) return;

    if (isEmployeeAssignedOnDate(shifts, employeeId, target.date, shiftId)) {
      window.alert(
        `${selected.name} is already working on ${getDayName(target.date)}. Each employee can be assigned only one shift per day. Use a manual cover entry if no other employee is available.`
      );
      return;
    }

    if (isEmployeeUnavailable(employeeId, target, availability)) {
      window.alert(
        `${selected.name} is unavailable for this shift. Choose another employee or use a manual cover entry.`
      );
      return;
    }

    setShifts((current) => current.map((shift) => (shift.id === shiftId ? { ...shift, employeeId, externalAssigneeName: undefined } : shift)));
    addNotification(
      "shift_assigned",
      `Shift assigned: ${getDayName(target.date)}`,
      employeeId,
      buildNotificationHtml(
        `Shift assigned: ${getDayName(target.date)}`,
        `You were assigned ${formatTime(target.startTime)}-${formatTime(target.endTime)} on ${getDayName(target.date)}.`
      )
    );
    addAudit("shift_assigned", "Shift", shiftId, `Assigned ${selected.name} to ${getDayName(target.date)}.`);
  }

  function generateDraft() {
    const existingBlocks = shifts.length > 0 ? shifts : generateDefaultShifts(period);
    const generated = canAutoAssignSchedule
      ? autoAssignDraftShifts(existingBlocks, schedulableEmployees, availability, Math.random, period)
      : existingBlocks;
    const unfilledCount = generated.filter((shift) => !isShiftFilled(shift)).length;
    setShifts(generated);
    setSelectedShiftId(generated.find((shift) => !isShiftFilled(shift))?.id ?? generated[0]?.id ?? null);
    setPeriod((current) => ({ ...current, status: "draft", publishedAt: undefined }));
    addNotification(
      "draft_generated",
      `Draft generated: ${period.name}`,
      "emp_manager",
      buildNotificationHtml(
        `Draft generated: ${period.name}`,
        canAutoAssignSchedule
          ? unfilledCount > 0
            ? `${generated.length - unfilledCount} shift slots are filled. Review the ${unfilledCount} remaining slots for mall hours, availability, and manual cover.`
            : `${generated.length} shift slots kept their times and were filled against availability without assigning anyone twice in one day.`
          : `${generated.length} shift slots are ready without names. Collect availability before auto-completing.`
      )
    );
    addAudit(
      "default_shifts_generated",
      "SchedulePeriod",
      period.id,
      canAutoAssignSchedule
        ? unfilledCount > 0
          ? `Auto-completed valid assignments and left ${unfilledCount} shift slots for hours or manual-cover review.`
          : "Auto-completed employee names without duplicate same-day assignments."
        : "Kept shift slots unassigned because accepted employees have not all submitted availability."
    );
  }

  function updateScheduleReleaseDate(releaseDate: string) {
    if (!releaseDate) return;
    const availabilityDeadlineAt = availabilityDeadlineForReleaseDate(releaseDate);
    const availabilityOpenAt = addDays(availabilityDeadlineAt, -6);
    setPeriod((current) => ({
      ...current,
      releaseDate,
      availabilityDeadlineAt,
      availabilityOpenAt
    }));
    addAudit(
      "schedule_due_date_updated",
      "SchedulePeriod",
      period.id,
      `Schedule due date changed to ${releaseDate}; availability deadline changed to ${availabilityDeadlineAt}.`
    );
  }

  function addShiftForDate(date: string) {
    const template = generateDefaultShifts(period).find((shift) => shift.date === date);
    if (!template) return;
    const shift: Shift = { ...template, id: `calendar_${date}_${crypto.randomUUID()}` };

    setShifts((current) => [...current, shift].sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`)));
    setSelectedShiftId(shift.id);
    addAudit("calendar_shift_added", "Shift", shift.id, `Added shift on ${getDayName(date)}.`);
  }

  function updateShift(shiftId: string, updates: Partial<Pick<Shift, "date" | "startTime" | "endTime" | "employeeId" | "externalAssigneeName">>) {
    const target = shifts.find((shift) => shift.id === shiftId);
    if (!target) return;

    const nextStart = updates.startTime ?? target.startTime;
    const nextEnd = updates.endTime ?? target.endTime;
    const nextDate = updates.date ?? target.date;
    if (!isValidTimeRange(nextStart, nextEnd)) {
      window.alert("End time must be later than start time.");
      return;
    }

    const timeOrDateChanged = updates.date !== undefined || updates.startTime !== undefined || updates.endTime !== undefined;
    if (timeOrDateChanged && mallHoursForDate(period, nextDate).closed) {
      window.alert("This date is Holiday / closed. Reopen it before adding or moving shifts here.");
      return;
    }

    if (
      timeOrDateChanged &&
      target.employeeId &&
      isEmployeeAssignedOnDate(shifts, target.employeeId, nextDate, shiftId)
    ) {
      window.alert(
        `${nameFor(target.employeeId)} is already working on ${getDayName(nextDate)}. Move this shift to a different day or use a manual cover entry.`
      );
      return;
    }
    if (
      timeOrDateChanged &&
      target.employeeId &&
      isEmployeeUnavailable(
        target.employeeId,
        { ...target, date: nextDate, startTime: nextStart, endTime: nextEnd },
        availability
      )
    ) {
      window.alert(
        `${nameFor(target.employeeId)} is unavailable for the updated shift time. Choose another employee or use a manual cover entry.`
      );
      return;
    }

    if (updates.employeeId !== undefined) {
      assignShift(shiftId, updates.employeeId);
    }

    if (updates.externalAssigneeName !== undefined) {
      const externalName = updates.externalAssigneeName.trim();
      setShifts((current) =>
        current.map((shift) =>
          shift.id === shiftId
            ? {
                ...shift,
                employeeId: undefined,
                externalAssigneeName: externalName || undefined
              }
            : shift
        )
      );
      if (target.employeeId && period.status === "published") {
        addNotification(
          "shift_unassigned",
          `Shift reassigned: ${getDayName(target.date)}`,
          target.employeeId,
          buildNotificationHtml(
            `Shift reassigned: ${getDayName(target.date)}`,
            `Your ${formatTime(target.startTime)}-${formatTime(target.endTime)} shift was reassigned to ${externalName || "an external helper"}.`
          )
        );
      }
      addAudit(
        "external_shift_assigned",
        "Shift",
        shiftId,
        externalName
          ? `Assigned ${externalName} as an external helper for ${getDayName(target.date)} ${formatTime(target.startTime)}.`
          : `Removed external helper from ${getDayName(target.date)} ${formatTime(target.startTime)}.`
      );
    }

    if (!timeOrDateChanged) return;

    setShifts((current) =>
      current
        .map((shift) =>
          shift.id === shiftId
            ? {
                ...shift,
                date: nextDate,
                startTime: nextStart,
                endTime: nextEnd
              }
            : shift
        )
        .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`))
    );
    addAudit("shift_time_updated", "Shift", shiftId, `Updated ${getDayName(updates.date ?? target.date)} shift time.`);
    if (period.status === "published" && target.employeeId) {
      addNotification(
        "shift_updated",
        `Shift updated: ${getDayName(updates.date ?? target.date)}`,
        target.employeeId,
        buildNotificationHtml(
          `Shift updated: ${getDayName(updates.date ?? target.date)}`,
          `Your shift is now ${formatTime(nextStart)}-${formatTime(nextEnd)} on ${getDayName(updates.date ?? target.date)}.`
        )
      );
    }
  }

  function clearShiftAssignments() {
    const assignedCount = shifts.filter((shift) => shift.employeeId || shift.externalAssigneeName).length;
    if (assignedCount === 0) return;
    const confirmed = window.confirm("Clear all employee names from this draft? Shift slots will stay on the calendar.");
    if (!confirmed) return;
    setShifts((current) =>
      current.map((shift) => ({
        ...shift,
        employeeId: undefined,
        externalAssigneeName: undefined,
        originalEmployeeId: undefined
      }))
    );
    setCoverage([]);
    setSwaps([]);
    setSelectedShiftId(null);
    setShowPublishReview(false);
    addAudit("shift_assignments_cleared", "SchedulePeriod", period.id, `Cleared ${assignedCount} employee assignments. Shift slots stayed on the calendar.`);
  }

  function removeShift(shiftId: string) {
    const target = shifts.find((shift) => shift.id === shiftId);
    setShifts((current) => current.filter((shift) => shift.id !== shiftId));
    setSelectedShiftId((current) => (current === shiftId ? null : current));
    if (target) {
      if (target.employeeId) {
        addNotification(
          "shift_removed",
          `Shift removed: ${getDayName(target.date)}`,
          target.employeeId,
          buildNotificationHtml(
            `Shift removed: ${getDayName(target.date)}`,
            `Your ${formatTime(target.startTime)}-${formatTime(target.endTime)} shift was removed from ${period.name}.`
          )
        );
      }
      addAudit("shift_removed", "Shift", shiftId, `Removed ${getDayName(target.date)} ${formatTime(target.startTime)}.`);
    }
  }

  function publishSchedule() {
    if (shifts.length === 0 && !allDatesClosed) {
      window.alert("Generate or add shifts before publishing, or mark every date Holiday / closed.");
      return;
    }

    setPublishStatus("idle");
    setShowPublishReview(true);
  }

  async function confirmPublishSchedule() {
    if (scheduleBlockingIssues.length > 0) {
      setPublishStatus("idle");
      setSelectedShiftId(scheduleBlockingIssues[0]?.shiftId ?? null);
      window.alert(
        `This schedule has ${scheduleBlockingIssues.length} blocking error${scheduleBlockingIssues.length === 1 ? "" : "s"}. Resolve every highlighted shift before publishing.`
      );
      return;
    }

    setPublishStatus("publishing");
    const publishShifts = shifts.map((shift) => ({
        ...shift,
        originalEmployeeId: shift.originalEmployeeId ?? shift.employeeId,
        originalStartTime: shift.originalStartTime ?? shift.startTime,
        originalEndTime: shift.originalEndTime ?? shift.endTime
      }));

    try {
      const revision = beginServerAction();
      const response = await fetch("/api/schedule/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...revision, period, shifts: publishShifts })
      });
      const result = (await response.json()) as { state?: StoredTestState; error?: string };
      if (!response.ok || !result.state) throw new Error(result.error ?? "Unable to publish the schedule.");

      acceptServerState(result.state);
      setPublishStatus("idle");
      setShowPublishReview(false);
    } catch (error) {
      setPublishStatus("error");
      window.alert(error instanceof Error ? error.message : "Unable to publish the schedule.");
    } finally {
      endServerAction();
    }
  }

  function buildUnavailableEntry() {
    const template = shiftTemplates.find((item) => item.id === availabilityForm.shiftTemplateId);
    if (availabilityForm.unavailableType === "shift_template" && !template) {
      window.alert("Choose a shift template for that day.");
      return null;
    }
    if (
      availabilityForm.unavailableType === "custom_time_range" &&
      !isValidTimeRange(availabilityForm.startTime, availabilityForm.endTime)
    ) {
      window.alert("End time must be later than start time.");
      return null;
    }
    const startTime =
      availabilityForm.unavailableType === "full_day"
        ? undefined
        : availabilityForm.unavailableType === "shift_template"
          ? template?.startTime
          : availabilityForm.startTime;
    const endTime =
      availabilityForm.unavailableType === "full_day"
        ? undefined
        : availabilityForm.unavailableType === "shift_template"
          ? template?.endTime
          : availabilityForm.endTime;

    return {
      id: `unavailable_${Date.now()}`,
      userId: activeEmployee.id,
      date: availabilityForm.date,
      unavailableType: availabilityForm.unavailableType,
      allDay: availabilityForm.unavailableType === "full_day",
      shiftTemplateId: availabilityForm.unavailableType === "shift_template" ? availabilityForm.shiftTemplateId : undefined,
      startTime,
      endTime,
      note: availabilityForm.note
    };
  }

  function addAvailabilityDraftEntry() {
    if (!activeInviteAccepted) {
      window.alert("Accept the invite before submitting availability.");
      return;
    }
    if (!canChangeAvailability) {
      window.alert("Availability changes are closed for this schedule period.");
      return;
    }
    const entry = buildUnavailableEntry();
    if (!entry) return;
    const existingDates = new Set([
      ...(activeSubmission?.unavailable ?? []).map((item) => item.date),
      ...activeAvailabilityDraft.map((item) => item.date)
    ]);

    if (existingDates.has(entry.date)) {
      window.alert("That date is already in this employee's availability submission.");
      return;
    }

    const existingSubmitted = activeSubmission?.submittedAt ? activeSubmission.unavailable : [];
    setAvailabilityDrafts((current) => ({
      ...current,
      [activeEmployee.id]: sortUnavailableEntries([...existingSubmitted, ...(current[activeEmployee.id] ?? []), entry])
    }));
    if (activeSubmission?.submittedAt) {
      setAvailability((current) => current.filter((submission) => submission.userId !== activeEmployee.id || submission.schedulePeriodId !== period.id));
      addAudit("availability_unsubmitted", "AvailabilitySubmission", activeEmployee.id, `${activeEmployee.name} reopened availability.`, activeEmployee.id);
    }

    setAvailabilityForm((current) => ({ ...current, note: "" }));
  }

  function removeAvailabilityDraftEntry(entryId: string) {
    setAvailabilityDrafts((current) => ({
      ...current,
      [activeEmployee.id]: (current[activeEmployee.id] ?? []).filter((entry) => entry.id !== entryId)
    }));
  }

  function finalizeAvailability(submittedUnavailable: Unavailability[], note?: string) {
    if (!activeInviteAccepted) {
      window.alert("Accept the invite before submitting availability.");
      return;
    }
    if (!canChangeAvailability) {
      window.alert("Availability submissions are closed for this schedule period.");
      return;
    }
    const invalid = submittedUnavailable.find(
      (entry) => entry.unavailableType === "custom_time_range" && !isValidTimeRange(entry.startTime, entry.endTime)
    );
    if (invalid) {
      window.alert(`Fix the time range on ${getDayName(invalid.date)} before submitting.`);
      return;
    }

    const sortedUnavailable = sortUnavailableEntries(submittedUnavailable);

    setAvailability((current) => {
      const existing = current.find((submission) => submission.userId === activeEmployee.id && submission.schedulePeriodId === period.id);
      if (!existing) {
        return [
          ...current,
          {
            id: `availability_${Date.now()}`,
            schedulePeriodId: period.id,
            userId: activeEmployee.id,
            submittedAt: new Date().toISOString(),
            note,
            unavailable: sortedUnavailable
          }
        ];
      }

      return current.map((submission) =>
        submission.userId === activeEmployee.id && submission.schedulePeriodId === period.id
          ? {
              ...submission,
              submittedAt: new Date().toISOString(),
              note: note || submission.note,
              unavailable: sortedUnavailable
            }
          : submission
      );
    });

    setAvailabilityDrafts((current) => ({
      ...current,
      [activeEmployee.id]: []
    }));

    const summary =
      sortedUnavailable.length > 0
        ? `${activeEmployee.name} submitted ${sortedUnavailable.length} unavailable day${sortedUnavailable.length === 1 ? "" : "s"}.`
        : `${activeEmployee.name} submitted no unavailable days.`;

    addAudit("availability_submitted", "AvailabilitySubmission", activeEmployee.id, summary, activeEmployee.id);
    addNotification(
      "availability_submitted",
      `${activeEmployee.name} submitted availability`,
      "emp_manager",
      buildNotificationHtml(`${activeEmployee.name} submitted availability`, summary)
    );
  }

  function unsubmitAvailability() {
    if (!activeSubmission?.submittedAt) return;
    if (!activeInviteAccepted) return;
    if (!canChangeAvailability) {
      window.alert("Availability changes are closed for this schedule period.");
      return;
    }

    setAvailabilityDrafts((current) => ({
      ...current,
      [activeEmployee.id]: sortUnavailableEntries(activeSubmission.unavailable.map((entry) => ({ ...entry, id: `draft_${entry.id}_${Date.now()}` })))
    }));
    setAvailability((current) => current.filter((submission) => submission.userId !== activeEmployee.id || submission.schedulePeriodId !== period.id));
    addAudit("availability_unsubmitted", "AvailabilitySubmission", activeEmployee.id, `${activeEmployee.name} unsubmitted availability.`, activeEmployee.id);
  }

  function submitAvailability() {
    finalizeAvailability([...(activeSubmission?.unavailable ?? []), ...activeAvailabilityDraft], availabilityForm.note);
  }

  function beginEditAvailability() {
    if (!activeSubmission?.submittedAt) return;

    unsubmitAvailability();
  }

  function assignPublishedShifts(assignments: Record<string, string | undefined>) {
    const updated = assignWorkspaceShifts({ shifts, scheduleHistory }, assignments);
    setShifts(updated.shifts);
    setScheduleHistory(updated.scheduleHistory);
  }

  function employeeHasShiftOnDate(employeeId: string, date: string, ignoredShiftIds: string[] = []) {
    return allShifts.some((shift) => shift.employeeId === employeeId && shift.date === date && !ignoredShiftIds.includes(shift.id));
  }

  function coverageBlockReason(request: CoverageRequest, employeeId: string) {
    const shift = allShifts.find((item) => item.id === request.shiftId);
    if (!shift) return "Shift not found.";
    if (shift.employeeId !== request.requestedById) return "This request no longer belongs to the assigned employee.";
    if (shift.employeeId === employeeId || request.requestedById === employeeId) return "This is already your shift.";
    if (employeeHasShiftOnDate(employeeId, shift.date)) return "You already work that day.";
    if (isEmployeeUnavailable(employeeId, shift, availability)) return "You are unavailable for that shift.";
    return "";
  }

  function swapBlockReason(requesterShift: Shift, targetShift: Shift) {
    if (!targetShift.employeeId) return "Target shift is unassigned.";
    if (requesterShift.employeeId !== activeEmployee.id) return "Select one of your own shifts.";
    if (targetShift.employeeId === activeEmployee.id) return "Select another employee's shift.";
    if (employeeHasShiftOnDate(activeEmployee.id, targetShift.date, [requesterShift.id])) {
      return "You already work on the day you would receive.";
    }
    if (employeeHasShiftOnDate(targetShift.employeeId, requesterShift.date, [targetShift.id])) {
      return `${nameFor(targetShift.employeeId)} already works on the day they would receive.`;
    }
    if (isEmployeeUnavailable(activeEmployee.id, targetShift, availability)) {
      return "You are unavailable for the shift you would receive.";
    }
    if (isEmployeeUnavailable(targetShift.employeeId, requesterShift, availability)) {
      return `${nameFor(targetShift.employeeId)} is unavailable for the shift they would receive.`;
    }
    return "";
  }

  function swapApprovalBlockReason(request: SwapRequest) {
    const requesterShift = allShifts.find((shift) => shift.id === request.requesterShiftId);
    const targetShift = allShifts.find((shift) => shift.id === request.targetShiftId);
    if (!requesterShift || !targetShift || !targetShift.employeeId) return "Swap shifts are no longer valid.";
    if (employeeHasShiftOnDate(request.requesterId, targetShift.date, [requesterShift.id])) {
      return `${nameFor(request.requesterId)} already works on the day they would receive.`;
    }
    if (employeeHasShiftOnDate(targetShift.employeeId, requesterShift.date, [targetShift.id])) {
      return `${nameFor(targetShift.employeeId)} already works on the day they would receive.`;
    }
    if (isEmployeeUnavailable(request.requesterId, targetShift, availability)) {
      return `${nameFor(request.requesterId)} is unavailable for the shift they would receive.`;
    }
    if (isEmployeeUnavailable(targetShift.employeeId, requesterShift, availability)) {
      return `${nameFor(targetShift.employeeId)} is unavailable for the shift they would receive.`;
    }
    return "";
  }

  function currentSwapBlockReason() {
    const requesterShift = allShifts.find((shift) => shift.id === swapForm.requesterShiftId);
    const targetShift = allShifts.find((shift) => shift.id === swapForm.targetShiftId);
    if (!requesterShift || !targetShift) return "";
    return swapBlockReason(requesterShift, targetShift);
  }

  function saveScheduleMallHours(date: string, hours: MallHours | null, periodId = viewedPublishedWindow?.period.id) {
    if (!isManager || mode !== "manager" || !periodId) return;
    const updated = updateMallHours({ period, shifts, scheduleHistory, people, auditLog }, {
      periodId, date, hours, actorId: currentIdentity.id,
      now: new Date().toISOString(), auditId: `audit_mall_hours_${crypto.randomUUID()}`
    });
    setPeriod(updated.period);
    setShifts(updated.shifts);
    setScheduleHistory(updated.scheduleHistory);
    setAuditLog(updated.auditLog);
  }

  function saveWorkedCorrection() {
    if (!isManager || mode !== "manager") return;
    try {
      const corrected = correctWorkedShift({ period, shifts, scheduleHistory, people, coverage, swaps, auditLog }, {
        ...workedCorrection, actorId: currentIdentity.id, today: todayIso,
        now: new Date().toISOString(), auditId: `audit_worked_${crypto.randomUUID()}`
      });
      setShifts(corrected.shifts);
      setScheduleHistory(corrected.scheduleHistory);
      setCoverage(corrected.coverage);
      setSwaps(corrected.swaps);
      setAuditLog(corrected.auditLog);
      setWorkedCorrection({ shiftId: "", employeeId: "", startTime: "", endTime: "", reason: "" });
      setWorkedCorrectionMessage("Correction recorded. Check the saving status above for confirmation.");
    } catch (error) {
      setWorkedCorrectionMessage(error instanceof Error ? error.message : "Unable to correct this shift.");
    }
  }

  function requestCoverage(shiftId: string) {
    if (!activeInviteAccepted) {
      window.alert("Accept the invite before requesting coverage.");
      return;
    }
    if (pendingCoverageForShift(coverage, shiftId)) return;
    const shift = allShifts.find((item) => item.id === shiftId);
    if (!shift || shift.employeeId !== activeEmployee.id) return;

    const request: CoverageRequest = {
      id: `coverage_${Date.now()}`,
      shiftId,
      requestedById: activeEmployee.id,
      status: "open",
      reason: "Employee requested coverage."
    };
    setCoverage((current) => [request, ...current]);
    addNotification(
      "coverage_requested",
      `${activeEmployee.name} requested coverage`,
      "emp_manager",
      buildNotificationHtml(
        `${activeEmployee.name} requested coverage`,
        `${activeEmployee.name} is asking for ${getDayName(shift.date)} ${formatTime(shift.startTime)}-${formatTime(shift.endTime)} to be covered.`
      )
    );
    schedulableEmployees
      .filter((employee) => employee.id !== activeEmployee.id)
      .forEach((employee) =>
        addNotification(
          "coverage_opened",
          "A shift is open for coverage",
          employee.id,
          buildNotificationHtml(
            "A shift is open for coverage",
            `${activeEmployee.name} opened ${getDayName(shift.date)} ${formatTime(shift.startTime)}-${formatTime(shift.endTime)} for coverage.`
          )
        )
      );
    addAudit(
      "coverage_requested",
      "CoverageRequest",
      request.id,
      `${activeEmployee.name} opened ${getDayName(shift.date)} ${formatTime(shift.startTime)}-${formatTime(shift.endTime)} for coverage.`,
      activeEmployee.id
    );
  }

  function offerCoverage(requestId: string) {
    if (!activeInviteAccepted) {
      window.alert("Accept the invite before offering coverage.");
      return;
    }
    const request = coverage.find((item) => item.id === requestId);
    if (!request || request.status !== "open") return;
    const blocked = coverageBlockReason(request, activeEmployee.id);
    if (blocked) {
      window.alert(blocked);
      return;
    }
    const shift = allShifts.find((item) => item.id === request.shiftId);
    setCoverage((current) =>
      current.map((request) =>
        request.id === requestId ? { ...request, claimedById: activeEmployee.id, status: "offered" } : request
      )
    );
    addNotification(
      "coverage_offer",
      `${activeEmployee.name} offered to cover a shift`,
      "emp_manager",
      buildNotificationHtml(
        `${activeEmployee.name} offered to cover a shift`,
        shift
          ? `${activeEmployee.name} offered to cover ${nameFor(request.requestedById)}'s ${getDayName(shift.date)} ${formatTime(shift.startTime)}-${formatTime(shift.endTime)} shift.`
          : "Review the offer in manager requests."
      )
    );
    addNotification(
      "coverage_offer",
      `${activeEmployee.name} offered to cover your shift`,
      request.requestedById,
      buildNotificationHtml(`${activeEmployee.name} offered to cover your shift`, "A manager still needs to approve the coverage change.")
    );
    addAudit("coverage_offered", "CoverageRequest", requestId, `${activeEmployee.name} offered to cover.`, activeEmployee.id);
  }

  function approveCoverage(requestId: string, approved: boolean) {
    const request = coverage.find((item) => item.id === requestId);
    if (!request || request.status !== "offered") return;
    if (approved && request.claimedById) {
      const blocked = coverageBlockReason(request, request.claimedById);
      if (blocked) {
        window.alert(blocked);
        return;
      }
    }

    setCoverage((current) =>
      current.map((item) =>
        item.id === requestId
          ? {
              ...item,
              status: approved ? "approved" : "rejected",
              managerNote: approved ? "Approved by manager." : "Rejected by manager."
            }
          : item
      )
    );

    if (approved && request.claimedById) {
      assignPublishedShifts({ [request.shiftId]: request.claimedById });
      addNotification(
        "coverage_approved",
        "Coverage change approved",
        request.requestedById,
        buildNotificationHtml("Coverage change approved", `${nameFor(request.claimedById)} is now covering your shift.`)
      );
      addNotification(
        "coverage_approved",
        "Coverage change approved",
        request.claimedById,
        buildNotificationHtml("Coverage change approved", `You are now assigned to cover ${nameFor(request.requestedById)}'s shift.`)
      );
    } else {
      addNotification("coverage_rejected", "Coverage change rejected", request.requestedById, buildNotificationHtml("Coverage change rejected", "The coverage request was not approved."));
      if (request.claimedById) {
        addNotification("coverage_rejected", "Coverage change rejected", request.claimedById, buildNotificationHtml("Coverage change rejected", "The coverage offer was not approved."));
      }
    }

    addAudit(
      approved ? "coverage_approved" : "coverage_rejected",
      "CoverageRequest",
      requestId,
      approved ? "Manager approved a coverage offer." : "Manager rejected a coverage offer."
    );
  }

  function requestSwap() {
    if (!activeInviteAccepted) {
      window.alert("Accept the invite before requesting a swap.");
      return;
    }
    const requesterShift = allShifts.find((shift) => shift.id === swapForm.requesterShiftId);
    const targetShift = allShifts.find((shift) => shift.id === swapForm.targetShiftId);
    if (!requesterShift || !targetShift || !targetShift.employeeId) return;
    const blocked = swapBlockReason(requesterShift, targetShift);
    if (blocked) {
      window.alert(blocked);
      return;
    }

    const request: SwapRequest = {
      id: `swap_${Date.now()}`,
      requesterId: activeEmployee.id,
      targetEmployeeId: targetShift.employeeId,
      requesterShiftId: requesterShift.id,
      targetShiftId: targetShift.id,
      status: "pending_employee_response",
      reason: swapForm.reason || "Swap requested."
    };

    setSwaps((current) => [request, ...current]);
    addNotification(
      "swap_requested",
      `${activeEmployee.name} requested a shift swap`,
      targetShift.employeeId,
      buildNotificationHtml(
        `${activeEmployee.name} requested a shift swap`,
        `${activeEmployee.name} wants to trade ${getDayName(requesterShift.date)} ${formatTime(requesterShift.startTime)} for your ${getDayName(targetShift.date)} ${formatTime(targetShift.startTime)} shift.`
      )
    );
    addAudit("swap_requested", "SwapRequest", request.id, `${activeEmployee.name} requested a shift swap.`, activeEmployee.id);
  }

  function acceptSwap(requestId: string, accepted: boolean) {
    if (!activeInviteAccepted) {
      window.alert("Accept the invite before responding to swaps.");
      return;
    }
    const request = swaps.find((item) => item.id === requestId);
    if (!request) return;
    if (accepted) {
      const blocked = swapApprovalBlockReason(request);
      if (blocked) {
        window.alert(blocked);
        return;
      }
    }
    setSwaps((current) =>
      current.map((request) =>
        request.id === requestId
          ? { ...request, status: accepted ? "pending_manager_approval" : "declined_by_employee" }
          : request
      )
    );
    addNotification(
      "swap_response",
      accepted ? "A swap is ready for manager approval" : "A swap was declined",
      "emp_manager",
      buildNotificationHtml(
        accepted ? "A swap is ready for manager approval" : "A swap was declined",
        `${activeEmployee.name} ${accepted ? "accepted" : "declined"} ${nameFor(request.requesterId)}'s swap request.`
      )
    );
    addNotification(
      "swap_response",
      accepted ? "Swap accepted by coworker" : "Swap declined by coworker",
      request.requesterId,
      buildNotificationHtml(
        accepted ? "Swap accepted by coworker" : "Swap declined by coworker",
        accepted ? "A manager still needs to approve the swap." : `${activeEmployee.name} declined the swap.`
      )
    );
    addAudit(accepted ? "swap_employee_accepted" : "swap_employee_declined", "SwapRequest", requestId, "Employee responded to swap.", activeEmployee.id);
  }

  function approveSwap(requestId: string, approved: boolean) {
    const request = swaps.find((item) => item.id === requestId);
    if (!request || !request.targetShiftId) return;
    if (approved) {
      const blocked = swapApprovalBlockReason(request);
      if (blocked) {
        window.alert(blocked);
        return;
      }
    }

    setSwaps((current) =>
      current.map((item) => (item.id === requestId ? { ...item, status: approved ? "approved" : "rejected_by_manager" } : item))
    );

    if (approved) {
      const requesterShift = allShifts.find((shift) => shift.id === request.requesterShiftId);
      const targetShift = allShifts.find((shift) => shift.id === request.targetShiftId);
      if (!requesterShift || !targetShift) return;
      assignPublishedShifts({ [requesterShift.id]: targetShift.employeeId, [targetShift.id]: requesterShift.employeeId });
      addNotification("swap_approved", "Shift swap approved", request.requesterId, buildNotificationHtml("Shift swap approved", "Your schedule was updated with the approved swap."));
      addNotification("swap_approved", "Shift swap approved", request.targetEmployeeId, buildNotificationHtml("Shift swap approved", "Your schedule was updated with the approved swap."));
    } else {
      addNotification("swap_rejected", "Shift swap rejected", request.requesterId, buildNotificationHtml("Shift swap rejected", "The manager rejected the swap."));
      addNotification("swap_rejected", "Shift swap rejected", request.targetEmployeeId, buildNotificationHtml("Shift swap rejected", "The manager rejected the swap."));
    }

    addAudit(approved ? "swap_approved" : "swap_rejected", "SwapRequest", requestId, approved ? "Manager approved a swap." : "Manager rejected a swap.");
  }

  function exportCsv() {
    const csv = buildHoursCsv(people, reportWindow.shifts);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `the-schedule-hours-${reportWindow.period.startDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function beginEditEmployee(employee: Employee) {
    const parts = employeeNameParts(employee.name);
    setEditingEmployeeId(employee.id);
    setEmployeeEdit({
      ...parts,
      email: employee.email
    });
  }

  function cancelEditEmployee() {
    setEditingEmployeeId(null);
    setEmployeeEdit({ firstName: "", lastName: "", email: "" });
  }

  async function saveEmployeeEdit(employeeId: string) {
    const employee = people.find((person) => person.id === employeeId);
    const email = employeeEdit.email.trim().toLowerCase();
    const name = employeeFullName(employeeEdit);
    if (!employee || !name || !email) return;
    if (people.some((employee) => employee.id !== employeeId && employee.email.toLowerCase() === email)) {
      window.alert("That Gmail account is already approved.");
      return;
    }

    if (inviteStatusFor(employee) === "invited") {
      setSavingEmployeeId(employeeId);
      setInviteActionFeedback(null);
      try {
        const response = await fetch("/api/invites", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            currentEmail: employee.email,
            email,
            name,
            storeId: store.id,
          }),
        });
        const result = (await response.json()) as {
          employee?: { name: string; email: string };
          error?: string;
        };
        if (!response.ok || !result.employee) {
          throw new Error(result.error ?? "Unable to update the pending invitation.");
        }
      } catch (error) {
        setInviteActionFeedback({
          tone: "error",
          message: error instanceof Error ? error.message : "Unable to update the pending invitation.",
        });
        return;
      } finally {
        setSavingEmployeeId(null);
      }
    }

    setPeople((current) =>
      current.map((employee) => (employee.id === employeeId ? { ...employee, name, email } : employee))
    );
    setInviteAcceptances((current) =>
      current.map((acceptance) => (acceptance.employeeId === employeeId ? { ...acceptance, name, email } : acceptance))
    );
    addAudit(
      inviteStatusFor(employee) === "invited" ? "employee_invite_updated" : "employee_updated",
      "User",
      employeeId,
      inviteStatusFor(employee) === "invited"
        ? `Updated the pending invitation for ${name} to ${email}.`
        : `Updated employee info for ${name}.`,
    );
    setInviteActionFeedback({
      tone: "success",
      message:
        inviteStatusFor(employee) === "invited"
          ? `Pending invitation updated to ${email}. Select Resend invite to email a fresh link.`
          : `Updated ${name}.`,
    });
    cancelEditEmployee();
  }

  async function resendEmployeeInvite(employee: Employee) {
    if (inviteStatusFor(employee) !== "invited" || resendingInviteId) return;

    setResendingInviteId(employee.id);
    setInviteActionFeedback(null);
    try {
      const response = await fetch("/api/invites", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: employee.email,
          name: employee.name,
          storeId: store.id,
        }),
      });
      const result = (await response.json()) as {
        notification?: { status: NotificationEntry["status"]; reason?: string | null };
        error?: string;
      };
      if (!response.ok || !result.notification) {
        throw new Error(result.error ?? "Unable to resend the invitation.");
      }
      const notification = result.notification;

      setNotifications((current) => [
        {
          id: `note_invite_resent_${Date.now()}`,
          userId: employee.id,
          type: "employee_invited",
          subject: "You've been invited to The Schedule",
          status: notification.status,
          createdAt: new Date().toISOString(),
        },
        ...current,
      ]);
      addAudit(
        "employee_invite_resent",
        "User",
        employee.id,
        `Resent the employee invitation to ${employee.email}.`,
      );
      setInviteActionFeedback({
        tone: notification.status === "failed" ? "error" : "success",
        message:
          notification.status === "failed"
            ? `The fresh invitation was created, but email delivery failed${notification.reason ? `: ${notification.reason}` : "."}`
            : `A fresh invitation link was ${notification.status} to ${employee.email}.`,
      });
    } catch (error) {
      setInviteActionFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "Unable to resend the invitation.",
      });
    } finally {
      setResendingInviteId(null);
    }
  }

  function addEmployee() {
    const email = newEmployee.email.trim().toLowerCase();
    const name = employeeFullName(newEmployee);
    if (!email || !name) return;
    if (people.some((employee) => employee.email.toLowerCase() === email)) {
      window.alert("That Gmail account is already approved.");
      return;
    }

    const employee: Employee = {
      id: `emp_${Date.now()}`,
      name,
      email,
      role: "employee",
      active: true
    };

    setPeople((current) => [...current, employee]);
    setNewEmployee({ firstName: "", lastName: "", email: "" });
    const notificationId = addNotification(
      "employee_invited",
      "You've been invited to The Schedule",
      employee.id,
      buildNotificationHtml(
        "You've been invited to The Schedule",
        "Use the Google account this invitation was sent to to accept it and access The Schedule.",
        "Accept invitation"
      ),
      { to: employee.email, recipientName: employee.name },
      false
    );
    void fetch("/api/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: employee.name,
        email: employee.email,
        storeId: store.id
      })
    })
      .then((response) => {
        if (!response.ok) throw new Error("Unable to create production invite.");
        return response.json() as Promise<{ invitation: { inviteUrl: string }; notification: { status: NotificationEntry["status"]; reason?: string } }>;
      })
      .then((result) => {
        setNotifications((current) =>
          current.map((entry) =>
            entry.id === notificationId
              ? {
                  ...entry,
                  status: result.notification.status
                }
              : entry
          )
        );
        addAudit("employee_invite_link_created", "StoreInvitation", employee.id, `Created invite link for ${employee.email}.`);
      })
      .catch(() => {
        setNotifications((current) => current.map((entry) => (entry.id === notificationId ? { ...entry, status: "failed" } : entry)));
        sendOwnerAlert("software_outage", "Production invite creation failed", [
          { label: "Employee", value: employee.name },
          { label: "Email", value: employee.email },
          { label: "Store", value: store.name },
          { label: "Detected at", value: new Date().toISOString() }
        ]);
      });
    addAudit("employee_invited", "User", employee.id, `Invited ${employee.email} to join ${store.name}.`);
  }

  async function resetTestRun() {
    if (!isManager) return;
    try {
      beginServerAction();
      const response = await fetch("/api/test-state", { method: "DELETE" });
      const result = await response.json() as StoredTestState & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to reset the workspace.");
      acceptServerState(result);
      setMode("manager");
      setActiveTab("dashboard");
      setSelectedShiftId(null);
      setShowPublishReview(false);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Unable to reset the workspace.");
    } finally {
      endServerAction();
    }
  }

  async function resetProductionUatRun() {
    if (!isManager || cleanResetConfirmation !== CLEAN_RUN_CONFIRMATION) return;
    const confirmed = window.confirm(
      "This will erase the production UAT run, all invitation/notification history, and every test account's Google link and session. m.kodithuwakku803@gmail.com and a.t.morris03@gmail.com will remain as managers and schedulable staff. Other employees will require new invitations. Continue?"
    );
    if (!confirmed) return;

    setCleanResetStatus("resetting");
    setHasLoadedStoredState(false);
    try {
      beginServerAction();
      const response = await fetch("/api/uat/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: cleanResetConfirmation })
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to reset production UAT.");

      window.localStorage.removeItem("the-schedule-theme");
      window.location.assign("/?reset=complete");
    } catch (error) {
      setCleanResetStatus("error");
      setHasLoadedStoredState(true);
      window.alert(error instanceof Error ? error.message : "Unable to reset production UAT.");
    } finally {
      endServerAction();
    }
  }

  async function backUpWorkspaceNow() {
    if (!isManager) return;
    setBackupAction("backing_up");
    try {
      beginServerAction();
      const response = await fetch("/api/backups/workspace", { method: "POST" });
      const result = (await response.json()) as { backup?: WorkspaceBackupStatus; error?: string };
      if (!response.ok || !result.backup) throw new Error(result.error ?? "Unable to back up the schedule.");
      setBackupStatus(result.backup);
      setBackupAction("idle");
    } catch (error) {
      setBackupAction("error");
      window.alert(error instanceof Error ? error.message : "Unable to back up the schedule.");
    } finally {
      endServerAction();
    }
  }

  async function restoreWorkspaceFromBackup() {
    if (!isManager || restoreConfirmation !== RESTORE_WORKSPACE_CONFIRMATION) return;
    const confirmed = window.confirm(
      "Restore the latest schedule backup? This replaces the current schedule workspace and prevents older open tabs from overwriting the recovery."
    );
    if (!confirmed) return;

    setBackupAction("restoring");
    setHasLoadedStoredState(false);
    try {
      beginServerAction();
      const response = await fetch("/api/backups/workspace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: restoreConfirmation })
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to restore the schedule backup.");

      window.location.assign("/?restored=complete");
    } catch (error) {
      setBackupAction("error");
      setHasLoadedStoredState(true);
      window.alert(error instanceof Error ? error.message : "Unable to restore the schedule backup.");
    } finally {
      endServerAction();
    }
  }

  function applyDayProgressionState(state: StoredTestState) {
    acceptServerState(state);
    setSelectedShiftId(state.shifts[0]?.id ?? null);
    setAvailabilityForm((current) => ({ ...current, date: state.period.startDate }));
    setShowPublishReview(false);
    setShowOnlyUnassigned(false);
  }

  async function runDayProgressionAction(action: DayProgressionAction) {
    if (!isManager || dayProgressionAction) return;
    if (
      action === "start_next_cycle" &&
      !window.confirm(
        "Archive the published schedule, protect it in the backup, and open the next schedule period? The published period will remain in Schedule history."
      )
    ) {
      return;
    }

    setDayProgressionAction(action);
    setDayProgressionMessage("");
    try {
      const revision = beginServerAction();
      const response = await fetch("/api/uat/day-progression", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...revision, action })
      });
      const result = (await response.json()) as { state?: StoredTestState; message?: string; error?: string };
      if (!response.ok || !result.state) throw new Error(result.error ?? "Unable to advance the schedule test.");
      applyDayProgressionState(result.state);
      setDayProgressionMessage(result.message ?? "The schedule test was updated.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to advance the schedule test.";
      setDayProgressionMessage(message);
      window.alert(message);
    } finally {
      endServerAction();
      setDayProgressionAction(null);
    }
  }

  function applyScenarioPreset(preset: ScenarioPreset) {
    if (!isManager) return;
    const presetAvailability = preset === "fresh" ? [] : availabilitySubmissions;
    const defaultShiftBlocks = generateDefaultShifts(schedulePeriod);
    const presetInviteAcceptances =
      preset === "fresh"
        ? []
        : employees
            .filter((employee) => employee.role === "employee")
            .map((employee) => ({
              id: `preset_acceptance_${employee.id}`,
              employeeId: employee.id,
              acceptedAt: "2026-09-05T18:00:00.000Z",
              email: employee.email,
              name: employee.name
            }));
    const generatedDraft = autoAssignDraftShifts(defaultShiftBlocks, employees, presetAvailability);
    const nextPeriod =
      preset === "published"
        ? { ...schedulePeriod, status: "published" as const, publishedAt: "2026-09-12T16:00:00.000Z" }
        : { ...schedulePeriod, status: "draft" as const, publishedAt: undefined };
    const nextShifts =
      preset === "draft"
        ? generatedDraft
        : preset === "published"
          ? initialShifts
          : defaultShiftBlocks;

    setMode("manager");
    setActiveTab("dashboard");
    setPeople(employees);
    setPeriod(nextPeriod);
    setShifts(nextShifts);
    setAvailability(presetAvailability);
    setCoverage(preset === "published" ? coverageRequests : []);
    setSwaps(preset === "published" ? swapRequests : []);
    setAuditLog([
      {
        id: `audit_preset_${Date.now()}`,
        actorId: "emp_manager",
        action: "uat_preset_loaded",
        entityType: "TestScenario",
        entityId: preset,
        summary: `Loaded ${preset.replaceAll("_", " ")} UAT scenario.`,
        createdAt: new Date().toISOString()
      },
      ...DEFAULT_AUDIT_LOG
    ]);
    setNotifications([]);
    setAvailabilityDrafts({});
    setUatIssues([]);
    setInviteAcceptances(presetInviteAcceptances);
    setUatChecklist({});
    setDayProgression({ enabled: false, currentDate: nextPeriod.availabilityOpenAt, cycleNumber: 1 });
    setScheduleHistory([]);
    setDayProgressionAction(null);
    setDayProgressionMessage("");
    setSelectedShiftId(nextShifts[0]?.id ?? null);
    setShowOnlyUnassigned(false);
    setShowIssueReporter(false);
    setShowPublishReview(false);
    cancelEditEmployee();
  }

  const managerTabs: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
    { id: "dashboard", label: "Dashboard", icon: <CalendarDays size={16} /> },
    { id: "employees", label: "Employees", icon: <Users size={16} /> },
    { id: "availability", label: "Availability", icon: <Clock size={16} /> },
    { id: "builder", label: "Builder", icon: <Plus size={16} /> },
    { id: "requests", label: "Requests", icon: <Repeat2 size={16} /> },
    { id: "reports", label: "Reports", icon: <FileText size={16} /> },
    { id: "uat-plan", label: "Test Plan", icon: <Check size={16} /> },
    { id: "issues", label: "UAT Issues", icon: <ClipboardList size={16} /> },
    { id: "notifications", label: "Notifications", icon: <Mail size={16} /> },
    { id: "settings", label: "Settings", icon: <Settings size={16} /> }
  ];

  const employeeTabs: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
    { id: "dashboard", label: "Dashboard", icon: <CalendarDays size={16} /> },
    { id: "my-shifts", label: "My shifts", icon: <Clock size={16} /> },
    { id: "submit", label: "Availability", icon: <Send size={16} /> },
    { id: "team", label: "Team schedule", icon: <Users size={16} /> },
    { id: "requests", label: "Coverage", icon: <Repeat2 size={16} /> }
  ];

  const historyControls = (kind: keyof WorkspaceView, loaded: number, label: string) => (
    <div className="my-3" aria-live="polite">
      {historyTotals[kind] > loaded && (
        <Button variant="secondary" disabled={historyLoading || serverActionPending || persistenceStatus !== "saved"} onClick={() => void loadHistory(kind)}>
          {historyLoading ? "Loading history…" : label}
        </Button>
      )}
      {historyError?.kind === kind && <p role="alert" className="mt-2 text-sm text-warn">{historyError.message}</p>}
    </div>
  );
  const olderScheduleControl = historyControls("schedules", scheduleHistory.length, "Load older schedules");

  const publishedCalendar = viewedPublishedWindow ? (
    <Section title="Published schedules" icon={<CalendarDays size={18} />}>
      <Field label="Schedule period">
        <select className={inputBase} value={viewedPublishedWindow.period.id} onChange={(event) => { setSelectedPublishedPeriodId(event.target.value); setWorkedCorrection({ shiftId: "", employeeId: "", startTime: "", endTime: "", reason: "" }); setWorkedCorrectionMessage(""); }}>
          {publishedWindows.map((window) => <option key={window.period.id} value={window.period.id}>{window.period.name}</option>)}
        </select>
      </Field>
      {isManager && mode === "manager" && (
        <div className="my-4 rounded-lg border border-line bg-paper p-4">
          <h3 className="font-black">Correct a completed shift</h3>
          <p className="mt-1 text-sm text-ink/65">Select a shift from a previous day and record who worked it and their actual start and end times. Original published assignments and times stay in the hours report. This correction does not send shift notifications.</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <Field label="Completed shift">
              <select className={inputBase} value={workedCorrection.shiftId} onChange={(event) => {
                const shift = viewedPublishedWindow.shifts.find((item) => item.id === event.target.value);
                setWorkedCorrection({ shiftId: event.target.value, employeeId: shift?.employeeId ?? "", startTime: shift?.startTime ?? "", endTime: shift?.endTime ?? "", reason: "" });
                setWorkedCorrectionMessage("");
              }}>
                <option value="">Select a completed shift</option>
                {viewedPublishedWindow.shifts.filter((shift) => shift.date < todayIso).map((shift) => (
                  <option key={shift.id} value={shift.id}>{getDayName(shift.date)} {formatTime(shift.startTime)}–{formatTime(shift.endTime)} · {shift.employeeId ? nameFor(shift.employeeId) : shift.externalAssigneeName ?? "Unassigned"}</option>
                ))}
              </select>
            </Field>
            <Field label="Employee who worked">
              <select className={inputBase} value={workedCorrection.employeeId} onChange={(event) => setWorkedCorrection({ ...workedCorrection, employeeId: event.target.value })}>
                <option value="">Keep current assignment</option>
                {people.filter((person) => person.active || viewedPublishedWindow.shifts.some((shift) =>
                  shift.id === workedCorrection.shiftId && (shift.employeeId === person.id || shift.originalEmployeeId === person.id)
                )).map((person) => <option key={person.id} value={person.id}>{person.name}{person.active ? "" : " (inactive)"}</option>)}
              </select>
            </Field>
            <Field label="Actual start time">
              <input type="time" className={inputBase} value={workedCorrection.startTime} onChange={(event) => setWorkedCorrection({ ...workedCorrection, startTime: event.target.value })} />
            </Field>
            <Field label="Actual end time">
              <input type="time" className={inputBase} value={workedCorrection.endTime} onChange={(event) => setWorkedCorrection({ ...workedCorrection, endTime: event.target.value })} />
            </Field>
            <Field label="Reason for correction">
              <input className={inputBase} value={workedCorrection.reason} onChange={(event) => setWorkedCorrection({ ...workedCorrection, reason: event.target.value })} placeholder="For example: covered after the assigned employee became sick" />
            </Field>
            <div className="self-end"><Button onClick={saveWorkedCorrection} disabled={!workedCorrection.shiftId || !validTimeRange(workedCorrection.startTime, workedCorrection.endTime) || !workedCorrection.reason.trim()}>Save worked shift correction</Button></div>
          </div>
          {workedCorrectionMessage && <p role="status" className="mt-3 text-sm font-semibold">{workedCorrectionMessage}</p>}
        </div>
      )}
      <MobileTeamSchedule people={people} calendarWeeks={publishedWeeks} activeEmployeeId={activeEmployee.id} period={viewedPublishedWindow.period} onSaveMallHours={isManager && mode === "manager" ? saveScheduleMallHours : undefined} />
      <ScheduleGrid title={viewedPublishedWindow.period.name} people={people} calendarWeeks={publishedWeeks} onSaveMallHours={isManager && mode === "manager" ? saveScheduleMallHours : undefined} availability={availability} showAssignments className="hidden md:block" />
    </Section>
  ) : <div className="rounded-lg border border-line bg-white p-4">Your manager has not published a schedule yet.</div>;

  const tabs = mode === "manager" ? managerTabs : employeeTabs;

  return (
    <main className={cx("min-h-screen bg-paper text-ink", mode === "employee" && "max-md:overflow-x-hidden")}>
      {persistenceError && (
        <div role="alert" className="sticky top-0 z-50 border-b border-danger bg-white p-4 text-sm">
          <strong>Saving paused.</strong> {persistenceError} Your unsaved changes remain in this tab.
          <div className="mt-2 flex gap-2">
            <Button variant="secondary" onClick={() => {
              if (unsavedSnapshotRef.current) downloadBlob(new Blob([JSON.stringify(unsavedSnapshotRef.current, null, 2)], { type: "application/json" }), "unsaved-schedule.json");
            }}>Download unsaved changes</Button>
            <Button onClick={() => {
              if (!unsavedSnapshotRef.current || window.confirm("Discard unsaved changes in this tab and load the latest saved schedule? Download them first if you need a copy.")) window.location.reload();
            }}>Reload latest schedule</Button>
            <Button variant="secondary" onClick={() => void signOut({ callbackUrl: "/" })}>Sign out</Button>
          </div>
        </div>
      )}
      <fieldset disabled={Boolean(persistenceError) || serverActionPending || !hasLoadedStoredState} className="contents">
      {mode === "employee" && (
        <MobileEmployeeHeader
          employee={activeEmployee}
          period={activeTab === "submit" ? period : viewedPublishedWindow?.period ?? period}
          status={activeTab === "submit" ? period.status : viewedPublishedWindow?.period.status ?? period.status}
          currentTheme={currentTheme}
          onToggleTheme={() => setThemePreference(currentTheme === "dark" ? "light" : "dark")}
          onSignOut={() => void signOut({ callbackUrl: "/" })}
        />
      )}
      <header className={cx("no-print sticky top-0 z-30 border-b border-line bg-white", mode === "employee" && "hidden md:block")}>
        <div className="mx-auto flex max-w-[1800px] flex-col gap-3 px-4 py-3 xl:px-6 2xl:px-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-black sm:text-xl">The Schedule</h1>
              <p className="truncate text-sm text-ink/60">{store.name}</p>
            </div>
            <Badge tone={period.status === "published" ? "good" : "warn"}>{period.status}</Badge>
            <Badge tone={persistenceTone}>{persistenceLabel}</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden max-w-[260px] items-center gap-2 rounded-md border border-line bg-paper px-3 py-2 text-sm md:flex">
              <ShieldCheck size={16} className="shrink-0 text-mall" />
              <span className="truncate">
                <strong>{currentIdentity?.name ?? "Test user"}</strong>
              </span>
            </div>
            {isManager && (
              <div className="inline-flex rounded-lg border border-line bg-white p-1">
                <button
                  className={cx("h-8 rounded-md px-3 text-sm font-semibold", mode === "manager" && "bg-brand text-white")}
                  onClick={() => {
                    setMode("manager");
                    setActiveTab("dashboard");
                  }}
                >
                  Manager
                </button>
                <button
                  className={cx("h-8 rounded-md px-3 text-sm font-semibold", mode === "employee" && "bg-brand text-white")}
                  onClick={() => {
                    setMode("employee");
                    setActiveTab("dashboard");
                  }}
                >
                  My employee view
                </button>
              </div>
            )}

            <Button
              variant="secondary"
              onClick={() => setThemePreference(currentTheme === "dark" ? "light" : "dark")}
              title={`Switch to ${currentTheme === "dark" ? "light" : "dark"} mode`}
            >
              {currentTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
              {currentTheme === "dark" ? "Light" : "Dark"}
            </Button>
            {isDevelopmentTestMode && isManager && (
              <>
                <Button variant="secondary" onClick={() => void sendTestEmail()} disabled={testEmailStatus === "sending"}>
                  <Mail size={16} />
                  {testEmailStatus === "sending" ? "Sending" : "Test"}
                </Button>
                <Button variant="secondary" onClick={resetTestRun}>
                  <RefreshCw size={16} />
                  Reset
                </Button>
              </>
            )}
            <Button variant="secondary" onClick={() => void signOut({ callbackUrl: "/" })}>
              <LogOut size={16} />
              Sign out
            </Button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-[1800px] gap-2 overflow-x-auto px-4 pb-3 xl:px-6 2xl:px-8">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={cx(
                "inline-flex h-9 shrink-0 items-center gap-2 rounded-md border px-3 text-sm font-semibold",
                activeTab === tab.id ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:bg-paper",
                mode === "employee" && tab.id === "submit" && activeEmployeeNeedsAvailability && activeTab !== tab.id && "border-warn bg-warn/10 text-warn",
                tab.id === "requests" &&
                  (mode === "manager" ? pendingManagerRequests > 0 : activeEmployeeRequestCount > 0) &&
                  activeTab !== tab.id &&
                  "border-warn bg-warn/10 text-warn"
              )}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.icon}
              {tab.label}
              {mode === "employee" && tab.id === "submit" && activeEmployeeNeedsAvailability && (
                <span className={cx("grid size-5 place-items-center rounded-full text-[11px]", activeTab === tab.id ? "bg-white text-warn" : "bg-warn text-white")}>
                  !
                </span>
              )}
              {mode === "manager" && tab.id === "availability" && missingAvailability.length > 0 && (
                <span className={cx("grid min-w-5 place-items-center rounded-full px-1 text-[11px]", activeTab === tab.id ? "bg-white text-warn" : "bg-warn text-white")}>
                  {missingAvailability.length}
                </span>
              )}
              {mode === "manager" && tab.id === "issues" && openUatIssues.length > 0 && (
                <span className={cx("grid min-w-5 place-items-center rounded-full px-1 text-[11px]", activeTab === tab.id ? "bg-white text-warn" : "bg-warn text-white")}>
                  {openUatIssues.length}
                </span>
              )}
              {tab.id === "requests" && (mode === "manager" ? pendingManagerRequests > 0 : activeEmployeeRequestCount > 0) && (
                <span className={cx("grid min-w-5 place-items-center rounded-full px-1 text-[11px]", activeTab === tab.id ? "bg-white text-warn" : "bg-warn text-white")}>
                  {mode === "manager" ? pendingManagerRequests : activeEmployeeRequestCount}
                </span>
              )}
            </button>
          ))}
        </nav>
      </header>

      {isDevelopmentTestMode && isManager && <div className="no-print border-b border-line bg-paper">
        <div className="mx-auto flex max-w-[1800px] flex-col gap-3 px-4 py-2.5 text-sm xl:px-6 2xl:px-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-2">
            <ShieldCheck size={17} className="mt-0.5 shrink-0 text-mall" />
            <div>
              <span className="font-black">Test mode</span>
              <span className="text-ink/60"> - role switcher and UAT presets</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setShowIssueReporter((current) => !current)}>
              <ClipboardList size={16} />
              Report issue
            </Button>
            <Button variant="secondary" onClick={() => applyScenarioPreset("fresh")}>Fresh pre-release</Button>
            <Button variant="secondary" onClick={() => applyScenarioPreset("availability")}>Availability submitted</Button>
            <Button variant="secondary" onClick={() => applyScenarioPreset("draft")}>Draft generated</Button>
            <Button variant="secondary" onClick={() => applyScenarioPreset("published")}>Published</Button>
          </div>
        </div>
      </div>}

      <div className="mx-auto grid max-w-[1800px] gap-4 px-4 py-4 pb-24 xl:px-6 2xl:px-8 md:pb-4">
        {showIssueReporter && (
          <Section title="Report UAT Issue" icon={<ClipboardList size={18} />}>
            <div className="grid gap-3 lg:grid-cols-[220px_1fr_auto] lg:items-end">
              <Field label="Category">
                <select
                  className={inputBase}
                  value={issueForm.category}
                  onChange={(event) => setIssueForm((current) => ({ ...current, category: event.target.value as UatIssueCategory }))}
                >
                  {issueCategories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="What happened?">
                <input
                  className={inputBase}
                  value={issueForm.note}
                  onChange={(event) => setIssueForm((current) => ({ ...current, note: event.target.value }))}
                  placeholder="Short note for UAT follow-up"
                />
              </Field>
              <Button onClick={submitUatIssue} disabled={!issueForm.note.trim()}>
                <Send size={16} />
                Save issue
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-ink/55">
              <Badge>{mode}</Badge>
              <Badge>{activeTab}</Badge>
              {mode === "employee" && <Badge>{activeEmployee.name}</Badge>}
              <Badge>{currentTheme}</Badge>
            </div>
          </Section>
        )}

        {activeTab === "dashboard" && mode === "employee" && (
          <>
            <MobileEmployeeDashboard
              employee={activeEmployee}
              period={period}
              inviteAccepted={activeInviteAccepted}
              needsAvailability={activeEmployeeNeedsAvailability}
              shifts={upcomingShifts}
              coverageRequests={coverage}
              onOpenAvailability={() => setActiveTab("submit")}
              onOpenShifts={() => setActiveTab("my-shifts")}
              onOpenTeam={() => setActiveTab("team")}
              onRequestCoverage={requestCoverage}
            />
          <div className="hidden gap-4 md:grid lg:grid-cols-[0.9fr_1.1fr]">
            <Section title={activeEmployee.name} icon={<CalendarDays size={18} />}>
              <div className="grid gap-3">
                <div className={cx("rounded-lg border p-4", activeInviteAccepted ? "border-approve/30 bg-approve/10" : "border-warn bg-warn/10")}>
                  <div className="flex items-start gap-3">
                    <span className={cx("mt-0.5", activeInviteAccepted ? "text-approve" : "text-mall")}>
                      {activeInviteAccepted ? <Check size={20} /> : <Mail size={20} />}
                    </span>
                    <div className="min-w-0">
                      <div className="font-black">{activeInviteAccepted ? "Active" : "Invited"}</div>
                      <div className="mt-1 text-sm text-ink/60">{activeEmployee.email}</div>
                    </div>
                  </div>
                  {!activeInviteAccepted && (
                    <Button className="mt-3" variant="secondary" onClick={acceptInviteForActiveEmployee}>
                      <Check size={16} />
                      Accept invite
                    </Button>
                  )}
                </div>
                {activeEmployee.role === "manager" && (
                  <div className="rounded-lg border border-mall/30 bg-mall/10 p-4">
                    <div className="flex items-start gap-3">
                      <ShieldCheck className="mt-0.5 text-mall" size={20} />
                      <div>
                        <div className="font-black">Manager floor view</div>
                        <div className="mt-1 text-sm text-ink/60">Employee tools for the manager account.</div>
                      </div>
                    </div>
                  </div>
                )}
                <div
                  className={cx(
                    "rounded-lg border p-4",
                    activeEmployeeNeedsAvailability ? "border-warn bg-warn/10" : "border-approve/30 bg-approve/10"
                  )}
                >
                  <div className="flex items-start gap-3">
                    <span className={cx("mt-0.5", activeEmployeeNeedsAvailability ? "text-warn" : "text-approve")}>
                      {activeEmployeeNeedsAvailability ? <AlertTriangle size={20} /> : <Check size={20} />}
                    </span>
                    <div>
                      <div className="font-black">
                        {activeEmployeeNeedsAvailability ? "Availability still needed" : "Availability submitted"}
                      </div>
                      <div className="mt-1 text-sm text-ink/60">Due before {period.availabilityDeadlineAt}</div>
                    </div>
                  </div>
                  {activeEmployeeNeedsAvailability && (
                    <Button className="mt-3" onClick={() => setActiveTab("submit")}>
                      <Send size={16} />
                      Submit availability
                    </Button>
                  )}
                </div>
                <div className="rounded-lg border border-line p-4 md:hidden">
                  <div className="text-xs font-semibold uppercase tracking-normal text-ink/55">Quick actions</div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Button variant="secondary" onClick={() => setActiveTab("submit")}>
                      <Send size={16} />
                      Availability
                    </Button>
                    <Button variant="secondary" onClick={() => setActiveTab("my-shifts")}>
                      <Clock size={16} />
                      My shifts
                    </Button>
                    <Button variant="secondary" onClick={() => setActiveTab("team")}>
                      <CalendarDays size={16} />
                      Team
                    </Button>
                    <Button variant="secondary" onClick={() => setShowIssueReporter(true)}>
                      <ClipboardList size={16} />
                      Report issue
                    </Button>
                  </div>
                </div>
                <div className="grid gap-2 rounded-lg border border-line bg-paper p-4">
                  <div className="text-xs font-semibold uppercase tracking-normal text-ink/55">Flow</div>
                  <div className="grid gap-2 text-sm">
                    <div className="flex items-center gap-2">
                      <Badge tone={activeEmployeeNeedsAvailability ? "warn" : "good"}>1</Badge>
                      Submit availability.
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={shifts.length > 0 ? "good" : "neutral"}>2</Badge>
                      Build the draft.
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={period.status === "published" ? "good" : "neutral"}>3</Badge>
                      Publish and review.
                    </div>
                  </div>
                </div>
              </div>
            </Section>
            <Section title="My Upcoming Shifts" icon={<Clock size={18} />}>
              <ShiftList shifts={upcomingShifts} localMinute={shiftLocalMinute} emptyMessage="No upcoming shifts." coverageRequests={coverage} onRequestCoverage={requestCoverage} />
            </Section>
          </div>
          </>
        )}

        {activeTab === "dashboard" && mode === "manager" && (
          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric label={dayProgression.enabled ? "Simulated date" : "Today"} value={shortDayLabel(todayIso)} detail={testStep} tone={period.status === "published" ? "good" : "warn"} />
              <Metric
                label="Availability"
                value={`${schedulableSubmittedIds.size}/${schedulableEmployees.length}`}
                detail={`${missingAvailability.length} still missing`}
                tone={schedulableSubmittedIds.size === schedulableEmployees.length ? "good" : "warn"}
              />
              <Metric label="Open requests" value={String(pendingManagerRequests)} detail="Need manager action" tone={pendingManagerRequests ? "warn" : "good"} />
              <Metric label="Draft shifts" value={String(shifts.length)} detail={shifts.length ? "Ready for assignment" : "Generate from templates"} />
            </div>

            <Section
              title="Guided Full Schedule Run"
              icon={<Check size={18} />}
              action={
                <Button variant="secondary" onClick={() => setActiveTab("uat-plan")}>
                  Open guided checklist
                </Button>
              }
            >
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Metric label="Passed" value={`${completedGuidedUatItems}/${GUIDED_UAT_STEPS.length}`} detail="Normal production flow" tone={completedGuidedUatItems === GUIDED_UAT_STEPS.length ? "good" : "neutral"} />
                <Metric label="Failed" value={String(failedGuidedUatItems)} detail="Log and retest" tone={failedGuidedUatItems ? "warn" : "good"} />
                <Metric label="Blocked" value={String(blockedGuidedUatItems)} detail="Needs setup or another account" tone={blockedGuidedUatItems ? "warn" : "good"} />
                <Metric label="Not run" value={String(notRunGuidedUatItems)} detail={`${GUIDED_UAT_PHASES.length} ordered phases`} />
              </div>
            </Section>

            <ScheduleGrid
              title={period.name}
              people={people}
              calendarWeeks={calendarWeeks}
              onSaveMallHours={(date, hours) => saveScheduleMallHours(date, hours, period.id)}
              draftMallHours={period.status === "draft"}
              availability={availability}
              showAssignments
            />
            {olderScheduleControl}
            {publishedCalendar}
            <Section title="Schedule windows" icon={<CalendarDays size={18} />}>
              <p className="text-sm leading-6">{period.status === "published"
                ? `${nextScheduleWindow.name} opens for availability automatically on ${nextScheduleWindow.availabilityOpenAt}. Reminders: ${availabilityReminderDate(nextScheduleWindow.releaseDate)}. Availability deadline: ${nextScheduleWindow.availabilityDeadlineAt}. Publish by ${nextScheduleWindow.releaseDate}.`
                : `Preparing ${period.name}. Availability opens ${period.availabilityOpenAt}, reminders start ${availabilityReminderDate(period.releaseDate)}, submissions close ${period.availabilityDeadlineAt}, and publication is due ${period.releaseDate}. Published schedules remain available above.`}</p>
            </Section>
            <Section title="Activity" icon={<ShieldCheck size={18} />}>
              {historyControls("audit", auditLog.length, "Load full activity history")}
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {missingAvailability.length > 0 && (
                  <div className="rounded-lg border border-warn bg-warn/10 p-3">
                    <div className="flex items-center gap-2 font-bold text-warn">
                      <AlertTriangle size={16} />
                      Availability missing
                    </div>
                    <p className="mt-1 text-sm text-ink/60">
                      {missingAvailability.map((employee) => employee.name).join(", ")}
                    </p>
                  </div>
                )}
                {visibleNotifications.slice(0, 3).map((entry) => (
                  <div key={entry.id} className="rounded-lg border border-line bg-paper p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold">{entry.subject}</span>
                      <Badge tone={entry.status === "failed" ? "danger" : entry.status === "sent" ? "good" : "neutral"}>{entry.status}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-ink/60">
                      {entry.type.replaceAll("_", " ")}
                      {entry.userId ? ` - ${nameFor(entry.userId)}` : ""}
                    </p>
                  </div>
                ))}
                {visibleAuditLog.map((entry) => (
                  <div key={entry.id} className="rounded-lg border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold">{entry.action.replaceAll("_", " ")}</span>
                      <span className="text-xs text-ink/55">{new Date(entry.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-ink/60">{entry.summary}</p>
                  </div>
                ))}
              </div>
            </Section>
          </div>
        )}

        {activeTab === "employees" && mode === "manager" && (
          <Section title="Employees" icon={<Users size={18} />}>
            {inviteActionFeedback && (
              <div
                className={cx(
                  "mb-4 rounded-lg border p-3 text-sm font-semibold",
                  inviteActionFeedback.tone === "success"
                    ? "border-approve/30 bg-approve/10 text-approve"
                    : "border-warn/40 bg-warn/10 text-warn",
                )}
              >
                {inviteActionFeedback.message}
              </div>
            )}
            <div className="mb-4 grid gap-3 rounded-lg border border-line p-4 lg:grid-cols-[1fr_1fr_1.4fr_auto]">
              <Field label="First name">
                <input className={inputBase} value={newEmployee.firstName} onChange={(event) => setNewEmployee({ ...newEmployee, firstName: event.target.value })} />
              </Field>
              <Field label="Last name">
                <input className={inputBase} value={newEmployee.lastName} onChange={(event) => setNewEmployee({ ...newEmployee, lastName: event.target.value })} />
              </Field>
              <Field label="Approved Gmail">
                <input className={inputBase} type="email" value={newEmployee.email} onChange={(event) => setNewEmployee({ ...newEmployee, email: event.target.value })} />
              </Field>
              <div className="flex items-end">
                <Button className="w-full" onClick={addEmployee}>
                  <UserPlus size={16} />
                  Invite
                </Button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-separate border-spacing-0 text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-normal text-ink/55">
                    <th className="border-b border-line pb-2">First</th>
                    <th className="border-b border-line pb-2">Last</th>
                    <th className="border-b border-line pb-2">Approved Gmail</th>
                    <th className="border-b border-line pb-2">Access</th>
                    <th className="border-b border-line pb-2">Status</th>
                    <th className="border-b border-line pb-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {activeEmployees.map((employee) => {
                    const parts = employeeNameParts(employee.name);
                    const status = inviteStatusFor(employee);
                    const isEditing = editingEmployeeId === employee.id;

                    return (
                      <tr key={employee.id}>
                        <td className="border-b border-line py-3 pr-3 font-semibold">
                          {isEditing ? (
                            <input className={inputBase} value={employeeEdit.firstName} onChange={(event) => setEmployeeEdit({ ...employeeEdit, firstName: event.target.value })} />
                          ) : (
                            parts.firstName
                          )}
                        </td>
                        <td className="border-b border-line py-3 pr-3">
                          {isEditing ? (
                            <input className={inputBase} value={employeeEdit.lastName} onChange={(event) => setEmployeeEdit({ ...employeeEdit, lastName: event.target.value })} />
                          ) : (
                            parts.lastName || "-"
                          )}
                        </td>
                        <td className="border-b border-line py-3 pr-3">
                          {isEditing ? (
                            <input className={inputBase} type="email" value={employeeEdit.email} onChange={(event) => setEmployeeEdit({ ...employeeEdit, email: event.target.value })} />
                          ) : (
                            employee.email
                          )}
                        </td>
                        <td className="border-b border-line py-3 capitalize">{employee.role}</td>
                        <td className="border-b border-line py-3">
                          <Badge tone={status === "active" ? "good" : status === "invited" ? "warn" : "neutral"}>
                            {status === "active" ? "Active" : status === "invited" ? "Invited" : "Inactive"}
                          </Badge>
                        </td>
                        <td className="border-b border-line py-3">
                          <div className="flex justify-end gap-2">
                            {isEditing ? (
                              <>
                                <Button
                                  onClick={() => void saveEmployeeEdit(employee.id)}
                                  disabled={savingEmployeeId === employee.id}
                                >
                                  <Check size={16} />
                                  {savingEmployeeId === employee.id ? "Saving" : "Save"}
                                </Button>
                                <Button variant="secondary" onClick={cancelEditEmployee}>
                                  <X size={16} />
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <>
                                {status === "invited" && (
                                  <Button
                                    variant="secondary"
                                    onClick={() => void resendEmployeeInvite(employee)}
                                    disabled={resendingInviteId !== null}
                                  >
                                    <RefreshCw size={16} />
                                    {resendingInviteId === employee.id ? "Resending" : "Resend invite"}
                                  </Button>
                                )}
                                <Button variant="secondary" onClick={() => beginEditEmployee(employee)}>
                                  <Settings size={16} />
                                  Edit
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        {activeTab === "availability" && mode === "manager" && (
          <Section title="Availability Tracker" icon={<Clock size={18} />}>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {activeEmployees.map((employee) => {
                const submission = periodAvailability.find((item) => item.userId === employee.id);
                const inviteStatus = inviteStatusFor(employee);
                return (
                  <div key={employee.id} className="rounded-lg border border-line p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">{employee.name}</div>
                        <div className="text-sm text-ink/60">{employee.email}</div>
                      </div>
                      <Badge tone={inviteStatus !== "active" ? "neutral" : submission?.submittedAt ? "good" : "warn"}>
                        {inviteStatus !== "active" ? "Invited" : submission?.submittedAt ? "Submitted" : "Missing"}
                      </Badge>
                    </div>
                    <div className="mt-3 grid gap-2">
                      {submission?.submittedAt && submission.unavailable.length === 0 && (
                        <div className="rounded-md border border-approve/30 bg-approve/10 p-2 text-sm font-semibold text-approve">
                          Fully available
                        </div>
                      )}
                      {(submission?.unavailable ?? []).map((entry) => (
                        <div key={entry.id} className="rounded-md bg-paper p-2 text-sm">
                          <span className="font-semibold">{getDayName(entry.date)}</span>{" "}
                          {entry.allDay ? "Full day" : `${formatTime(entry.startTime ?? "00:00")}-${formatTime(entry.endTime ?? "00:00")}`}
                          {entry.note ? <span className="text-ink/60"> - {entry.note}</span> : null}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </Section>
        )}

        {activeTab === "builder" && mode === "manager" && (
          <div className="grid gap-4">
            <div className="grid gap-3 md:grid-cols-4">
              <Metric label="Unassigned" value={String(unassignedShifts.length)} detail={`${shifts.length} total shifts`} tone={unassignedShifts.length ? "warn" : "good"} />
              <Metric label="Assigned" value={String(shifts.length - unassignedShifts.length)} detail="Filled shift slots" />
              <Metric
                label="Availability"
                value={`${schedulableSubmittedIds.size}/${schedulableEmployees.length}`}
                detail={`${missingAvailability.length} missing`}
                tone={missingAvailability.length ? "warn" : "good"}
              />
              <Metric label="Selected" value={selectedShift ? shortDayLabel(selectedShift.date) : "-"} detail={selectedShift ? `${formatTime(selectedShift.startTime)}-${formatTime(selectedShift.endTime)}` : "Choose a shift"} />
            </div>
            <Section title="Publish Readiness" icon={<ShieldCheck size={18} />}>
              <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                {[
                  { label: "Shift blocks ready", done: shifts.length > 0 || allDatesClosed, detail: allDatesClosed ? "All dates closed" : `${shifts.length} shifts` },
                  { label: "Availability collected", done: missingAvailability.length === 0, detail: `${missingAvailability.length} missing` },
                  { label: "All shifts assigned", done: unassignedShifts.length === 0 && (shifts.length > 0 || allDatesClosed), detail: `${unassignedShifts.length} unassigned` },
                  {
                    label: "One shift per person/day",
                    done: !scheduleBlockingIssues.some((issue) => issue.code === "duplicate_employee_day"),
                    detail: `${scheduleBlockingIssues.filter((issue) => issue.code === "duplicate_employee_day").length} duplicate assignments`
                  },
                  { label: "Invites accepted", done: assignedPendingInviteShifts.length === 0, detail: `${assignedPendingInviteShifts.length} pending` },
                  { label: "No availability conflicts", done: assignedConflictShifts.length === 0, detail: `${assignedConflictShifts.length} conflicts` },
                  { label: "Mall hours valid", done: !scheduleBlockingIssues.some((issue) => issue.code === "mall_hours_conflict"), detail: `${scheduleBlockingIssues.filter((issue) => issue.code === "mall_hours_conflict").length} conflicts` }
                ].map((item) => (
                  <div key={item.label} className={cx("rounded-lg border p-3", item.done ? "border-approve/30 bg-approve/10" : "border-warn bg-warn/10")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{item.label}</span>
                      <Badge tone={item.done ? "good" : "warn"}>{item.done ? "Ready" : "Check"}</Badge>
                    </div>
                    <div className="mt-1 text-sm text-ink/65">{item.detail}</div>
                  </div>
                ))}
              </div>
            </Section>
            {scheduleBlockingIssues.length > 0 && (
              <ScheduleErrors issues={scheduleBlockingIssues} onSelectShift={setSelectedShiftId} />
            )}
            {showPublishReview && (
              <Section
                title="Publish Confirmation"
                icon={<Send size={18} />}
                action={
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => setShowPublishReview(false)} disabled={publishStatus === "publishing"}>
                      <X size={16} />
                      Cancel
                    </Button>
                    <Button
                      onClick={() => void confirmPublishSchedule()}
                      disabled={publishStatus === "publishing" || scheduleBlockingIssues.length > 0}
                    >
                      <Check size={16} />
                      {publishStatus === "publishing"
                        ? "Publishing and emailing"
                        : scheduleBlockingIssues.length > 0
                          ? "Resolve schedule errors"
                          : "Confirm publish"}
                    </Button>
                  </div>
                }
              >
                {publishStatus === "error" && (
                  <div className="mb-4 rounded-lg border border-warn bg-warn/10 p-3 text-sm font-semibold">
                    The schedule could not be published. Review the error and try again.
                  </div>
                )}
                <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
                  <div className="grid gap-3">
                    <div className="rounded-lg border border-line bg-paper p-4">
                      <div className="text-xs font-semibold uppercase tracking-normal text-ink/55">Final review</div>
                      <div className="mt-2 text-2xl font-black">{period.name}</div>
                      <p className="mt-1 text-sm text-ink/65">
                        {shifts.length} shifts, {shifts.filter((shift) => isShiftFilled(shift)).length} filled, {unassignedShifts.length} unfilled.
                      </p>
                    </div>
                    <div className="rounded-lg border border-line p-4">
                      <div className="font-black">Blocking errors</div>
                      <div className="mt-3 grid gap-2">
                        {scheduleBlockingIssues.length === 0 ? (
                          <div className="rounded-md border border-approve/30 bg-approve/10 p-3 text-sm font-semibold text-approve">
                            No blocking schedule errors.
                          </div>
                        ) : (
                          scheduleBlockingIssues.map((issue, index) => (
                            <button
                              className="rounded-md border border-warn bg-warn/10 p-3 text-left text-sm font-semibold text-warn"
                              key={`${issue.code}:${issue.shiftId}:review:${index}`}
                              onClick={() => {
                                setSelectedShiftId(issue.shiftId);
                                setShowPublishReview(false);
                              }}
                              type="button"
                            >
                              {issue.message}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="rounded-lg border border-line p-4">
                      <div className="font-black">Warnings</div>
                      <div className="mt-3 grid gap-2">
                        {publishWarnings.length === 0 && (
                          <div className="rounded-md border border-approve/30 bg-approve/10 p-3 text-sm font-semibold text-approve">
                            No publish warnings.
                          </div>
                        )}
                        {publishWarnings.map((warning) => (
                          <div key={warning} className="rounded-md border border-warn bg-warn/10 p-3 text-sm font-semibold text-warn">
                            {warning}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="grid gap-3">
                    <div className="rounded-lg border border-line p-4">
                      <div className="font-black">Employee notifications</div>
                      <div className="mt-3 grid gap-2">
                        {schedulableEmployees.map((employee) => {
                          const employeeShifts = shifts.filter((shift) => shift.employeeId === employee.id);
                          return (
                            <div key={employee.id} className="flex items-center justify-between gap-3 rounded-md bg-paper p-3 text-sm">
                              <span className="font-semibold">{employee.name}</span>
                              <Badge tone={employeeShifts.length ? "good" : "neutral"}>
                                {employeeShifts.length ? `${employeeShifts.length} shift${employeeShifts.length === 1 ? "" : "s"}` : "No email"}
                              </Badge>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="rounded-lg border border-line p-4">
                      <div className="font-black">Hours snapshot</div>
                      <div className="mt-3 grid gap-2">
                        {finalHours
                          .filter((item) => item.shifts > 0)
                          .map((item) => (
                            <div key={item.employeeId} className="flex items-center justify-between gap-3 rounded-md bg-paper p-3 text-sm">
                              <span className="font-semibold">{item.name}</span>
                              <span>{item.hours.toFixed(1)}h</span>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              </Section>
            )}
            <div className="grid min-w-0 gap-4">
              <ScheduleGrid
                people={people}
                title="Schedule Builder"
                calendarWeeks={calendarWeeks}
              onSaveMallHours={(date, hours) => saveScheduleMallHours(date, hours, period.id)}
                draftMallHours={period.status === "draft"}
                availability={availability}
                hours={finalHours}
                assignablePeople={schedulableEmployees}
                showAssignments
                onRemove={removeShift}
                onUpdateShift={updateShift}
                onAddShiftForDate={addShiftForDate}
                selectedShift={selectedShift}
                selectedShiftId={selectedShiftId}
                blockingShiftIds={blockingShiftIds}
                onSelectShift={setSelectedShiftId}
                showOnlyUnassigned={showOnlyUnassigned}
                action={
                  <div className="flex flex-wrap gap-2">
                    <Button variant={showOnlyUnassigned ? "primary" : "secondary"} onClick={() => setShowOnlyUnassigned((current) => !current)}>
                      <AlertTriangle size={16} />
                      Unassigned
                    </Button>
                    <Button variant="secondary" onClick={generateDraft} disabled={!canAutoAssignSchedule}>
                      <RefreshCw size={16} />
                      Auto complete
                    </Button>
                    <Button variant="danger" onClick={clearShiftAssignments} disabled={unassignedShifts.length === shifts.length}>
                      <X size={16} />
                      Clear names
                    </Button>
                    <Button onClick={publishSchedule} disabled={period.status === "published"}>
                      <Send size={16} />
                      Publish
                    </Button>
                  </div>
                }
              />
            </div>
          </div>
        )}

        {activeTab === "my-shifts" && mode === "employee" && (
          <>
            <MobileEmployeeShifts localMinute={shiftLocalMinute} shifts={myShifts} coverageRequests={coverage} onRequestCoverage={requestCoverage} />
            <Section title="My Shifts" icon={<Clock size={18} />} className="hidden md:block">
              <ShiftList localMinute={shiftLocalMinute} shifts={myShifts} coverageRequests={coverage} onRequestCoverage={requestCoverage} />
            </Section>
          </>
        )}

        {activeTab === "submit" && mode === "employee" && (
          <>
          <MobilePageHeading
            eyebrow="Before the schedule"
            title="Availability"
            detail={`${period.name}. Tell your manager when you cannot work. Submit by ${period.availabilityDeadlineAt}.`}
          />
          <Section title="Submit Availability" icon={<Send size={18} />}><p className="mb-4 text-sm font-semibold">{period.name}</p>
            <div className="grid gap-4 lg:grid-cols-[0.8fr_1.2fr]">
              <div className="grid gap-3 rounded-lg border border-line p-4">
                <div
                  className={cx(
                    "rounded-lg border p-3 text-sm",
                    activeEmployeeNeedsAvailability ? "border-warn bg-warn/10 text-ink" : "border-approve/30 bg-approve/10 text-ink"
                  )}
                >
                  <div className="font-black">
                    {!activeInviteAccepted ? "Invite not accepted." : activeEmployeeNeedsAvailability ? "Add unavailable days." : "Submitted."}
                  </div>
                  <div className="mt-1 text-ink/60">
                    {!activeInviteAccepted
                      ? "Accept the invite before submitting."
                      : !availabilityHasOpened
                        ? `Availability opens ${period.availabilityOpenAt}.`
                        : canChangeAvailability
                          ? "Add days first, then submit."
                          : "Deadline passed."}
                  </div>
                  {activeSubmission?.submittedAt && (
                    <Button className="mt-3" variant="secondary" onClick={beginEditAvailability} disabled={!canChangeAvailability}>
                      <RefreshCw size={16} />
                      Unsubmit
                    </Button>
                  )}
                </div>
                <Field label="Date">
                  <select className={inputBase} value={availabilityForm.date} onChange={(event) => setAvailabilityForm({ ...availabilityForm, date: event.target.value })}>
                    {dates.map((date) => (
                      <option key={date} value={date}>
                        {getDayName(date)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Unavailable type">
                  <select
                    className={inputBase}
                    value={availabilityForm.unavailableType}
                    onChange={(event) => setAvailabilityForm({ ...availabilityForm, unavailableType: event.target.value as UnavailableType })}
                  >
                    <option value="full_day">Full day</option>
                    <option value="shift_template">Shift-specific</option>
                    <option value="custom_time_range">Custom time range</option>
                  </select>
                </Field>
                {availabilityForm.unavailableType === "shift_template" && (
                  <Field label="Shift template">
                    <select className={inputBase} value={availabilityForm.shiftTemplateId} onChange={(event) => setAvailabilityForm({ ...availabilityForm, shiftTemplateId: event.target.value })}>
                      {availableShiftTemplates.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.name} {formatTime(template.startTime)}-{formatTime(template.endTime)}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {availabilityForm.unavailableType === "custom_time_range" && (
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Start">
                      <input className={inputBase} type="time" value={availabilityForm.startTime} onChange={(event) => setAvailabilityForm({ ...availabilityForm, startTime: event.target.value })} />
                    </Field>
                    <Field label="End">
                      <input className={inputBase} type="time" value={availabilityForm.endTime} onChange={(event) => setAvailabilityForm({ ...availabilityForm, endTime: event.target.value })} />
                    </Field>
                  </div>
                )}
                <Field label="Note">
                  <input className={inputBase} value={availabilityForm.note} onChange={(event) => setAvailabilityForm({ ...availabilityForm, note: event.target.value })} />
                </Field>
                <Button onClick={addAvailabilityDraftEntry} disabled={!activeInviteAccepted || !canChangeAvailability}>
                  <Plus size={16} />
                  1. Add unavailable day
                </Button>
                <Button variant="secondary" onClick={submitAvailability} disabled={!activeInviteAccepted || !canChangeAvailability}>
                  <Check size={16} />
                  {activeAvailabilityDraft.length === 0 ? "2. Submit no days" : "2. Submit draft"}
                </Button>
              </div>
              <div className="grid content-start gap-4">
                <div className="rounded-lg border border-line p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-black">Draft days</h3>
                    <Badge tone={activeAvailabilityDraft.length ? "warn" : "neutral"}>{activeAvailabilityDraft.length}</Badge>
                  </div>
                  <div className="mt-3 grid gap-2">
                    {activeAvailabilityDraft.length === 0 && (
                      <div className="rounded-md border border-dashed border-line p-3 text-sm text-ink/55">
                        Submit no days if you are available for the next two weeks.
                      </div>
                    )}
                    {activeAvailabilityDraft.map((entry) => (
                      <AvailabilityEntryCard key={entry.id} entry={entry} onRemove={() => removeAvailabilityDraftEntry(entry.id)} />
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-line p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-black">Submitted availability</h3>
                    <div className="flex items-center gap-2">
                      <Badge tone={activeSubmission?.submittedAt ? "good" : "warn"}>
                        {activeSubmission?.submittedAt ? "Submitted" : "Not submitted"}
                      </Badge>
                      {activeSubmission?.submittedAt && (
                        <Button variant="ghost" onClick={unsubmitAvailability} disabled={!activeInviteAccepted || !canChangeAvailability}>
                          <RefreshCw size={16} />
                          Unsubmit
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2">
                    {!activeSubmission?.submittedAt && (
                      <div className="rounded-md border border-dashed border-line p-3 text-sm text-ink/55">
                        Final submission not sent yet.
                      </div>
                    )}
                    {activeSubmission?.submittedAt && activeSubmission.unavailable.length === 0 && (
                      <div className="rounded-md border border-approve/30 bg-approve/10 p-3 text-sm font-semibold text-approve">
                        No unavailable days submitted.
                      </div>
                    )}
                    {(activeSubmission?.unavailable ?? []).map((entry) => (
                      <AvailabilityEntryCard key={entry.id} entry={entry} />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </Section>
          </>
        )}

        {activeTab === "team" && mode === "employee" && (
          <>
            {olderScheduleControl}
            {publishedCalendar}
          </>
        )}

        {activeTab === "requests" && (
          <>
          {mode === "employee" && (
            <MobilePageHeading
              eyebrow="Schedule changes"
              title="Coverage"
              detail="Request coverage, offer to help, or propose a shift swap."
            />
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Coverage Requests" icon={<Repeat2 size={18} />}>
              <div className="grid gap-3">
                {openCoverage.length === 0 && (
                  <div className="rounded-lg border border-dashed border-line p-6 text-sm font-semibold text-ink/55">
                    No open coverage requests.
                  </div>
                )}
                {openCoverage.map((request) => {
                  const shift = allShifts.find((item) => item.id === request.shiftId);
                  if (!shift) return null;
                  const isMine = shift.employeeId === activeEmployee.id;
                  const canOffer = mode === "employee" && !isMine && request.requestedById !== activeEmployee.id && request.status === "open";
                  const offerBlockReason = canOffer ? coverageBlockReason(request, activeEmployee.id) : "";
                  const claimant = request.claimedById ? nameFor(request.claimedById) : "No one yet";

                  return (
                    <div key={request.id} className="rounded-lg border border-line p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold">
                            {mode === "manager"
                              ? `${nameFor(request.requestedById)} is asking for this shift to be covered`
                              : getDayName(shift.date)}
                          </div>
                          <div className="text-sm text-ink/65">
                            {getDayName(shift.date)} {formatTime(shift.startTime)}-{formatTime(shift.endTime)}
                          </div>
                        </div>
                        <Badge tone={request.status === "offered" ? "warn" : "neutral"}>{request.status}</Badge>
                      </div>
                      <div className="mt-3 grid gap-2 rounded-md bg-paper p-3 text-sm text-ink/70">
                        <div>
                          <span className="font-bold text-ink">{nameFor(request.requestedById)}</span> is asking for coverage.
                        </div>
                        <div>
                          <span className="font-bold text-ink">{claimant}</span>{request.claimedById ? " is requesting to cover it." : " has offered to cover it."}
                        </div>
                        <div>{request.reason}</div>
                      </div>
                      {offerBlockReason && <p className="mt-2 text-sm font-semibold text-warn">{offerBlockReason}</p>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {canOffer && (
                          <Button variant="secondary" onClick={() => offerCoverage(request.id)} disabled={Boolean(offerBlockReason)}>
                            <Check size={16} />
                            Offer
                          </Button>
                        )}
                        {mode === "manager" && request.status === "offered" && (
                          <>
                            <Button onClick={() => approveCoverage(request.id, true)}>
                              <Check size={16} />
                              Approve
                            </Button>
                            <Button variant="danger" onClick={() => approveCoverage(request.id, false)}>
                              <X size={16} />
                              Reject
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Section>

            <Section title="Shift Swaps" icon={<Repeat2 size={18} />}>
              {mode === "employee" && (
                <div className="mb-4 grid gap-3 rounded-lg border border-line p-4">
                  <Field label="Your shift">
                    <select className={inputBase} value={swapForm.requesterShiftId} onChange={(event) => setSwapForm({ ...swapForm, requesterShiftId: event.target.value })}>
                      <option value="">Select shift</option>
                      {myShifts.map((shift) => (
                        <option key={shift.id} value={shift.id}>
                          {getDayName(shift.date)} {formatTime(shift.startTime)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Swap with">
                    <select className={inputBase} value={swapForm.targetShiftId} onChange={(event) => setSwapForm({ ...swapForm, targetShiftId: event.target.value })}>
                      <option value="">Select shift</option>
                      {publishedShifts
                        .filter((shift) => shift.employeeId && shift.employeeId !== activeEmployee.id)
                        .map((shift) => {
                          const requesterShift = allShifts.find((item) => item.id === swapForm.requesterShiftId);
                          const blocked = requesterShift ? swapBlockReason(requesterShift, shift) : "";
                          return (
                            <option key={shift.id} value={shift.id} disabled={Boolean(blocked)}>
                              {nameFor(shift.employeeId)} - {getDayName(shift.date)} {formatTime(shift.startTime)}
                              {blocked ? ` (${blocked})` : ""}
                            </option>
                          );
                        })}
                    </select>
                  </Field>
                  <Field label="Reason">
                    <input className={inputBase} value={swapForm.reason} onChange={(event) => setSwapForm({ ...swapForm, reason: event.target.value })} />
                  </Field>
                  {currentSwapBlockReason() && <div className="rounded-md border border-warn bg-warn/10 p-3 text-sm font-semibold text-warn">{currentSwapBlockReason()}</div>}
                  <Button onClick={requestSwap} disabled={!swapForm.requesterShiftId || !swapForm.targetShiftId || Boolean(currentSwapBlockReason())}>
                    <Repeat2 size={16} />
                    Request swap
                  </Button>
                </div>
              )}

              <div className="grid gap-3">
                {swaps.length === 0 && (
                  <div className="rounded-lg border border-dashed border-line p-6 text-sm font-semibold text-ink/55">
                    No shift swaps yet.
                  </div>
                )}
                {swaps.map((request) => {
                  const requesterShift = allShifts.find((shift) => shift.id === request.requesterShiftId);
                  const targetShift = allShifts.find((shift) => shift.id === request.targetShiftId);
                  const targetCanRespond = mode === "employee" && request.targetEmployeeId === activeEmployee.id && request.status === "pending_employee_response";
                  const swapBlock = request.status === "pending_employee_response" || request.status === "pending_manager_approval" ? swapApprovalBlockReason(request) : "";
                  return (
                    <div key={request.id} className="rounded-lg border border-line p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold">
                          {nameFor(request.requesterId)} with {nameFor(request.targetEmployeeId)}
                        </div>
                        <Badge tone={request.status.includes("approved") ? "good" : request.status.includes("rejected") || request.status.includes("declined") ? "danger" : "warn"}>
                          {request.status.replaceAll("_", " ")}
                        </Badge>
                      </div>
                      <div className="mt-2 text-sm text-ink/65">
                        {nameFor(request.requesterId)} gives{" "}
                        {requesterShift ? `${getDayName(requesterShift.date)} ${formatTime(requesterShift.startTime)}-${formatTime(requesterShift.endTime)}` : "their shift"}
                        {" for "}
                        {nameFor(request.targetEmployeeId)}
                        {"'s "}
                        {targetShift ? `${getDayName(targetShift.date)} ${formatTime(targetShift.startTime)}-${formatTime(targetShift.endTime)}` : "shift"}
                      </div>
                      <p className="mt-1 text-sm text-ink/65">{request.reason}</p>
                      {swapBlock && <p className="mt-2 text-sm font-semibold text-warn">{swapBlock}</p>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {targetCanRespond && (
                          <>
                            <Button onClick={() => acceptSwap(request.id, true)} disabled={Boolean(swapBlock)}>
                              <Check size={16} />
                              Accept
                            </Button>
                            <Button variant="danger" onClick={() => acceptSwap(request.id, false)}>
                              <X size={16} />
                              Decline
                            </Button>
                          </>
                        )}
                        {mode === "manager" && request.status === "pending_manager_approval" && (
                          <>
                            <Button onClick={() => approveSwap(request.id, true)} disabled={Boolean(swapBlock)}>
                              <Check size={16} />
                              Approve
                            </Button>
                            <Button variant="danger" onClick={() => approveSwap(request.id, false)}>
                              <X size={16} />
                              Reject
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Section>
          </div>
          </>
        )}

        {activeTab === "uat-plan" && mode === "manager" && (
          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric label="Passed" value={`${completedGuidedUatItems}/${GUIDED_UAT_STEPS.length}`} detail="Normal production flow" tone={completedGuidedUatItems === GUIDED_UAT_STEPS.length ? "good" : "neutral"} />
              <Metric label="Failed" value={String(failedGuidedUatItems)} detail="Open an issue and retest" tone={failedGuidedUatItems ? "warn" : "good"} />
              <Metric label="Blocked" value={String(blockedGuidedUatItems)} detail="Dependency or spare account needed" tone={blockedGuidedUatItems ? "warn" : "good"} />
              <Metric label="Not run" value={String(notRunGuidedUatItems)} detail={`${GUIDED_UAT_PHASES.length} ordered phases`} />
            </div>

            <Section
              title="Guided Full Schedule Run"
              icon={<Check size={18} />}
              action={<Badge tone={completedGuidedUatItems === GUIDED_UAT_STEPS.length ? "good" : "neutral"}>{completedGuidedUatItems}/{GUIDED_UAT_STEPS.length} passed</Badge>}
            >
              <div className="grid gap-4">
                <div className="rounded-lg border border-approve/30 bg-approve/5 p-4">
                  <h2 className="font-black">This is the normal app journey to test first.</h2>
                  <p className="mt-2 text-sm leading-6 text-ink/70">
                    Complete the phases in order: sign in, collect availability, create the schedule, publish it, review it as
                    employees, complete coverage and a swap, then check reports and the backup. Mark each result here when the
                    expected outcome is true. These results also count in the advanced checklist below.
                  </p>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-white">
                    <div
                      className="h-full rounded-full bg-approve transition-all"
                      style={{ width: `${Math.round((completedGuidedUatItems / GUIDED_UAT_STEPS.length) * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="grid gap-3 lg:grid-cols-[1.1fr_0.9fr]">
                  <div className="rounded-lg border border-warn bg-warn/10 p-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="mt-0.5 shrink-0 text-warn" size={20} />
                      <div>
                        <div className="font-black">Need first-time logins and an empty run?</div>
                        <p className="mt-1 text-sm leading-6 text-ink/70">
                          Use Clean production UAT run below before marking Step 1. It backs up the schedule first, clears all test
                          progress and sessions. Both default manager accounts remain; every other employee must accept a fresh email
                          invitation. Do not reset in the middle of this guide.
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-paper p-4">
                    <div className="text-xs font-semibold uppercase tracking-normal text-ink/50">Browser setup</div>
                    <div className="mt-2 grid gap-2 text-sm">
                      {GUIDED_UAT_ACCOUNTS.map((account) => (
                        <div key={account.email} className="grid gap-0.5 sm:grid-cols-[7rem_1fr]">
                          <span className="font-black">{account.role}</span>
                          <span className="break-all text-ink/65">{account.email}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {GUIDED_UAT_PHASES.map((phase, phaseIndex) => {
                  const phasePassed = phase.steps.filter((step) => uatChecklist[step.id] === "passed").length;
                  return (
                    <details
                      key={phase.id}
                      className="rounded-lg border border-line bg-white shadow-panel"
                      open={phaseIndex === 0 ? true : undefined}
                    >
                      <summary className="cursor-pointer list-none px-4 py-4 marker:hidden">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h2 className="font-black">{phase.title}</h2>
                            <p className="mt-1 text-sm text-ink/60">{phase.description}</p>
                          </div>
                          <Badge tone={phasePassed === phase.steps.length ? "good" : "neutral"}>{phasePassed}/{phase.steps.length} passed</Badge>
                        </div>
                      </summary>
                      <div className="grid gap-3 border-t border-line p-4">
                        {phase.steps.map((step) => {
                          const status = uatChecklist[step.id] ?? "not_run";
                          const stepNumber = GUIDED_UAT_STEPS.findIndex((item) => item.id === step.id) + 1;
                          return (
                            <article
                              key={step.id}
                              className={cx(
                                "rounded-lg border p-4",
                                status === "passed" && "border-approve/30 bg-approve/5",
                                status === "failed" && "border-red-500/40 bg-red-500/5",
                                status === "blocked" && "border-warn bg-warn/5",
                                status === "not_run" && "border-line"
                              )}
                            >
                              <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Badge tone="good">Step {stepNumber}</Badge>
                                    <h3 className="font-black">{step.title}</h3>
                                    <Badge>{step.actor}</Badge>
                                    {step.optional && <Badge tone="warn">Spare account</Badge>}
                                  </div>
                                  {step.account && <div className="mt-2 break-all text-xs font-semibold text-ink/55">Use: {step.account}</div>}
                                  <div className="mt-3 text-xs font-semibold uppercase tracking-normal text-ink/50">Click by click</div>
                                  <ol className="mt-2 grid gap-1 pl-5 text-sm leading-6 text-ink/75">
                                    {step.instructions.map((instruction) => (
                                      <li key={instruction} className="list-decimal">{instruction}</li>
                                    ))}
                                  </ol>
                                  <div className="mt-3 rounded-md bg-paper p-3 text-sm leading-6">
                                    <span className="font-black">Pass when: </span>
                                    {step.expected}
                                  </div>
                                </div>
                                <div className="grid shrink-0 gap-2 xl:w-52">
                                  {step.target && (
                                    <Button
                                      variant="secondary"
                                      onClick={() => {
                                        setMode(step.target!.mode);
                                        setActiveTab(step.target!.tab);
                                      }}
                                    >
                                      {step.target.label}
                                    </Button>
                                  )}
                                  <Field label="Result">
                                    <select
                                      className={inputBase}
                                      value={status}
                                      onChange={(event) => setUatCheckStatus(step.id, event.target.value as UatCheckStatus)}
                                    >
                                      <option value="not_run">Not run</option>
                                      <option value="passed">Passed</option>
                                      <option value="failed">Failed</option>
                                      <option value="blocked">Blocked</option>
                                    </select>
                                  </Field>
                                  {status === "failed" && (
                                    <Button
                                      variant="secondary"
                                      onClick={() => {
                                        setIssueForm({ category: "other", note: `Failed guided step ${stepNumber} - ${step.title}: ` });
                                        setShowIssueReporter(true);
                                      }}
                                    >
                                      <ClipboardList size={16} />
                                      Log issue
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </details>
                  );
                })}
              </div>
            </Section>

            <Section
              title="Day Progression & Next Schedule Test"
              icon={<CalendarDays size={18} />}
              action={
                <Badge tone={dayProgression.enabled ? "good" : "neutral"}>
                  {dayProgression.enabled ? `Cycle ${dayProgression.cycleNumber} · ${dayProgression.currentDate}` : "Not started"}
                </Badge>
              }
            >
              <div className="grid gap-4">
                <div className="rounded-lg border border-line bg-paper p-4">
                  <h3 className="font-black">Test more than one schedule without waiting weeks.</h3>
                  <p className="mt-2 text-sm leading-6 text-ink/70">
                    Publish the first schedule normally, then start the next cycle here. The app protects and archives the
                    published schedule, opens the next period, and lets every signed-in test account share a simulated Edmonton
                    date. Advancing onto the reminder date runs the same deduplicated email delivery used by the daily Vercel job.
                  </p>
                </div>

                {!dayProgression.enabled ? (
                  <div className="grid gap-3 rounded-lg border border-line p-4 lg:grid-cols-[1fr_auto] lg:items-center">
                    <div>
                      <div className="font-black">
                        {period.status === "published" ? "The first schedule is ready to archive." : "Publish the first schedule before continuing."}
                      </div>
                      <p className="mt-1 text-sm leading-6 text-ink/65">
                        Starting the next cycle keeps up to six prior published schedules in bounded history and refreshes the
                        protected backup before the active calendar changes.
                      </p>
                    </div>
                    <Button
                      onClick={() => void runDayProgressionAction("start_next_cycle")}
                      disabled={period.status !== "published" || dayProgressionAction !== null}
                    >
                      <Repeat2 size={16} />
                      Start next schedule cycle
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                      <Metric label="Simulated date" value={shortDayLabel(dayProgression.currentDate)} detail={dayProgression.currentDate} tone="good" />
                      <Metric label="Active cycle" value={String(dayProgression.cycleNumber)} detail={period.name} />
                      <Metric label="Reminder emails" value={String(currentPeriodReminderEmails.length)} detail={`Due ${reminderEmailDate}`} tone={currentPeriodReminderEmails.length ? "good" : "warn"} />
                      <Metric label="Schedule emails" value={String(currentPeriodPublishedEmails.length)} detail={period.status === "published" ? "Published" : "Waiting for publish"} tone={currentPeriodPublishedEmails.length ? "good" : "warn"} />
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                      {[
                        { label: "Availability opens", date: period.availabilityOpenAt },
                        { label: "Reminder email", date: reminderEmailDate },
                        { label: "Availability due", date: period.availabilityDeadlineAt },
                        { label: "Publish due", date: period.releaseDate },
                        { label: "Schedule starts", date: period.startDate }
                      ].map((milestone) => (
                        <div
                          key={milestone.label}
                          className={cx(
                            "rounded-lg border p-3",
                            dayProgression.currentDate >= milestone.date ? "border-approve/30 bg-approve/10" : "border-line bg-white"
                          )}
                        >
                          <div className="text-xs font-semibold uppercase tracking-normal text-ink/50">{milestone.label}</div>
                          <div className="mt-1 font-black">{shortDayLabel(milestone.date)}</div>
                          <div className="text-xs text-ink/55">{milestone.date}</div>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        onClick={() => void runDayProgressionAction("advance_day")}
                        disabled={dayProgressionAction !== null}
                      >
                        <CalendarDays size={16} />
                        {dayProgressionAction === "advance_day" ? "Advancing" : "Advance 1 day"}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => void runDayProgressionAction("jump_to_reminder")}
                        disabled={dayProgressionAction !== null || dayProgression.currentDate >= reminderEmailDate || period.status === "published"}
                      >
                        <Mail size={16} />
                        {dayProgressionAction === "jump_to_reminder" ? "Sending reminders" : "Jump to reminder email day"}
                      </Button>
                      <Button variant="secondary" onClick={() => setActiveTab("availability")}>
                        <Clock size={16} />
                        Availability tracker
                      </Button>
                      <Button variant="secondary" onClick={() => setActiveTab("builder")}>
                        <Plus size={16} />
                        Build next schedule
                      </Button>
                      <Button variant="secondary" onClick={() => setActiveTab("notifications")}>
                        <Mail size={16} />
                        Check email log
                      </Button>
                      {period.status === "published" && (
                        <Button
                          onClick={() => void runDayProgressionAction("start_next_cycle")}
                          disabled={dayProgressionAction !== null}
                        >
                          <Repeat2 size={16} />
                          Start following cycle
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        onClick={() => void runDayProgressionAction("stop_simulation")}
                        disabled={dayProgressionAction !== null}
                      >
                        Use real date again
                      </Button>
                    </div>

                    {dayProgressionMessage && (
                      <div className="rounded-lg border border-approve/30 bg-approve/10 p-3 text-sm font-semibold text-approve">
                        {dayProgressionMessage}
                      </div>
                    )}
                  </>
                )}

                <div className="rounded-lg border border-line p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-black">Published schedule history</h3>
                      {olderScheduleControl}
                      <p className="mt-1 text-sm text-ink/60">Bounded to the six most recent cycles.</p>
                    </div>
                    <Badge>{historyTotals.schedules}/6 saved</Badge>
                  </div>
                  <div className="mt-3 grid gap-2">
                    {historyTotals.schedules === 0 && (
                      <div className="rounded-md border border-dashed border-line p-4 text-sm font-semibold text-ink/50">
                        The first published schedule appears here when you start the next cycle.
                      </div>
                    )}
                    {scheduleHistory.map((archive) => (
                      <details key={archive.id} className="rounded-md bg-paper text-sm">
                        <summary className="cursor-pointer list-none p-3 marker:hidden">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <div className="font-black">{archive.period.name}</div>
                              <div className="mt-0.5 text-ink/60">Published {archive.period.publishedAt ? new Date(archive.period.publishedAt).toLocaleString() : "time unavailable"}</div>
                            </div>
                            <Badge tone="good">{archive.shifts.length} shifts protected · View</Badge>
                          </div>
                        </summary>
                        <div className="grid gap-2 border-t border-line p-3 sm:grid-cols-2 xl:grid-cols-3">
                          {[...archive.shifts]
                            .sort((left, right) => `${left.date}${left.startTime}`.localeCompare(`${right.date}${right.startTime}`))
                            .map((shift) => (
                              <div key={shift.id} className="rounded-md border border-line bg-white p-2">
                                <div className="font-black">{getDayName(shift.date)}</div>
                                <div className="mt-0.5 text-ink/60">
                                  {formatTime(shift.startTime)}-{formatTime(shift.endTime)} · {shift.employeeId ? nameFor(shift.employeeId) : shift.externalAssigneeName ?? "Unassigned"}
                                </div>
                              </div>
                            ))}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              </div>
            </Section>

            <div className="rounded-lg border border-line bg-paper p-4">
              <h2 className="font-black">Advanced and edge-case checklist</h2>
              <p className="mt-1 text-sm leading-6 text-ink/65">
                After the guided run works, use the {UAT_CHECKLIST_ITEMS.length} tests below for invalid input, permissions,
                failure recovery, concurrency, and rare production conditions.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Metric label="Advanced passed" value={`${completedUatItems}/${UAT_CHECKLIST_ITEMS.length}`} detail="Includes guided results" tone={completedUatItems === UAT_CHECKLIST_ITEMS.length ? "good" : "neutral"} />
                <Metric label="Advanced failed" value={String(failedUatItems)} detail="Log and retest" tone={failedUatItems ? "warn" : "good"} />
                <Metric label="Advanced blocked" value={String(blockedUatItems)} detail="Needs setup" tone={blockedUatItems ? "warn" : "good"} />
                <Metric label="Advanced not run" value={String(UAT_CHECKLIST_ITEMS.length - completedUatItems - failedUatItems - blockedUatItems)} detail={`${UAT_CHECKLIST_GROUPS.length} areas`} />
              </div>
            </div>

            <Section
              title="Advanced checklist controls"
              icon={<ClipboardList size={18} />}
              action={
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => exportUatChecklist("csv")}>
                    <Download size={16} />
                    CSV
                  </Button>
                  <Button variant="secondary" onClick={() => exportUatChecklist("json")}>
                    <Download size={16} />
                    JSON
                  </Button>
                </div>
              }
            >
              <div className="grid gap-3 lg:grid-cols-[1fr_auto_auto] lg:items-end">
                <Field label="Search test flows">
                  <input
                    className={inputBase}
                    value={uatSearch}
                    onChange={(event) => setUatSearch(event.target.value)}
                    placeholder="Authentication, coverage, expired invite..."
                  />
                </Field>
                <label className="flex h-9 items-center gap-2 rounded-md border border-line bg-white px-3 text-sm font-semibold">
                  <input type="checkbox" checked={hidePassedUat} onChange={(event) => setHidePassedUat(event.target.checked)} />
                  Hide passed
                </label>
                <Button
                  variant="secondary"
                  onClick={() => {
                    if (window.confirm("Clear every checklist result? This does not reset application data.")) setUatChecklist({});
                  }}
                  disabled={Object.keys(uatChecklist).length === 0}
                >
                  <RefreshCw size={16} />
                  Clear results
                </Button>
              </div>
            </Section>

            <Section title="Clean production UAT run" icon={<RefreshCw size={18} />}>
              <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
                <div className="rounded-lg border border-warn bg-warn/10 p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 shrink-0 text-warn" size={20} />
                    <div>
                      <div className="font-black">This is a destructive production reset.</div>
                      <p className="mt-2 text-sm leading-6 text-ink/70">
                        It clears the workspace, checklist, invitations, normalized schedule data, notification deduplication,
                        audit logs, Google account links, and active sessions. m.kodithuwakku803@gmail.com and a.t.morris03@gmail.com remain as managers and schedulable staff.
                        All employee memberships are removed, and users with no other store membership are deleted.
                        The schedule starts empty with suggested dates based on today; invite employees and create shifts when ready.
                      </p>
                    </div>
                  </div>
                </div>
                <div className="grid content-start gap-3 rounded-lg border border-line p-4">
                  <Field label={`Type ${CLEAN_RUN_CONFIRMATION} to enable`}>
                    <input
                      className={inputBase}
                      value={cleanResetConfirmation}
                      onChange={(event) => {
                        setCleanResetConfirmation(event.target.value);
                        setCleanResetStatus("idle");
                      }}
                      autoComplete="off"
                    />
                  </Field>
                  <Button
                    variant="danger"
                    onClick={() => void resetProductionUatRun()}
                    disabled={cleanResetConfirmation !== CLEAN_RUN_CONFIRMATION || cleanResetStatus === "resetting"}
                  >
                    <RefreshCw size={16} />
                    {cleanResetStatus === "resetting" ? "Resetting and signing everyone out" : "Start a clean production run"}
                  </Button>
                  {cleanResetStatus === "error" && (
                    <div className="text-sm font-semibold text-red-700">Reset failed. No success was assumed; review the alert and retry.</div>
                  )}
                </div>
              </div>
            </Section>

            {filteredUatGroups.length === 0 && (
              <div className="rounded-lg border border-dashed border-line bg-white p-8 text-center text-sm font-semibold text-ink/55">
                No test flows match the current filters.
              </div>
            )}

            {filteredUatGroups.map((group) => {
              const groupPassed = group.items.filter((item) => uatChecklist[item.id] === "passed").length;
              return (
                <details key={group.id} className="rounded-lg border border-line bg-white shadow-panel" open={normalizedUatSearch ? true : undefined}>
                  <summary className="cursor-pointer list-none px-4 py-4 marker:hidden">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-black">{group.title}</h2>
                        <p className="mt-1 text-sm text-ink/60">{group.description}</p>
                      </div>
                      <Badge tone={groupPassed === group.items.length ? "good" : "neutral"}>{groupPassed}/{group.items.length} passed</Badge>
                    </div>
                  </summary>
                  <div className="grid gap-3 border-t border-line p-4">
                    {group.items.map((item) => {
                      const status = uatChecklist[item.id] ?? "not_run";
                      return (
                        <article
                          key={item.id}
                          className={cx(
                            "rounded-lg border p-4",
                            status === "passed" && "border-approve/30 bg-approve/5",
                            status === "failed" && "border-red-500/40 bg-red-500/5",
                            status === "blocked" && "border-warn bg-warn/5",
                            status === "not_run" && "border-line"
                          )}
                        >
                          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-black">{item.title}</h3>
                                <Badge>{item.actor}</Badge>
                                {item.critical && <Badge tone="warn">Critical</Badge>}
                                {item.cleanRunRecommended && <Badge>Clean run</Badge>}
                              </div>
                              <div className="mt-3 text-xs font-semibold uppercase tracking-normal text-ink/50">Steps</div>
                              <ol className="mt-2 grid gap-1 pl-5 text-sm leading-6 text-ink/70">
                                {item.steps.map((step) => (
                                  <li key={step} className="list-decimal">{step}</li>
                                ))}
                              </ol>
                              <div className="mt-3 rounded-md bg-paper p-3 text-sm leading-6">
                                <span className="font-black">Expected: </span>
                                {item.expected}
                              </div>
                            </div>
                            <div className="grid shrink-0 gap-2 lg:w-48">
                              <Field label="Result">
                                <select
                                  className={inputBase}
                                  value={status}
                                  onChange={(event) => setUatCheckStatus(item.id, event.target.value as UatCheckStatus)}
                                >
                                  <option value="not_run">Not run</option>
                                  <option value="passed">Passed</option>
                                  <option value="failed">Failed</option>
                                  <option value="blocked">Blocked</option>
                                </select>
                              </Field>
                              {status === "failed" && (
                                <Button
                                  variant="secondary"
                                  onClick={() => {
                                    setIssueForm({ category: "other", note: `Failed ${item.id} - ${item.title}: ` });
                                    setShowIssueReporter(true);
                                  }}
                                >
                                  <ClipboardList size={16} />
                                  Log issue
                                </Button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </details>
              );
            })}
          </div>
        )}

        {activeTab === "reports" && mode === "manager" && (
          <Section
            title="Hours Report"
            icon={<FileText size={18} />}
            action={
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={exportCsv}>
                  <Download size={16} />
                  CSV
                </Button>
                <Button variant="secondary" onClick={() => window.print()}>
                  <Printer size={16} />
                  Print
                </Button>
              </div>
            }
          >
            {olderScheduleControl}
            <Field label="Report schedule period">
              <select className={inputBase} value={reportWindow.period.id} onChange={(event) => setSelectedReportPeriodId(event.target.value)}>
                {reportWindows.map((window) => <option key={window.period.id} value={window.period.id}>{window.period.name}</option>)}
              </select>
            </Field>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] border-separate border-spacing-0 text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-normal text-ink/55">
                    <th className="border-b border-line pb-2">Employee</th>
                    <th className="border-b border-line pb-2">Initial published</th>
                    <th className="border-b border-line pb-2">Final worked</th>
                    <th className="border-b border-line pb-2">Final shifts</th>
                    <th className="border-b border-line pb-2">Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {reportFinalHours.map((final) => {
                    const initial = reportInitialHours.find((item) => item.employeeId === final.employeeId);
                    const delta = final.hours - (initial?.hours ?? 0);
                    return (
                      <tr key={final.employeeId}>
                        <td className="border-b border-line py-3 font-semibold">{final.name}</td>
                        <td className="border-b border-line py-3">{(initial?.hours ?? 0).toFixed(1)}h</td>
                        <td className="border-b border-line py-3">{final.hours.toFixed(1)}h</td>
                        <td className="border-b border-line py-3">{final.shifts}</td>
                        <td className="border-b border-line py-3">
                          <Badge tone={Math.abs(delta) > 0 ? "warn" : "neutral"}>
                            {delta >= 0 ? "+" : ""}
                            {delta.toFixed(1)}h
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        {activeTab === "issues" && mode === "manager" && (
          <div className="grid gap-4">
            <div className="grid gap-3 md:grid-cols-3">
              <Metric label="Open issues" value={String(openUatIssues.length)} detail="Needs UAT follow-up" tone={openUatIssues.length ? "warn" : "good"} />
              <Metric label="Resolved" value={String(resolvedUatIssues.length)} detail={`${uatIssues.length} total logged`} />
              <Metric label="Latest area" value={uatIssues[0] ? issueCategories.find((item) => item.id === uatIssues[0].category)?.label ?? uatIssues[0].category : "-"} detail={uatIssues[0] ? uatIssues[0].activeTab : "No issues yet"} />
            </div>
            <Section
              title="UAT Issues"
              icon={<ClipboardList size={18} />}
              action={
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => setShowIssueReporter(true)}>
                    <Plus size={16} />
                    Log issue
                  </Button>
                  <Button variant="secondary" onClick={() => exportUatIssues("csv")} disabled={uatIssues.length === 0}>
                    <Download size={16} />
                    CSV
                  </Button>
                  <Button variant="secondary" onClick={() => exportUatIssues("json")} disabled={uatIssues.length === 0}>
                    <Download size={16} />
                    JSON
                  </Button>
                </div>
              }
            >
              <div className="grid gap-3">
                {uatIssues.length === 0 && (
                  <div className="rounded-lg border border-dashed border-line p-6 text-sm font-semibold text-ink/55">No issues logged.</div>
                )}
                {uatIssues.map((issue) => (
                  <div key={issue.id} className="rounded-lg border border-line p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={issue.status === "open" ? "warn" : "good"}>{issue.status}</Badge>
                          <Badge>{issueCategories.find((item) => item.id === issue.category)?.label ?? issue.category}</Badge>
                          <span className="text-xs font-semibold text-ink/55">
                            {new Date(issue.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                          </span>
                        </div>
                        <p className="mt-3 text-sm font-semibold text-ink">{issue.note}</p>
                        <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-ink/55">
                          <Badge>{issue.role}</Badge>
                          <Badge>{issue.activeTab}</Badge>
                          {issue.activeEmployeeId && <Badge>{nameFor(issue.activeEmployeeId)}</Badge>}
                          <Badge>{issue.theme}</Badge>
                        </div>
                      </div>
                      <Button
                        variant={issue.status === "open" ? "primary" : "secondary"}
                        onClick={() => setUatIssueStatus(issue.id, issue.status === "open" ? "resolved" : "open")}
                      >
                        {issue.status === "open" ? <Check size={16} /> : <RefreshCw size={16} />}
                        {issue.status === "open" ? "Resolve" : "Reopen"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Section>
          </div>
        )}

        {activeTab === "notifications" && mode === "manager" && (
          <div className="grid gap-4">
            <Section title="Email Previews" icon={<Mail size={18} />}>
              <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
                {notificationPreviews.map((preview) => (
                  <div key={preview.type} className="rounded-lg border border-line p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Badge>{preview.type.replaceAll("_", " ")}</Badge>
                        <div className="mt-3 font-black">{preview.subject}</div>
                        <div className="mt-1 text-sm font-semibold text-ink/55">To: {preview.recipient}</div>
                      </div>
                      <Mail className="shrink-0 text-mall" size={20} />
                    </div>
                    <p className="mt-3 text-sm text-ink/60">{preview.body}</p>
                  </div>
                ))}
              </div>
            </Section>
            <Section title="Email Log" icon={<ShieldCheck size={18} />}>
              {historyControls("notifications", notifications.length, "Load full email history")}
              <div className="grid gap-3">
                {visibleNotifications.length === 0 && (
                  <div className="rounded-lg border border-dashed border-line p-6 text-sm font-semibold text-ink/55">No email activity yet.</div>
                )}
                {visibleNotifications.map((entry) => (
                  <div key={entry.id} className="rounded-lg border border-line p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-black">{entry.subject}</div>
                        <div className="mt-1 text-sm text-ink/65">
                          {entry.type.replaceAll("_", " ")}
                          {entry.userId ? ` - ${nameFor(entry.userId)}` : ""}
                        </div>
                      </div>
                      <Badge tone={entry.status === "failed" ? "danger" : entry.status === "sent" ? "good" : "neutral"}>{entry.status}</Badge>
                    </div>
                  </div>
                ))}
              </div>
            </Section>
          </div>
        )}

        {activeTab === "settings" && mode === "manager" && (
          <div className="grid gap-4 xl:grid-cols-2 2xl:grid-cols-5">
            <Section title="Store Hours" icon={<Settings size={18} />}>
              <div className="grid gap-2">
                {storeHours.map((hours) => (
                  <div key={hours.dayOfWeek} className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-lg border border-line p-3">
                    <div>
                      <div className="font-bold">{hours.day}</div>
                      <div className="text-sm text-ink/65">{hours.label}</div>
                    </div>
                    <div className="text-sm font-semibold">
                      {formatTime(hours.openTime)}-{formatTime(hours.closeTime)}
                    </div>
                  </div>
                ))}
              </div>
            </Section>
            <Section title="Shift Templates" icon={<Clock size={18} />}>
              <div className="grid gap-2">
                {shiftTemplates.map((template) => (
                  <div key={template.id} className="grid grid-cols-[1fr_auto] items-center gap-3 rounded-lg border border-line p-3">
                    <div>
                      <div className="font-bold">{template.name}</div>
                      <div className="text-sm capitalize text-ink/65">{template.dayPattern}</div>
                    </div>
                    <div className="text-sm font-semibold">
                      {formatTime(template.startTime)}-{formatTime(template.endTime)}
                    </div>
                  </div>
                ))}
              </div>
            </Section>
            <Section title="Schedule Due Date" icon={<CalendarDays size={18} />}>
              <div className="grid gap-3">
                <Field label="Schedule due">
                  <input
                    className={inputBase}
                    type="date"
                    value={period.releaseDate}
                    min={period.availabilityOpenAt}
                    max={period.endDate}
                    onChange={(event) => updateScheduleReleaseDate(event.target.value)}
                  />
                </Field>
                <div className="rounded-lg border border-line bg-paper p-3 text-sm">
                  <div className="font-black">Availability due</div>
                  <div className="mt-1 text-ink/65">{period.availabilityDeadlineAt}</div>
                </div>
                <div className="rounded-lg border border-line bg-paper p-3 text-sm">
                  <div className="font-black">Reminder window</div>
                  <div className="mt-1 text-ink/65">{period.availabilityOpenAt} to {period.availabilityDeadlineAt}</div>
                </div>
              </div>
            </Section>
            <Section title="Access & Email" icon={<ShieldCheck size={18} />}>
              <div className="grid gap-3">
                <div className="rounded-lg border border-line p-3">
                  <div className="text-xs font-semibold uppercase tracking-normal text-ink/55">Approved access</div>
                  <div className="mt-2 font-black">{people.filter((person) => inviteStatusFor(person) === "active").length} active Gmail accounts</div>
                  <div className="mt-3 rounded-md bg-paper p-3 text-sm">
                    <div className="font-bold">Signed in as {currentUser.email}</div>
                    <div className="mt-1 capitalize text-ink/60">{currentUser.role} access</div>
                  </div>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <div className="text-xs font-semibold uppercase tracking-normal text-ink/55">Test notification</div>
                  <div className="mt-2 font-black">{currentIdentity?.email ?? "No recipient"}</div>
                  <Button className="mt-3 w-full" onClick={() => void sendTestEmail()} disabled={testEmailStatus === "sending"}>
                    <Mail size={16} />
                    {testEmailStatus === "sending" ? "Sending" : "Send test email"}
                  </Button>
                  {testEmailStatus === "sent" && <div className="mt-2 text-sm font-semibold text-approve">{testEmailMessage}</div>}
                  {testEmailStatus === "error" && <div className="mt-2 text-sm font-semibold text-red-700">{testEmailMessage || "Notification failed."}</div>}
                </div>
              </div>
            </Section>
            <Section title="Schedule Backup" icon={<ShieldCheck size={18} />}>
              <div className="grid gap-3">
                <div className="rounded-lg border border-line bg-paper p-3 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <div className="font-black">Latest protected copy</div>
                    <Badge tone={backupStatus?.exists ? "good" : "warn"}>
                      {backupStatus === null ? "checking" : backupStatus.exists ? "available" : "not created"}
                    </Badge>
                  </div>
                  {backupStatus?.exists ? (
                    <div className="mt-2 grid gap-1 text-ink/65">
                      <div>{backupStatus.backedUpAt ? new Date(backupStatus.backedUpAt).toLocaleString() : "Time unavailable"}</div>
                      <div>
                        {backupStatus.reason?.replaceAll("_", " ")} · version {backupStatus.sourceVersion} · {Math.max(1, Math.ceil((backupStatus.byteSize ?? 0) / 1024))} KB
                      </div>
                      <div className="font-mono text-xs">Integrity {backupStatus.checksum?.slice(0, 12)}</div>
                    </div>
                  ) : (
                    <div className="mt-2 text-ink/65">Create the first protected copy now. The daily job will replace it afterward.</div>
                  )}
                </div>
                <div className="rounded-lg border border-line p-3 text-sm text-ink/65">
                  Runs daily at 16:00 UTC. Only one snapshot is kept per store, so each run overwrites the previous copy instead of consuming more space every day.
                </div>
                <Button onClick={() => void backUpWorkspaceNow()} disabled={backupAction === "backing_up" || backupAction === "restoring"}>
                  <ShieldCheck size={16} />
                  {backupAction === "backing_up" ? "Backing up" : "Back up now"}
                </Button>
                <div className="rounded-lg border border-warn/40 bg-warn/5 p-3">
                  <div className="text-sm font-black">Restore protected copy</div>
                  <div className="mt-1 text-xs text-ink/65">This replaces the current schedule. Type the exact phrase below.</div>
                  <div className="mt-2 rounded-md bg-paper px-3 py-2 font-mono text-xs font-bold">{RESTORE_WORKSPACE_CONFIRMATION}</div>
                  <input
                    className={`${inputBase} mt-2`}
                    value={restoreConfirmation}
                    onChange={(event) => setRestoreConfirmation(event.target.value)}
                    placeholder={RESTORE_WORKSPACE_CONFIRMATION}
                    autoComplete="off"
                  />
                  <Button
                    className="mt-2 w-full"
                    variant="secondary"
                    onClick={() => void restoreWorkspaceFromBackup()}
                    disabled={!backupStatus?.exists || restoreConfirmation !== RESTORE_WORKSPACE_CONFIRMATION || backupAction === "restoring"}
                  >
                    <RefreshCw size={16} />
                    {backupAction === "restoring" ? "Restoring" : "Restore latest backup"}
                  </Button>
                </div>
                {backupAction === "error" && <div className="text-sm font-semibold text-red-700">Backup service needs attention.</div>}
              </div>
            </Section>
          </div>
        )}
      </div>
      {mode === "employee" && (
        <nav className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-panel md:hidden">
          <div className="grid grid-cols-5 gap-1">
            {employeeTabs.map((tab) => (
              <button
                key={tab.id}
                className={cx(
                  "relative grid min-h-14 place-items-center rounded-md px-1 text-[11px] font-bold leading-tight",
                  activeTab === tab.id ? "bg-brand text-white" : "bg-paper text-ink",
                  tab.id === "submit" && activeEmployeeNeedsAvailability && activeTab !== tab.id && "text-warn",
                  tab.id === "requests" && activeEmployeeRequestCount > 0 && activeTab !== tab.id && "text-warn"
                )}
                onClick={() => setActiveTab(tab.id)}
                type="button"
              >
                {tab.icon}
                <span className="mt-1">{tab.label.replace("Team schedule", "Team")}</span>
                {tab.id === "submit" && activeEmployeeNeedsAvailability && (
                  <span
                    className={cx(
                      "absolute right-1 top-1 grid size-4 place-items-center rounded-full text-[10px]",
                      activeTab === tab.id ? "bg-white text-warn" : "bg-warn text-white"
                    )}
                  >
                    !
                  </span>
                )}
                {tab.id === "requests" && activeEmployeeRequestCount > 0 && (
                  <span
                    className={cx(
                      "absolute right-1 top-1 grid min-w-4 place-items-center rounded-full px-1 text-[10px]",
                      activeTab === tab.id ? "bg-white text-warn" : "bg-warn text-white"
                    )}
                  >
                    {activeEmployeeRequestCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        </nav>
      )}
      </fieldset>
    </main>
  );
}

function MobileEmployeeHeader({
  employee,
  period,
  status,
  currentTheme,
  onToggleTheme,
  onSignOut
}: {
  employee: Employee;
  period: SchedulePeriod;
  status: SchedulePeriod["status"];
  currentTheme: ThemePreference;
  onToggleTheme: () => void;
  onSignOut: () => void;
}) {
  const accountMenuRef = useRef<HTMLDetailsElement | null>(null);
  useEffect(() => {
    const closeOutside = (event: Event) => {
      const menu = accountMenuRef.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      const menu = accountMenuRef.current;
      if (event.key === "Escape" && menu?.open) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("click", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("click", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);
  const initials = employee.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  return (
    <header className="no-print sticky top-0 z-50 border-b border-line bg-surface/95 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur md:hidden">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-base font-black tracking-[-0.02em]">The Schedule</span>
            <Badge tone={status === "published" ? "good" : "warn"}>{status}</Badge>
          </div>
          <p className="mt-0.5 truncate text-xs font-semibold text-ink/55">{period.name}</p>
        </div>
        <details ref={accountMenuRef} className="group relative shrink-0">
          <summary
            className="grid size-11 cursor-pointer list-none place-items-center rounded-full bg-brand text-sm font-black text-white shadow-sm marker:hidden"
            aria-label="Open account menu"
          >
            {initials || "ME"}
          </summary>
          <div className="absolute right-0 top-12 z-50 w-64 overflow-hidden rounded-xl border border-line bg-white shadow-panel">
            <div className="border-b border-line p-4">
              <div className="truncate font-black">{employee.name}</div>
              <div className="mt-1 truncate text-sm text-ink/60">{employee.email}</div>
            </div>
            <div className="grid gap-1 p-2">
              <button
                className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-left text-sm font-bold hover:bg-paper"
                onClick={() => { onToggleTheme(); if (accountMenuRef.current) accountMenuRef.current.open = false; }}
                type="button"
              >
                {currentTheme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
                {currentTheme === "dark" ? "Use light mode" : "Use dark mode"}
              </button>
              <button
                className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-left text-sm font-bold text-danger hover:bg-red-500/10"
                onClick={() => { if (accountMenuRef.current) accountMenuRef.current.open = false; onSignOut(); }}
                type="button"
              >
                <LogOut size={18} />
                Sign out
              </button>
            </div>
          </div>
        </details>
      </div>
    </header>
  );
}

function MobilePageHeading({ eyebrow, title, detail }: { eyebrow: string; title: string; detail: string }) {
  return (
    <div className="md:hidden">
      <div className="text-xs font-black uppercase tracking-[0.18em] text-mall">{eyebrow}</div>
      <h1 className="mt-1 text-3xl font-black tracking-[-0.04em] text-ink">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-ink/60">{detail}</p>
    </div>
  );
}

function MobileEmployeeDashboard({
  employee,
  period,
  inviteAccepted,
  needsAvailability,
  shifts,
  coverageRequests,
  onOpenAvailability,
  onOpenShifts,
  onOpenTeam,
  onRequestCoverage
}: {
  employee: Employee;
  period: SchedulePeriod;
  inviteAccepted: boolean;
  needsAvailability: boolean;
  shifts: Shift[];
  coverageRequests: CoverageRequest[];
  onOpenAvailability: () => void;
  onOpenShifts: () => void;
  onOpenTeam: () => void;
  onRequestCoverage: (shiftId: string) => void;
}) {
  const nextShift = shifts[0];
  const firstName = employee.name.trim().split(/\s+/)[0] || employee.name;

  return (
    <div className="grid gap-4 md:hidden">
      <section className="employee-hero overflow-hidden rounded-2xl p-5 text-white shadow-panel">
        <div className="text-xs font-black uppercase tracking-[0.18em] text-white/65">Employee schedule</div>
        <h1 className="mt-2 text-3xl font-black tracking-[-0.04em]">Hi, {firstName}</h1>
        <p className="mt-1 text-sm text-white/70">Here is what is coming up for your current schedule.</p>
        <div className="mt-5 rounded-xl bg-white/[0.06] p-4 ring-1 ring-white/15">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-black uppercase tracking-[0.14em] text-white/65">Next shift</span>
            {nextShift ? <span className="text-xs font-bold text-white/75">{shiftDurationHours(nextShift).toFixed(1)} hours</span> : null}
          </div>
          {nextShift ? (
            <>
              <div className="mt-2 text-xl font-black">{getDayName(nextShift.date)}</div>
              <div className="mt-1 text-base font-semibold text-white/80">
                {formatTime(nextShift.startTime)}-{formatTime(nextShift.endTime)}
              </div>
            </>
          ) : (
            <div className="mt-2 text-base font-bold text-white/80">No upcoming shifts</div>
          )}
        </div>
      </section>

      <button
        className={cx(
          "flex min-h-20 items-center justify-between gap-4 rounded-2xl border p-4 text-left shadow-sm",
          needsAvailability ? "border-warn bg-warn/10" : "border-approve/30 bg-approve/10"
        )}
        onClick={onOpenAvailability}
        type="button"
      >
        <span className={cx("grid size-11 shrink-0 place-items-center rounded-xl", needsAvailability ? "bg-warn-fill text-white" : "bg-approve-fill text-white")}>
          {needsAvailability ? <AlertTriangle size={21} /> : <Check size={21} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-black">{needsAvailability ? "Availability is due" : "Availability submitted"}</span>
          <span className="mt-1 block text-sm text-ink/60">
            {inviteAccepted ? `Deadline: ${period.availabilityDeadlineAt}` : "Activate your invitation first"}
          </span>
        </span>
        <span className="text-xl text-ink/35" aria-hidden="true">›</span>
      </button>

      <section className="rounded-2xl border border-line bg-white p-4 shadow-panel">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-black uppercase tracking-[0.14em] text-ink/45">My schedule</div>
            <h2 className="mt-1 text-xl font-black">Upcoming shifts</h2>
          </div>
          <button className="min-h-11 rounded-lg px-3 text-sm font-black text-mall" onClick={onOpenShifts} type="button">
            View all
          </button>
        </div>
        <div className="mt-4">
          <MobileShiftCards emptyMessage="No upcoming shifts." shifts={shifts.slice(0, 2)} coverageRequests={coverageRequests} onRequestCoverage={onRequestCoverage} compact />
        </div>
      </section>

      <button
        className="flex min-h-16 items-center gap-3 rounded-2xl border border-line bg-white p-4 text-left shadow-sm"
        onClick={onOpenTeam}
        type="button"
      >
        <span className="grid size-11 place-items-center rounded-xl bg-mall/10 text-mall"><Users size={21} /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-black">Team schedule</span>
          <span className="mt-0.5 block text-sm text-ink/55">See who is working each day</span>
        </span>
        <span className="text-xl text-ink/35" aria-hidden="true">›</span>
      </button>
    </div>
  );
}

function ShiftTimeBadge({ status }: { status: ReturnType<typeof shiftTimeStatus> }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-bold",
      status === "past" ? "border-line bg-paper text-ink/60" : status === "in_progress" ? "border-approve/30 bg-approve/10 text-approve" : "border-mall/25 bg-mall/10 text-mall")}
    >
      {status === "past" ? <Check size={13} aria-hidden="true" /> : <Clock size={13} aria-hidden="true" />}
      {status === "past" ? "Past shift" : status === "in_progress" ? "In progress" : "Upcoming"}
    </span>
  );
}

function MobileEmployeeShifts({
  shifts,
  localMinute,
  coverageRequests,
  onRequestCoverage
}: {
  shifts: Shift[];
  localMinute: string;
  coverageRequests: CoverageRequest[];
  onRequestCoverage: (shiftId: string) => void;
}) {
  const totalHours = shifts.reduce((total, shift) => total + shiftDurationHours(shift), 0);
  return (
    <div className="grid gap-4 md:hidden">
      <MobilePageHeading
        eyebrow="My schedule"
        title="My shifts"
        detail={`${shifts.length} shift${shifts.length === 1 ? "" : "s"} · ${totalHours.toFixed(1)} scheduled hours`}
      />
      <MobileShiftCards localMinute={localMinute} shifts={shifts} coverageRequests={coverageRequests} onRequestCoverage={onRequestCoverage} />
    </div>
  );
}

function MobileShiftCards({
  shifts,
  coverageRequests,
  onRequestCoverage,
  compact = false,
  localMinute,
  emptyMessage = "No assigned shifts for this period."
}: {
  shifts: Shift[];
  coverageRequests: CoverageRequest[];
  onRequestCoverage: (shiftId: string) => void;
  compact?: boolean;
  localMinute?: string;
  emptyMessage?: string;
}) {
  if (shifts.length === 0) {
    return <div className="rounded-xl border border-dashed border-line bg-paper p-5 text-center text-sm font-semibold text-ink/55">{emptyMessage}</div>;
  }

  return (
    <div className="grid gap-3">
      {shifts.map((shift) => {
        const status = localMinute ? shiftTimeStatus(shift, localMinute) : "upcoming";
        const coverageRequest = pendingCoverageForShift(coverageRequests, shift.id);
        const requestPending = coverageRequest?.status === "open" || coverageRequest?.status === "offered";
        const requestLabel =
          coverageRequest?.status === "open"
            ? "Coverage requested"
            : coverageRequest?.status === "offered"
              ? "Offer pending"
              : coverageRequest?.status === "approved"
                ? "Covered"
                : coverageRequest?.status === "rejected"
                  ? "Rejected"
                  : "Request coverage";

        return (
          <article key={shift.id} className={cx("rounded-2xl border border-line p-4 shadow-sm", status === "past" ? "bg-paper" : "bg-white")}>
            <div className="flex items-start gap-4">
              <div className="grid size-14 shrink-0 place-items-center rounded-xl bg-mall/10 text-center text-mall">
                <div>
                  <div className="text-[10px] font-black uppercase leading-none">{weekdayLong(shift.date).slice(0, 3)}</div>
                  <div className="mt-1 text-xl font-black leading-none">{parseLocalDate(shift.date).getDate()}</div>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-black">{getDayName(shift.date)}</div>
                    <div className="mt-1 text-sm font-semibold text-ink/60">{formatTime(shift.startTime)}-{formatTime(shift.endTime)}</div>
                  </div>
                  <Badge tone={requestPending ? "warn" : "neutral"}>{shiftDurationHours(shift).toFixed(1)}h</Badge>
                </div>
              </div>
            </div>
            {!compact && <div className="mt-3"><ShiftTimeBadge status={status} /></div>}
            {!compact && status !== "past" && (
              <Button
                variant={requestPending || coverageRequest?.status === "rejected" ? "ghost" : "secondary"}
                className={cx("mt-4 min-h-11 w-full rounded-xl", requestPending && "bg-paper text-ink/55")}
                onClick={() => onRequestCoverage(shift.id)}
                disabled={Boolean(coverageRequest)}
              >
                <Mail size={17} />
                {requestLabel}
              </Button>
            )}
          </article>
        );
      })}
    </div>
  );
}

type MallHoursEditorProps = {
  date: string;
  hours: MallHours;
  custom: boolean;
  draftSchedule?: boolean;
  onSave?: (date: string, hours: MallHours | null) => void;
};

function MallHoursEditor({ date, hours, custom, draftSchedule, onSave }: MallHoursEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(hours.closed ? regularMallHoursForDate(date) : hours);
  const [closed, setClosed] = useState(!!hours.closed);
  const [error, setError] = useState("");
  const label = hours.closed ? "Holiday / closed" : `${formatTime(hours.openTime)}-${formatTime(hours.closeTime)}`;
  function save(value: MallHoursEditorProps["hours"] | null) {
    try {
      onSave?.(date, value);
      setEditing(false);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save mall hours.");
    }
  }
  if (!onSave) return <div className="mt-1 text-xs font-semibold text-ink/55">{label}</div>;
  return (
    <div className="mt-1 text-xs font-semibold text-ink/55">
      <button type="button" className="text-left hover:text-mall hover:underline" aria-label={`Edit mall hours for ${date}`} aria-expanded={editing} onClick={() => { setDraft(hours.closed ? regularMallHoursForDate(date) : hours); setClosed(!!hours.closed); setError(""); setEditing(!editing); }}>
        {label} <span aria-hidden="true">✎</span>
      </button>
      {editing && <div className="mt-2 grid gap-2 rounded-lg border border-line bg-paper p-2 text-ink">
        <div className="font-bold">Mall hours · {shortDayLabel(date)}</div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={closed} onChange={(event) => setClosed(event.target.checked)} />Holiday / closed</label>
        {!closed && <><label>Opens<input aria-label={`Mall opening time for ${date}`} type="time" className={cx(inputBase, "mt-1 min-w-0")} value={draft.openTime} onChange={(event) => setDraft({ ...draft, openTime: event.target.value })} /></label>
        <label>Closes<input aria-label={`Mall closing time for ${date}`} type="time" className={cx(inputBase, "mt-1 min-w-0")} value={draft.closeTime} onChange={(event) => setDraft({ ...draft, closeTime: event.target.value })} /></label></>}
        <p>{draftSchedule
          ? closed ? "Saving removes this date’s draft shifts. No shifts are required to publish this holiday."
            : "Applies only to this date. New shifts fit these hours. Review existing shifts; times outside these hours block publishing."
          : "Applies only to this date. Shift times are edited separately."}</p>
        {!closed && !validTimeRange(draft.openTime, draft.closeTime) && <p role="alert">Closing time must be after opening time.</p>}
        {error && <p role="alert">{error}</p>}
        <Button disabled={!closed && !validTimeRange(draft.openTime, draft.closeTime)} onClick={() => save(closed ? { closed: true } : draft)}>Save mall hours</Button>
        {custom && <Button variant="secondary" onClick={() => save(null)}>Use regular hours</Button>}
        <Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
      </div>}
    </div>
  );
}

function MobileTeamSchedule({
  people,
  calendarWeeks,
  activeEmployeeId,
  period,
  onSaveMallHours
}: {
  people: Employee[];
  onSaveMallHours?: MallHoursEditorProps["onSave"];
  calendarWeeks: ReturnType<typeof buildCalendarWeeks>;
  activeEmployeeId: string;
  period: SchedulePeriod;
}) {
  const days = calendarWeeks.flat().filter((day) => day.inPeriod);

  return (
    <div className="grid gap-4 md:hidden">
      <MobilePageHeading eyebrow={period.status === "published" ? "Published schedule" : "Team preview"} title="Team schedule" detail={period.name} />
      <div className="grid gap-3">
        {days.map((day) => {
          return (
            <section key={day.date} className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
              <div className="flex items-center justify-between gap-3 border-b border-line bg-paper px-4 py-3">
                <div>
                  <div className="font-black">{getDayName(day.date)}</div>
                  <MallHoursEditor key={`${day.date}-${day.mallHours.openTime}-${day.mallHours.closeTime}-${day.mallHours.closed}-${day.customMallHours}`} date={day.date} hours={day.mallHours} custom={day.customMallHours} onSave={onSaveMallHours} />
                </div>
                <Badge>{day.shifts.length} shift{day.shifts.length === 1 ? "" : "s"}</Badge>
              </div>
              <div className="grid gap-2 p-3">
                {day.shifts.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-sm font-semibold text-ink/45">No shifts</div>
                ) : (
                  day.shifts.map((shift) => {
                    const isMine = shift.employeeId === activeEmployeeId;
                    return (
                      <div
                        key={shift.id}
                        className={cx("flex items-center justify-between gap-3 rounded-xl border p-3", isMine ? "border-mall/35 bg-mall/10" : "border-line bg-white")}
                      >
                        <div className="min-w-0">
                          <div className={cx("truncate font-black", isMine && "text-mall")}>{isMine ? "You" : shiftAssigneeLabel(shift, people)}</div>
                          <div className="mt-1 text-sm font-semibold text-ink/55">{formatTime(shift.startTime)}-{formatTime(shift.endTime)}</div>
                        </div>
                        {isMine ? <Badge tone="good">My shift</Badge> : <span className="text-sm font-bold text-ink/45">{shiftDurationHours(shift).toFixed(1)}h</span>}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function ScheduleGrid({
  people,
  title = "Team Schedule",
  action,
  calendarWeeks,
  availability,
  hours = [],
  assignablePeople,
  showAssignments,
  onRemove,
  onUpdateShift,
  onAddShiftForDate,
  onSaveMallHours,
  draftMallHours = false,
  selectedShift,
  selectedShiftId,
  blockingShiftIds = new Set<string>(),
  onSelectShift,
  showOnlyUnassigned = false,
  className
}: {
  people: Employee[];
  title?: string;
  action?: React.ReactNode;
  calendarWeeks: ReturnType<typeof buildCalendarWeeks>;
  availability: AvailabilitySubmission[];
  hours?: ReturnType<typeof calculateHours>;
  assignablePeople?: Employee[];
  showAssignments?: boolean;
  onRemove?: (shiftId: string) => void;
  onUpdateShift?: (shiftId: string, updates: Partial<Pick<Shift, "date" | "startTime" | "endTime" | "employeeId" | "externalAssigneeName">>) => void;
  onAddShiftForDate?: (date: string) => void;
  onSaveMallHours?: MallHoursEditorProps["onSave"];
  draftMallHours?: boolean;
  selectedShift?: Shift | null;
  selectedShiftId?: string | null;
  blockingShiftIds?: Set<string>;
  onSelectShift?: (shiftId: string) => void;
  showOnlyUnassigned?: boolean;
  className?: string;
}) {
  const weekDayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const activePeople = (assignablePeople ?? people).filter((employee) => employee.active);
  const calendarDates = calendarWeeks.flatMap((week) => week).filter((day) => day.inPeriod && !day.mallHours.closed).map((day) => day.date);
  const exportRef = useRef<HTMLElement | null>(null);
  const [externalName, setExternalName] = useState("");

  useEffect(() => {
    setExternalName(selectedShift?.externalAssigneeName ?? "");
  }, [selectedShift?.id, selectedShift?.externalAssigneeName]);

  function employeeStats(employeeId?: string | null) {
    return hours.find((item) => item.employeeId === employeeId);
  }

  function loadTone(employeeId?: string | null) {
    const stats = employeeStats(employeeId);
    if (!employeeId || !stats) return "border-line bg-paper text-ink";
    if (stats.averageDelta > 4) return "border-warn bg-warn/10 text-ink";
    if (stats.averageDelta < -4) return "border-mall bg-mall/10 text-ink";
    return "border-approve/40 bg-approve/10 text-ink";
  }

  return (
    <Section
      title={title}
      icon={<CalendarDays size={18} />}
      className={className}
      captureRef={exportRef}
      action={
        action ?? (
          <ScheduleExportButtons title={`${title} ${store.name} ${schedulePeriod.name}`} calendarWeeks={calendarWeeks} people={people} />
        )
      }
    >
      {selectedShift && onUpdateShift && (
        <div className="mb-3 grid gap-3 rounded-lg border border-line bg-paper p-3 xl:grid-cols-[0.85fr_1.15fr]">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Date">
              <select
                className={inputBase}
                value={selectedShift.date}
                onChange={(event) => onUpdateShift(selectedShift.id, { date: event.target.value })}
              >
                {calendarDates.map((date) => (
                  <option key={date} value={date}>
                    {getDayName(date)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Start">
              <input
                className={inputBase}
                type="time"
                value={selectedShift.startTime}
                onChange={(event) => onUpdateShift(selectedShift.id, { startTime: event.target.value })}
              />
            </Field>
            <Field label="End">
              <input
                className={inputBase}
                type="time"
                value={selectedShift.endTime}
                onChange={(event) => onUpdateShift(selectedShift.id, { endTime: event.target.value })}
              />
            </Field>
            <Field label="Manual cover">
              <div className="flex gap-2">
                <input
                  className={inputBase}
                  value={externalName}
                  onChange={(event) => setExternalName(event.target.value)}
                  placeholder="Enter cover name"
                />
                <button
                  className="h-9 shrink-0 rounded-md border border-line bg-white px-3 text-xs font-black text-ink hover:bg-paper"
                  onClick={() => onUpdateShift(selectedShift.id, { externalAssigneeName: externalName })}
                  type="button"
                >
                  Set
                </button>
              </div>
            </Field>
          </div>
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                className={cx(
                  "rounded-md border px-3 py-2 text-left text-sm font-bold transition hover:border-mall",
                  !selectedShift.employeeId && !selectedShift.externalAssigneeName ? "border-brand bg-brand text-white" : "border-line bg-white text-ink"
                )}
                onClick={() => onUpdateShift(selectedShift.id, { employeeId: "" })}
                type="button"
              >
                Unassigned
              </button>
              {activePeople.map((employee) => {
                const stats = employeeStats(employee.id);
                const unavailable = isEmployeeUnavailable(employee.id, selectedShift, availability);
                const alreadyWorking = calendarWeeks.some((week) =>
                  week.some((day) =>
                    day.shifts.some(
                      (shift) =>
                        shift.id !== selectedShift.id &&
                        shift.date === selectedShift.date &&
                        shift.employeeId === employee.id
                    )
                  )
                );
                const assigned = selectedShift.employeeId === employee.id;
                return (
                  <button
                    key={employee.id}
                    className={cx(
                      "rounded-md border px-3 py-2 text-left text-sm transition hover:border-mall",
                      loadTone(employee.id),
                      assigned && "ring-2 ring-mall/30",
                      (unavailable || alreadyWorking) && "border-warn bg-warn/10"
                    )}
                    disabled={!assigned && (unavailable || alreadyWorking)}
                    onClick={() => onUpdateShift(selectedShift.id, { employeeId: employee.id })}
                    type="button"
                  >
                    <span className="block font-black leading-tight">{employee.name}</span>
                    <span className="mt-0.5 block text-xs font-semibold text-ink/60">
                      {(stats?.hours ?? 0).toFixed(1)}h / {stats?.shifts ?? 0} shifts
                      {stats ? ` / ${stats.averageDelta >= 0 ? "+" : ""}${stats.averageDelta.toFixed(1)}` : ""}
                      {unavailable ? " / unavailable" : ""}
                      {alreadyWorking ? " / already working this day" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="-mx-2 overflow-x-auto px-2 pb-2">
        <div className="min-w-[920px] overflow-hidden rounded-lg border border-line bg-white">
          <div className="grid grid-cols-7 border-b border-line bg-brand text-white">
            {weekDayLabels.map((label) => (
              <div key={label} className="px-3 py-2 text-xs font-black uppercase tracking-normal">
                {label}
              </div>
            ))}
          </div>
          <div className="grid">
            {calendarWeeks.map((week, weekIndex) => (
              <div key={`week-${weekIndex}`} className="grid grid-cols-7 border-b border-line last:border-b-0">
                {week.map(({ date, inPeriod, shifts, mallHours, customMallHours }) => {
                  const visibleShifts = showOnlyUnassigned
                    ? shifts.filter((shift) => !isShiftFilled(shift))
                    : shifts;

                  return (
                    <div
                      key={date}
                      className={cx(
                        "flex min-h-[160px] flex-col border-r border-line p-2 last:border-r-0",
                        inPeriod ? "bg-white" : "bg-paper/60 text-ink/35"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className={cx("text-sm font-black leading-tight", !inPeriod && "text-ink/35")}>
                            {shortDayLabel(date)}
                          </div>
                          {inPeriod ? <MallHoursEditor key={`${date}-${mallHours.openTime}-${mallHours.closeTime}-${mallHours.closed}-${customMallHours}`} date={date} hours={mallHours} custom={customMallHours} draftSchedule={draftMallHours} onSave={onSaveMallHours} /> : <div className="mt-1 text-xs text-ink/30">{weekdayLong(date)}</div>}
                        </div>
                        {inPeriod && shifts.length > 0 && <Badge>{showOnlyUnassigned ? `${visibleShifts.length}/${shifts.length}` : shifts.length}</Badge>}
                      </div>

                      <div className="mt-2 grid flex-1 content-start gap-1.5">
                        {!inPeriod && <div className="h-16" />}
                        {inPeriod && visibleShifts.length === 0 && (
                          <div className="rounded-md border border-dashed border-line bg-paper/70 p-2 text-xs font-semibold text-ink/45">
                            {mallHours.closed ? "Holiday — no shifts required" : shifts.length === 0 ? "No shifts" : "No unassigned shifts"}
                          </div>
                        )}
                        {inPeriod &&
                          visibleShifts.map((shift) => {
                            const assignedUnavailable = shift.employeeId ? isEmployeeUnavailable(shift.employeeId, shift, availability) : false;
                            const hasBlockingError = blockingShiftIds.has(shift.id);
                            const isSelected = selectedShiftId === shift.id;
                            return (
                              <div
                                key={shift.id}
                                className={cx(
                                  "cursor-pointer rounded-md border p-2 transition hover:border-mall hover:bg-white",
                                  loadTone(shift.employeeId),
                                  isSelected ? "border-mall ring-2 ring-mall/20" : "border-line",
                                  (assignedUnavailable || hasBlockingError) && "border-warn bg-warn/10"
                                )}
                                onClick={() => onSelectShift?.(shift.id)}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter" || event.key === " ") onSelectShift?.(shift.id);
                                }}
                                role={onSelectShift ? "button" : undefined}
                                tabIndex={onSelectShift ? 0 : undefined}
                                title="Edit shift"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-xs font-black leading-tight">
                                      {formatTime(shift.startTime)}-{formatTime(shift.endTime)}
                                    </div>
                                    <div className="mt-0.5 truncate text-xs font-semibold text-ink/60">
                                      {shiftAssigneeLabel(shift, people)} / {shiftDurationHours(shift).toFixed(1)}h
                                    </div>
                                  </div>
                                  {onRemove && (
                                    <button
                                      className="grid size-7 shrink-0 place-items-center rounded-md text-ink/55 hover:bg-white hover:text-ink"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onRemove(shift.id);
                                      }}
                                      title="Remove shift"
                                    >
                                      <X size={14} />
                                    </button>
                                  )}
                                </div>
                                {showAssignments && (
                                  hasBlockingError ? (
                                    <div className="mt-1 flex items-center gap-1 text-xs font-black text-warn">
                                      <AlertTriangle size={13} />
                                      {isShiftFilled(shift) ? "Error — review this shift" : "Error — review shift / cover required"}
                                    </div>
                                  ) : assignedUnavailable ? (
                                    <div className="mt-1 flex items-center gap-1 text-xs font-semibold text-warn">
                                      <AlertTriangle size={13} />
                                      Conflict
                                    </div>
                                  ) : null
                                )}
                              </div>
                            );
                          })}
                      </div>
                      {inPeriod && !mallHours.closed && onAddShiftForDate && (
                        <button
                          className="mt-2 flex h-8 items-center justify-center gap-1 rounded-md border border-dashed border-line text-xs font-black text-ink/60 transition hover:border-mall hover:bg-mall/10 hover:text-mall"
                          onClick={() => onAddShiftForDate(date)}
                          type="button"
                        >
                          <Plus size={14} />
                          Shift
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

function AvailabilityEntryCard({
  entry,
  onRemove
}: {
  entry: Unavailability;
  onRemove?: () => void;
}) {
  return (
    <div className="rounded-lg border border-line bg-paper p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold">{getDayName(entry.date)}</div>
          <div className="mt-1 text-sm text-ink/65">
            {entry.allDay ? "Full day unavailable" : `${formatTime(entry.startTime ?? "00:00")}-${formatTime(entry.endTime ?? "00:00")}`}
          </div>
          {entry.note ? <div className="mt-1 text-sm text-ink/60">{entry.note}</div> : null}
        </div>
        {onRemove && (
          <button
            className="grid size-8 shrink-0 place-items-center rounded-md text-ink/55 hover:bg-white hover:text-ink"
            onClick={onRemove}
            title="Remove unavailable day"
            type="button"
          >
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

function ShiftList({
  shifts,
  coverageRequests = [],
  onRequestCoverage,
  localMinute,
  emptyMessage = "No assigned shifts for this period."
}: {
  shifts: Shift[];
  localMinute: string;
  emptyMessage?: string;
  coverageRequests?: CoverageRequest[];
  onRequestCoverage: (shiftId: string) => void;
}) {
  if (shifts.length === 0) {
    return <div className="rounded-lg border border-dashed border-line p-6 text-sm text-ink/60">{emptyMessage}</div>;
  }

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {shifts.map((shift) => {
        const status = shiftTimeStatus(shift, localMinute);
        const coverageRequest = pendingCoverageForShift(coverageRequests, shift.id);
        const requestPending = coverageRequest?.status === "open" || coverageRequest?.status === "offered";
        const requestLabel =
          coverageRequest?.status === "open"
            ? "Request sent"
            : coverageRequest?.status === "offered"
              ? "Offer pending"
              : coverageRequest?.status === "approved"
                ? "Covered"
                : coverageRequest?.status === "rejected"
                  ? "Rejected"
                  : "Request coverage";

        return (
          <div key={shift.id} className={cx("rounded-lg border border-line p-4", status === "past" && "bg-paper")}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-black">{getDayName(shift.date)}</div>
                <div className="text-sm text-ink/65">
                  {formatTime(shift.startTime)}-{formatTime(shift.endTime)}
                </div>
              </div>
              <Badge tone={requestPending ? "warn" : "neutral"}>{requestPending ? "Coverage open" : `${shiftDurationHours(shift).toFixed(1)}h`}</Badge>
            </div>
            <div className="mt-3"><ShiftTimeBadge status={status} /></div>
            {status !== "past" && <Button
              variant={requestPending || coverageRequest?.status === "rejected" ? "ghost" : "secondary"}
              className={cx("mt-3 w-full", requestPending && "bg-paper text-ink/55")}
              onClick={() => onRequestCoverage(shift.id)}
              disabled={Boolean(coverageRequest)}
            >
              <Mail size={16} />
              {requestLabel}
            </Button>}
          </div>
        );
      })}
    </div>
  );
}
