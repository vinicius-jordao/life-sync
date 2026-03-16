import {
  IconCode,
  IconCloud,
  IconServer2,
  IconShieldCheck,
} from "@tabler/icons-react";
import type { AWSPlaybookDefinition } from "./types";

function normalizeHostname(value: string, defaultValue: string) {
  const trimmed = value.trim().toLowerCase();
  return trimmed || defaultValue;
}

function normalizeTrimmed(value: string, defaultValue: string) {
  const trimmed = value.trim();
  return trimmed || defaultValue;
}

function normalizePath(value: string, defaultValue: string) {
  const trimmed = value.trim();
  if (!trimmed) return defaultValue;
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function buildPhpBootstrap(version: string) {
  return [
    "sudo apt-get update",
    `sudo apt-get install -y nginx certbot python3-certbot-nginx php${version}-fpm php${version}-cli php${version}-common php${version}-curl php${version}-mbstring php${version}-xml php${version}-zip unzip git`,
  ].join("\n");
}

function buildPhpDirectories(appRoot: string, deployUser: string) {
  return [
    `sudo useradd --create-home --shell /bin/bash ${deployUser} || true`,
    `sudo mkdir -p ${appRoot}/releases/initial/public ${appRoot}/shared/storage ${appRoot}/shared/logs`,
    `echo '<?php echo "php server ready";' | sudo tee ${appRoot}/releases/initial/public/index.php >/dev/null`,
    `sudo ln -sfn ${appRoot}/releases/initial ${appRoot}/current`,
    `sudo chown -R ${deployUser}:www-data ${appRoot}`,
    `sudo find ${appRoot} -type d -exec chmod 775 {} \\;`,
  ].join("\n");
}

function buildPhpFpmPool(appName: string, deployUser: string) {
  return [
    `[${appName}]`,
    `user = ${deployUser}`,
    "group = www-data",
    `listen = /run/php/${appName}.sock`,
    "listen.owner = www-data",
    "listen.group = www-data",
    "pm = dynamic",
    "pm.max_children = 8",
    "pm.start_servers = 2",
    "pm.min_spare_servers = 1",
    "pm.max_spare_servers = 3",
    "catch_workers_output = yes",
    "php_admin_value[error_log] = /var/log/php-fpm-$pool.log",
    "php_admin_flag[log_errors] = on",
  ].join("\n");
}

function buildPhpNginxSite(hostname: string, appRoot: string, appName: string) {
  return [
    "server {",
    "    listen 80;",
    `    server_name ${hostname};`,
    `    root ${appRoot}/current/public;`,
    "    index index.php index.html;",
    "    client_max_body_size 20m;",
    "",
    "    location / {",
    "        try_files $uri $uri/ /index.php?$query_string;",
    "    }",
    "",
    "    location ~ \\.php$ {",
    "        include snippets/fastcgi-php.conf;",
    `        fastcgi_pass unix:/run/php/${appName}.sock;`,
    "        fastcgi_param SCRIPT_FILENAME $realpath_root$fastcgi_script_name;",
    "        include fastcgi_params;",
    "    }",
    "",
    "    location ~ /\\. {",
    "        deny all;",
    "    }",
    "}",
  ].join("\n");
}

function buildPhpTlsAndSmoke(hostname: string, appName: string, version: string) {
  return [
    `sudo systemctl restart php${version}-fpm`,
    "sudo nginx -t && sudo systemctl reload nginx",
    `sudo certbot --nginx -d ${hostname}`,
    `curl -I https://${hostname}`,
    `curl -s https://${hostname} | head -n 5`,
    `sudo systemctl status php${version}-fpm --no-pager`,
    `sudo systemctl status nginx --no-pager`,
    `# pool socket should exist at /run/php/${appName}.sock`,
  ].join("\n");
}

export const AWS_PHP_SERVER_PLAYBOOK: AWSPlaybookDefinition = {
  id: "php-server",
  name: "PHP server on EC2",
  category: "App runtime",
  icon: IconCode,
  summary: "Bootstrap a small Nginx + PHP-FPM box for a classic PHP app, landing page, admin panel or monolith.",
  badges: ["Nginx + PHP-FPM", "ARM-first", "TLS-ready"],
  introTitle: "PHP server blueprint",
  buildIntroText: ({ hostname, phpVersion, appRoot, deployUser }) =>
    `This playbook assumes a public Nginx edge at https://${hostname}, PHP-FPM ${phpVersion}, app releases rooted at ${appRoot}, and deployments executed by the ${deployUser} user.`,
  inputs: [
    {
      id: "hostname",
      label: "Public hostname",
      kind: "text",
      defaultValue: "app.example.com",
      placeholder: "app.example.com",
      helperText: "Used in the Nginx vhost and TLS commands.",
      normalize: normalizeHostname,
    },
    {
      id: "phpVersion",
      label: "PHP version",
      kind: "select",
      defaultValue: "8.3",
      helperText: "Keep this aligned with the package source available on your AMI.",
      options: [
        { value: "8.2", label: "8.2" },
        { value: "8.3", label: "8.3" },
      ],
    },
    {
      id: "appName",
      label: "App slug",
      kind: "text",
      defaultValue: "php-app",
      placeholder: "php-app",
      helperText: "Used for the PHP-FPM pool and site naming.",
      normalize: normalizeTrimmed,
    },
    {
      id: "deployUser",
      label: "Deploy user",
      kind: "text",
      defaultValue: "deploy",
      placeholder: "deploy",
      helperText: "This user owns the app directory and runs deploy steps.",
      normalize: normalizeTrimmed,
    },
    {
      id: "appRoot",
      label: "App root",
      kind: "text",
      defaultValue: "/srv/php-app",
      placeholder: "/srv/php-app",
      helperText: "Release directories, the current symlink and shared files live under this root.",
      normalize: normalizePath,
    },
  ],
  buildProfile: ({ phpVersion }) => [
    { label: "AMI", value: "Ubuntu 24.04 LTS (ARM64)" },
    { label: "Instance type", value: "t4g.small" },
    { label: "Storage", value: "20 GiB gp3 root volume" },
    { label: "Ingress", value: "22, 80 and 443 over TCP" },
    { label: "Web stack", value: `Nginx + PHP-FPM ${phpVersion}` },
    { label: "Release model", value: "current symlink + shared directory" },
  ],
  checklist: [
    {
      title: "Launch a small ARM instance with a stable public entrypoint",
      text: "Use Ubuntu 24.04 ARM64 on t4g.small, attach an elastic IP if the hostname must remain stable, and keep the box focused on one PHP workload first.",
    },
    {
      title: "Install Nginx and the chosen PHP-FPM runtime",
      text: "Package the web stack from a source you trust on the AMI and keep the runtime version aligned with the application constraints.",
    },
    {
      title: "Adopt a release directory layout from day one",
      text: "Keep immutable releases under `releases/`, a `current` symlink for serving traffic, and a `shared/` directory for storage, logs and environment files.",
    },
    {
      title: "Terminate TLS at Nginx and keep PHP behind the socket",
      text: "Only Nginx should be public. PHP-FPM stays private over a unix socket, with the pool bound to the app name for clean separation.",
    },
  ],
  snippets: [
    {
      id: "bootstrap",
      title: "Bootstrap host",
      summary: "Install Nginx, Certbot and the PHP runtime packages for the selected version.",
      buildCode: ({ phpVersion }) => buildPhpBootstrap(phpVersion),
    },
    {
      id: "directories",
      title: "Directory layout",
      summary: "Create a release-style app root and a first placeholder landing page.",
      buildCode: ({ appRoot, deployUser }) => buildPhpDirectories(appRoot, deployUser),
    },
    {
      id: "pool",
      title: "PHP-FPM pool",
      summary: "Use a dedicated pool per app instead of piling everything onto www-data.",
      buildCode: ({ appName, deployUser }) => buildPhpFpmPool(appName, deployUser),
    },
    {
      id: "nginx",
      title: "Nginx site",
      summary: "Serve the current release, route PHP requests to the private pool socket and deny dotfiles.",
      buildCode: ({ hostname, appRoot, appName }) => buildPhpNginxSite(hostname, appRoot, appName),
    },
    {
      id: "tls",
      title: "TLS and smoke tests",
      summary: "Reload the stack, issue the first certificate and check both HTTPS and the runtime services.",
      buildCode: ({ hostname, appName, phpVersion }) => buildPhpTlsAndSmoke(hostname, appName, phpVersion),
    },
  ],
  notes: [
    {
      title: "Keep the app public, not PHP-FPM",
      text: "Expose only Nginx on 80/443. PHP-FPM should listen on a unix socket or loopback, never on a public interface.",
      icon: IconCloud,
    },
    {
      title: "Release directories buy you safer deploys",
      text: "Even for a small PHP app, `releases/` plus a `current` symlink makes rollbacks and atomic deploys much easier later.",
      icon: IconServer2,
    },
    {
      title: "Shared secrets stay outside the web root",
      text: "Put `.env`, storage and generated files in `shared/` and bind or symlink what the app needs into each release.",
      icon: IconShieldCheck,
    },
    {
      title: "Opcode cache is the first easy win",
      text: "As traffic grows, turn on OPcache deliberately and tune the PHP-FPM pool before scaling the instance size.",
      icon: IconCode,
    },
  ],
};
