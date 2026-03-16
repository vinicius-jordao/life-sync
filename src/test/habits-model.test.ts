import { describe, expect, it } from "vitest";
import {
  archiveHabitInState,
  buildEmptyHabitsState,
  deleteHabitFromState,
  normalizeHabitsState,
  restoreHabitInState,
  toggleHabitCheckIn,
  upsertHabitInState,
} from "@/features/habits/model";

describe("habits model", () => {
  it("builds a valid empty state from an empty payload", () => {
    const state = normalizeHabitsState(null, "habit-account", "2026-03-13");

    expect(state).toEqual({
      schemaVersion: 1,
      accountId: "habit-account",
      habits: [],
      entries: [],
      updatedAt: state.updatedAt,
    });
  });

  it("normalizes entries by removing duplicates, future dates and dates before the habit started", () => {
    const state = normalizeHabitsState({
      schemaVersion: 1,
      accountId: "habit-account",
      habits: [
        {
          id: "habit-1",
          name: "Morning walk",
          color: "var(--green-100)",
          status: "active",
          startedOn: "2026-03-12",
          createdAt: "2026-03-12T10:00:00Z",
          updatedAt: "2026-03-12T10:00:00Z",
          archivedAt: "",
        },
      ],
      entries: [
        { habitId: "habit-1", date: "2026-03-13", completedAt: "2026-03-13T08:00:00Z" },
        { habitId: "habit-1", date: "2026-03-13", completedAt: "2026-03-13T09:00:00Z" },
        { habitId: "habit-1", date: "2026-03-11", completedAt: "2026-03-11T09:00:00Z" },
        { habitId: "habit-1", date: "2026-03-14", completedAt: "2026-03-14T09:00:00Z" },
      ],
      updatedAt: "2026-03-13T10:00:00Z",
    }, "habit-account", "2026-03-13");

    expect(state.entries).toEqual([
      {
        habitId: "habit-1",
        date: "2026-03-13",
        completedAt: "2026-03-13T09:00:00Z",
      },
    ]);
  });

  it("toggles habit check-ins only on eligible dates", () => {
    const seeded = upsertHabitInState(
      buildEmptyHabitsState("habit-account", "2026-03-13T00:00:00Z"),
      {
        name: "Read",
        description: "",
        color: "var(--primary-100)",
        startedOn: "2026-03-12",
      },
      undefined,
      "2026-03-12T09:00:00Z",
    );
    const habitId = seeded.habits[0].id;

    const afterToggle = toggleHabitCheckIn(
      seeded,
      habitId,
      "2026-03-13",
      "2026-03-13",
      "2026-03-13T08:00:00Z",
    );

    expect(afterToggle.entries).toHaveLength(1);

    const removed = toggleHabitCheckIn(
      afterToggle,
      habitId,
      "2026-03-13",
      "2026-03-13",
      "2026-03-13T09:00:00Z",
    );
    expect(removed.entries).toHaveLength(0);

    const blockedPast = toggleHabitCheckIn(
      removed,
      habitId,
      "2026-03-11",
      "2026-03-13",
      "2026-03-13T09:00:00Z",
    );
    expect(blockedPast).toEqual(removed);

    const blockedFuture = toggleHabitCheckIn(
      removed,
      habitId,
      "2026-03-14",
      "2026-03-13",
      "2026-03-13T09:00:00Z",
    );
    expect(blockedFuture).toEqual(removed);
  });

  it("archives, restores and deletes habits without losing history until deletion", () => {
    const seeded = upsertHabitInState(
      buildEmptyHabitsState("habit-account", "2026-03-13T00:00:00Z"),
      {
        name: "Stretch",
        description: "",
        color: "var(--orange-100)",
        startedOn: "2026-03-10",
      },
      undefined,
      "2026-03-10T08:00:00Z",
    );
    const habitId = seeded.habits[0].id;
    const withEntry = toggleHabitCheckIn(
      seeded,
      habitId,
      "2026-03-13",
      "2026-03-13",
      "2026-03-13T07:00:00Z",
    );

    const archived = archiveHabitInState(withEntry, habitId, "2026-03-13T12:00:00Z");
    expect(archived.habits[0].status).toBe("archived");
    expect(archived.entries).toHaveLength(1);

    const restored = restoreHabitInState(archived, habitId, "2026-03-13T13:00:00Z");
    expect(restored.habits[0].status).toBe("active");
    expect(restored.entries).toHaveLength(1);

    const deleted = deleteHabitFromState(restored, habitId, "2026-03-13T14:00:00Z");
    expect(deleted.habits).toHaveLength(0);
    expect(deleted.entries).toHaveLength(0);
  });
});
