import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AWSEC2Surface } from "@/components/addons/AWS/AWSEC2Surface";
import type {
  AWSEC2InstanceSummary,
  AWSEC2LaunchOptions,
  AWSEC2LaunchResult,
  AWSEC2LaunchValidationResult,
  AWSConnectionSummary,
} from "@/features/aws/types";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import {
  launchAWSEC2Instance,
  listAWSEC2Instances,
  listAWSEC2LaunchOptions,
  listAWSConnections,
  validateAWSEC2Launch,
} from "@/lib/core-client";

vi.mock("@/hooks/use-auth", () => ({
  useAuth: vi.fn(),
}));

vi.mock("@/features/finances/utils", () => ({
  hashAccountId: vi.fn(),
}));

vi.mock("@/lib/core-client", () => ({
  listAWSConnections: vi.fn(),
  listAWSEC2Instances: vi.fn(),
  listAWSEC2LaunchOptions: vi.fn(),
  validateAWSEC2Launch: vi.fn(),
  launchAWSEC2Instance: vi.fn(),
}));

const mockedUseAuth = vi.mocked(useAuth);
const mockedHashAccountId = vi.mocked(hashAccountId);
const mockedListAWSConnections = vi.mocked(listAWSConnections);
const mockedListAWSEC2Instances = vi.mocked(listAWSEC2Instances);
const mockedListAWSEC2LaunchOptions = vi.mocked(listAWSEC2LaunchOptions);
const mockedValidateAWSEC2Launch = vi.mocked(validateAWSEC2Launch);
const mockedLaunchAWSEC2Instance = vi.mocked(launchAWSEC2Instance);

function buildConnection(overrides: Partial<AWSConnectionSummary> = {}): AWSConnectionSummary {
  return {
    id: "awsconn_123",
    label: "Platform Prod",
    expectedAccountId: "123456789012",
    resolvedAccountId: "123456789012",
    primaryRegion: "us-east-1",
    authMode: "access_keys",
    connectionStatus: "valid",
    callerArn: "arn:aws:iam::123456789012:user/platform-admin",
    userId: "AIDAEXAMPLEVALID",
    lastValidatedAt: "2026-03-12T12:00:00Z",
    lastValidationError: "",
    accessKeyIdLast4: "7890",
    createdAt: "2026-03-12T00:00:00Z",
    updatedAt: "2026-03-12T00:00:00Z",
    ...overrides,
  };
}

function buildInstance(overrides: Partial<AWSEC2InstanceSummary> = {}): AWSEC2InstanceSummary {
  return {
    connectionId: "awsconn_123",
    connectionLabel: "Platform Prod",
    instanceId: "i-0123456789abcdef0",
    name: "workle-web",
    state: "running",
    instanceType: "t3.micro",
    availabilityZone: "us-east-1a",
    privateIpAddress: "10.0.1.12",
    publicIpAddress: "54.10.10.10",
    vpcId: "vpc-12345678",
    subnetId: "subnet-12345678",
    architecture: "x86_64",
    platform: "Linux/UNIX",
    launchTime: "2026-03-12T12:00:00Z",
    ...overrides,
  };
}

