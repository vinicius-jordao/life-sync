export type HabitStatus = "active" | "archived";

export type HabitItem = {
  id: string;
  name: string;
  description: string;
  color: string;
  status: HabitStatus;
  startedOn: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string;
};

export type HabitCheckIn = {
  habitId: string;
  date: string;
  completedAt: string;
};

export type HabitsState = {
  schemaVersion: 1;
  accountId: string;
  habits: HabitItem[];
  entries: HabitCheckIn[];
  updatedAt: string;
};

export type HabitsTab = "active" | "archived";

export type HabitFormState = {
  name: string;
  description: string;
  color: string;
  startedOn: string;
};

export type HabitUpsertInput = HabitFormState;

export type HabitWeekDay = {
  iso: string;
  weekdayLabel: string;
  dayLabel: string;
  isToday: boolean;
  isFuture: boolean;
};

export type HabitWeekStats = {
  completed: number;
  eligible: number;
  ratio: number;
};

export const HABITS_CORE_KIND_PREFIX = "habits.state.v1:";
export const HABITS_LOCAL_STORAGE_KEY_PREFIX = "lifehub-habits-local-v1:";
export const DEFAULT_HABIT_COLOR = "var(--primary-100)";

export const HABIT_COLOR_OPTIONS = [
  { value: "var(--primary-100)", label: "Indigo" },
  { value: "var(--green-100)", label: "Green" },
  { value: "var(--blue-100)", label: "Blue" },
  { value: "var(--orange-100)", label: "Orange" },
  { value: "var(--red-100)", label: "Red" },
  { value: "var(--yellow-100)", label: "Yellow" },
] as const;

const HABIT_COLOR_SET = new Set(HABIT_COLOR_OPTIONS.map((option) => option.value));

