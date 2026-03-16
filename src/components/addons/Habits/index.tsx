import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  IconArchive,
  IconCalendarCheck,
  IconChevronLeft,
  IconChevronRight,
  IconFlame,
  IconPencil,
  IconPlus,
  IconRestore,
  IconRotateClockwise2,
  IconTrash,
} from "@tabler/icons-react";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import {
  HABIT_COLOR_OPTIONS,
  HABITS_CORE_KIND_PREFIX,
  HabitFormState,
  HabitsState,
  HabitsTab,
  archiveHabitInState,
  buildEmptyHabitsState,
  buildEntryLookup,
  buildHabitsLocalStorageKey,
  buildWeekDays,
  calculateHabitStreak,
  calculateHabitWeekStats,
  calculateOverallWeekConsistency,
  deleteHabitFromState,
  getCurrentWeekStartIso,
  getTodayIsoLocal,
  isCoreUnavailable,
  isHabitDateEligible,
  isRecordNotFound,
  normalizeHabitsState,
  nowIso,
  restoreHabitInState,
  shiftWeekStart,
  sortHabitsForDisplay,
  toggleHabitCheckIn,
  upsertHabitInState,
} from "@/features/habits/model";
import { hashAccountId } from "@/features/finances/utils";
import { useAuth } from "@/hooks/use-auth";
import {
  createCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
} from "@/lib/core-client";
import styles from "./index.module.css";

type StorageMode = "core" | "local";

const DEFAULT_FORM_COLOR = HABIT_COLOR_OPTIONS[0]?.value ?? "var(--primary-100)";

const tabOptions: Array<{ value: HabitsTab; label: string }> = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
];

function defaultFormState(): HabitFormState {
  return {
    name: "",
    description: "",
    color: DEFAULT_FORM_COLOR,
    startedOn: getTodayIsoLocal(),
  };
}

