import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

describe("aws connections core client compatibility", () => {
  const accountId = "acctawscompat";
  const stateKind = `aws.connections.v1:${accountId}`;
  const legacyKind = `aws.accounts.v1:${accountId}`;

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn());
    delete (window as Window & typeof globalThis & { lifehubCore?: unknown }).lifehubCore;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("falls back to the generic records store when the dedicated list route is missing", async () => {
    const { listAWSConnections } = await import("@/lib/core-client");
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === `http://127.0.0.1:43123/aws/connections?accountId=${accountId}`) {
        return jsonResponse({ error: "route-not-found" }, 404);
      }
      if (url === `http://127.0.0.1:43123/records/latest?kind=${encodeURIComponent(stateKind)}`) {
        return jsonResponse({ error: "record-not-found" }, 404);
      }
      if (url === `http://127.0.0.1:43123/records/latest?kind=${encodeURIComponent(legacyKind)}`) {
        return jsonResponse({
          record: {
            id: "legacy-record",
            kind: legacyKind,
            payload: {
              schemaVersion: 1,
              accountId,
              accounts: [
                {
                  id: "legacy-1",
                  name: "Sandbox",
                  accountNumber: "1234 5678 9012",
                  primaryRegion: "Us-East-1",
                },
              ],
              updatedAt: "2026-03-12T00:00:00Z",
            },
            createdAt: "2026-03-12T00:00:00Z",
            updatedAt: "2026-03-12T00:00:00Z",
          },
        });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });

    const result = await listAWSConnections({ accountId });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.data.count).toBe(1);
    expect(result.data.connections[0]).toMatchObject({
      label: "Sandbox",
      expectedAccountId: "123456789012",
      primaryRegion: "us-east-1",
      connectionStatus: "unknown",
    });
  });

  it("creates connections through the generic records store when the dedicated route is missing", async () => {
    const { createAWSConnection } = await import("@/lib/core-client");
    const fetchMock = vi.mocked(fetch);
    let createdBody: { kind: string; payload: { connections: Array<{ credentials: { secretAccessKey: string } }> } } | null = null;

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "http://127.0.0.1:43123/aws/connections" && init?.method === "POST") {
        return jsonResponse({ error: "route-not-found" }, 404);
      }
      if (url === `http://127.0.0.1:43123/records/latest?kind=${encodeURIComponent(stateKind)}`) {
        return jsonResponse({ error: "record-not-found" }, 404);
      }
      if (url === `http://127.0.0.1:43123/records/latest?kind=${encodeURIComponent(legacyKind)}`) {
        return jsonResponse({ error: "record-not-found" }, 404);
      }
      if (url === "http://127.0.0.1:43123/records" && init?.method === "POST") {
        createdBody = JSON.parse(String(init.body));
        return jsonResponse({
          record: {
            id: "aws-state-record",
            kind: createdBody?.kind,
            payload: createdBody?.payload,
            createdAt: "2026-03-12T00:00:00Z",
            updatedAt: "2026-03-12T00:00:00Z",
          },
        });
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });

    const result = await createAWSConnection({
      accountId,
      label: "Platform Prod",
      expectedAccountId: "123456789012",
      primaryRegion: "us-east-1",
      accessKeyId: "AKIAEXAMPLE7890",
      secretAccessKey: "super-secret",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(createdBody?.kind).toBe(stateKind);
    expect(createdBody?.payload.connections[0].credentials.secretAccessKey).toBe("super-secret");
    expect(result.data.connection).toMatchObject({
      label: "Platform Prod",
      expectedAccountId: "123456789012",
      accessKeyIdLast4: "7890",
      connectionStatus: "unknown",
    });
  });

  it("stops calling the dedicated validate route after a missing-route fallback is detected", async () => {
    const { listAWSConnections, validateAWSConnection } = await import("@/lib/core-client");
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === `http://127.0.0.1:43123/aws/connections?accountId=${accountId}`) {
        return jsonResponse({ error: "route-not-found" }, 404);
      }
      if (url === `http://127.0.0.1:43123/records/latest?kind=${encodeURIComponent(stateKind)}`) {
        return jsonResponse({ error: "record-not-found" }, 404);
      }
      if (url === `http://127.0.0.1:43123/records/latest?kind=${encodeURIComponent(legacyKind)}`) {
        return jsonResponse({ error: "record-not-found" }, 404);
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });

    const listResult = await listAWSConnections({ accountId });
    expect(listResult.ok).toBe(true);

    const result = await validateAWSConnection({
      accountId,
      connectionId: "awsconn_123",
    });

    expect(result).toEqual({
      ok: false,
      error: "aws-core-upgrade-required",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("stops calling EC2 launch routes after the first missing-route response", async () => {
    const {
      listAWSEC2LaunchOptions,
      validateAWSEC2Launch,
      launchAWSEC2Instance,
    } = await import("@/lib/core-client");
    const fetchMock = vi.mocked(fetch);

    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === `http://127.0.0.1:43123/aws/ec2/launch/options?accountId=${accountId}&connectionId=awsconn_123`) {
        return jsonResponse({ error: "route-not-found" }, 404);
      }
      throw new Error(`Unexpected fetch call: ${url}`);
    });

    const optionsResult = await listAWSEC2LaunchOptions({
      accountId,
      connectionId: "awsconn_123",
    });

    expect(optionsResult).toEqual({
      ok: false,
      error: "aws-ec2-launch-core-upgrade-required",
    });

    const draft = {
      accountId,
      connectionId: "awsconn_123",
      name: "workle-launch",
      imagePresetId: "amazon-linux-2023",
      instanceType: "t3.micro",
      keyName: "platform-main",
      vpcId: "vpc-12345678",
      subnetId: "subnet-12345678",
      securityGroupIds: ["sg-12345678"],
    };

    const validateResult = await validateAWSEC2Launch(draft);
    const launchResult = await launchAWSEC2Instance(draft);

    expect(validateResult).toEqual({
      ok: false,
      error: "aws-ec2-launch-core-upgrade-required",
    });
    expect(launchResult).toEqual({
      ok: false,
      error: "aws-ec2-launch-core-upgrade-required",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
