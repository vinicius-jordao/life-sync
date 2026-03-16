import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AWSConnectionsSurface } from "@/components/addons/AWS/AWSAccountsSurface";
import type { AWSConnectionSummary } from "@/features/aws/types";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import {
  createAWSConnection,
  listAWSConnections,
  updateAWSConnection,
  validateAWSConnection,
} from "@/lib/core-client";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: vi.fn(),
}));

vi.mock("@/features/finances/utils", () => ({
  hashAccountId: vi.fn(),
}));

vi.mock("@/lib/core-client", () => ({
  listAWSConnections: vi.fn(),
  createAWSConnection: vi.fn(),
  updateAWSConnection: vi.fn(),
  deleteAWSConnection: vi.fn(),
  validateAWSConnection: vi.fn(),
}));

const mockedUseAuth = vi.mocked(useAuth);
const mockedHashAccountId = vi.mocked(hashAccountId);
const mockedListAWSConnections = vi.mocked(listAWSConnections);
const mockedCreateAWSConnection = vi.mocked(createAWSConnection);
const mockedUpdateAWSConnection = vi.mocked(updateAWSConnection);
const mockedValidateAWSConnection = vi.mocked(validateAWSConnection);

function buildConnection(overrides: Partial<AWSConnectionSummary> = {}): AWSConnectionSummary {
  return {
    id: "awsconn_123",
    label: "Platform Prod",
    expectedAccountId: "123456789012",
    resolvedAccountId: "",
    primaryRegion: "us-east-1",
    authMode: "access_keys",
    connectionStatus: "unknown",
    callerArn: "",
    userId: "",
    lastValidatedAt: "",
    lastValidationError: "",
    accessKeyIdLast4: "7890",
    createdAt: "2026-03-12T00:00:00Z",
    updatedAt: "2026-03-12T00:00:00Z",
    ...overrides,
  };
}

describe("AWS connections surface", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    mockedHashAccountId.mockResolvedValue("scoped-account");
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [],
        count: 0,
      },
    });
  });

  it("renders the empty state after loading the core-backed connection list", async () => {
    render(<AWSConnectionsSurface title="Connections" summary="AWS connection registry" />);

    expect(await screen.findByText("No AWS connections yet")).toBeInTheDocument();
    expect(mockedListAWSConnections).toHaveBeenCalledWith({ accountId: "scoped-account" });
  });

  it("renders a surface error when the core is unreachable", async () => {
    mockedListAWSConnections.mockResolvedValueOnce({
      ok: false,
      error: "core-unreachable",
    });

    render(<AWSConnectionsSurface title="Connections" summary="AWS connection registry" />);

    expect(await screen.findByText("AWS connection error")).toBeInTheDocument();
    expect(screen.getByText("Core is offline or unreachable from this client.")).toBeInTheDocument();
  });

  it("preserves blank credentials during edit updates", async () => {
    mockedListAWSConnections.mockResolvedValueOnce({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });
    mockedUpdateAWSConnection.mockResolvedValue({
      ok: true,
      data: {
        connection: buildConnection({
          label: "Platform Production",
          primaryRegion: "us-west-2",
        }),
      },
    });

    render(<AWSConnectionsSurface title="Connections" summary="AWS connection registry" />);

    expect(await screen.findByText("Platform Prod")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(await screen.findByText("Leave credential fields blank to keep the current encrypted credentials unchanged.")).toBeInTheDocument();
    expect(screen.getByText("Stored access key ends with 7890. Leave credentials blank to keep them.")).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue("Platform Prod"), {
      target: { value: "Platform Production" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Primary region" }));
    fireEvent.click(await screen.findByText(/us-west-2/i));
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() => {
      expect(mockedUpdateAWSConnection).toHaveBeenCalledWith({
        accountId: "scoped-account",
        connectionId: "awsconn_123",
        label: "Platform Production",
        expectedAccountId: "123456789012",
        primaryRegion: "us-west-2",
        accessKeyId: "",
        secretAccessKey: "",
      });
    });
  });

  it("validates a connection and reflects the updated summary", async () => {
    mockedListAWSConnections.mockResolvedValueOnce({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });
    mockedValidateAWSConnection.mockResolvedValue({
      ok: true,
      data: {
        connection: buildConnection({
          expectedAccountId: "",
          connectionStatus: "valid",
          resolvedAccountId: "123456789012",
          callerArn: "arn:aws:iam::123456789012:user/platform-admin",
          userId: "AIDAEXAMPLEVALID",
          lastValidatedAt: "2026-03-12T12:00:00Z",
        }),
      },
    });

    render(<AWSConnectionsSurface title="Connections" summary="AWS connection registry" />);

    expect(await screen.findByText("Platform Prod")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));

    await waitFor(() => {
      expect(mockedValidateAWSConnection).toHaveBeenCalledWith({
        accountId: "scoped-account",
        connectionId: "awsconn_123",
      });
    });

    expect(await screen.findByText("Resolved 1234 5678 9012")).toBeInTheDocument();
  });

  it("keeps the validation error visible during the background refresh", async () => {
    mockedListAWSConnections
      .mockResolvedValueOnce({
        ok: true,
        data: {
          connections: [buildConnection()],
          count: 1,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          connections: [
            buildConnection({
              connectionStatus: "invalid",
              lastValidationError: "aws-core-upgrade-required",
            }),
          ],
          count: 1,
        },
      });
    mockedValidateAWSConnection.mockResolvedValue({
      ok: false,
      error: "aws-core-upgrade-required",
    });

    render(<AWSConnectionsSurface title="Connections" summary="AWS connection registry" />);

    expect(await screen.findByText("Platform Prod")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));

    expect(await screen.findByText("AWS validation requires a newer local core build.")).toBeInTheDocument();
    expect(screen.queryByText("Loading AWS connections...")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(mockedListAWSConnections).toHaveBeenCalledTimes(2);
    });
  });

  it("creates a new connection from the modal form", async () => {
    mockedCreateAWSConnection.mockResolvedValue({
      ok: true,
      data: {
        connection: buildConnection(),
      },
    });

    render(<AWSConnectionsSurface title="Connections" summary="AWS connection registry" />);

    expect(await screen.findByText("No AWS connections yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add connection" }));

    fireEvent.change(screen.getByPlaceholderText("Production platform"), {
      target: { value: "Platform Prod" },
    });
    fireEvent.change(screen.getByPlaceholderText("123456789012"), {
      target: { value: "123456789012" },
    });
    fireEvent.change(screen.getByPlaceholderText("AKIA..."), {
      target: { value: "AKIAEXAMPLE7890" },
    });
    fireEvent.change(screen.getByPlaceholderText("Required"), {
      target: { value: "super-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create connection" }));

    await waitFor(() => {
      expect(mockedCreateAWSConnection).toHaveBeenCalledWith({
        accountId: "scoped-account",
        label: "Platform Prod",
        expectedAccountId: "123456789012",
        primaryRegion: "us-east-1",
        accessKeyId: "AKIAEXAMPLE7890",
        secretAccessKey: "super-secret",
      });
    });
  });
});
