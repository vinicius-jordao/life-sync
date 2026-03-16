import { ModulePlaceholder } from "@/modules/shared/ModulePlaceholder";
import { emailsManifest } from "@/modules/core/emails/manifest";

export default function EmailsModule() {
  return <ModulePlaceholder manifest={emailsManifest} />;
}
