import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IconApple,
  IconArrowLeft,
  IconEye,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
} from "@tabler/icons-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { Switch } from "@/components/ui/Switch";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import {
  createDefaultContentControlState,
  normalizeBlockedHost,
  normalizeContentControlState,
  uniqueContentControlSlug,
  type MacOSContentControlCategory,
  type MacOSContentControlRule,
  type MacOSContentControlState,
} from "@/features/macos/content-control";
import {
  MACOS_DEFAULT_MODULE_ID,
  MACOS_MODULES,
  MACOS_MODULE_MAP,
  macOSDomainLabel,
  macOSPriorityAccent,
  macOSPriorityLabel,
  macOSReadinessLabel,
  type MacOSModuleDefinition,
  type MacOSModuleId,
} from "@/features/macos/modules";
import {
  createCoreRecord,
  getMacOSUsage,
  getLatestCoreRecord,
  listMacOSPorts,
  updateCoreRecord,
  type MacOSUsageSnapshot,
  type MacOSPortEntry,
} from "@/lib/core-client";
import { cn } from "@/lib/utils";
import styles from "./index.module.css";

type MacOSItemType = "module" | "addon" | "integration";
type MacOSItemStatus = "stable" | "beta" | "planned";
type StorageMode = "core" | "local";
type FilterTab = "all" | MacOSItemType;
type ActiveView = "overview" | MacOSModuleId | "custom-item";

type MacOSHubItem = {
  id: string;
  technicalKey: string;
  name: string;
  type: MacOSItemType;
  status: MacOSItemStatus;
  description: string;
  enabled: boolean;
  builtIn: boolean;
  createdAt: string;
  updatedAt: string;
};

type MacOSHubState = {
  schemaVersion: 1;
  accountId: string;
  items: MacOSHubItem[];
  updatedAt: string;
};

type NormalizedStateResult = {
  state: MacOSHubState;
  migrated: boolean;
};

type ItemFormState = {
  name: string;
  type: MacOSItemType;
  status: MacOSItemStatus;
  description: string;
  enabled: boolean;
};

type ContentCategoryFormState = {
  name: string;
  description: string;
};

type ContentRuleFormState = {
  host: string;
  categoryId: string;
  notes: string;
  enabled: boolean;
};

type ContentRuleRow = {
  rule: MacOSContentControlRule;
  category: MacOSContentControlCategory | null;
};

type MetricCardProps = {
  label: string;
  value: string;
  accent?: boolean;
};

type ItemCardProps = {
  item: MacOSHubItem;
  onOpen: (item: MacOSHubItem) => void;
  onEdit: (item: MacOSHubItem) => void;
  onToggle: (itemId: string, enabled: boolean) => void;
};

type OverviewSurfaceProps = {
  filteredItems: MacOSHubItem[];
  filterTab: FilterTab;
  onFilterChange: (value: FilterTab) => void;
  query: string;
  onQueryChange: (value: string) => void;
  totalItems: number;
  enabledItems: number;
  liveModules: number;
  customModules: number;
  moduleItemMap: Map<MacOSModuleId, MacOSHubItem>;
  onOpenModule: (moduleId: MacOSModuleId) => void;
  onOpenItem: (item: MacOSHubItem) => void;
  onEditItem: (item: MacOSHubItem) => void;
  onToggleItem: (itemId: string, enabled: boolean) => void;
};

type UsageSurfaceProps = {
  module: MacOSModuleDefinition;
  item: MacOSHubItem | null;
  usageSnapshot: MacOSUsageSnapshot | null;
  usageLoading: boolean;
  usageError: string;
  usageLastUpdatedAt: string;
  usageAutoRefresh: boolean;
  usageRxRate: number;
  usageTxRate: number;
  onToggleAutoRefresh: (value: boolean) => void;
  onRefresh: () => void;
  onOpenOverview: () => void;
};

type PortsSurfaceProps = {
  module: MacOSModuleDefinition;
  item: MacOSHubItem | null;
  portsRows: MacOSPortEntry[];
  portsLoading: boolean;
  portsError: string;
  portsLastUpdatedAt: string;
  includeUdp: boolean;
  onToggleIncludeUdp: (value: boolean) => void;
  onRefresh: () => void;
  onOpenOverview: () => void;
};

type ContentControlSurfaceProps = {
  module: MacOSModuleDefinition;
  item: MacOSHubItem | null;
  loading: boolean;
  error: string;
  categories: MacOSContentControlCategory[];
  filteredRules: ContentRuleRow[];
  categoryCounts: Map<string, number>;
  totalRules: number;
  enabledRules: number;
  categoryFilterOptions: Array<{ value: string; label: string }>;
  categoryFilter: string;
  query: string;
  previewLines: string[];
  onCategoryFilterChange: (value: string) => void;
  onQueryChange: (value: string) => void;
  onOpenOverview: () => void;
  onOpenCreateCategory: () => void;
  onOpenEditCategory: (category: MacOSContentControlCategory) => void;
  onOpenCreateRule: (categoryId?: string) => void;
  onOpenEditRule: (rule: MacOSContentControlRule) => void;
  onToggleRule: (ruleId: string, enabled: boolean) => void;
};

type PlannedModuleSurfaceProps = {
  module: MacOSModuleDefinition;
  item: MacOSHubItem | null;
  onOpenOverview: () => void;
  onEditItem: (item: MacOSHubItem) => void;
};

type CustomItemSurfaceProps = {
  item: MacOSHubItem | null;
  onOpenOverview: () => void;
  onEditItem: (item: MacOSHubItem) => void;
};

const CORE_KIND_PREFIX = "macos.hub.v1:";
const LOCAL_STORAGE_KEY_PREFIX = "lifehub-macos-local-v1:";
const CONTENT_CONTROL_CORE_KIND_PREFIX = "macos.content-control.v1:";
const CONTENT_CONTROL_LOCAL_STORAGE_KEY_PREFIX = "lifehub-macos-content-control-local-v1:";
const ALL_CONTENT_CATEGORIES = "__all__";

const BUILT_IN_ITEMS: Array<Omit<MacOSHubItem, "id" | "createdAt" | "updatedAt">> = MACOS_MODULES.map((module) => ({
  technicalKey: module.id,
  name: module.name,
  type: "module",
  status: module.catalogStatus,
  description: module.catalogDescription,
  enabled: module.enabledByDefault,
  builtIn: true,
}));

const REMOVED_MACOS_KEYS = new Set([
  "apple-calendar-bridge",
  "apple-reminders-sync",
  "finder-actions",
  "icloud-drive-link",
  "shortcuts-runner",
]);

const typeOptions: Array<{ value: MacOSItemType; label: string }> = [
  { value: "module", label: "Module" },
  { value: "addon", label: "Addon" },
  { value: "integration", label: "Integration" },
];

const statusOptions: Array<{ value: MacOSItemStatus; label: string }> = [
  { value: "stable", label: "Stable" },
  { value: "beta", label: "Beta" },
  { value: "planned", label: "Planned" },
];

const filterOptions: Array<{ value: FilterTab; label: string }> = [
  { value: "all", label: "All" },
  { value: "module", label: "Modules" },
  { value: "addon", label: "Addons" },
  { value: "integration", label: "Integrations" },
];

const LIVE_MODULE_COUNT = MACOS_MODULES.filter((module) => module.readiness === "live").length;

const createEmptyForm = (): ItemFormState => ({
  name: "",
  type: "integration",
  status: "planned",
  description: "",
  enabled: false,
});

const createEmptyCategoryForm = (): ContentCategoryFormState => ({
  name: "",
  description: "",
});

const createEmptyRuleForm = (categoryId = ""): ContentRuleFormState => ({
  host: "",
  categoryId,
  notes: "",
  enabled: true,
});

function MetricCard({ label, value, accent = false }: MetricCardProps) {
  return (
    <article className={styles.metricCard}>
      <p className={styles.metricLabel}>{label}</p>
      <p className={accent ? styles.metricValueAccent : styles.metricValue}>{value}</p>
    </article>
  );
}

function ItemCard({ item, onOpen, onEdit, onToggle }: ItemCardProps) {
  return (
    <article className={styles.catalogCard}>
      <div className={styles.itemMain}>
        <div className={styles.itemTitleRow}>
          <h2 className={styles.itemTitle}>{item.name}</h2>
          <span className={styles.typePill}>{typeLabel(item.type)}</span>
          <span
            className={cn(
              styles.statusPill,
              item.status === "stable" && styles.statusStable,
              item.status === "beta" && styles.statusBeta,
              item.status === "planned" && styles.statusPlanned,
            )}
          >
            {statusLabel(item.status)}
          </span>
          {item.builtIn ? <span className={styles.builtInPill}>Built-in</span> : null}
        </div>
        <p className={styles.itemDescription}>{item.description || "No description provided."}</p>
      </div>

      <div className={styles.itemActions}>
        <Switch checked={item.enabled} onCheckedChange={(value) => onToggle(item.id, value)} />
        <div className={styles.itemActionButtons}>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpen(item)}>
            <IconEye className={styles.iconSmall} />
            Open
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => onEdit(item)}>
            <IconPencil className={styles.iconSmall} />
            Edit
          </Button>
        </div>
      </div>
    </article>
  );
}

