import { useMemo, useState } from "react";
import { IconBrandAws } from "@tabler/icons-react";
import { AWSConnectionsSurface } from "@/components/addons/AWS/AWSAccountsSurface";
import { AWSEC2Surface } from "@/components/addons/AWS/AWSEC2Surface";
import { AWSPlaybooksSurface } from "@/components/addons/AWS/AWSPlaybooksSurface";
import { Badge } from "@/components/ui/Badge";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import {
  AWS_CONNECTIONS_MODULE,
  AWS_EC2_MODULE,
  AWS_MODULES,
  AWS_PLAYBOOKS_MODULE,
  type AWSModuleId,
} from "@/features/aws/modules";
import styles from "./index.module.css";

export function AWSAddon() {
  const [activeModuleId, setActiveModuleId] = useState<AWSModuleId>("connections");

  const activeModule = useMemo(
    () => AWS_MODULES.find((module) => module.id === activeModuleId) ?? AWS_CONNECTIONS_MODULE,
    [activeModuleId],
  );

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerMeta}>
          <div className={styles.titleRow}>
            <IconBrandAws className={styles.titleIcon} />
            <h1 className={styles.title}>AWS</h1>
          </div>
          <p className={styles.subtitle}>
            Build the AWS addon in layers: connections first, then infrastructure surfaces and operator playbooks that can grow safely.
          </p>
        </div>
        <div className={styles.headerBadges}>
          <Badge variant="secondary">{AWS_MODULES.length} submodules</Badge>
          <Badge variant="secondary">Core-backed</Badge>
          <Badge variant="secondary">Relay blueprint ready</Badge>
        </div>
      </header>

      <section className={`${styles.panel} ${styles.moduleTabsPanel}`}>
        <SegmentedTabs
          ariaLabel="AWS submodules"
          value={activeModuleId}
          onChange={setActiveModuleId}
          options={AWS_MODULES.map((module) => ({
            value: module.id,
            label: module.name,
          }))}
          size="md"
          className={styles.moduleTabs}
        />
      </section>

      {activeModule.id === "connections" ? (
        <AWSConnectionsSurface
          title={AWS_CONNECTIONS_MODULE.name}
          summary={AWS_CONNECTIONS_MODULE.summary}
        />
      ) : activeModule.id === "ec2" ? (
        <AWSEC2Surface
          title={AWS_EC2_MODULE.name}
          summary={activeModule.summary}
        />
      ) : (
        <AWSPlaybooksSurface
          title={AWS_PLAYBOOKS_MODULE.name}
          summary={activeModule.summary}
        />
      )}
    </div>
  );
}
