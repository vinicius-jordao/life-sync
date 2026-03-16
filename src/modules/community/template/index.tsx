import { ModulePlaceholder } from "@/modules/shared/ModulePlaceholder";
import { communityTemplateManifest } from "@/modules/community/template/manifest";

export default function CommunityTemplateModule() {
  return <ModulePlaceholder manifest={communityTemplateManifest} />;
}