function buildLaunchOptions(overrides: Partial<AWSEC2LaunchOptions> = {}): AWSEC2LaunchOptions {
  return {
    connection: buildConnection(),
    region: "us-east-1",
    imagePresets: [
      {
        id: "amazon-linux-2023",
        label: "Amazon Linux 2023 (x86_64)",
        description: "Amazon Linux 2023 general purpose image.",
        amiId: "ami-0abc123def4567890",
        architecture: "x86_64",
        platform: "Linux/UNIX",
        rootDeviceName: "/dev/xvda",
        rootVolumeSizeGiB: 8,
        rootVolumeType: "gp3",
      },
      {
        id: "ubuntu-24-04",
        label: "Ubuntu 24.04 LTS (x86_64)",
        description: "Ubuntu server image for EC2.",
        amiId: "ami-0fedcba9876543210",
        architecture: "x86_64",
        platform: "Linux/UNIX",
        rootDeviceName: "/dev/sda1",
        rootVolumeSizeGiB: 10,
        rootVolumeType: "gp3",
      },
    ],
    instanceTypes: [
      { value: "t4g.nano", label: "t4g.nano", summary: "ARM / Graviton2, 2 vCPU, 0.5 GiB RAM", architecture: "arm64" },
      { value: "t3.micro", label: "t3.micro", summary: "x86_64, 2 vCPU, 1 GiB RAM", architecture: "x86_64", hourlyPriceUSD: 0.0104 },
      { value: "t3.small", label: "t3.small", summary: "x86_64, 2 vCPU, 2 GiB RAM", architecture: "x86_64", hourlyPriceUSD: 0.0208 },
    ],
    keyPairs: [
      { keyName: "platform-main", keyType: "rsa", fingerprint: "ab:cd" },
    ],
    vpcs: [
      { vpcId: "vpc-12345678", name: "Default VPC", cidrBlock: "10.0.0.0/16", isDefault: true },
    ],
    subnets: [
      {
        subnetId: "subnet-12345678",
        vpcId: "vpc-12345678",
        name: "Public subnet A",
        availabilityZone: "us-east-1a",
        cidrBlock: "10.0.1.0/24",
        mapPublicIpOnLaunch: false,
      },
    ],
    securityGroups: [
      {
        groupId: "sg-12345678",
        vpcId: "vpc-12345678",
        groupName: "default",
        description: "Default security group",
      },
    ],
    missingRequirements: [],
    warnings: [],
    ...overrides,
  };
}

function buildValidationResult(overrides: Partial<AWSEC2LaunchValidationResult> = {}): AWSEC2LaunchValidationResult {
  return {
    connection: buildConnection(),
    region: "us-east-1",
    warnings: [],
    summary: {
      name: "workle-launch",
      region: "us-east-1",
      imageLabel: "Amazon Linux 2023 (x86_64)",
      resolvedAmiId: "ami-0abc123def4567890",
      instanceType: "t3.micro",
      keyName: "platform-main",
      vpcId: "vpc-12345678",
      subnetId: "subnet-12345678",
      securityGroupIds: ["sg-12345678"],
      assignPublicIp: false,
      rootVolumeSizeGiB: 8,
      rootVolumeType: "gp3",
      deleteOnTermination: true,
      tags: [{ key: "Name", value: "workle-launch" }],
    },
    ...overrides,
  };
}

function buildLaunchResult(overrides: Partial<AWSEC2LaunchResult> = {}): AWSEC2LaunchResult {
  return {
    reservationId: "r-0123456789abcdef0",
    instanceId: "i-0fedcba9876543210",
    instance: buildInstance({
      instanceId: "i-0fedcba9876543210",
      name: "workle-launch",
      privateIpAddress: "10.0.1.24",
      publicIpAddress: "",
    }),
    ...overrides,
  };
}

async function openLaunchWizard() {
  fireEvent.click(screen.getByRole("button", { name: "Launch instance" }));
  expect(await screen.findByText("Launch EC2 instance")).toBeInTheDocument();
}