function formatShortDate(dateIso: string) {
  const parsed = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function formatMediumDate(dateIso: string) {
  const parsed = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return parsed.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatWeekRangeLabel(startIso: string, endIso: string) {
  return `${formatShortDate(startIso)} - ${formatShortDate(endIso)}`;
}

function formatStreakLabel(streak: number) {
  if (streak === 1) return "1 day";
  return `${streak} days`;
}

function formatConsistencyLabel(completed: number, eligible: number) {
  if (eligible === 0) return "No eligible days";
  return `${completed}/${eligible}`;
}

function readLocalState(accountId: string, todayIso: string) {
  try {
    const raw = localStorage.getItem(buildHabitsLocalStorageKey(accountId));
    if (!raw) return null;
    return normalizeHabitsState(JSON.parse(raw), accountId, todayIso);
  } catch {
    return null;
  }
}

function writeLocalState(state: HabitsState, todayIso: string) {
  localStorage.setItem(
    buildHabitsLocalStorageKey(state.accountId),
    JSON.stringify(normalizeHabitsState(state, state.accountId, todayIso)),
  );
}

export function HabitsAddon() {
  const { isReady: isAuthReady, userEmail } = useAuth();
  const todayIso = getTodayIsoLocal();
  const currentWeekStart = getCurrentWeekStartIso(todayIso);

  const [isReady, setIsReady] = useState(false);
  const [storageMode, setStorageMode] = useState<StorageMode>("core");
  const [recordId, setRecordId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [board, setBoard] = useState<HabitsState>(() => buildEmptyHabitsState(""));
  const [selectedTab, setSelectedTab] = useState<HabitsTab>("active");
  const [selectedWeekStart, setSelectedWeekStart] = useState(currentWeekStart);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingHabitId, setEditingHabitId] = useState("");
  const [form, setForm] = useState<HabitFormState>(() => defaultFormState());
  const [formError, setFormError] = useState("");

  const entryLookup = useMemo(() => buildEntryLookup(board.entries), [board.entries]);
  const weekDays = useMemo(
    () => buildWeekDays(selectedWeekStart, todayIso),
    [selectedWeekStart, todayIso],
  );
  const visibleHabits = useMemo(
    () => sortHabitsForDisplay(board.habits, selectedTab),
    [board.habits, selectedTab],
  );
  const activeHabits = useMemo(
    () => sortHabitsForDisplay(board.habits, "active"),
    [board.habits],
  );
  const doneTodayCount = useMemo(
    () => activeHabits.filter((habit) => entryLookup.has(`${habit.id}::${todayIso}`)).length,
    [activeHabits, entryLookup, todayIso],
  );
  const weekSummary = useMemo(
    () => calculateOverallWeekConsistency(activeHabits, weekDays, entryLookup, todayIso),
    [activeHabits, weekDays, entryLookup, todayIso],
  );

  const weekRangeLabel = formatWeekRangeLabel(weekDays[0]?.iso ?? selectedWeekStart, weekDays[6]?.iso ?? selectedWeekStart);
  const weekPercent = weekSummary.eligible > 0 ? Math.round(weekSummary.ratio * 100) : 0;

  const persistState = useCallback(async (nextState: HabitsState) => {
    const normalizedState = normalizeHabitsState(nextState, nextState.accountId, todayIso);

    if (!normalizedState.accountId || storageMode === "local") {
      if (normalizedState.accountId) {
        writeLocalState(normalizedState, todayIso);
      }
      return;
    }

    const kind = `${HABITS_CORE_KIND_PREFIX}${normalizedState.accountId}`;

    if (recordId) {
      const updated = await updateCoreRecord<HabitsState>({
        id: recordId,
        kind,
        payload: normalizedState,
      });

      if (updated.ok) {
        setRecordId(updated.data.record.id);
        setError("");
        return;
      }

      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        setError("Could not save habits changes to the local core.");
        return;
      }
    }

    const created = await createCoreRecord<HabitsState>({
      kind,
      payload: normalizedState,
    });

    if (created.ok) {
      setRecordId(created.data.record.id);
      setError("");
      return;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalState(normalizedState, todayIso);
      setStorageMode("local");
      setRecordId("");
      setNotice("Local fallback active. The core is offline, so habits are stored only in this browser.");
      return;
    }

    setError("Could not save habits changes to the local core.");
  }, [recordId, storageMode, todayIso]);

  const commitState = useCallback((updater: (previous: HabitsState) => HabitsState) => {
    setBoard((previous) => {
      const next = normalizeHabitsState(updater(previous), previous.accountId, todayIso);
      void persistState(next);
      return next;
    });
  }, [persistState, todayIso]);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!isAuthReady) {
        setIsReady(false);
        return;
      }

      setIsReady(false);
      setError("");
      setNotice("");

      if (!userEmail) {
        if (cancelled) return;
        setBoard(buildEmptyHabitsState(""));
        setStorageMode("core");
        setRecordId("");
        setIsReady(true);
        return;
      }

      const accountId = await hashAccountId(userEmail);
      if (cancelled) return;

      const kind = `${HABITS_CORE_KIND_PREFIX}${accountId}`;
      const latest = await getLatestCoreRecord<HabitsState>(kind);
      if (cancelled) return;

      if (latest.ok) {
        setBoard(normalizeHabitsState(latest.data.record.payload, accountId, todayIso));
        setRecordId(latest.data.record.id);
        setStorageMode("core");
        setIsReady(true);
        return;
      }

      if (isRecordNotFound(latest.error)) {
        const localSeed = readLocalState(accountId, todayIso);
        const payload = localSeed ?? buildEmptyHabitsState(accountId);
        const created = await createCoreRecord<HabitsState>({
          kind,
          payload,
        });
        if (cancelled) return;

        if (created.ok) {
          setBoard(normalizeHabitsState(created.data.record.payload, accountId, todayIso));
          setRecordId(created.data.record.id);
          setStorageMode("core");
          setIsReady(true);
          return;
        }

        if (isCoreUnavailable(created.error)) {
          writeLocalState(payload, todayIso);
          setBoard(payload);
          setRecordId("");
          setStorageMode("local");
          setNotice("Local fallback active. The core is offline, so habits are stored only in this browser.");
          setIsReady(true);
          return;
        }

        setBoard(payload);
        setRecordId("");
        setStorageMode("core");
        setError("Could not create the habits state in the local core.");
        setIsReady(true);
        return;
      }

      if (isCoreUnavailable(latest.error)) {
        const localState = readLocalState(accountId, todayIso) ?? buildEmptyHabitsState(accountId);
        setBoard(localState);
        setRecordId("");
        setStorageMode("local");
        setNotice("Local fallback active. The core is offline, so habits are stored only in this browser.");
        setIsReady(true);
        return;
      }

      setBoard(buildEmptyHabitsState(accountId));
      setRecordId("");
      setStorageMode("core");
      setError("Could not load habits from the local core.");
      setIsReady(true);
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [isAuthReady, userEmail, todayIso]);

  function closeModal() {
    setModalOpen(false);
    setEditingHabitId("");
    setForm(defaultFormState());
    setFormError("");
  }

  function openCreateModal() {
    setEditingHabitId("");
    setForm(defaultFormState());
    setFormError("");
    setModalOpen(true);
  }

  function openEditModal(habitId: string) {
    const target = board.habits.find((habit) => habit.id === habitId);
    if (!target) return;
    setEditingHabitId(habitId);
    setForm({
      name: target.name,
      description: target.description,
      color: target.color,
      startedOn: target.startedOn,
    });
    setFormError("");
    setModalOpen(true);
  }

  function handleSubmitHabit() {
    if (!form.name.trim()) {
      setFormError("Habit name is required.");
      return;
    }

    commitState((previous) => upsertHabitInState(previous, form, editingHabitId || undefined, nowIso()));
    closeModal();
  }

  function handleWeekShift(direction: -1 | 1) {
    setSelectedWeekStart((current) => shiftWeekStart(current, direction));
  }

  function handleToggleHabit(habitId: string, dateIso: string) {
    commitState((previous) => toggleHabitCheckIn(previous, habitId, dateIso, todayIso, nowIso()));
  }

  function handleArchiveHabit(habitId: string) {
    commitState((previous) => archiveHabitInState(previous, habitId, nowIso()));
    if (selectedTab === "active" && visibleHabits.length === 1) {
      setSelectedTab("archived");
    }
  }

  function handleRestoreHabit(habitId: string) {
    commitState((previous) => restoreHabitInState(previous, habitId, nowIso()));
  }

  function handleDeleteHabit(habitId: string) {
    commitState((previous) => deleteHabitFromState(previous, habitId, nowIso()));
  }

  if (!isReady) {
    return (
      <div className={styles.page}>
        <p className={styles.loadingText}>Loading habits...</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerMeta}>
          <div className={styles.titleRow}>
            <IconCalendarCheck className={styles.titleIcon} />
            <h1 className={styles.title}>Habits</h1>
          </div>
          <p className={styles.subtitle}>
            Track your daily habits in a weekly view, backfill missed days, and keep inactive routines archived without losing history.
          </p>
        </div>
        <div className={styles.headerBadges}>
          <Badge variant="secondary">Daily binary habits</Badge>
          <Badge variant="secondary">{storageMode === "core" ? "Core-backed" : "Local fallback"}</Badge>
          <Badge variant="secondary">Weekly view</Badge>
        </div>
      </header>

      <section className={styles.summaryGrid}>
        <article className={styles.summaryCard}>
          <span className={styles.summaryLabel}>Active habits</span>
          <strong className={styles.summaryValue}>{activeHabits.length}</strong>
          <span className={styles.summaryHint}>Archived habits stay out of the daily view.</span>
        </article>
        <article className={styles.summaryCard}>
          <span className={styles.summaryLabel}>Done today</span>
          <strong className={styles.summaryValue}>{doneTodayCount}</strong>
          <span className={styles.summaryHint}>
            {activeHabits.length > 0 ? `${doneTodayCount}/${activeHabits.length} completed today` : "No active habits yet"}
          </span>
        </article>
        <article className={styles.summaryCard}>
          <span className={styles.summaryLabel}>Week consistency</span>
          <strong className={styles.summaryValue}>{weekPercent}%</strong>
          <span className={styles.summaryHint}>{formatConsistencyLabel(weekSummary.completed, weekSummary.eligible)} check-ins in this week</span>
        </article>
      </section>

      {notice ? (
        <section className={styles.noticeCard}>
          <p className={styles.noticeText}>{notice}</p>
        </section>
      ) : null}

      {error ? (
        <section className={styles.errorCard}>
          <p className={styles.errorTitle}>Habits error</p>
          <p className={styles.errorText}>{error}</p>
        </section>
      ) : null}

      <section className={styles.panel}>
        <div className={styles.toolbar}>
          <div className={styles.weekToolbar}>
            <div className={styles.weekMeta}>
              <span className={styles.weekLabel}>Selected week</span>
              <strong className={styles.weekRange}>{weekRangeLabel}</strong>
            </div>
            <div className={styles.weekActions}>
              <Button type="button" variant="outline" size="sm" iconLeft={<IconChevronLeft size={16} />} onClick={() => handleWeekShift(-1)}>
                Previous week
              </Button>
              <Button type="button" variant="outline" size="sm" iconLeft={<IconChevronRight size={16} />} onClick={() => handleWeekShift(1)}>
                Next week
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                iconLeft={<IconRotateClockwise2 size={16} />}
                onClick={() => setSelectedWeekStart(currentWeekStart)}
                disabled={selectedWeekStart === currentWeekStart}
              >
                Go to current week
              </Button>
            </div>
          </div>

          <div className={styles.toolbarSide}>
            <SegmentedTabs
              value={selectedTab}
              onChange={setSelectedTab}
              options={tabOptions}
              ariaLabel="Habit lifecycle"
              className={styles.tabs}
            />
            <Button type="button" iconLeft={<IconPlus size={16} />} onClick={openCreateModal}>
              New habit
            </Button>
          </div>
        </div>

        <div className={styles.tableHeader}>
          <span>Name</span>
          <span>Streak</span>
          <span>Week</span>
          <div className={styles.weekdayHeaderGrid}>
            {weekDays.map((day) => (
              <span key={day.iso} className={styles.weekdayHeaderCell}>
                <span>{day.weekdayLabel}</span>
                <strong>{day.iso.slice(-2)}</strong>
              </span>
            ))}
          </div>
          <span>Actions</span>
        </div>

        {visibleHabits.length === 0 ? (
          <div className={styles.emptyState}>
            <p className={styles.emptyTitle}>
              {selectedTab === "active" ? "No active habits yet" : "No archived habits"}
            </p>
            <p className={styles.emptyText}>
              {selectedTab === "active"
                ? "Create your first habit to start tracking a daily routine week by week."
                : "Archived habits will appear here so you can restore or delete them later."}
            </p>
          </div>
        ) : (
          <div className={styles.rows}>
            {visibleHabits.map((habit) => {
              const streak = calculateHabitStreak(habit, entryLookup, todayIso);
              const stats = calculateHabitWeekStats(habit, weekDays, entryLookup, todayIso);

              return (
                <article key={habit.id} className={styles.habitRow}>
                  <div className={styles.habitIdentity}>
                    <div className={styles.habitTitleRow}>
                      <span className={styles.habitColor} style={{ backgroundColor: habit.color }} />
                      <strong className={styles.habitName}>{habit.name}</strong>
                      {habit.status === "archived" ? <Badge variant="secondary">Archived</Badge> : null}
                    </div>
                    {habit.description ? (
                      <p className={styles.habitDescription}>{habit.description}</p>
                    ) : null}
                    <p className={styles.habitMeta}>Started {formatMediumDate(habit.startedOn)}</p>
                  </div>

                  <div className={styles.metricBlock}>
                    <span className={styles.metricValue}>
                      <IconFlame size={16} />
                      {formatStreakLabel(streak)}
                    </span>
                    <span className={styles.metricCaption}>Current streak</span>
                  </div>

                  <div className={styles.metricBlock}>
                    <span className={styles.metricValue}>{formatConsistencyLabel(stats.completed, stats.eligible)}</span>
                    <span className={styles.metricCaption}>Week consistency</span>
                  </div>

                  <div className={styles.cellsGrid}>
                    {weekDays.map((day) => {
                      const completed = entryLookup.has(`${habit.id}::${day.iso}`);
                      const interactive = isHabitDateEligible(habit, day.iso, todayIso);
                      const blocked = !interactive;

                      return (
                        <button
                          key={day.iso}
                          type="button"
                          className={[
                            styles.cell,
                            completed ? styles.cellDone : "",
                            day.isToday ? styles.cellToday : "",
                            blocked ? styles.cellBlocked : "",
                          ].join(" ").trim()}
                          style={completed ? { backgroundColor: habit.color, borderColor: habit.color } : undefined}
                          onClick={() => handleToggleHabit(habit.id, day.iso)}
                          disabled={!interactive}
                          aria-label={`Toggle ${habit.name} on ${day.iso}`}
                          title={`${day.weekdayLabel} ${day.dayLabel}`}
                        >
                          <span className={styles.cellWeekday}>{day.weekdayLabel}</span>
                          <span className={styles.cellDay}>{day.iso.slice(-2)}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className={styles.habitActions}>
                    {habit.status === "active" ? (
                      <>
                        <Button type="button" variant="outline" size="sm" iconLeft={<IconPencil size={16} />} onClick={() => openEditModal(habit.id)}>
                          Edit
                        </Button>
                        <Button type="button" variant="outline" size="sm" iconLeft={<IconArchive size={16} />} onClick={() => handleArchiveHabit(habit.id)}>
                          Archive
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button type="button" variant="outline" size="sm" iconLeft={<IconRestore size={16} />} onClick={() => handleRestoreHabit(habit.id)}>
                          Restore
                        </Button>
                        <Button type="button" variant="outline" size="sm" iconLeft={<IconTrash size={16} />} onClick={() => handleDeleteHabit(habit.id)}>
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <AddonModal
        open={modalOpen}
        title={editingHabitId ? "Edit habit" : "Create habit"}
        onClose={closeModal}
        size="md"
      >
        <div className={styles.form}>
          <Input
            label="Name"
            placeholder="Morning walk"
            value={form.name}
            onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))}
            error={formError || undefined}
          />

          <div className={styles.fieldBlock}>
            <label className={styles.fieldLabel} htmlFor="habit-description">Description</label>
            <textarea
              id="habit-description"
              className={styles.textarea}
              placeholder="Optional note about why this habit matters."
              value={form.description}
              onChange={(event) => setForm((previous) => ({ ...previous, description: event.target.value }))}
            />
          </div>

          <Input
            label="Started on"
            type="date"
            value={form.startedOn}
            onChange={(event) => setForm((previous) => ({ ...previous, startedOn: event.target.value }))}
            helperText="Days before this date stay blocked in the weekly grid."
          />

          <div className={styles.fieldBlock}>
            <span className={styles.fieldLabel}>Color</span>
            <div className={styles.colorPicker}>
              {HABIT_COLOR_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`${styles.colorOption} ${form.color === option.value ? styles.colorOptionActive : ""}`}
                  style={{ backgroundColor: option.value }}
                  aria-label={`Choose ${option.label}`}
                  onClick={() => setForm((previous) => ({ ...previous, color: option.value }))}
                />
              ))}
            </div>
          </div>

          <div className={styles.formActions}>
            <Button type="button" variant="outline" onClick={closeModal}>Cancel</Button>
            <Button type="button" onClick={handleSubmitHabit}>
              {editingHabitId ? "Save changes" : "Create habit"}
            </Button>
          </div>
        </div>
      </AddonModal>
    </div>
  );
}
