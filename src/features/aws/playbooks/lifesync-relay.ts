import {
  IconArrowsExchange,
  IconCloud,
  IconServer2,
  IconShieldCheck,
} from "@tabler/icons-react";
import type { AWSPlaybookDefinition } from "./types";

function normalizeHostname(value: string, defaultValue: string) {
  const trimmed = value.trim().toLowerCase();
  return trimmed || defaultValue;
}

function normalizeToken(value: string, defaultValue: string) {
  const trimmed = value.trim();
  return trimmed || defaultValue;
}

function buildRelayBuildCommand() {
  return [
    "mkdir -p dist-core",
    "cd core",
    "GOOS=linux GOARCH=arm64 go build -o ../dist-core/lifesync-core-linux-arm64 .",
  ].join("\n");
}

function buildBootstrapCommandBlock() {
  return [
    "sudo useradd --system --home /var/lib/lifehub-relay --shell /usr/sbin/nologin lifehub || true",
    "sudo mkdir -p /opt/lifehub /var/lib/lifehub-relay /var/log/lifehub",
    "sudo chown -R lifehub:lifehub /var/lib/lifehub-relay /var/log/lifehub",
    "sudo apt-get update",
    "sudo apt-get install -y nginx certbot python3-certbot-nginx",
    "# then upload dist-core/lifesync-core-linux-arm64 to /opt/lifehub/lifesync-core",
    "sudo chmod 755 /opt/lifehub/lifesync-core",
  ].join("\n");
}

function buildSystemdUnit() {
  return [
    "[Unit]",
    "Description=LifeSync Relay Core",
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    "User=lifehub",
    "Group=lifehub",
    "WorkingDirectory=/var/lib/lifehub-relay",
    "ExecStart=/opt/lifehub/lifesync-core",
    "Environment=LIFEHUB_CORE_HOST=127.0.0.1",
    "Environment=LIFEHUB_CORE_PORT=43123",
    "Environment=LIFEHUB_CORE_DATA_DIR=/var/lib/lifehub-relay",
    "Environment=LIFEHUB_RELAY_REQUIRE_TOKEN=true",
    "Restart=always",
    "RestartSec=3",
    "NoNewPrivileges=true",
    "PrivateTmp=true",
    "ProtectSystem=strict",
    "ProtectHome=true",
    "ReadWritePaths=/var/lib/lifehub-relay /var/log/lifehub",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
  ].join("\n");
}

function buildNginxConfig(hostname: string) {
  return [
    "server {",
    "    listen 80;",
    `    server_name ${hostname};`,
    "",
    "    location / {",
    "        proxy_pass http://127.0.0.1:43123;",
    "        proxy_set_header Host $host;",
    "        proxy_set_header X-Real-IP $remote_addr;",
    "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
    "        proxy_set_header X-Forwarded-Proto $scheme;",
    "    }",
    "}",
  ].join("\n");
}

function buildSmokeTest(hostname: string, token: string) {
  return [
    `curl -s https://${hostname}/health`,
    `curl -s -H "X-LifeSync-Token: ${token}" "https://${hostname}/relay/sync/pull?deviceId=device-teste&limit=10"`,
  ].join("\n");
}

function buildClientSettings(hostname: string, token: string) {
  return [
    "Sync mode: relay",
    `Relay URL: https://${hostname}`,
    "Device ID: one unique id per device",
    `Token: ${token}`,
  ].join("\n");
}

