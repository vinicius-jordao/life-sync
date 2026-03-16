import {
  IconApple,
  IconDeviceDesktop,
  IconNetwork,
  IconPuzzle,
  IconShieldX,
  type TablerIcon,
} from "@tabler/icons-react";

export type MacOSModuleId =
  | "system-usage"
  | "network-ports"
  | "content-control"
  | "automation"
  | "app-bridges";

export type MacOSModuleDomain = "observability" | "network" | "control" | "automation" | "integration";
export type MacOSModulePriority = "now" | "next" | "later";
export type MacOSModuleReadiness = "live" | "mapped";
export type MacOSModuleCatalogStatus = "stable" | "beta" | "planned";

export interface MacOSModuleDefinition {
  id: MacOSModuleId;
  name: string;
  domain: MacOSModuleDomain;
  priority: MacOSModulePriority;
  readiness: MacOSModuleReadiness;
  icon: TablerIcon;
  summary: string;
  catalogDescription: string;
  catalogStatus: MacOSModuleCatalogStatus;
  enabledByDefault: boolean;
  owns: string[];
  workflows: string[];
  nextSlice: string;
}

export const MACOS_DEFAULT_MODULE_ID: MacOSModuleId = "system-usage";

export const MACOS_MODULES: MacOSModuleDefinition[] = [
  {
    id: "system-usage",
    name: "System Usage",
    domain: "observability",
    priority: "now",
    readiness: "live",
    icon: IconDeviceDesktop,
    summary: "Real-time CPU, GPU, memory, network, and storage visibility for this device.",
    catalogDescription: "Real-time CPU, GPU, memory, network, and storage metrics for this Mac.",
    catalogStatus: "stable",
    enabledByDefault: true,
    owns: [
      "Current device usage snapshots",
      "CPU, GPU, memory, and storage health signals",
      "Network throughput derived from local usage samples",
      "Operational warnings coming from the local Core bridge",
    ],
    workflows: [
      "Open live diagnostics for this Mac",
      "Refresh and compare device pressure over time",
      "Watch current network throughput without leaving the module",
      "Provide a base workspace for deeper performance tooling later",
    ],
    nextSlice: "Add process-level and thermal drilldowns without changing the shell contract.",
  },
  {
    id: "network-ports",
    name: "Network Ports",
    domain: "network",
    priority: "now",
    readiness: "live",
    icon: IconNetwork,
    summary: "Inspect listening ports, protocols, and process ownership from one operational surface.",
    catalogDescription: "Inspect listening ports and the process currently bound to each port.",
    catalogStatus: "stable",
    enabledByDefault: true,
    owns: [
      "Listening TCP and UDP endpoints",
      "Process, PID, user, and host ownership",
      "Visibility into local exposure and debugging paths",
      "A future base for firewall and networking automation",
    ],
    workflows: [
      "Review active listening ports",
      "Identify which process owns a local endpoint",
      "Toggle between TCP and UDP inspection",
      "Prepare a base for richer local network tooling later",
    ],
    nextSlice: "Add filters, process grouping, and suspicious-port heuristics on top of the existing listing.",
  },
  {
    id: "content-control",
    name: "Content Control",
    domain: "control",
    priority: "now",
    readiness: "live",
    icon: IconShieldX,
    summary: "Organize blocklists by category and prepare a macOS-safe path for host-level content restrictions.",
    catalogDescription: "Manage blocked hosts by category and prepare local content-control rules for this Mac.",
    catalogStatus: "stable",
    enabledByDefault: true,
    owns: [
      "Blocked-host categories such as videos, games, adult content, and social feeds",
      "The selected host rules that belong to each category",
      "A future bridge to apply those rules to macOS safely",
      "One clean boundary for deeper local focus and content policies later",
    ],
    workflows: [
      "Create and organize host blocklists by category",
      "Enable or disable individual host rules",
      "Review the generated hosts preview before applying it to the system",
      "Prepare a bigger submodule for policies, schedules, and focus modes later",
    ],
    nextSlice: "Wire the saved host rules into a system bridge that can safely update the local blocking layer.",
  },
  {
    id: "automation",
    name: "Automation",
    domain: "automation",
    priority: "next",
    readiness: "mapped",
    icon: IconPuzzle,
    summary: "Create room for Shortcuts, launch agents, background routines, and local automation health.",
    catalogDescription: "Track shortcuts, launch agents, and local automation routines for this Mac.",
    catalogStatus: "planned",
    enabledByDefault: false,
    owns: [
      "Shortcuts and automation references",
      "Background routines and launch agents",
      "Local automation health and ownership",
      "Future automation logs and controls",
    ],
    workflows: [
      "Catalog important local automations",
      "Group routines by purpose and owner",
      "Flag automations that matter for sync or backup",
      "Prepare a dedicated implementation without bloating the diagnostics views",
    ],
    nextSlice: "Start with a registry of local automations, launch agents, and ownership metadata.",
  },
  {
    id: "app-bridges",
    name: "App Bridges",
    domain: "integration",
    priority: "later",
    readiness: "mapped",
    icon: IconApple,
    summary: "Reserve a surface for deeper macOS app integrations such as Mail, Calendar, Finder, and system bridges.",
    catalogDescription: "Track macOS app bridges and integrations that can later become full workspaces.",
    catalogStatus: "planned",
    enabledByDefault: false,
    owns: [
      "Apple app integration references",
      "Bridge ownership and status metadata",
      "Future permissions and sync touchpoints",
      "A clean boundary for app-specific tooling",
    ],
    workflows: [
      "Map which app bridges exist on the device",
      "Track readiness and security boundaries",
      "Separate app integrations from diagnostics and automation",
      "Keep growth isolated when these integrations become large",
    ],
    nextSlice: "Define the bridge registry first, then promote high-value integrations into dedicated surfaces.",
  },
];

export const MACOS_MODULE_MAP = new Map(MACOS_MODULES.map((module) => [module.id, module] as const));

export function macOSPriorityLabel(priority: MacOSModulePriority) {
  if (priority === "now") return "Build now";
  if (priority === "next") return "Build next";
  return "Build later";
}

export function macOSPriorityAccent(priority: MacOSModulePriority) {
  if (priority === "now") return "var(--primary-100)";
  if (priority === "next") return "var(--orange-100)";
  return "var(--dark-60)";
}

export function macOSReadinessLabel(readiness: MacOSModuleReadiness) {
  if (readiness === "live") return "Live";
  return "Mapped";
}

export function macOSDomainLabel(domain: MacOSModuleDomain) {
  if (domain === "observability") return "Observability";
  if (domain === "network") return "Network";
  if (domain === "control") return "Control";
  if (domain === "automation") return "Automation";
  return "Integration";
}