function MacOSOverviewSurface({
  filteredItems,
  filterTab,
  onFilterChange,
  query,
  onQueryChange,
  totalItems,
  enabledItems,
  liveModules,
  customModules,
  moduleItemMap,
  onOpenModule,
  onOpenItem,
  onEditItem,
  onToggleItem,
}: OverviewSurfaceProps) {
  return (
    <div className={styles.workspaceStack}>
      <section className={styles.metricsGrid}>
        <MetricCard label="Installed items" value={String(totalItems)} />
        <MetricCard label="Enabled now" value={String(enabledItems)} accent />
        <MetricCard label="Live modules" value={String(liveModules)} />
        <MetricCard label="Custom modules" value={String(customModules)} />
      </section>

      <section className={styles.workspaceGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h2 className={styles.panelTitle}>Scalable macOS shell</h2>
            <p className={styles.panelSubtitle}>The workspace now has one shell, a registry of first-class modules, and room for custom surfaces to grow without collapsing into one giant screen.</p>
          </div>
          <div className={styles.structureGrid}>
            <article className={styles.structureCard}>
              <div className={styles.structureIconWrap}>
                <IconApple className={styles.structureIcon} />
              </div>
              <div className={styles.structureBody}>
                <h3 className={styles.structureTitle}>Registry-driven core modules</h3>
                <p className={styles.structureText}>Live surfaces such as diagnostics and ports are mapped once and stay discoverable in the shell.</p>
              </div>
            </article>
            <article className={styles.structureCard}>
              <div className={styles.structureIconWrap}>
                <IconPlus className={styles.structureIcon} />
              </div>
              <div className={styles.structureBody}>
                <h3 className={styles.structureTitle}>Custom module runway</h3>
                <p className={styles.structureText}>New modules can start as catalog items today and be promoted into dedicated surfaces later.</p>
              </div>
            </article>
            <article className={styles.structureCard}>
              <div className={styles.structureIconWrap}>
                <IconRefresh className={styles.structureIcon} />
              </div>
              <div className={styles.structureBody}>
                <h3 className={styles.structureTitle}>Independent growth paths</h3>
                <p className={styles.structureText}>Each module can eventually own its own state, sync, automations, and workflows without rewriting the shell.</p>
              </div>
            </article>
          </div>
        </section>

        <aside className={styles.panel}>
          <div className={styles.panelHead}>
            <h2 className={styles.panelTitle}>Suggested build order</h2>
            <p className={styles.panelSubtitle}>Start with the modules that define device visibility and local control surfaces.</p>
          </div>
          <div className={styles.sequenceList}>
            {MACOS_MODULES.map((module, index) => (
              <button
                key={module.id}
                type="button"
                className={styles.sequenceRowButton}
                onClick={() => onOpenModule(module.id)}
              >
                <div className={styles.sequenceRow}>
                  <div className={styles.sequenceIndex}>{index + 1}</div>
                  <div className={styles.sequenceBody}>
                    <p className={styles.sequenceTitle}>{module.name}</p>
                    <p className={styles.sequenceText}>{module.nextSlice}</p>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </aside>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>Module map</h2>
          <p className={styles.panelSubtitle}>These are the first-class macOS workspaces already mapped inside the addon shell.</p>
        </div>
        <div className={styles.modulesGrid}>
          {MACOS_MODULES.map((module) => {
            const item = moduleItemMap.get(module.id) ?? null;
            return (
              <button
                key={module.id}
                type="button"
                className={styles.moduleCard}
                onClick={() => onOpenModule(module.id)}
              >
                <div className={styles.moduleCardHead}>
                  <div className={styles.moduleIconWrap}>
                    <module.icon className={styles.moduleIcon} />
                  </div>
                  <div className={styles.moduleBadges}>
                    <Badge variant="secondary">{macOSDomainLabel(module.domain)}</Badge>
                    <Badge variant="secondary">{macOSReadinessLabel(module.readiness)}</Badge>
                    <Badge variant="secondary">{item?.enabled ? "Enabled" : "Disabled"}</Badge>
                  </div>
                </div>
                <div className={styles.moduleCardBody}>
                  <div className={styles.moduleTitleRow}>
                    <h3 className={styles.moduleTitle}>{module.name}</h3>
                    <span className={styles.modulePriority} style={{ color: macOSPriorityAccent(module.priority) }}>
                      {macOSPriorityLabel(module.priority)}
                    </span>
                  </div>
                  <p className={styles.moduleSummary}>{module.summary}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h2 className={styles.panelTitle}>Installed items</h2>
          <p className={styles.panelSubtitle}>Modules, addons, and integrations still live in one catalog, but now they can graduate into dedicated workspaces without breaking the architecture.</p>
        </div>

        <div className={styles.panelControls}>
          <SegmentedTabs
            ariaLabel="Filter macOS items"
            value={filterTab}
            options={filterOptions}
            onChange={(value) => onFilterChange(value)}
            size="sm"
          />
          <div className={styles.searchWrap}>
            <Input
              value={query}
              placeholder="Search by name, type, or status"
              onChange={(event) => onQueryChange(event.target.value)}
            />
          </div>
        </div>

        <div className={styles.catalogGrid}>
          {filteredItems.length === 0 ? (
            <article className={styles.catalogEmptyCard}>
              <p className={styles.emptyText}>No items found for the current filters.</p>
            </article>
          ) : (
            filteredItems.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                onOpen={onOpenItem}
                onEdit={onEditItem}
                onToggle={onToggleItem}
              />
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function MacOSUsageSurface({
  module,
  item,
  usageSnapshot,
  usageLoading,
  usageError,
  usageLastUpdatedAt,
  usageAutoRefresh,
  usageRxRate,
  usageTxRate,
  onToggleAutoRefresh,
  onRefresh,
  onOpenOverview,
}: UsageSurfaceProps) {
  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroIconWrap}>
              <module.icon className={styles.moduleHeroIcon} />
            </div>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h2 className={styles.moduleHeroTitle}>{module.name}</h2>
                <span className={styles.modulePriority} style={{ color: macOSPriorityAccent(module.priority) }}>
                  {macOSPriorityLabel(module.priority)}
                </span>
              </div>
              <p className={styles.moduleHeroSummary}>{module.summary}</p>
            </div>
          </div>
          <div className={styles.moduleHeroAside}>
            <div className={styles.moduleHeroBadges}>
              <Badge variant="secondary">{macOSDomainLabel(module.domain)}</Badge>
              <Badge variant="secondary">{macOSReadinessLabel(module.readiness)}</Badge>
              {item ? <Badge variant="secondary">{item.enabled ? "Enabled" : "Disabled"}</Badge> : null}
            </div>
            <div className={styles.surfaceActions}>
              <Button type="button" variant="outline" onClick={onOpenOverview}>
                <IconArrowLeft className={styles.iconSmall} />
                Overview
              </Button>
              <Button type="button" variant="outline" onClick={onRefresh} disabled={usageLoading}>
                <IconRefresh className={cn(styles.iconSmall, usageLoading && styles.spin)} />
                Refresh
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.toggleRow}>
          <div className={styles.switchText}>
            <p className={styles.switchLabel}>Auto refresh</p>
            <p className={styles.switchHint}>Updates every 3 seconds while this module is open.</p>
          </div>
          <Switch checked={usageAutoRefresh} onCheckedChange={onToggleAutoRefresh} />
        </div>
        <p className={styles.metaText}>Last updated: {formatDateTime(usageLastUpdatedAt)}</p>
      </section>

      {usageError ? (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>{usageError}</p>
        </section>
      ) : null}

      {usageSnapshot ? (
        <>
          {usageSnapshot.warnings.length > 0 ? (
            <section className={styles.panel}>
              <p className={styles.metaText}>Partial data warnings: {usageSnapshot.warnings.join(", ")}</p>
            </section>
          ) : null}

          <section className={styles.usageGrid}>
            <article className={styles.usageCard}>
              <h2 className={styles.usageCardTitle}>CPU</h2>
              <p className={styles.usageValue}>{formatPercent(usageSnapshot.cpu.usedPct)}</p>
              <p className={styles.usageMeta}>
                User {formatPercent(usageSnapshot.cpu.userPct)} · Sys {formatPercent(usageSnapshot.cpu.sysPct)} · Idle {formatPercent(usageSnapshot.cpu.idlePct)}
              </p>
              <p className={styles.usageMeta}>
                Load avg: {usageSnapshot.cpu.loadAverage1.toFixed(2)} / {usageSnapshot.cpu.loadAverage5.toFixed(2)} / {usageSnapshot.cpu.loadAverage15.toFixed(2)}
              </p>
            </article>

            <article className={styles.usageCard}>
              <h2 className={styles.usageCardTitle}>GPU</h2>
              <p className={styles.usageValue}>{usageSnapshot.gpu.available ? formatPercent(usageSnapshot.gpu.utilizationPct) : "Unavailable"}</p>
              <p className={styles.usageMeta}>
                {usageSnapshot.gpu.model || "Unknown GPU"}
                {usageSnapshot.gpu.cores > 0 ? ` · ${usageSnapshot.gpu.cores} cores` : ""}
              </p>
              <p className={styles.usageMeta}>
                Renderer {formatPercent(usageSnapshot.gpu.rendererUtilizationPct)} · Tiler {formatPercent(usageSnapshot.gpu.tilerUtilizationPct)}
              </p>
              <p className={styles.usageMeta}>Memory in use: {formatBytes(usageSnapshot.gpu.memoryInUseBytes)}</p>
            </article>

            <article className={styles.usageCard}>
              <h2 className={styles.usageCardTitle}>Memory</h2>
              <p className={styles.usageValue}>{formatPercent(usageSnapshot.memory.usedPct)}</p>
              <p className={styles.usageMeta}>
                Used {formatBytes(usageSnapshot.memory.usedBytes)} / Total {formatBytes(usageSnapshot.memory.totalBytes)}
              </p>
              <p className={styles.usageMeta}>Free: {formatBytes(usageSnapshot.memory.freeBytes)}</p>
            </article>

            <article className={styles.usageCard}>
              <h2 className={styles.usageCardTitle}>Network</h2>
              <p className={styles.usageValue}>{usageSnapshot.network.primaryInterface || "-"}</p>
              <p className={styles.usageMeta}>
                Down {formatRate(usageRxRate)} · Up {formatRate(usageTxRate)}
              </p>
              <p className={styles.usageMeta}>
                RX {formatBytes(usageSnapshot.network.rxBytes)} · TX {formatBytes(usageSnapshot.network.txBytes)}
              </p>
            </article>

            <article className={styles.usageCard}>
              <h2 className={styles.usageCardTitle}>Storage</h2>
              <p className={styles.usageValue}>{formatPercent(usageSnapshot.storage.usedPct)}</p>
              <p className={styles.usageMeta}>
                Used {formatBytes(usageSnapshot.storage.usedBytes)} / Total {formatBytes(usageSnapshot.storage.totalBytes)}
              </p>
              <p className={styles.usageMeta}>Available: {formatBytes(usageSnapshot.storage.availableBytes)}</p>
            </article>
          </section>
        </>
      ) : (
        <section className={styles.listCard}>
          <p className={styles.emptyText}>{usageLoading ? "Loading system usage..." : "No usage snapshot available."}</p>
        </section>
      )}
    </div>
  );
}

function MacOSPortsSurface({
  module,
  item,
  portsRows,
  portsLoading,
  portsError,
  portsLastUpdatedAt,
  includeUdp,
  onToggleIncludeUdp,
  onRefresh,
  onOpenOverview,
}: PortsSurfaceProps) {
  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroIconWrap}>
              <module.icon className={styles.moduleHeroIcon} />
            </div>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h2 className={styles.moduleHeroTitle}>{module.name}</h2>
                <span className={styles.modulePriority} style={{ color: macOSPriorityAccent(module.priority) }}>
                  {macOSPriorityLabel(module.priority)}
                </span>
              </div>
              <p className={styles.moduleHeroSummary}>{module.summary}</p>
            </div>
          </div>
          <div className={styles.moduleHeroAside}>
            <div className={styles.moduleHeroBadges}>
              <Badge variant="secondary">{macOSDomainLabel(module.domain)}</Badge>
              <Badge variant="secondary">{macOSReadinessLabel(module.readiness)}</Badge>
              {item ? <Badge variant="secondary">{item.enabled ? "Enabled" : "Disabled"}</Badge> : null}
            </div>
            <div className={styles.surfaceActions}>
              <Button type="button" variant="outline" onClick={onOpenOverview}>
                <IconArrowLeft className={styles.iconSmall} />
                Overview
              </Button>
              <Button type="button" variant="outline" onClick={onRefresh} disabled={portsLoading}>
                <IconRefresh className={cn(styles.iconSmall, portsLoading && styles.spin)} />
                Refresh
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.toggleRow}>
          <div className={styles.switchText}>
            <p className={styles.switchLabel}>Include UDP</p>
            <p className={styles.switchHint}>Default mode shows TCP listening ports only.</p>
          </div>
          <Switch checked={includeUdp} onCheckedChange={onToggleIncludeUdp} />
        </div>
        <p className={styles.metaText}>Last updated: {formatDateTime(portsLastUpdatedAt)}</p>
      </section>

      {portsError ? (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>{portsError}</p>
        </section>
      ) : null}

      <section className={styles.listCard}>
        {portsLoading ? (
          <p className={styles.emptyText}>Loading listening ports...</p>
        ) : portsRows.length === 0 ? (
          <p className={styles.emptyText}>No listening ports found.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr className={styles.tableHeadRow}>
                  <th className={styles.cell}>Port</th>
                  <th className={styles.cell}>Protocol</th>
                  <th className={styles.cell}>Process</th>
                  <th className={styles.cell}>PID</th>
                  <th className={styles.cell}>User</th>
                  <th className={styles.cell}>Host</th>
                  <th className={styles.cell}>State</th>
                  <th className={styles.cell}>Endpoint</th>
                </tr>
              </thead>
              <tbody>
                {portsRows.map((row) => (
                  <tr key={`${row.protocol}:${row.port}:${row.pid}:${row.host}:${row.state}`} className={styles.tableRow}>
                    <td className={styles.cellStrong}>{row.port}</td>
                    <td className={styles.cell}>{row.protocol.toUpperCase()}</td>
                    <td className={styles.cell}>{row.processName}</td>
                    <td className={styles.cell}>{row.pid}</td>
                    <td className={styles.cell}>{row.user}</td>
                    <td className={styles.cell}>{row.host}</td>
                    <td className={styles.cell}>{row.state}</td>
                    <td className={styles.cellMono}>{row.endpoint}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function MacOSContentControlSurface({
  module,
  item,
  loading,
  error,
  categories,
  filteredRules,
  categoryCounts,
  totalRules,
  enabledRules,
  categoryFilterOptions,
  categoryFilter,
  query,
  previewLines,
  onCategoryFilterChange,
  onQueryChange,
  onOpenOverview,
  onOpenCreateCategory,
  onOpenEditCategory,
  onOpenCreateRule,
  onOpenEditRule,
  onToggleRule,
}: ContentControlSurfaceProps) {
  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroIconWrap}>
              <module.icon className={styles.moduleHeroIcon} />
            </div>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h2 className={styles.moduleHeroTitle}>{module.name}</h2>
                <span className={styles.modulePriority} style={{ color: macOSPriorityAccent(module.priority) }}>
                  {macOSPriorityLabel(module.priority)}
                </span>
              </div>
              <p className={styles.moduleHeroSummary}>{module.summary}</p>
            </div>
          </div>
          <div className={styles.moduleHeroAside}>
            <div className={styles.moduleHeroBadges}>
              <Badge variant="secondary">{macOSDomainLabel(module.domain)}</Badge>
              <Badge variant="secondary">{macOSReadinessLabel(module.readiness)}</Badge>
              {item ? <Badge variant="secondary">{item.enabled ? "Enabled" : "Disabled"}</Badge> : null}
            </div>
            <div className={styles.surfaceActions}>
              <Button type="button" variant="outline" onClick={onOpenOverview}>
                <IconArrowLeft className={styles.iconSmall} />
                Overview
              </Button>
              <Button type="button" variant="outline" onClick={() => onOpenCreateCategory()}>
                <IconPlus className={styles.iconSmall} />
                Add category
              </Button>
              <Button type="button" onClick={() => onOpenCreateRule()}>
                <IconPlus className={styles.iconSmall} />
                Add host
              </Button>
            </div>
          </div>
        </div>
      </section>

      {error ? (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>{error}</p>
        </section>
      ) : null}

      <section className={styles.metricsGrid}>
        <MetricCard label="Categories" value={String(categories.length)} />
        <MetricCard label="Blocked hosts" value={String(totalRules)} accent />
        <MetricCard label="Enabled rules" value={String(enabledRules)} />
        <MetricCard label="Hosts preview" value={String(previewLines.length)} />
      </section>

      <section className={styles.workspaceGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Categories</h3>
            <p className={styles.panelSubtitle}>Group blocked hosts into buckets such as videos, games, adult content, or any other focus boundary you want.</p>
          </div>
          <div className={styles.categoryGrid}>
            {categories.map((category) => (
              <article key={category.id} className={styles.categoryCard}>
                <div className={styles.categoryHead}>
                  <div className={styles.categoryBody}>
                    <h4 className={styles.categoryTitle}>{category.name}</h4>
                    <p className={styles.categoryDescription}>{category.description || "No description provided."}</p>
                  </div>
                  <Badge variant="secondary">{categoryCounts.get(category.id) ?? 0} hosts</Badge>
                </div>
                <div className={styles.categoryActions}>
                  <Button type="button" variant="outline" size="sm" onClick={() => onOpenCreateRule(category.id)}>
                    <IconPlus className={styles.iconSmall} />
                    Add host
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => onOpenEditCategory(category)}>
                    <IconPencil className={styles.iconSmall} />
                    Edit
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Blocked hosts</h3>
            <p className={styles.panelSubtitle}>Manage the host rules that belong to each category. This is the control layer that will later feed the macOS blocking bridge.</p>
          </div>
          <div className={styles.panelControls}>
            <div className={styles.contentCategoryFilter}>
              <Dropdown
                options={categoryFilterOptions}
                value={categoryFilter}
                onChange={(value) => onCategoryFilterChange(String(value))}
              />
            </div>
            <div className={styles.searchWrap}>
              <Input
                value={query}
                placeholder="Search blocked hosts"
                onChange={(event) => onQueryChange(event.target.value)}
              />
            </div>
          </div>

          {loading ? (
            <p className={styles.emptyText}>Loading content-control rules...</p>
          ) : filteredRules.length === 0 ? (
            <p className={styles.emptyText}>No blocked hosts found for the current filters.</p>
          ) : (
            <div className={styles.ruleList}>
              {filteredRules.map(({ rule, category }) => (
                <article key={rule.id} className={styles.ruleCard}>
                  <div className={styles.ruleMain}>
                    <div className={styles.ruleTitleRow}>
                      <p className={styles.ruleHost}>{rule.normalizedHost}</p>
                      <div className={styles.ruleBadges}>
                        {category ? <Badge variant="secondary">{category.name}</Badge> : null}
                        <Badge variant="secondary">{rule.enabled ? "Enabled" : "Disabled"}</Badge>
                      </div>
                    </div>
                    {rule.notes ? <p className={styles.ruleNotes}>{rule.notes}</p> : null}
                    <p className={styles.ruleMeta}>Added {formatDateTime(rule.createdAt)}</p>
                  </div>
                  <div className={styles.ruleActions}>
                    <Switch checked={rule.enabled} onCheckedChange={(value) => onToggleRule(rule.id, value)} />
                    <Button type="button" variant="outline" size="sm" onClick={() => onOpenEditRule(rule)}>
                      <IconPencil className={styles.iconSmall} />
                      Edit
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h3 className={styles.panelTitle}>Hosts preview</h3>
          <p className={styles.panelSubtitle}>Enabled rules already generate the blocklist preview that can later be written into the system layer.</p>
        </div>
        {previewLines.length === 0 ? (
          <p className={styles.emptyText}>No enabled hosts yet.</p>
        ) : (
          <div className={styles.previewList}>
            {previewLines.map((line) => (
              <p key={line} className={styles.previewLine}>{line}</p>
            ))}
          </div>
        )}
        <p className={styles.metaText}>This first phase manages categories and hosts only. The actual macOS apply bridge can be connected on top of this registry later.</p>
      </section>
    </div>
  );
}

function MacOSPlannedModuleSurface({ module, item, onOpenOverview, onEditItem }: PlannedModuleSurfaceProps) {
  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroIconWrap}>
              <module.icon className={styles.moduleHeroIcon} />
            </div>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h2 className={styles.moduleHeroTitle}>{module.name}</h2>
                <span className={styles.modulePriority} style={{ color: macOSPriorityAccent(module.priority) }}>
                  {macOSPriorityLabel(module.priority)}
                </span>
              </div>
              <p className={styles.moduleHeroSummary}>{module.summary}</p>
            </div>
          </div>
          <div className={styles.moduleHeroAside}>
            <div className={styles.moduleHeroBadges}>
              <Badge variant="secondary">{macOSDomainLabel(module.domain)}</Badge>
              <Badge variant="secondary">{macOSReadinessLabel(module.readiness)}</Badge>
              {item ? <Badge variant="secondary">{statusLabel(item.status)}</Badge> : null}
            </div>
            <div className={styles.surfaceActions}>
              <Button type="button" variant="outline" onClick={onOpenOverview}>
                <IconArrowLeft className={styles.iconSmall} />
                Overview
              </Button>
              {item ? (
                <Button type="button" variant="outline" onClick={() => onEditItem(item)}>
                  <IconPencil className={styles.iconSmall} />
                  Edit item
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <section className={styles.workspaceGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>What this module owns</h3>
            <p className={styles.panelSubtitle}>Scope boundaries that should remain coherent when this submodule becomes large.</p>
          </div>
          <div className={styles.listStack}>
            {module.owns.map((entry) => (
              <div key={entry} className={styles.listRow}>
                <div className={styles.listDot} />
                <p className={styles.listText}>{entry}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Planned workflows</h3>
            <p className={styles.panelSubtitle}>Operational flows this module should support once it stops being only a placeholder.</p>
          </div>
          <div className={styles.listStack}>
            {module.workflows.map((entry) => (
              <div key={entry} className={styles.listRow}>
                <div className={styles.listDot} />
                <p className={styles.listText}>{entry}</p>
              </div>
            ))}
          </div>
        </section>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h3 className={styles.panelTitle}>Next implementation slice</h3>
          <p className={styles.panelSubtitle}>The smallest useful cut to build this without turning the shell back into one monolith.</p>
        </div>
        <div className={styles.calloutCard}>
          <p className={styles.calloutText}>{module.nextSlice}</p>
        </div>
      </section>
    </div>
  );
}

function MacOSCustomItemSurface({ item, onOpenOverview, onEditItem }: CustomItemSurfaceProps) {
  if (!item) {
    return (
      <div className={styles.workspaceStack}>
        <section className={styles.panel}>
          <p className={styles.emptyText}>The selected item is no longer available.</p>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroIconWrap}>
              <IconApple className={styles.moduleHeroIcon} />
            </div>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h2 className={styles.moduleHeroTitle}>{item.name}</h2>
                <span className={styles.modulePriority} style={{ color: item.enabled ? "var(--primary-100)" : "var(--dark-60)" }}>
                  {item.enabled ? "Enabled" : "Disabled"}
                </span>
              </div>
              <p className={styles.moduleHeroSummary}>{item.description || "No description provided."}</p>
            </div>
          </div>
          <div className={styles.moduleHeroAside}>
            <div className={styles.moduleHeroBadges}>
              <Badge variant="secondary">{typeLabel(item.type)}</Badge>
              <Badge variant="secondary">{statusLabel(item.status)}</Badge>
              {item.builtIn ? <Badge variant="secondary">Built-in</Badge> : null}
            </div>
            <div className={styles.surfaceActions}>
              <Button type="button" variant="outline" onClick={onOpenOverview}>
                <IconArrowLeft className={styles.iconSmall} />
                Overview
              </Button>
              <Button type="button" variant="outline" onClick={() => onEditItem(item)}>
                <IconPencil className={styles.iconSmall} />
                Edit item
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.workspaceGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Item identity</h3>
            <p className={styles.panelSubtitle}>This item is not a first-class shell surface yet, but it already has a stable place in the architecture.</p>
          </div>
          <div className={styles.listStack}>
            <div className={styles.listRow}>
              <div className={styles.listDot} />
              <p className={styles.listText}>Technical key: {item.technicalKey}</p>
            </div>
            <div className={styles.listRow}>
              <div className={styles.listDot} />
              <p className={styles.listText}>Created: {formatDateTime(item.createdAt)}</p>
            </div>
            <div className={styles.listRow}>
              <div className={styles.listDot} />
              <p className={styles.listText}>Updated: {formatDateTime(item.updatedAt)}</p>
            </div>
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Scalability note</h3>
            <p className={styles.panelSubtitle}>If this item grows, it can later become a registered MacOS submodule without changing the catalog data contract.</p>
          </div>
          <div className={styles.noteGrid}>
            <div className={styles.noteCard}>
              <p className={styles.noteTitle}>Stable seed</p>
              <p className={styles.noteText}>The catalog entry already carries name, key, status, and enablement state.</p>
            </div>
            <div className={styles.noteCard}>
              <p className={styles.noteTitle}>Promotion path</p>
              <p className={styles.noteText}>When this becomes important enough, it can graduate into the module registry and get its own surface.</p>
            </div>
            <div className={styles.noteCard}>
              <p className={styles.noteTitle}>No shell rewrite</p>
              <p className={styles.noteText}>The navigation and overview are already prepared for large submodules instead of one flat list forever.</p>
            </div>
          </div>
        </section>
      </section>
    </div>
  );
}

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix: string) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${random}`;
}

function localStorageKey(accountId: string) {
  return `${LOCAL_STORAGE_KEY_PREFIX}${accountId}`;
}

function contentControlLocalStorageKey(accountId: string) {
  return `${CONTENT_CONTROL_LOCAL_STORAGE_KEY_PREFIX}${accountId}`;
}

function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed") || error.includes("fetch failed");
}

function normalizeTechnicalKey(raw: string) {
  const normalized = raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "item";
}

function uniqueTechnicalKey(baseName: string, items: MacOSHubItem[], currentId = "") {
  const base = normalizeTechnicalKey(baseName);
  const used = new Set(
    items
      .filter((item) => item.id !== currentId)
      .map((item) => item.technicalKey),
  );

  if (!used.has(base)) return base;

  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }

  return `${base}-${suffix}`;
}

function createBuiltInItem(template: Omit<MacOSHubItem, "id" | "createdAt" | "updatedAt">) {
  const createdAt = nowIso();
  return {
    id: uid("macos"),
    ...template,
    technicalKey: normalizeTechnicalKey(template.technicalKey),
    createdAt,
    updatedAt: createdAt,
  };
}

function createDefaultItems() {
  return BUILT_IN_ITEMS.map((template) => createBuiltInItem(template));
}

function createDefaultState(accountId: string): MacOSHubState {
  return {
    schemaVersion: 1,
    accountId,
    items: createDefaultItems(),
    updatedAt: nowIso(),
  };
}

function mergeBuiltIns(items: MacOSHubItem[]) {
  const templatesByKey = new Map(BUILT_IN_ITEMS.map((template) => [template.technicalKey, template] as const));
  const seenKeys = new Set<string>();
  let migrated = false;

  const nextItems = items.flatMap((item) => {
    const key = normalizeTechnicalKey(item.technicalKey);
    if (REMOVED_MACOS_KEYS.has(key)) {
      migrated = true;
      return [];
    }
    seenKeys.add(key);
    const template = templatesByKey.get(key);
    if (!template) return [item];

    const normalized: MacOSHubItem = {
      ...item,
      technicalKey: key,
      builtIn: true,
      type: template.type,
      status: item.status,
      name: item.name,
      description: item.description,
    };

    if (item.builtIn !== true || item.type !== template.type) {
      migrated = true;
    }

    return [normalized];
  });

  for (const template of BUILT_IN_ITEMS) {
    const key = normalizeTechnicalKey(template.technicalKey);
    if (seenKeys.has(key)) continue;
    migrated = true;
    nextItems.push(createBuiltInItem(template));
  }

  return { items: nextItems, migrated };
}

function readLocalState(accountId: string): MacOSHubState | null {
  try {
    const raw = localStorage.getItem(localStorageKey(accountId));
    if (!raw) return null;
    const normalized = normalizeState(JSON.parse(raw), accountId);
    return normalized.state;
  } catch {
    return null;
  }
}

function writeLocalState(accountId: string, state: MacOSHubState) {
  localStorage.setItem(localStorageKey(accountId), JSON.stringify(state));
}

function readLocalContentControlState(accountId: string): MacOSContentControlState | null {
  try {
    const raw = localStorage.getItem(contentControlLocalStorageKey(accountId));
    if (!raw) return null;
    const normalized = normalizeContentControlState(JSON.parse(raw), accountId);
    return normalized.state;
  } catch {
    return null;
  }
}

function writeLocalContentControlState(accountId: string, state: MacOSContentControlState) {
  localStorage.setItem(contentControlLocalStorageKey(accountId), JSON.stringify(state));
}

function normalizeItem(raw: unknown, fallbackTime: string): MacOSHubItem | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<MacOSHubItem>;

  const id = String(value.id ?? "").trim();
  const name = String(value.name ?? "").trim();
  if (!id || !name) return null;

  const parsedType = String(value.type ?? "").trim();
  const type: MacOSItemType = parsedType === "module" || parsedType === "addon" || parsedType === "integration"
    ? parsedType
    : "integration";

  const parsedStatus = String(value.status ?? "").trim();
  const status: MacOSItemStatus = parsedStatus === "stable" || parsedStatus === "beta" || parsedStatus === "planned"
    ? parsedStatus
    : "planned";

  return {
    id,
    technicalKey: normalizeTechnicalKey(String(value.technicalKey ?? name)),
    name,
    type,
    status,
    description: String(value.description ?? "").trim(),
    enabled: Boolean(value.enabled),
    builtIn: Boolean(value.builtIn),
    createdAt: String(value.createdAt ?? "").trim() || fallbackTime,
    updatedAt: String(value.updatedAt ?? "").trim() || fallbackTime,
  };
}

function normalizeState(raw: unknown, accountId: string): NormalizedStateResult {
  const fallback = createDefaultState(accountId);
  if (!raw || typeof raw !== "object") {
    return { state: fallback, migrated: true };
  }

  const value = raw as Partial<MacOSHubState>;
  const loadedItems = Array.isArray(value.items) ? value.items : [];
  const fallbackTime = nowIso();

  const parsedItems = loadedItems
    .map((item) => normalizeItem(item, fallbackTime))
    .filter((item): item is MacOSHubItem => Boolean(item));

  const merged = mergeBuiltIns(parsedItems.length > 0 ? parsedItems : fallback.items);

  return {
    state: {
      schemaVersion: 1,
      accountId,
      items: merged.items,
      updatedAt: String(value.updatedAt ?? "").trim() || fallbackTime,
    },
    migrated: merged.migrated || parsedItems.length === 0,
  };
}

function typeLabel(value: MacOSItemType) {
  if (value === "module") return "Module";
  if (value === "addon") return "Addon";
  return "Integration";
}

function statusLabel(value: MacOSItemStatus) {
  if (value === "stable") return "Stable";
  if (value === "beta") return "Beta";
  return "Planned";
}

function formatDateTime(value: string) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-US", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parsePortsError(error: string) {
  const normalized = error.toLowerCase();
  if (normalized.includes("macos-ports-unsupported-platform")) {
    return "Network Ports is available only on macOS.";
  }
  if (normalized.includes("macos-ports-command-not-found")) {
    return "Required command was not found (lsof).";
  }
  if (normalized.includes("macos-ports-parse-failed")) {
    return "Could not parse system ports output.";
  }
  if (normalized.includes("macos-ports-command-failed")) {
    return "Could not read network ports from the system.";
  }
  if (normalized.includes("core-unreachable") || normalized.includes("fetch failed") || normalized.includes("failed to fetch")) {
    return "Core is unavailable. Start the local Core process.";
  }
  return "Could not load network ports.";
}

function parseUsageError(error: string) {
  const normalized = error.toLowerCase();
  if (normalized.includes("macos-usage-unsupported-platform")) {
    return "System Usage is available only on macOS.";
  }
  if (normalized.includes("macos-usage-command-failed")) {
    return "Could not read system usage metrics from macOS.";
  }
  if (normalized.includes("core-unreachable") || normalized.includes("fetch failed") || normalized.includes("failed to fetch")) {
    return "Core is unavailable. Start the local Core process.";
  }
  return "Could not load system usage.";
}

function formatPercent(value: number) {
  if (!Number.isFinite(value)) return "0%";
  return `${value.toFixed(1)}%`;
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let next = value;
  let unitIndex = 0;
  while (next >= 1024 && unitIndex < units.length - 1) {
    next /= 1024;
    unitIndex += 1;
  }
  return `${next.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function formatRate(valuePerSecond: number) {
  return `${formatBytes(valuePerSecond)}/s`;
}

export function MacOSAddon() {
  const { userEmail } = useAuth();

  const [storageMode, setStorageMode] = useState<StorageMode>("core");
  const [accountId, setAccountId] = useState("");
  const [recordId, setRecordId] = useState("");
  const [state, setState] = useState<MacOSHubState | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [activeView, setActiveView] = useState<ActiveView>("overview");
  const [activeItemId, setActiveItemId] = useState("");

  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [query, setQuery] = useState("");

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editItemId, setEditItemId] = useState("");
  const [form, setForm] = useState<ItemFormState>(createEmptyForm());
  const [formError, setFormError] = useState("");

  const [contentControlState, setContentControlState] = useState<MacOSContentControlState | null>(null);
  const [contentControlRecordId, setContentControlRecordId] = useState("");
  const [contentControlLoading, setContentControlLoading] = useState(false);
  const [contentControlError, setContentControlError] = useState("");
  const [contentRuleQuery, setContentRuleQuery] = useState("");
  const [contentCategoryFilter, setContentCategoryFilter] = useState(ALL_CONTENT_CATEGORIES);
  const [contentCategoryModalOpen, setContentCategoryModalOpen] = useState(false);
  const [editingContentCategoryId, setEditingContentCategoryId] = useState("");
  const [contentCategoryForm, setContentCategoryForm] = useState<ContentCategoryFormState>(createEmptyCategoryForm());
  const [contentCategoryFormError, setContentCategoryFormError] = useState("");
  const [contentRuleModalOpen, setContentRuleModalOpen] = useState(false);
  const [editingContentRuleId, setEditingContentRuleId] = useState("");
  const [contentRuleForm, setContentRuleForm] = useState<ContentRuleFormState>(createEmptyRuleForm());
  const [contentRuleFormError, setContentRuleFormError] = useState("");

  const [portsRows, setPortsRows] = useState<MacOSPortEntry[]>([]);
  const [portsLoading, setPortsLoading] = useState(false);
  const [portsError, setPortsError] = useState("");
  const [portsLastUpdatedAt, setPortsLastUpdatedAt] = useState("");
  const [includeUdp, setIncludeUdp] = useState(false);

  const [usageSnapshot, setUsageSnapshot] = useState<MacOSUsageSnapshot | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState("");
  const [usageLastUpdatedAt, setUsageLastUpdatedAt] = useState("");
  const [usageAutoRefresh, setUsageAutoRefresh] = useState(true);
  const [usageRxRate, setUsageRxRate] = useState(0);
  const [usageTxRate, setUsageTxRate] = useState(0);
  const usagePreviousRef = useRef<{ timestampMs: number; rxBytes: number; txBytes: number } | null>(null);
  const usageInFlightRef = useRef(false);

  const persistState = useCallback(async (nextState: MacOSHubState) => {
    if (!accountId || storageMode === "local") {
      if (accountId) {
        writeLocalState(accountId, nextState);
      }
      return;
    }

    const kind = `${CORE_KIND_PREFIX}${accountId}`;

    if (recordId) {
      const updated = await updateCoreRecord<MacOSHubState>({
        id: recordId,
        kind,
        payload: nextState,
      });

      if (updated.ok) {
        setRecordId(updated.data.record.id);
        return;
      }

      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        setError(`Could not save module state: ${updated.error}`);
        return;
      }
    }

    const created = await createCoreRecord<MacOSHubState>({
      kind,
      payload: nextState,
    });

    if (created.ok) {
      setRecordId(created.data.record.id);
      return;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalState(accountId, nextState);
      setStorageMode("local");
      setRecordId("");
      return;
    }

    setError(`Could not save module state: ${created.error}`);
  }, [accountId, recordId, storageMode]);

  const applyState = useCallback((updater: (previous: MacOSHubState) => MacOSHubState) => {
    setState((previous) => {
      if (!previous) return previous;
      const next = updater(previous);
      void persistState(next);
      return next;
    });
  }, [persistState]);

  const persistContentControlState = useCallback(async (nextState: MacOSContentControlState) => {
    if (!accountId || storageMode === "local") {
      if (accountId) {
        writeLocalContentControlState(accountId, nextState);
      }
      return;
    }

    const kind = `${CONTENT_CONTROL_CORE_KIND_PREFIX}${accountId}`;

    if (contentControlRecordId) {
      const updated = await updateCoreRecord<MacOSContentControlState>({
        id: contentControlRecordId,
        kind,
        payload: nextState,
      });

      if (updated.ok) {
        setContentControlRecordId(updated.data.record.id);
        return;
      }

      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        setContentControlError(`Could not save content control state: ${updated.error}`);
        return;
      }
    }

    const created = await createCoreRecord<MacOSContentControlState>({
      kind,
      payload: nextState,
    });

    if (created.ok) {
      setContentControlRecordId(created.data.record.id);
      return;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalContentControlState(accountId, nextState);
      setStorageMode("local");
      setContentControlRecordId("");
      return;
    }

    setContentControlError(`Could not save content control state: ${created.error}`);
  }, [accountId, contentControlRecordId, storageMode]);

  const applyContentControlState = useCallback((updater: (previous: MacOSContentControlState) => MacOSContentControlState) => {
    setContentControlState((previous) => {
      if (!previous) return previous;
      const next = updater(previous);
      void persistContentControlState(next);
      return next;
    });
  }, [persistContentControlState]);

  const loadState = useCallback(async () => {
    if (!userEmail) {
      setState(null);
      setAccountId("");
      setRecordId("");
      setStorageMode("local");
      setIsReady(true);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const resolvedAccountId = await hashAccountId(userEmail);
      const kind = `${CORE_KIND_PREFIX}${resolvedAccountId}`;
      const latest = await getLatestCoreRecord<MacOSHubState>(kind);

      if (latest.ok) {
        const normalized = normalizeState(latest.data.record.payload, resolvedAccountId);
        setState(normalized.state);
        setStorageMode("core");
        setAccountId(resolvedAccountId);
        setRecordId(latest.data.record.id);
        setIsReady(true);
        setLoading(false);

        if (normalized.migrated) {
          void updateCoreRecord<MacOSHubState>({
            id: latest.data.record.id,
            kind,
            payload: normalized.state,
          });
        }
        return;
      }

      if (!isRecordNotFound(latest.error)) {
        throw new Error(latest.error);
      }

      const localState = readLocalState(resolvedAccountId);
      const normalizedSeed = normalizeState(localState, resolvedAccountId).state;
      const created = await createCoreRecord<MacOSHubState>({
        kind,
        payload: normalizedSeed,
      });

      if (created.ok) {
        const normalizedCreated = normalizeState(created.data.record.payload, resolvedAccountId).state;
        setState(normalizedCreated);
        setStorageMode("core");
        setAccountId(resolvedAccountId);
        setRecordId(created.data.record.id);
        setIsReady(true);
        setLoading(false);
        return;
      }

      if (isCoreUnavailable(created.error)) {
        writeLocalState(resolvedAccountId, normalizedSeed);
        setState(normalizedSeed);
        setStorageMode("local");
        setAccountId(resolvedAccountId);
        setRecordId("");
        setIsReady(true);
        setLoading(false);
        return;
      }

      throw new Error(created.error);
    } catch (loadError) {
      const resolvedAccountId = await hashAccountId(userEmail).catch(() => "anon");
      const fallback = normalizeState(readLocalState(resolvedAccountId), resolvedAccountId).state;
      setState(fallback);
      setStorageMode("local");
      setAccountId(resolvedAccountId);
      setRecordId("");
      setIsReady(true);
      setLoading(false);
      setError(loadError instanceof Error ? `Could not load macOS module state: ${loadError.message}` : "Could not load macOS module state.");
    }
  }, [userEmail]);

  const loadContentControlState = useCallback(async () => {
    if (!accountId) {
      setContentControlState(null);
      setContentControlRecordId("");
      return;
    }

    setContentControlLoading(true);
    setContentControlError("");

    if (storageMode === "local") {
      const localState = readLocalContentControlState(accountId);
      const normalized = normalizeContentControlState(localState, accountId).state;
      writeLocalContentControlState(accountId, normalized);
      setContentControlState(normalized);
      setContentControlRecordId("");
      setContentControlLoading(false);
      return;
    }

    try {
      const kind = `${CONTENT_CONTROL_CORE_KIND_PREFIX}${accountId}`;
      const latest = await getLatestCoreRecord<MacOSContentControlState>(kind);

      if (latest.ok) {
        const normalized = normalizeContentControlState(latest.data.record.payload, accountId);
        setContentControlState(normalized.state);
        setContentControlRecordId(latest.data.record.id);
        setContentControlLoading(false);

        if (normalized.migrated) {
          void updateCoreRecord<MacOSContentControlState>({
            id: latest.data.record.id,
            kind,
            payload: normalized.state,
          });
        }
        return;
      }

      if (!isRecordNotFound(latest.error)) {
        throw new Error(latest.error);
      }

      const localState = readLocalContentControlState(accountId);
      const normalizedSeed = normalizeContentControlState(localState, accountId).state;
      const created = await createCoreRecord<MacOSContentControlState>({
        kind,
        payload: normalizedSeed,
      });

      if (created.ok) {
        const normalizedCreated = normalizeContentControlState(created.data.record.payload, accountId).state;
        setContentControlState(normalizedCreated);
        setContentControlRecordId(created.data.record.id);
        setContentControlLoading(false);
        return;
      }

      if (isCoreUnavailable(created.error)) {
        writeLocalContentControlState(accountId, normalizedSeed);
        setContentControlState(normalizedSeed);
        setContentControlRecordId("");
        setStorageMode("local");
        setContentControlLoading(false);
        return;
      }

      throw new Error(created.error);
    } catch (loadError) {
      const fallback = normalizeContentControlState(readLocalContentControlState(accountId), accountId).state;
      writeLocalContentControlState(accountId, fallback);
      setContentControlState(fallback);
      setContentControlRecordId("");
      setStorageMode("local");
      setContentControlLoading(false);
      setContentControlError(loadError instanceof Error ? `Could not load content control state: ${loadError.message}` : "Could not load content control state.");
    }
  }, [accountId, storageMode]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (!isReady || !accountId) {
      setContentControlState(null);
      setContentControlRecordId("");
      return;
    }
    void loadContentControlState();
  }, [accountId, isReady, loadContentControlState]);

  const sortedItems = useMemo(() => {
    if (!state) return [];

    return [...state.items].sort((a, b) => {
      if (a.builtIn !== b.builtIn) {
        return a.builtIn ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  }, [state]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return sortedItems.filter((item) => {
      if (filterTab !== "all" && item.type !== filterTab) return false;
      if (!normalizedQuery) return true;

      const haystack = `${item.name} ${item.description} ${item.type} ${item.status}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [filterTab, query, sortedItems]);

  const totals = useMemo(() => {
    const totalItems = state?.items.length ?? 0;
    const enabledItems = state?.items.filter((item) => item.enabled).length ?? 0;
    const customModules = state?.items.filter((item) => item.type === "module" && !MACOS_MODULE_MAP.has(item.technicalKey as MacOSModuleId)).length ?? 0;
    return { totalItems, enabledItems, customModules };
  }, [state]);

  const editingItem = useMemo(() => {
    if (!editItemId || !state) return null;
    return state.items.find((item) => item.id === editItemId) ?? null;
  }, [editItemId, state]);

  const activeItem = useMemo(() => {
    if (!activeItemId || !state) return null;
    return state.items.find((item) => item.id === activeItemId) ?? null;
  }, [activeItemId, state]);

  const editingContentCategory = useMemo(() => {
    if (!editingContentCategoryId || !contentControlState) return null;
    return contentControlState.categories.find((category) => category.id === editingContentCategoryId) ?? null;
  }, [contentControlState, editingContentCategoryId]);

  const editingContentRule = useMemo(() => {
    if (!editingContentRuleId || !contentControlState) return null;
    return contentControlState.rules.find((rule) => rule.id === editingContentRuleId) ?? null;
  }, [contentControlState, editingContentRuleId]);

  const moduleItemMap = useMemo(() => {
    const entries = sortedItems
      .filter((item) => MACOS_MODULE_MAP.has(item.technicalKey as MacOSModuleId))
      .map((item) => [item.technicalKey as MacOSModuleId, item] as const);
    return new Map(entries);
  }, [sortedItems]);

  const customModuleItems = useMemo(() => (
    sortedItems.filter((item) => item.type === "module" && !MACOS_MODULE_MAP.has(item.technicalKey as MacOSModuleId))
  ), [sortedItems]);

  const contentCategoryMap = useMemo(() => {
    const entries = (contentControlState?.categories ?? []).map((category) => [category.id, category] as const);
    return new Map(entries);
  }, [contentControlState]);

  const contentCategoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const rule of contentControlState?.rules ?? []) {
      counts.set(rule.categoryId, (counts.get(rule.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [contentControlState]);

  const filteredContentRules = useMemo<ContentRuleRow[]>(() => {
    const rules = contentControlState?.rules ?? [];
    const normalizedQuery = contentRuleQuery.trim().toLowerCase();

    return rules
      .filter((rule) => {
        if (contentCategoryFilter !== ALL_CONTENT_CATEGORIES && rule.categoryId !== contentCategoryFilter) return false;
        if (!normalizedQuery) return true;
        const categoryName = contentCategoryMap.get(rule.categoryId)?.name ?? "";
        const haystack = `${rule.host} ${rule.normalizedHost} ${rule.notes} ${categoryName}`.toLowerCase();
        return haystack.includes(normalizedQuery);
      })
      .sort((left, right) => left.normalizedHost.localeCompare(right.normalizedHost))
      .map((rule) => ({
        rule,
        category: contentCategoryMap.get(rule.categoryId) ?? null,
      }));
  }, [contentCategoryFilter, contentCategoryMap, contentControlState, contentRuleQuery]);

  const contentCategoryFilterOptions = useMemo(() => ([
    { value: ALL_CONTENT_CATEGORIES, label: "All categories" },
    ...(contentControlState?.categories ?? []).map((category) => ({
      value: category.id,
      label: category.name,
    })),
  ]), [contentControlState]);

  const contentPreviewLines = useMemo(() => (
    (contentControlState?.rules ?? [])
      .filter((rule) => rule.enabled)
      .sort((left, right) => left.normalizedHost.localeCompare(right.normalizedHost))
      .map((rule) => `127.0.0.1 ${rule.normalizedHost}`)
  ), [contentControlState]);

  const activeRegisteredModule = useMemo(() => {
    if (activeView === "overview" || activeView === "custom-item") return null;
    return MACOS_MODULE_MAP.get(activeView) ?? MACOS_MODULE_MAP.get(MACOS_DEFAULT_MODULE_ID) ?? null;
  }, [activeView]);

  const activeRegisteredItem = useMemo(() => {
    if (!activeRegisteredModule) return null;
    return moduleItemMap.get(activeRegisteredModule.id) ?? null;
  }, [activeRegisteredModule, moduleItemMap]);

  useEffect(() => {
    if (activeView !== "custom-item") return;
    if (!activeItemId || !state) {
      setActiveView("overview");
      setActiveItemId("");
      return;
    }

    const exists = state.items.some((item) => item.id === activeItemId);
    if (!exists) {
      setActiveView("overview");
      setActiveItemId("");
    }
  }, [activeItemId, activeView, state]);

  useEffect(() => {
    if (contentCategoryFilter === ALL_CONTENT_CATEGORIES) return;
    const exists = contentControlState?.categories.some((category) => category.id === contentCategoryFilter);
    if (!exists) {
      setContentCategoryFilter(ALL_CONTENT_CATEGORIES);
    }
  }, [contentCategoryFilter, contentControlState]);

  const refreshPorts = useCallback(async () => {
    setPortsLoading(true);
    setPortsError("");
    const protocol = includeUdp ? "both" : "tcp";
    const result = await listMacOSPorts({ protocol });
    setPortsLoading(false);

    if (!result.ok) {
      setPortsRows([]);
      setPortsError(parsePortsError(result.error));
      return;
    }

    setPortsRows(result.data.ports);
    setPortsLastUpdatedAt(result.data.generatedAt || nowIso());
  }, [includeUdp]);

  useEffect(() => {
    if (activeView !== "network-ports") return;
    void refreshPorts();
  }, [activeView, refreshPorts]);

  const refreshUsage = useCallback(async () => {
    if (usageInFlightRef.current) return;
    usageInFlightRef.current = true;
    setUsageLoading(true);
    setUsageError("");

    const result = await getMacOSUsage();

    usageInFlightRef.current = false;
    setUsageLoading(false);

    if (!result.ok) {
      setUsageSnapshot(null);
      setUsageError(parseUsageError(result.error));
      return;
    }

    const generatedAt = Date.parse(result.data.generatedAt || "");
    const timestampMs = Number.isNaN(generatedAt) ? Date.now() : generatedAt;
    const rxBytes = result.data.network.rxBytes ?? 0;
    const txBytes = result.data.network.txBytes ?? 0;

    const previous = usagePreviousRef.current;
    if (previous && timestampMs > previous.timestampMs) {
      const deltaSeconds = (timestampMs - previous.timestampMs) / 1000;
      if (deltaSeconds > 0) {
        setUsageRxRate(Math.max(0, (rxBytes - previous.rxBytes) / deltaSeconds));
        setUsageTxRate(Math.max(0, (txBytes - previous.txBytes) / deltaSeconds));
      }
    } else {
      setUsageRxRate(0);
      setUsageTxRate(0);
    }

    usagePreviousRef.current = { timestampMs, rxBytes, txBytes };
    setUsageSnapshot(result.data);
    setUsageLastUpdatedAt(result.data.generatedAt || nowIso());
  }, []);

  useEffect(() => {
    if (activeView !== "system-usage") return;
    usagePreviousRef.current = null;
    setUsageRxRate(0);
    setUsageTxRate(0);
    void refreshUsage();
  }, [activeView, refreshUsage]);

  useEffect(() => {
    if (activeView !== "system-usage" || !usageAutoRefresh) return;
    const timer = window.setInterval(() => {
      void refreshUsage();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeView, refreshUsage, usageAutoRefresh]);

  const openContentCategoryCreateModal = () => {
    setEditingContentCategoryId("");
    setContentCategoryForm(createEmptyCategoryForm());
    setContentCategoryFormError("");
    setContentCategoryModalOpen(true);
  };

  const openContentCategoryEditModal = (category: MacOSContentControlCategory) => {
    setEditingContentCategoryId(category.id);
    setContentCategoryForm({
      name: category.name,
      description: category.description,
    });
    setContentCategoryFormError("");
    setContentCategoryModalOpen(true);
  };

  const openContentRuleCreateModal = (categoryId = "") => {
    const fallbackCategoryId = categoryId || contentControlState?.categories[0]?.id || "";
    setEditingContentRuleId("");
    setContentRuleForm(createEmptyRuleForm(fallbackCategoryId));
    setContentRuleFormError("");
    setContentRuleModalOpen(true);
  };

  const openContentRuleEditModal = (rule: MacOSContentControlRule) => {
    setEditingContentRuleId(rule.id);
    setContentRuleForm({
      host: rule.host || rule.normalizedHost,
      categoryId: rule.categoryId,
      notes: rule.notes,
      enabled: rule.enabled,
    });
    setContentRuleFormError("");
    setContentRuleModalOpen(true);
  };

  const closeContentControlModals = () => {
    setContentCategoryModalOpen(false);
    setEditingContentCategoryId("");
    setContentCategoryForm(createEmptyCategoryForm());
    setContentCategoryFormError("");
    setContentRuleModalOpen(false);
    setEditingContentRuleId("");
    setContentRuleForm(createEmptyRuleForm(contentControlState?.categories[0]?.id ?? ""));
    setContentRuleFormError("");
  };

  const submitContentCategoryCreate = () => {
    if (!contentControlState) return;
    const name = contentCategoryForm.name.trim();
    if (!name) {
      setContentCategoryFormError("Category name is required.");
      return;
    }

    const createdAt = nowIso();
    applyContentControlState((previous) => ({
      ...previous,
      categories: [
        {
          id: uid("macos-category"),
          name,
          slug: uniqueContentControlSlug(name, previous.categories),
          description: contentCategoryForm.description.trim(),
          createdAt,
          updatedAt: createdAt,
        },
        ...previous.categories,
      ],
      updatedAt: createdAt,
    }));
    closeContentControlModals();
  };

  const submitContentCategoryEdit = () => {
    if (!contentControlState || !editingContentCategory) return;
    const name = contentCategoryForm.name.trim();
    if (!name) {
      setContentCategoryFormError("Category name is required.");
      return;
    }

    const updatedAt = nowIso();
    applyContentControlState((previous) => ({
      ...previous,
      categories: previous.categories.map((category) => (
        category.id === editingContentCategory.id
          ? {
            ...category,
            name,
            slug: uniqueContentControlSlug(name, previous.categories, category.id),
            description: contentCategoryForm.description.trim(),
            updatedAt,
          }
          : category
      )),
      updatedAt,
    }));
    closeContentControlModals();
  };

  const removeEditingContentCategory = () => {
    if (!editingContentCategory || !contentControlState) return;
    const inUse = contentControlState.rules.some((rule) => rule.categoryId === editingContentCategory.id);
    if (inUse) {
      setContentCategoryFormError("Move or remove all hosts from this category before deleting it.");
      return;
    }

    const updatedAt = nowIso();
    applyContentControlState((previous) => ({
      ...previous,
      categories: previous.categories.filter((category) => category.id !== editingContentCategory.id),
      updatedAt,
    }));

    if (contentCategoryFilter === editingContentCategory.id) {
      setContentCategoryFilter(ALL_CONTENT_CATEGORIES);
    }
    closeContentControlModals();
  };

  const submitContentRuleCreate = () => {
    if (!contentControlState) return;
    const normalizedHost = normalizeBlockedHost(contentRuleForm.host);
    if (!normalizedHost) {
      setContentRuleFormError("Enter a valid host or domain.");
      return;
    }
    if (!contentRuleForm.categoryId) {
      setContentRuleFormError("Choose a category for this host.");
      return;
    }
    const categoryExists = contentControlState.categories.some((category) => category.id === contentRuleForm.categoryId);
    if (!categoryExists) {
      setContentRuleFormError("Choose a valid category.");
      return;
    }
    const duplicate = contentControlState.rules.some((rule) => rule.normalizedHost === normalizedHost);
    if (duplicate) {
      setContentRuleFormError("This host is already in the blocklist.");
      return;
    }

    const createdAt = nowIso();
    applyContentControlState((previous) => ({
      ...previous,
      rules: [
        {
          id: uid("macos-host"),
          host: normalizedHost,
          normalizedHost,
          categoryId: contentRuleForm.categoryId,
          enabled: contentRuleForm.enabled,
          notes: contentRuleForm.notes.trim(),
          createdAt,
          updatedAt: createdAt,
        },
        ...previous.rules,
      ],
      updatedAt: createdAt,
    }));
    closeContentControlModals();
  };

  const submitContentRuleEdit = () => {
    if (!contentControlState || !editingContentRule) return;
    const normalizedHost = normalizeBlockedHost(contentRuleForm.host);
    if (!normalizedHost) {
      setContentRuleFormError("Enter a valid host or domain.");
      return;
    }
    if (!contentRuleForm.categoryId) {
      setContentRuleFormError("Choose a category for this host.");
      return;
    }
    const categoryExists = contentControlState.categories.some((category) => category.id === contentRuleForm.categoryId);
    if (!categoryExists) {
      setContentRuleFormError("Choose a valid category.");
      return;
    }
    const duplicate = contentControlState.rules.some((rule) => (
      rule.id !== editingContentRule.id && rule.normalizedHost === normalizedHost
    ));
    if (duplicate) {
      setContentRuleFormError("This host is already in the blocklist.");
      return;
    }

    const updatedAt = nowIso();
    applyContentControlState((previous) => ({
      ...previous,
      rules: previous.rules.map((rule) => (
        rule.id === editingContentRule.id
          ? {
            ...rule,
            host: normalizedHost,
            normalizedHost,
            categoryId: contentRuleForm.categoryId,
            enabled: contentRuleForm.enabled,
            notes: contentRuleForm.notes.trim(),
            updatedAt,
          }
          : rule
      )),
      updatedAt,
    }));
    closeContentControlModals();
  };

  const removeEditingContentRule = () => {
    if (!editingContentRule) return;
    const updatedAt = nowIso();
    applyContentControlState((previous) => ({
      ...previous,
      rules: previous.rules.filter((rule) => rule.id !== editingContentRule.id),
      updatedAt,
    }));
    closeContentControlModals();
  };

  const toggleContentRule = (ruleId: string, enabled: boolean) => {
    const updatedAt = nowIso();
    applyContentControlState((previous) => ({
      ...previous,
      rules: previous.rules.map((rule) => (
        rule.id === ruleId
          ? {
            ...rule,
            enabled,
            updatedAt,
          }
          : rule
      )),
      updatedAt,
    }));
  };

  const openCreateModal = () => {
    setForm(createEmptyForm());
    setFormError("");
    setCreateModalOpen(true);
  };

  const openEditModal = (item: MacOSHubItem) => {
    setEditItemId(item.id);
    setForm({
      name: item.name,
      type: item.type,
      status: item.status,
      description: item.description,
      enabled: item.enabled,
    });
    setFormError("");
  };

  const closeModals = () => {
    setCreateModalOpen(false);
    setEditItemId("");
    setFormError("");
  };

  const submitCreate = () => {
    if (!state) return;

    const name = form.name.trim();
    if (!name) {
      setFormError("Name is required.");
      return;
    }

    const createdAt = nowIso();
    const technicalKey = uniqueTechnicalKey(name, state.items);

    applyState((previous) => ({
      ...previous,
      items: [
        {
          id: uid("macos"),
          technicalKey,
          name,
          type: form.type,
          status: form.status,
          description: form.description.trim(),
          enabled: form.enabled,
          builtIn: false,
          createdAt,
          updatedAt: createdAt,
        },
        ...previous.items,
      ],
      updatedAt: createdAt,
    }));

    closeModals();
  };

  const submitEdit = () => {
    if (!state || !editingItem) return;

    const name = form.name.trim();
    if (!name) {
      setFormError("Name is required.");
      return;
    }

    const updatedAt = nowIso();

    applyState((previous) => ({
      ...previous,
      items: previous.items.map((item) => {
        if (item.id !== editingItem.id) return item;

        return {
          ...item,
          name,
          type: form.type,
          status: form.status,
          description: form.description.trim(),
          enabled: form.enabled,
          technicalKey: item.builtIn ? item.technicalKey : uniqueTechnicalKey(name, previous.items, item.id),
          updatedAt,
        };
      }),
      updatedAt,
    }));

    closeModals();
  };

  const removeEditingItem = () => {
    if (!editingItem || editingItem.builtIn) return;

    const updatedAt = nowIso();

    applyState((previous) => ({
      ...previous,
      items: previous.items.filter((item) => item.id !== editingItem.id),
      updatedAt,
    }));

    closeModals();
  };

  const toggleItem = (itemId: string, enabled: boolean) => {
    const updatedAt = nowIso();

    applyState((previous) => ({
      ...previous,
      items: previous.items.map((item) => (
        item.id === itemId
          ? {
            ...item,
            enabled,
            updatedAt,
          }
          : item
      )),
      updatedAt,
    }));
  };

  const openOverview = () => {
    setActiveView("overview");
    setActiveItemId("");
  };

  const openModule = (moduleId: MacOSModuleId) => {
    setActiveView(moduleId);
    const item = state?.items.find((entry) => entry.technicalKey === moduleId) ?? null;
    setActiveItemId(item?.id ?? "");
    setPortsError("");
    setUsageError("");
  };

  const openItemScreen = (item: MacOSHubItem) => {
    if (item.type === "module" && MACOS_MODULE_MAP.has(item.technicalKey as MacOSModuleId)) {
      openModule(item.technicalKey as MacOSModuleId);
      return;
    }
    setActiveItemId(item.id);
    setActiveView("custom-item");
    setPortsError("");
    setUsageError("");
  };

  if (!isReady) {
    return (
      <div className={styles.page}>
        <p className={styles.loadingText}>Loading macOS module...</p>
      </div>
    );
  }

  if (!state) {
    return (
      <div className={styles.page}>
        <p className={styles.loadingText}>Sign in to use the macOS module.</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <section className={styles.headerRow}>
        <div className={styles.headerMeta}>
          <h1 className={styles.pageTitle}>
            <IconApple className={styles.pageTitleIcon} />
            macOS workspace
          </h1>
          <p className={styles.pageSubtitle}>A scalable shell for local diagnostics, automation, bridges, and future macOS submodules.</p>
        </div>

        <div className={styles.headerActions}>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void loadState();
              void loadContentControlState();
            }}
            disabled={loading || contentControlLoading}
          >
            <IconRefresh className={cn(styles.iconSmall, (loading || contentControlLoading) && styles.spin)} />
            Refresh
          </Button>
          <Button type="button" onClick={openCreateModal}>
            <IconPlus className={styles.iconSmall} />
            New item
          </Button>
        </div>
      </section>

      {error ? (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>{error}</p>
        </section>
      ) : null}

      <section className={styles.infoCard}>
        <p className={styles.metaText}>Storage mode: {storageMode === "core" ? "Core" : "Local fallback"}</p>
        <p className={styles.metaText}>Last update: {formatDateTime(state.updatedAt)}</p>
      </section>

      <div className={styles.shell}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarSection}>
            <p className={styles.sidebarLabel}>Workspace</p>
            <div className={styles.navStack}>
              <button
                type="button"
                className={cn(styles.navButton, activeView === "overview" && styles.navButtonActive)}
                onClick={openOverview}
              >
                <div className={styles.navButtonMain}>
                  <span className={styles.navButtonTitle}>Overview</span>
                  <span className={styles.navButtonMeta}>{totals.totalItems} items</span>
                </div>
              </button>
            </div>
          </div>

          <div className={styles.sidebarSection}>
            <p className={styles.sidebarLabel}>Core modules</p>
            <div className={styles.navStack}>
              {MACOS_MODULES.map((module) => {
                const item = moduleItemMap.get(module.id) ?? null;
                const isActive = activeView === module.id;
                return (
                  <button
                    key={module.id}
                    type="button"
                    className={cn(styles.navButton, isActive && styles.navButtonActive)}
                    onClick={() => openModule(module.id)}
                  >
                    <div className={styles.navButtonMain}>
                      <span className={styles.navButtonTitle}>{module.name}</span>
                      <span className={styles.navButtonMeta}>{macOSReadinessLabel(module.readiness)}</span>
                    </div>
                    <span className={styles.navButtonSubtle}>{item?.enabled ? "Enabled" : "Disabled"}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {customModuleItems.length > 0 ? (
            <div className={styles.sidebarSection}>
              <p className={styles.sidebarLabel}>Custom modules</p>
              <div className={styles.navStack}>
                {customModuleItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={cn(styles.navButton, activeView === "custom-item" && activeItemId === item.id && styles.navButtonActive)}
                    onClick={() => openItemScreen(item)}
                  >
                    <div className={styles.navButtonMain}>
                      <span className={styles.navButtonTitle}>{item.name}</span>
                      <span className={styles.navButtonMeta}>{statusLabel(item.status)}</span>
                    </div>
                    <span className={styles.navButtonSubtle}>{item.enabled ? "Enabled" : "Disabled"}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {activeView === "custom-item" && activeItem && activeItem.type !== "module" ? (
            <div className={styles.sidebarSection}>
              <p className={styles.sidebarLabel}>Selected item</p>
              <div className={styles.navStack}>
                <button type="button" className={cn(styles.navButton, styles.navButtonActive)} onClick={() => openItemScreen(activeItem)}>
                  <div className={styles.navButtonMain}>
                    <span className={styles.navButtonTitle}>{activeItem.name}</span>
                    <span className={styles.navButtonMeta}>{typeLabel(activeItem.type)}</span>
                  </div>
                  <span className={styles.navButtonSubtle}>{statusLabel(activeItem.status)}</span>
                </button>
              </div>
            </div>
          ) : null}
        </aside>

        <main className={styles.workspace}>
          {activeView === "overview" ? (
            <MacOSOverviewSurface
              filteredItems={filteredItems}
              filterTab={filterTab}
              onFilterChange={setFilterTab}
              query={query}
              onQueryChange={setQuery}
              totalItems={totals.totalItems}
              enabledItems={totals.enabledItems}
              liveModules={LIVE_MODULE_COUNT}
              customModules={totals.customModules}
              moduleItemMap={moduleItemMap}
              onOpenModule={openModule}
              onOpenItem={openItemScreen}
              onEditItem={openEditModal}
              onToggleItem={toggleItem}
            />
          ) : activeView === "system-usage" && activeRegisteredModule ? (
            <MacOSUsageSurface
              module={activeRegisteredModule}
              item={activeRegisteredItem}
              usageSnapshot={usageSnapshot}
              usageLoading={usageLoading}
              usageError={usageError}
              usageLastUpdatedAt={usageLastUpdatedAt}
              usageAutoRefresh={usageAutoRefresh}
              usageRxRate={usageRxRate}
              usageTxRate={usageTxRate}
              onToggleAutoRefresh={setUsageAutoRefresh}
              onRefresh={() => void refreshUsage()}
              onOpenOverview={openOverview}
            />
          ) : activeView === "network-ports" && activeRegisteredModule ? (
            <MacOSPortsSurface
              module={activeRegisteredModule}
              item={activeRegisteredItem}
              portsRows={portsRows}
              portsLoading={portsLoading}
              portsError={portsError}
              portsLastUpdatedAt={portsLastUpdatedAt}
              includeUdp={includeUdp}
              onToggleIncludeUdp={setIncludeUdp}
              onRefresh={() => void refreshPorts()}
              onOpenOverview={openOverview}
            />
          ) : activeView === "content-control" && activeRegisteredModule ? (
            <MacOSContentControlSurface
              module={activeRegisteredModule}
              item={activeRegisteredItem}
              loading={contentControlLoading}
              error={contentControlError}
              categories={contentControlState?.categories ?? []}
              filteredRules={filteredContentRules}
              categoryCounts={contentCategoryCounts}
              totalRules={contentControlState?.rules.length ?? 0}
              enabledRules={contentControlState?.rules.filter((rule) => rule.enabled).length ?? 0}
              categoryFilterOptions={contentCategoryFilterOptions}
              categoryFilter={contentCategoryFilter}
              query={contentRuleQuery}
              previewLines={contentPreviewLines}
              onCategoryFilterChange={setContentCategoryFilter}
              onQueryChange={setContentRuleQuery}
              onOpenOverview={openOverview}
              onOpenCreateCategory={openContentCategoryCreateModal}
              onOpenEditCategory={openContentCategoryEditModal}
              onOpenCreateRule={openContentRuleCreateModal}
              onOpenEditRule={openContentRuleEditModal}
              onToggleRule={toggleContentRule}
            />
          ) : activeView === "custom-item" ? (
            <MacOSCustomItemSurface
              item={activeItem}
              onOpenOverview={openOverview}
              onEditItem={openEditModal}
            />
          ) : activeRegisteredModule ? (
            <MacOSPlannedModuleSurface
              module={activeRegisteredModule}
              item={activeRegisteredItem}
              onOpenOverview={openOverview}
              onEditItem={openEditModal}
            />
          ) : null}
        </main>
      </div>

      <AddonModal open={createModalOpen} onClose={closeModals} title="New macOS item" size="md">
        <div className={styles.formStack}>
          <Input
            label="Name"
            value={form.name}
            onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))}
            placeholder="Example: iMessage Bridge"
          />

          <div className={styles.formGrid}>
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Type</span>
              <Dropdown
                options={typeOptions}
                value={form.type}
                onChange={(value) => setForm((previous) => ({ ...previous, type: value as MacOSItemType }))}
              />
            </div>
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Status</span>
              <Dropdown
                options={statusOptions}
                value={form.status}
                onChange={(value) => setForm((previous) => ({ ...previous, status: value as MacOSItemStatus }))}
              />
            </div>
          </div>

          <div className={styles.field}>
            <span className={styles.fieldLabel}>Description</span>
            <textarea
              className={styles.textarea}
              rows={4}
              value={form.description}
              onChange={(event) => setForm((previous) => ({ ...previous, description: event.target.value }))}
              placeholder="What does this module, addon, or integration do?"
            />
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <p className={styles.switchLabel}>Enable now</p>
              <p className={styles.switchHint}>You can toggle this anytime.</p>
            </div>
            <Switch
              checked={form.enabled}
              onCheckedChange={(value) => setForm((previous) => ({ ...previous, enabled: value }))}
            />
          </div>

          {formError ? <p className={styles.formError}>{formError}</p> : null}

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={closeModals}>Cancel</Button>
            <Button type="button" onClick={submitCreate}>Create item</Button>
          </div>
        </div>
      </AddonModal>

      <AddonModal open={Boolean(editingItem)} onClose={closeModals} title="Edit macOS item" size="md">
        <div className={styles.formStack}>
          <Input
            label="Name"
            value={form.name}
            onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))}
            placeholder="Item name"
          />

          <div className={styles.formGrid}>
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Type</span>
              <Dropdown
                options={typeOptions}
                value={form.type}
                onChange={(value) => setForm((previous) => ({ ...previous, type: value as MacOSItemType }))}
              />
            </div>
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Status</span>
              <Dropdown
                options={statusOptions}
                value={form.status}
                onChange={(value) => setForm((previous) => ({ ...previous, status: value as MacOSItemStatus }))}
              />
            </div>
          </div>

          <div className={styles.field}>
            <span className={styles.fieldLabel}>Description</span>
            <textarea
              className={styles.textarea}
              rows={4}
              value={form.description}
              onChange={(event) => setForm((previous) => ({ ...previous, description: event.target.value }))}
              placeholder="Item description"
            />
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <p className={styles.switchLabel}>Enabled</p>
              <p className={styles.switchHint}>Toggle availability for this item.</p>
            </div>
            <Switch
              checked={form.enabled}
              onCheckedChange={(value) => setForm((previous) => ({ ...previous, enabled: value }))}
            />
          </div>

          {editingItem ? (
            <p className={styles.metaText}>Last updated: {formatDateTime(editingItem.updatedAt)}</p>
          ) : null}

          {formError ? <p className={styles.formError}>{formError}</p> : null}

          <div className={styles.modalActionsSplit}>
            <div>
              {editingItem && !editingItem.builtIn ? (
                <Button type="button" variant="destructive" onClick={removeEditingItem}>
                  <IconTrash className={styles.iconSmall} />
                  Delete
                </Button>
              ) : null}
            </div>
            <div className={styles.modalActions}>
              <Button type="button" variant="outline" onClick={closeModals}>Cancel</Button>
              <Button type="button" onClick={submitEdit}>Save changes</Button>
            </div>
          </div>
        </div>
      </AddonModal>

      <AddonModal
        open={contentCategoryModalOpen}
        onClose={closeContentControlModals}
        title={editingContentCategory ? "Edit content category" : "New content category"}
        size="md"
      >
        <div className={styles.formStack}>
          <Input
            label="Name"
            value={contentCategoryForm.name}
            onChange={(event) => setContentCategoryForm((previous) => ({ ...previous, name: event.target.value }))}
            placeholder="Example: Videos"
          />

          <div className={styles.field}>
            <span className={styles.fieldLabel}>Description</span>
            <textarea
              className={styles.textarea}
              rows={4}
              value={contentCategoryForm.description}
              onChange={(event) => setContentCategoryForm((previous) => ({ ...previous, description: event.target.value }))}
              placeholder="What kind of hosts belong to this category?"
            />
          </div>

          {contentCategoryFormError ? <p className={styles.formError}>{contentCategoryFormError}</p> : null}

          <div className={styles.modalActionsSplit}>
            <div>
              {editingContentCategory ? (
                <Button type="button" variant="destructive" onClick={removeEditingContentCategory}>
                  <IconTrash className={styles.iconSmall} />
                  Delete
                </Button>
              ) : null}
            </div>
            <div className={styles.modalActions}>
              <Button type="button" variant="outline" onClick={closeContentControlModals}>Cancel</Button>
              <Button type="button" onClick={editingContentCategory ? submitContentCategoryEdit : submitContentCategoryCreate}>
                {editingContentCategory ? "Save category" : "Create category"}
              </Button>
            </div>
          </div>
        </div>
      </AddonModal>

      <AddonModal
        open={contentRuleModalOpen}
        onClose={closeContentControlModals}
        title={editingContentRule ? "Edit blocked host" : "New blocked host"}
        size="md"
      >
        <div className={styles.formStack}>
          <Input
            label="Host"
            value={contentRuleForm.host}
            onChange={(event) => setContentRuleForm((previous) => ({ ...previous, host: event.target.value }))}
            placeholder="youtube.com"
          />

          <div className={styles.field}>
            <span className={styles.fieldLabel}>Category</span>
            <Dropdown
              options={(contentControlState?.categories ?? []).map((category) => ({
                value: category.id,
                label: category.name,
              }))}
              value={contentRuleForm.categoryId}
              onChange={(value) => setContentRuleForm((previous) => ({ ...previous, categoryId: value }))}
            />
          </div>

          <div className={styles.field}>
            <span className={styles.fieldLabel}>Notes</span>
            <textarea
              className={styles.textarea}
              rows={4}
              value={contentRuleForm.notes}
              onChange={(event) => setContentRuleForm((previous) => ({ ...previous, notes: event.target.value }))}
              placeholder="Optional note about why this host is blocked."
            />
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <p className={styles.switchLabel}>Enabled</p>
              <p className={styles.switchHint}>Only enabled hosts appear in the generated preview.</p>
            </div>
            <Switch
              checked={contentRuleForm.enabled}
              onCheckedChange={(value) => setContentRuleForm((previous) => ({ ...previous, enabled: value }))}
            />
          </div>

          {contentRuleFormError ? <p className={styles.formError}>{contentRuleFormError}</p> : null}

          <div className={styles.modalActionsSplit}>
            <div>
              {editingContentRule ? (
                <Button type="button" variant="destructive" onClick={removeEditingContentRule}>
                  <IconTrash className={styles.iconSmall} />
                  Delete
                </Button>
              ) : null}
            </div>
            <div className={styles.modalActions}>
              <Button type="button" variant="outline" onClick={closeContentControlModals}>Cancel</Button>
              <Button type="button" onClick={editingContentRule ? submitContentRuleEdit : submitContentRuleCreate}>
                {editingContentRule ? "Save host" : "Create host"}
              </Button>
            </div>
          </div>
        </div>
      </AddonModal>
    </div>
  );
}