export const AWS_LIFESYNC_RELAY_PLAYBOOK: AWSPlaybookDefinition = {
  id: "lifesync-relay",
  name: "LifeSync relay on EC2",
  category: "Sync relay",
  icon: IconArrowsExchange,
  summary: "Provision a low-cost public relay with Nginx in front and the Go core kept private on loopback.",
  badges: ["Relay on EC2", "ARM-first", "TLS-ready"],
  introTitle: "LifeSync relay blueprint",
  buildIntroText: ({ hostname, relayToken }) =>
    `This playbook assumes a low-cost public relay at https://${hostname}, TLS at Nginx, the Go core kept private on loopback, and token-required relay mode turned on with the shared token "${relayToken}".`,
  inputs: [
    {
      id: "hostname",
      label: "Public hostname",
      kind: "text",
      defaultValue: "relay.example.com",
      placeholder: "relay.example.com",
      helperText: "This value is injected into the Nginx and smoke-test snippets below.",
      normalize: normalizeHostname,
    },
    {
      id: "relayToken",
      label: "Shared relay token",
      kind: "text",
      defaultValue: "shared-relay-token",
      placeholder: "shared-relay-token",
      helperText: "Every client that should sync together must use this same token in relay mode.",
      normalize: normalizeToken,
    },
  ],
  buildProfile: () => [
    { label: "AMI", value: "Ubuntu 24.04 LTS (ARM64)" },
    { label: "Instance type", value: "t4g.nano" },
    { label: "Storage", value: "8 GiB gp3 root volume" },
    { label: "Ingress", value: "22, 80 and 443 over TCP" },
    { label: "Core binding", value: "127.0.0.1:43123 behind Nginx" },
    { label: "Relay backend", value: "local first, SQS later when needed" },
  ],
  checklist: [
    {
      title: "Launch the instance with the cheap ARM path",
      text: "Use Ubuntu 24.04 ARM64 on t4g.nano, attach an elastic IP if this will be your stable public relay, and keep the root disk small unless you expect heavy attachment traffic.",
    },
    {
      title: "Upload the Linux arm64 core binary",
      text: "Build `lifesync-core` for linux/arm64 from this repo, copy it to `/opt/lifehub/lifesync-core`, and keep the service data directory on `/var/lib/lifehub-relay`.",
    },
    {
      title: "Terminate TLS at Nginx",
      text: "Keep the Go core private on loopback and expose only 80/443 publicly. Certbot handles the first certificate issue and later renewals.",
    },
    {
      title: "Use relay mode in the app",
      text: "Each device keeps its own `deviceId`, but every participant must share the same `relayUrl` and sync token to land in the same relay channel.",
    },
  ],
  snippets: [
    {
      id: "build",
      title: "Build linux/arm64 core",
      summary: "Run this on your workstation before uploading the relay binary.",
      buildCode: () => buildRelayBuildCommand(),
    },
    {
      id: "bootstrap",
      title: "Bootstrap host",
      summary: "Create the runtime user, data dirs, install Nginx and place the binary.",
      buildCode: () => buildBootstrapCommandBlock(),
    },
    {
      id: "systemd",
      title: "systemd unit",
      summary: "Keep the relay core bound to 127.0.0.1 and require sync tokens.",
      buildCode: () => buildSystemdUnit(),
    },
    {
      id: "nginx",
      title: "Nginx site",
      summary: "Front the core with TLS and a public hostname.",
      buildCode: ({ hostname }) => buildNginxConfig(hostname),
    },
    {
      id: "smoke",
      title: "Smoke tests",
      summary: "Run after TLS is active to confirm the relay answers and the tokened pull route is reachable.",
      buildCode: ({ hostname, relayToken }) => buildSmokeTest(hostname, relayToken),
    },
    {
      id: "client",
      title: "Client settings",
      summary: "Use these values inside Settings > Device Sync > Relay on every participating device.",
      buildCode: ({ hostname, relayToken }) => buildClientSettings(hostname, relayToken),
    },
  ],
  notes: [
    {
      title: "Public edge, private core",
      text: "Keep only Nginx public. The Go relay should stay on loopback with port `43123` and never be internet-facing directly.",
      icon: IconCloud,
    },
    {
      title: "Token required",
      text: "`LIFEHUB_RELAY_REQUIRE_TOKEN=true` forces clients to send `X-LifeSync-Token`, preventing accidental use of the default relay channel.",
      icon: IconShieldCheck,
    },
    {
      title: "Binary naming",
      text: "The current repo builds the managed core as `lifesync-core`, so the EC2 host should use that binary name instead of the older `lifehub-core` label from legacy docs.",
      icon: IconServer2,
    },
    {
      title: "SQS upgrade path",
      text: "When you outgrow local relay state, `infra/terraform/relay` already emits the env vars needed for `LIFEHUB_RELAY_BACKEND=sqs-primary`.",
      icon: IconArrowsExchange,
    },
  ],
};
