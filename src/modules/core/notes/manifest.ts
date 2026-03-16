import { IconNotes } from "@tabler/icons-react";
import { defineModuleManifest } from "@/module-sdk/manifest";

export const notesManifest = defineModuleManifest({
  id: "notes",
  version: "1.0.0",
  displayName: "Notes",
  description: "Rich notes with tags and links to other modules",
  owner: "core",
  status: "beta",
  route: "/notes",
  icon: IconNotes,
  accentColor: "var(--orange-100)",
  capabilities: ["core.records.read", "core.records.write", "offline.local"],
  dataKinds: ["notes.state.v1"],
  defaultEnabled: false,
  minAppVersion: "0.1.0",
  dependsOn: [],
  availability: "available",
});
