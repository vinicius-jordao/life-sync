import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AWSPlaybooksSurface } from "@/components/addons/AWS/AWSPlaybooksSurface";

function getCardText(title: string) {
  const card = screen.getByText(title).closest("article");
  expect(card).not.toBeNull();
  return card?.textContent ?? "";
}

describe("AWS playbooks surface", () => {
  it("renders the relay playbook with generated snippets", async () => {
    render(<AWSPlaybooksSurface title="Playbooks" summary="Relay rollout blueprints" />);

    expect(screen.getByText("LifeSync relay blueprint")).toBeInTheDocument();
    expect(screen.getByText("Ubuntu 24.04 LTS (ARM64)")).toBeInTheDocument();
    expect(screen.getByText("t4g.nano")).toBeInTheDocument();
    expect(getCardText("Build linux/arm64 core")).toContain("lifesync-core-linux-arm64");
    expect(getCardText("Client settings")).toContain("Relay URL: https://relay.example.com");
  });

  it("updates hostname and token across the generated relay snippets", async () => {
    render(<AWSPlaybooksSurface title="Playbooks" summary="Relay rollout blueprints" />);

    fireEvent.change(screen.getByDisplayValue("relay.example.com"), {
      target: { value: "relay.workle.dev" },
    });
    fireEvent.change(screen.getByDisplayValue("shared-relay-token"), {
      target: { value: "workle-secret" },
    });

    expect(screen.getByText("LifeSync relay blueprint")).toBeInTheDocument();
    expect(getCardText("Nginx site")).toContain("server_name relay.workle.dev;");
    expect(getCardText("Smoke tests")).toContain(
      'curl -s -H "X-LifeSync-Token: workle-secret" "https://relay.workle.dev/relay/sync/pull?deviceId=device-teste&limit=10"',
    );
    expect(getCardText("Client settings")).toContain("Token: workle-secret");
  });

  it("switches to the PHP server playbook and updates the generated snippets", async () => {
    render(<AWSPlaybooksSurface title="Playbooks" summary="Relay rollout blueprints" />);

    fireEvent.click(screen.getByRole("button", { name: /PHP server on EC2/i }));

    expect(screen.getByText("PHP server blueprint")).toBeInTheDocument();
    expect(screen.getByText("t4g.small")).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue("app.example.com"), {
      target: { value: "php.workle.dev" },
    });
    fireEvent.change(screen.getByDisplayValue("php-app"), {
      target: { value: "workle-app" },
    });
    fireEvent.change(screen.getByDisplayValue("/srv/php-app"), {
      target: { value: "/srv/workle-app" },
    });

    expect(getCardText("Nginx site")).toContain("server_name php.workle.dev;");
    expect(getCardText("Nginx site")).toContain("root /srv/workle-app/current/public;");
    expect(getCardText("Nginx site")).toContain("fastcgi_pass unix:/run/php/workle-app.sock;");
    expect(getCardText("TLS and smoke tests")).toContain("curl -I https://php.workle.dev");
  });
});