describe("AWS EC2 surface", () => {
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
    mockedListAWSEC2Instances.mockResolvedValue({
      ok: true,
      data: {
        connection: buildConnection(),
        instances: [],
        count: 0,
      },
    });
    mockedListAWSEC2LaunchOptions.mockResolvedValue({
      ok: true,
      data: buildLaunchOptions(),
    });
    mockedValidateAWSEC2Launch.mockResolvedValue({
      ok: true,
      data: buildValidationResult(),
    });
    mockedLaunchAWSEC2Instance.mockResolvedValue({
      ok: true,
      data: buildLaunchResult(),
    });
  });

  it("shows an empty state when no AWS connections exist", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [],
        count: 0,
      },
    });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("No AWS connections available")).toBeInTheDocument();
  });

  it("disables instance launch for connections that are not validated", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [buildConnection({ connectionStatus: "unknown", resolvedAccountId: "", lastValidatedAt: "" })],
        count: 1,
      },
    });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("Connection not validated yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Launch instance" })).toBeDisabled();
  });

  it("lists EC2 instances for the selected connection", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });
    mockedListAWSEC2Instances.mockResolvedValue({
      ok: true,
      data: {
        connection: buildConnection(),
        instances: [buildInstance()],
        count: 1,
      },
    });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("workle-web")).toBeInTheDocument();
    expect(screen.getByText("i-0123456789abcdef0")).toBeInTheDocument();

    await waitFor(() => {
      expect(mockedListAWSEC2Instances).toHaveBeenCalledWith({
        accountId: "scoped-account",
        connectionId: "awsconn_123",
      });
    });
  });

  it("surfaces a readable error when the EC2 route is unavailable", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });
    mockedListAWSEC2Instances.mockResolvedValue({
      ok: false,
      error: "aws-ec2-core-upgrade-required",
    });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("The running local core does not have EC2 inventory yet. Restart the dev core, or rebuild and relaunch the desktop app.")).toBeInTheDocument();
    expect(screen.queryByText("No EC2 instances found")).not.toBeInTheDocument();
  });

  it("refreshes EC2 instances on demand", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });
    mockedListAWSEC2Instances
      .mockResolvedValueOnce({
        ok: true,
        data: {
          connection: buildConnection(),
          instances: [buildInstance()],
          count: 1,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          connection: buildConnection(),
          instances: [buildInstance({ instanceId: "i-0fedcba9876543210", name: "workle-worker" })],
          count: 1,
        },
      });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("workle-web")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await screen.findByText("workle-worker")).toBeInTheDocument();
    expect(mockedListAWSEC2Instances).toHaveBeenCalledTimes(2);
  });

  it("completes the simple launch wizard flow and refreshes inventory", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });
    mockedListAWSEC2Instances
      .mockResolvedValueOnce({
        ok: true,
        data: {
          connection: buildConnection(),
          instances: [],
          count: 0,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          connection: buildConnection(),
          instances: [buildLaunchResult().instance],
          count: 1,
        },
      });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("No EC2 instances found")).toBeInTheDocument();
    await openLaunchWizard();
    expect(screen.getByText("x86_64, 2 vCPU, 1 GiB RAM · $0.0104/hour")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("workle-web"), {
      target: { value: "workle-launch" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Validate configuration" }));

    expect(await screen.findByText("Validation passed")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Launch instance" }).at(-1)!);

    await waitFor(() => {
      expect(mockedValidateAWSEC2Launch).toHaveBeenCalledWith(expect.objectContaining({
        accountId: "scoped-account",
        connectionId: "awsconn_123",
        name: "workle-launch",
        imagePresetId: "amazon-linux-2023",
        instanceType: "t3.micro",
        keyName: "platform-main",
        vpcId: "vpc-12345678",
        subnetId: "subnet-12345678",
        securityGroupIds: ["sg-12345678"],
      }));
    });

    await waitFor(() => {
      expect(mockedLaunchAWSEC2Instance).toHaveBeenCalledWith(expect.objectContaining({
        accountId: "scoped-account",
        connectionId: "awsconn_123",
        name: "workle-launch",
      }));
    });

    expect(await screen.findByText("workle-launch")).toBeInTheDocument();
    await waitFor(() => {
      expect(mockedListAWSEC2Instances).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.queryByText("Launch EC2 instance")).not.toBeInTheDocument();
    });
  });

  it("reveals advanced launch fields across the wizard steps", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("No EC2 instances found")).toBeInTheDocument();
    await openLaunchWizard();

    fireEvent.click(screen.getByRole("switch"));
    expect(screen.getByPlaceholderText("ami-0123456789abcdef0")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("workle-web"), {
      target: { value: "workle-advanced" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Assign public IPv4")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Root volume size (GiB)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Additional tags")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add tag" })).toBeInTheDocument();
  });

  it("blocks the wizard when reusable AWS resources are missing", async () => {
    mockedListAWSConnections.mockResolvedValue({
      ok: true,
      data: {
        connections: [buildConnection()],
        count: 1,
      },
    });
    mockedListAWSEC2LaunchOptions.mockResolvedValue({
      ok: true,
      data: buildLaunchOptions({
        keyPairs: [],
        missingRequirements: ["Create at least one EC2 key pair in us-east-1 before launching an instance."],
      }),
    });

    render(<AWSEC2Surface title="EC2" summary="List EC2 instances" />);

    expect(await screen.findByText("No EC2 instances found")).toBeInTheDocument();
    await openLaunchWizard();

    expect(await screen.findByText("Launch prerequisites missing")).toBeInTheDocument();
    expect(screen.getByText("Create at least one EC2 key pair in us-east-1 before launching an instance.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });
});