function parseLocalDate(dateIso: string) {
  const parsed = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function isValidDateIso(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Boolean(parseLocalDate(value));
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeTimestamp(value: unknown, fallback: string) {
  const next = String(value ?? "").trim();
  return next || fallback;
}

function normalizeColor(value: unknown) {
  const next = String(value ?? "").trim();
  return HABIT_COLOR_SET.has(next) ? next : DEFAULT_HABIT_COLOR;
}

function sortEntries(entries: HabitCheckIn[]) {
  return [...entries].sort((left, right) => {
    if (left.date !== right.date) return left.date.localeCompare(right.date);
    if (left.habitId !== right.habitId) return left.habitId.localeCompare(right.habitId);
    return left.completedAt.localeCompare(right.completedAt);
  });
}

function buildEntryKey(habitId: string, date: string) {
  return `${habitId}::${date}`;
}

function normalizeHabit(
  value: unknown,
  todayIso: string,
  fallbackTimestamp: string,
): HabitItem | null {
  if (!value || typeof value !== "object") return null;

  const raw = value as Partial<HabitItem>;
  const id = normalizeText(raw.id);
  const name = normalizeText(raw.name);
  if (!id || !name) return null;

  const startedOn = isValidDateIso(String(raw.startedOn ?? ""))
    ? String(raw.startedOn)
    : todayIso;
  const createdAt = normalizeTimestamp(raw.createdAt, fallbackTimestamp);
  const updatedAt = normalizeTimestamp(raw.updatedAt, createdAt);
  const status = raw.status === "archived" ? "archived" : "active";
  const archivedAt = status === "archived"
    ? normalizeTimestamp(raw.archivedAt, updatedAt)
    : "";

  return {
    id,
    name,
    description: String(raw.description ?? "").trim(),
    color: normalizeColor(raw.color),
    status,
    startedOn,
    createdAt,
    updatedAt,
    archivedAt,
  };
}

export function nowIso() {
  return new Date().toISOString();
}

export function uid(prefix: string) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

export function getTodayIsoLocal(reference = new Date()) {
  const year = reference.getFullYear();
  const month = String(reference.getMonth() + 1).padStart(2, "0");
  const day = String(reference.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatDateIsoLocal(date: Date) {
  return getTodayIsoLocal(date);
}

export function buildHabitsLocalStorageKey(accountId: string) {
  return `${HABITS_LOCAL_STORAGE_KEY_PREFIX}${accountId}`;
}

export function buildEmptyHabitsState(accountId: string, updatedAt = nowIso()): HabitsState {
  return {
    schemaVersion: 1,
    accountId,
    habits: [],
    entries: [],
    updatedAt,
  };
}

export function getCurrentWeekStartIso(todayIso = getTodayIsoLocal()) {
  const parsed = parseLocalDate(todayIso) ?? new Date();
  const mondayOffset = (parsed.getDay() + 6) % 7;
  return formatDateIsoLocal(addDays(parsed, -mondayOffset));
}

export function shiftWeekStart(weekStartIso: string, weeks: number) {
  const parsed = parseLocalDate(weekStartIso) ?? parseLocalDate(getCurrentWeekStartIso()) ?? new Date();
  return formatDateIsoLocal(addDays(parsed, weeks * 7));
}

export function buildWeekDays(weekStartIso: string, todayIso = getTodayIsoLocal()): HabitWeekDay[] {
  const parsed = parseLocalDate(weekStartIso) ?? parseLocalDate(getCurrentWeekStartIso(todayIso)) ?? new Date();

  return Array.from({ length: 7 }, (_, index) => {
    const current = addDays(parsed, index);
    const iso = formatDateIsoLocal(current);
    return {
      iso,
      weekdayLabel: current.toLocaleDateString("en-US", { weekday: "short" }),
      dayLabel: current.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      isToday: iso === todayIso,
      isFuture: iso > todayIso,
    };
  });
}

export function buildEntryLookup(entries: HabitCheckIn[]) {
  return new Set(entries.map((entry) => buildEntryKey(entry.habitId, entry.date)));
}

export function normalizeHabitsState(
  value: unknown,
  accountId: string,
  todayIso = getTodayIsoLocal(),
): HabitsState {
  const fallback = nowIso();
  if (!value || typeof value !== "object") {
    return buildEmptyHabitsState(accountId, fallback);
  }

  const raw = value as Partial<HabitsState>;
  const habits = Array.isArray(raw.habits)
    ? raw.habits
      .map((item) => normalizeHabit(item, todayIso, fallback))
      .filter((item): item is HabitItem => Boolean(item))
    : [];

  const habitsById = new Map(habits.map((habit) => [habit.id, habit]));
  const entriesMap = new Map<string, HabitCheckIn>();

  if (Array.isArray(raw.entries)) {
    for (const candidate of raw.entries) {
      if (!candidate || typeof candidate !== "object") continue;
      const rawEntry = candidate as Partial<HabitCheckIn>;
      const habitId = normalizeText(rawEntry.habitId);
      const date = String(rawEntry.date ?? "").trim();
      if (!habitId || !isValidDateIso(date)) continue;
      const habit = habitsById.get(habitId);
      if (!habit) continue;
      if (date < habit.startedOn || date > todayIso) continue;

      const completedAt = normalizeTimestamp(rawEntry.completedAt, fallback);
      const key = buildEntryKey(habitId, date);
      const current = entriesMap.get(key);
      if (!current || current.completedAt < completedAt) {
        entriesMap.set(key, { habitId, date, completedAt });
      }
    }
  }

  return {
    schemaVersion: 1,
    accountId,
    habits,
    entries: sortEntries([...entriesMap.values()]),
    updatedAt: normalizeTimestamp(raw.updatedAt, fallback),
  };
}

export function isHabitDateEligible(
  habit: HabitItem,
  dateIso: string,
  todayIso = getTodayIsoLocal(),
) {
  if (habit.status !== "active") return false;
  if (!isValidDateIso(dateIso)) return false;
  return dateIso >= habit.startedOn && dateIso <= todayIso;
}

export function toggleHabitCheckIn(
  state: HabitsState,
  habitId: string,
  dateIso: string,
  todayIso = getTodayIsoLocal(),
  updatedAt = nowIso(),
) {
  const habit = state.habits.find((item) => item.id === habitId);
  if (!habit || !isHabitDateEligible(habit, dateIso, todayIso)) {
    return state;
  }

  const key = buildEntryKey(habitId, dateIso);
  const nextEntries = buildEntryLookup(state.entries).has(key)
    ? state.entries.filter((entry) => !(entry.habitId === habitId && entry.date === dateIso))
    : [...state.entries, { habitId, date: dateIso, completedAt: updatedAt }];

  return {
    ...state,
    entries: sortEntries(nextEntries),
    updatedAt,
  };
}

export function archiveHabitInState(
  state: HabitsState,
  habitId: string,
  updatedAt = nowIso(),
) {
  let changed = false;
  const habits = state.habits.map((habit) => {
    if (habit.id !== habitId || habit.status === "archived") return habit;
    changed = true;
    return {
      ...habit,
      status: "archived" as const,
      archivedAt: updatedAt,
      updatedAt,
    };
  });

  return changed
    ? {
      ...state,
      habits,
      updatedAt,
    }
    : state;
}

export function restoreHabitInState(
  state: HabitsState,
  habitId: string,
  updatedAt = nowIso(),
) {
  let changed = false;
  const habits = state.habits.map((habit) => {
    if (habit.id !== habitId || habit.status !== "archived") return habit;
    changed = true;
    return {
      ...habit,
      status: "active" as const,
      archivedAt: "",
      updatedAt,
    };
  });

  return changed
    ? {
      ...state,
      habits,
      updatedAt,
    }
    : state;
}

export function deleteHabitFromState(
  state: HabitsState,
  habitId: string,
  updatedAt = nowIso(),
) {
  const hasHabit = state.habits.some((habit) => habit.id === habitId);
  if (!hasHabit) return state;

  return {
    ...state,
    habits: state.habits.filter((habit) => habit.id !== habitId),
    entries: state.entries.filter((entry) => entry.habitId !== habitId),
    updatedAt,
  };
}

export function upsertHabitInState(
  state: HabitsState,
  input: HabitUpsertInput,
  existingHabitId?: string,
  updatedAt = nowIso(),
) {
  const nextName = input.name.trim();
  const nextDescription = input.description.trim();
  const nextColor = normalizeColor(input.color);
  const nextStartedOn = isValidDateIso(input.startedOn) ? input.startedOn : getTodayIsoLocal();

  if (existingHabitId) {
    const existing = state.habits.find((habit) => habit.id === existingHabitId);
    if (!existing) return state;

    return {
      ...state,
      habits: state.habits.map((habit) => (
        habit.id === existingHabitId
          ? {
            ...habit,
            name: nextName,
            description: nextDescription,
            color: nextColor,
            startedOn: nextStartedOn,
            updatedAt,
          }
          : habit
      )),
      entries: sortEntries(
        state.entries.filter((entry) => (
          entry.habitId !== existingHabitId || entry.date >= nextStartedOn
        )),
      ),
      updatedAt,
    };
  }

  return {
    ...state,
    habits: [
      ...state.habits,
      {
        id: uid("habit"),
        name: nextName,
        description: nextDescription,
        color: nextColor,
        status: "active",
        startedOn: nextStartedOn,
        createdAt: updatedAt,
        updatedAt,
        archivedAt: "",
      },
    ],
    updatedAt,
  };
}

export function sortHabitsForDisplay(habits: HabitItem[], status: HabitStatus) {
  return habits
    .filter((habit) => habit.status === status)
    .sort((left, right) => {
      if (status === "active") {
        if (left.createdAt !== right.createdAt) {
          return left.createdAt.localeCompare(right.createdAt);
        }
        return left.name.localeCompare(right.name);
      }

      const leftArchived = left.archivedAt || left.updatedAt;
      const rightArchived = right.archivedAt || right.updatedAt;
      if (leftArchived !== rightArchived) {
        return rightArchived.localeCompare(leftArchived);
      }
      return left.name.localeCompare(right.name);
    });
}

export function calculateHabitStreak(
  habit: HabitItem,
  entryLookup: Set<string>,
  todayIso = getTodayIsoLocal(),
) {
  if (habit.startedOn > todayIso) return 0;

  let streak = 0;
  let cursor = todayIso;
  while (cursor >= habit.startedOn) {
    if (!entryLookup.has(buildEntryKey(habit.id, cursor))) break;
    streak += 1;
    const parsed = parseLocalDate(cursor);
    if (!parsed) break;
    cursor = formatDateIsoLocal(addDays(parsed, -1));
  }

  return streak;
}

export function calculateHabitWeekStats(
  habit: HabitItem,
  weekDays: HabitWeekDay[],
  entryLookup: Set<string>,
  todayIso = getTodayIsoLocal(),
): HabitWeekStats {
  let eligible = 0;
  let completed = 0;

  for (const day of weekDays) {
    if (day.iso < habit.startedOn || day.iso > todayIso) continue;
    eligible += 1;
    if (entryLookup.has(buildEntryKey(habit.id, day.iso))) {
      completed += 1;
    }
  }

  return {
    completed,
    eligible,
    ratio: eligible > 0 ? completed / eligible : 0,
  };
}

export function calculateOverallWeekConsistency(
  habits: HabitItem[],
  weekDays: HabitWeekDay[],
  entryLookup: Set<string>,
  todayIso = getTodayIsoLocal(),
): HabitWeekStats {
  let eligible = 0;
  let completed = 0;

  for (const habit of habits) {
    const stats = calculateHabitWeekStats(habit, weekDays, entryLookup, todayIso);
    eligible += stats.eligible;
    completed += stats.completed;
  }

  return {
    completed,
    eligible,
    ratio: eligible > 0 ? completed / eligible : 0,
  };
}

export function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

export function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed");
}
