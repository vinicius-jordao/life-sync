import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HabitsAddon } from "@/components/addons/Habits";
import { buildHabitsLocalStorageKey, type HabitsState } from "@/features/habits/model";
import { hashAccountId } from "@/features/finances/utils";
import { useAuth } from "@/hooks/use-auth";
import {
  createCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
} from "@/lib/core-client";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: vi.fn(),
}));

vi.mock("@/features/finances/utils", () => ({
  hashAccountId: vi.fn(),
}));

vi.mock("@/lib/core-client", () => ({
  getLatestCoreRecord: vi.fn(),
  createCoreRecord: vi.fn(),
  updateCoreRecord: vi.fn(),
}));

const mockedUseAuth = vi.mocked(useAuth);
const mockedHashAccountId = vi.mocked(hashAccountId);
const mockedGetLatestCoreRecord = vi.mocked(getLatestCoreRecord);
const mockedCreateCoreRecord = vi.mocked(createCoreRecord);
const mockedUpdateCoreRecord = vi.mocked(updateCoreRecord);

function buildState(overrides: Partial<HabitsState> = {}): HabitsState {
  return {
    schemaVersion: 1,
    accountId: "habit-account",
    habits: [],
    entries: [],
    updatedAt: "2026-03-13T10:00:00Z",
    ...overrides,
  };
}

function buildRecord(state: HabitsState) {
  return {
    id: "habits_rec_1",
    kind: "habits.state.v1:habit-account",
    payload: state,
    createdAt: "2026-03-13T10:00:00Z",
    updatedAt: "2026-03-13T10:00:00Z",
  };
}

describe("Habits addon", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-03-13T12:00:00Z"));
    vi.clearAllMocks();
    localStorage.clear();

    mockedUseAuth.mockReturnValue({
      isReady: true,
      isAuthenticated: true,
      userEmail: "team@example.com",
      currentVaultKey: null,
      vaults: [],
      loginWithKey: vi.fn(),
      createLoginKey: vi.fn(),
      createCurrentVaultKey: vi.fn(),
      switchVault: vi.fn(),
      deleteVault: vi.fn(),
      logout: vi.fn(),
    });
    mockedHashAccountId.mockResolvedValue("habit-account");
    mockedGetLatestCoreRecord.mockResolvedValue({
      ok: true,
      data: {
        record: buildRecord(buildState()),
      },
    });
    mockedUpdateCoreRecord.mockResolvedValue({
      ok: true,
      data: {
        record: buildRecord(buildState()),
      },
    });
    mockedCreateCoreRecord.mockResolvedValue({
      ok: true,
      data: {
        record: buildRecord(buildState()),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the empty state after loading habits from the core", async () => {
    render(<HabitsAddon />);

    expect((await screen.findAllByText("No active habits yet")).length).toBeGreaterThan(0);
    expect(mockedGetLatestCoreRecord).toHaveBeenCalledWith("habits.state.v1:habit-account");
  });

  it("creates a new habit and persists the updated state", async () => {
    render(<HabitsAddon />);

    expect((await screen.findAllByText("No active habits yet")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "New habit" }));

    fireEvent.change(screen.getByPlaceholderText("Morning walk"), {
      target: { value: "Drink water" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create habit" }));

    await waitFor(() => {
      expect(mockedUpdateCoreRecord).toHaveBeenCalled();
    });

    const updatePayload = mockedUpdateCoreRecord.mock.calls.at(-1)?.[0];
    expect(updatePayload?.kind).toBe("habits.state.v1:habit-account");
    expect(updatePayload?.payload.habits).toHaveLength(1);
    expect(updatePayload?.payload.habits[0].name).toBe("Drink water");
    expect(await screen.findByText("Drink water")).toBeInTheDocument();
  });

  it("disables future dates and days before the habit start date", async () => {
    mockedGetLatestCoreRecord.mockResolvedValueOnce({
      ok: true,
      data: {
        record: buildRecord(buildState({
          habits: [
            {
              id: "habit-1",
              name: "Walk",
              description: "",
              color: "var(--green-100)",
              status: "active",
              startedOn: "2026-03-12",
              createdAt: "2026-03-12T08:00:00Z",
              updatedAt: "2026-03-12T08:00:00Z",
              archivedAt: "",
            },
          ],
        })),
      },
    });

    render(<HabitsAddon />);

    expect(await screen.findByText("Walk")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle Walk on 2026-03-11" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Toggle Walk on 2026-03-13" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Toggle Walk on 2026-03-14" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Toggle Walk on 2026-03-13" }));

    await waitFor(() => {
      expect(mockedUpdateCoreRecord).toHaveBeenCalled();
    });

    const payload = mockedUpdateCoreRecord.mock.calls.at(-1)?.[0]?.payload;
    expect(payload.entries).toHaveLength(1);
    expect(payload.entries[0].date).toBe("2026-03-13");
  });

  it("shows archived habits in their own tab with restore and delete actions", async () => {
    mockedGetLatestCoreRecord.mockResolvedValueOnce({
      ok: true,
      data: {
        record: buildRecord(buildState({
          habits: [
            {
              id: "habit-active",
              name: "Read",
              description: "",
              color: "var(--primary-100)",
              status: "active",
              startedOn: "2026-03-10",
              createdAt: "2026-03-10T08:00:00Z",
              updatedAt: "2026-03-10T08:00:00Z",
              archivedAt: "",
            },
            {
              id: "habit-archived",
              name: "Meditate",
              description: "",
              color: "var(--orange-100)",
              status: "archived",
              startedOn: "2026-03-01",
              createdAt: "2026-03-01T08:00:00Z",
              updatedAt: "2026-03-12T08:00:00Z",
              archivedAt: "2026-03-12T08:00:00Z",
            },
          ],
        })),
      },
    });

    render(<HabitsAddon />);

    expect(await screen.findByText("Read")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Archived" }));

    expect(await screen.findByText("Meditate")).toBeInTheDocument();
    expect(screen.queryByText("Read")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("falls back to local storage when the core is unreachable", async () => {
    const localState = buildState({
      habits: [
        {
          id: "habit-local",
          name: "Local fallback habit",
          description: "",
          color: "var(--blue-100)",
          status: "active",
          startedOn: "2026-03-10",
          createdAt: "2026-03-10T08:00:00Z",
          updatedAt: "2026-03-10T08:00:00Z",
          archivedAt: "",
        },
      ],
    });

    localStorage.setItem(buildHabitsLocalStorageKey("habit-account"), JSON.stringify(localState));
    mockedGetLatestCoreRecord.mockResolvedValueOnce({
      ok: false,
      error: "core-unreachable",
    });

    render(<HabitsAddon />);

    expect(await screen.findByText("Local fallback active. The core is offline, so habits are stored only in this browser.")).toBeInTheDocument();
    expect(screen.getByText("Local fallback habit")).toBeInTheDocument();
  });

  it("seeds the core record when habits state does not exist yet", async () => {
    mockedGetLatestCoreRecord.mockResolvedValueOnce({
      ok: false,
      error: "record-not-found",
    });

    render(<HabitsAddon />);

    expect((await screen.findAllByText("No active habits yet")).length).toBeGreaterThan(0);

    const createPayload = mockedCreateCoreRecord.mock.calls.at(-1)?.[0];
    expect(createPayload?.kind).toBe("habits.state.v1:habit-account");
    expect(createPayload?.payload.accountId).toBe("habit-account");
    expect(createPayload?.payload.schemaVersion).toBe(1);
    expect(createPayload?.payload.habits).toEqual([]);
    expect(createPayload?.payload.entries).toEqual([]);
  });
});
