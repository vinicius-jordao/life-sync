import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  IconAlertCircle,
  IconEdit,
  IconPlugConnected,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconShieldCheck,
  IconTrash,
} from "@tabler/icons-react";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dropdown, type DropdownOption } from "@/components/ui/Dropdown";
import { Input } from "@/components/ui/Input";
import { useAuth } from "@/hooks/use-auth";
import type {
  AWSConnectionStatus,
  AWSConnectionSummary,
  AWSConnectionUpsertInput,
} from "@/features/aws/types";
import { awsRegionOptions, getAWSRegionLabel } from "@/features/aws/regions";
import {
  awsConnectionStatusLabel,
  formatAWSAccessKeyHint,
  formatAWSAccountId,
  humanizeAWSConnectionError,
  normalizeAWSAccessKeyId,
  normalizeAWSExpectedAccountId,
  summarizeAWSArn,
} from "@/features/aws/utils";
import {
  createAWSConnection,
  deleteAWSConnection,
  listAWSConnections,
  updateAWSConnection,
  validateAWSConnection,
} from "@/lib/core-client";
import { hashAccountId } from "@/features/finances/utils";
import styles from "./index.module.css";

type FilterStatus = "all" | AWSConnectionStatus;

type AWSConnectionFormState = {
  label: string;
  expectedAccountId: string;
  primaryRegion: string;
  accessKeyId: string;
  secretAccessKey: string;
};

type AWSConnectionsSurfaceProps = {
  title: string;
  summary: string;
};

const statusOptions: DropdownOption[] = [
  { value: "all", label: "All statuses" },
  { value: "unknown", label: "Unknown" },
  { value: "valid", label: "Valid" },
  { value: "invalid", label: "Invalid" },
];

function createEmptyForm(): AWSConnectionFormState {
  return {
    label: "",
    expectedAccountId: "",
    primaryRegion: "us-east-1",
    accessKeyId: "",
    secretAccessKey: "",
  };
}

function formatDateTime(value: string) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return "Never";
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed;
  }

  return parsed.toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

function parseSurfaceError(error: string) {
  const normalized = String(error ?? "").trim();
  if (!normalized) return "AWS core request failed.";
  if (normalized === "core-unreachable") {
    return "Core is offline or unreachable from this client.";
  }
  if (normalized.startsWith("core-request-failed:")) {
    return "Core rejected the AWS request.";
  }
  return humanizeAWSConnectionError(normalized);
}

function statusBadgeClass(status: AWSConnectionStatus) {
  if (status === "valid") return styles.connectionStatusValid;
  if (status === "invalid") return styles.connectionStatusInvalid;
  return styles.connectionStatusUnknown;
}

export function AWSConnectionsSurface({ title, summary }: AWSConnectionsSurfaceProps) {
  const { isReady: isAuthReady, userEmail } = useAuth();

  const [scopedAccountId, setScopedAccountId] = useState("");
  const [connections, setConnections] = useState<AWSConnectionSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [activeValidationId, setActiveValidationId] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<FilterStatus>("all");
  const [editingConnectionId, setEditingConnectionId] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [form, setForm] = useState<AWSConnectionFormState>(createEmptyForm);
  const [formError, setFormError] = useState("");
  const [surfaceError, setSurfaceError] = useState("");

  const loadConnections = useCallback(async (
    accountId: string,
    options: { silent?: boolean; preserveSurfaceError?: boolean } = {},
  ) => {
    if (!options.silent) {
      setIsLoading(true);
    }
    const result = await listAWSConnections({ accountId });
    if (result.ok) {
      setConnections(result.data.connections);
      if (!options.preserveSurfaceError) {
        setSurfaceError("");
      }
    } else {
      setConnections([]);
      setSurfaceError(parseSurfaceError(result.error));
    }
    if (!options.silent) {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!isAuthReady) {
        setIsLoading(true);
        return;
      }

      if (!userEmail) {
        if (cancelled) return;
        setScopedAccountId("");
        setConnections([]);
        setIsLoading(false);
        return;
      }

      const nextScopedAccountId = await hashAccountId(userEmail).catch(() => "anon");
      if (cancelled) return;
      setScopedAccountId(nextScopedAccountId);
      await loadConnections(nextScopedAccountId);
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [isAuthReady, loadConnections, userEmail]);

  const filteredConnections = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    return [...connections]
      .filter((connection) => {
        if (statusFilter !== "all" && connection.connectionStatus !== statusFilter) {
          return false;
        }
        if (!normalizedSearch) {
          return true;
        }

        const haystack = [
          connection.label,
          connection.expectedAccountId,
          connection.resolvedAccountId,
          connection.primaryRegion,
          connection.callerArn,
          connection.lastValidationError,
          connection.accessKeyIdLast4,
        ].join(" ").toLowerCase();

        return haystack.includes(normalizedSearch);
      })
      .sort((left, right) => {
        if (left.connectionStatus !== right.connectionStatus) {
          const order = { invalid: 0, unknown: 1, valid: 2 } as const;
          return order[left.connectionStatus] - order[right.connectionStatus];
        }
        return left.label.localeCompare(right.label);
      });
  }, [connections, search, statusFilter]);

  const editingConnection = useMemo(
    () => connections.find((connection) => connection.id === editingConnectionId) ?? null,
    [connections, editingConnectionId],
  );
  const isEditing = Boolean(editingConnection);

  function resetForm() {
    setForm(createEmptyForm());
    setFormError("");
    setEditingConnectionId("");
  }

  function openCreateModal() {
    resetForm();
    setIsModalOpen(true);
  }

  function openEditModal(connection: AWSConnectionSummary) {
    setEditingConnectionId(connection.id);
    setForm({
      label: connection.label,
      expectedAccountId: connection.expectedAccountId,
      primaryRegion: connection.primaryRegion || "us-east-1",
      accessKeyId: "",
      secretAccessKey: "",
    });
    setFormError("");
    setIsModalOpen(true);
  }

  function closeModal() {
    setIsModalOpen(false);
    resetForm();
  }

  function updateForm<K extends keyof AWSConnectionFormState>(key: K, value: AWSConnectionFormState[K]) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function upsertConnection(connection: AWSConnectionSummary) {
    setConnections((current) => {
      const next = [...current];
      const index = next.findIndex((item) => item.id === connection.id);
      if (index >= 0) {
        next[index] = connection;
        return next;
      }
      return [connection, ...next];
    });
  }

  async function handleDeleteConnection(connection: AWSConnectionSummary) {
    if (!scopedAccountId) return;
    const confirmed = window.confirm(`Delete AWS connection "${connection.label}"?`);
    if (!confirmed) {
      return;
    }

    setIsSaving(true);
    const result = await deleteAWSConnection({
      accountId: scopedAccountId,
      connectionId: connection.id,
    });
    setIsSaving(false);

    if (!result.ok) {
      setSurfaceError(parseSurfaceError(result.error));
      return;
    }

    setConnections((current) => current.filter((item) => item.id !== connection.id));
  }

  async function handleValidateConnection(connection: AWSConnectionSummary) {
    if (!scopedAccountId) return;
    setActiveValidationId(connection.id);
    setSurfaceError("");

    const result = await validateAWSConnection({
      accountId: scopedAccountId,
      connectionId: connection.id,
    });
    setActiveValidationId("");

    if (result.ok) {
      upsertConnection(result.data.connection);
      return;
    }

    const nextError = parseSurfaceError(result.error);
    setSurfaceError(nextError);
    await loadConnections(scopedAccountId, {
      silent: true,
      preserveSurfaceError: true,
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scopedAccountId) {
      setFormError("A signed-in workspace is required before saving AWS connections.");
      return;
    }

    const label = form.label.trim();
    const expectedAccountId = normalizeAWSExpectedAccountId(form.expectedAccountId);
    const primaryRegion = form.primaryRegion.trim().toLowerCase();
    const accessKeyId = normalizeAWSAccessKeyId(form.accessKeyId);
    const secretAccessKey = form.secretAccessKey.trim();

    if (!label) {
      setFormError("Label is required.");
      return;
    }

    if (form.expectedAccountId.trim() && expectedAccountId.length !== 12) {
      setFormError("Expected account ID must contain exactly 12 digits.");
      return;
    }

    if (!primaryRegion) {
      setFormError("Primary region is required.");
      return;
    }

    if (!isEditing && !accessKeyId) {
      setFormError("Access key ID is required.");
      return;
    }

    if (!isEditing && !secretAccessKey) {
      setFormError("Secret access key is required.");
      return;
    }

    const replacingCredentials = accessKeyId !== "" || secretAccessKey !== "";
    if (isEditing && replacingCredentials && (!accessKeyId || !secretAccessKey)) {
      setFormError("To replace credentials, provide both access key ID and secret access key.");
      return;
    }

    setIsSaving(true);
    setFormError("");

    const payload: AWSConnectionUpsertInput = {
      accountId: scopedAccountId,
      label,
      expectedAccountId: expectedAccountId || "",
      primaryRegion,
      accessKeyId,
      secretAccessKey,
    };

    const result = isEditing && editingConnection
      ? await updateAWSConnection({
        ...payload,
        connectionId: editingConnection.id,
      })
      : await createAWSConnection(payload);

    setIsSaving(false);

    if (!result.ok) {
      setFormError(parseSurfaceError(result.error));
      return;
    }

    upsertConnection(result.data.connection);
    closeModal();
  }

  if (!userEmail && !isLoading) {
    return (
      <div className={styles.workspaceStack}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h2 className={styles.panelTitle}>{title}</h2>
            <p className={styles.panelSubtitle}>{summary}</p>
          </div>
          <div className={styles.calloutCard}>
            <p className={styles.calloutText}>Sign in to create and validate AWS connections from this workspace.</p>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h2 className={styles.moduleHeroTitle}>{title}</h2>
              </div>
              <p className={styles.moduleHeroSummary}>{summary}</p>
            </div>
          </div>
          <div className={styles.moduleHeroBadges}>
            <Badge variant="secondary">{connections.length} connections</Badge>
            <Badge variant="secondary">Core-backed</Badge>
          </div>
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.accountsToolbar}>
          <div className={styles.accountsToolbarMeta}>
            <h3 className={styles.panelTitle}>AWS connections</h3>
            <p className={styles.panelSubtitle}>
              Store credentials locally in the encrypted core, then validate each connection with STS before inventory, costs, and identity layers grow on top.
            </p>
          </div>
          <Button
            type="button"
            onClick={openCreateModal}
            iconLeft={<IconPlus size={16} />}
            disabled={isLoading || isSaving}
          >
            Add connection
          </Button>
        </div>

        <div className={styles.accountsFilters}>
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by label, account ID, region, ARN..."
            icon={<IconSearch size={16} />}
          />

          <div className={styles.fieldBlock}>
            <span className={styles.fieldLabel}>Status</span>
            <Dropdown
              options={statusOptions}
              value={statusFilter}
              onChange={(value) => setStatusFilter(String(value) as FilterStatus)}
              displayValue={statusFilter === "all" ? "All statuses" : awsConnectionStatusLabel(statusFilter)}
              ariaLabel="Filter AWS connections by status"
              className={styles.accountSelect}
              buttonClassName={styles.accountSelectButton}
              menuClassName={styles.accountSelectMenu}
            />
          </div>
        </div>

        {surfaceError ? (
          <div className={styles.accountsAlert}>
            <p className={styles.accountsAlertTitle}>AWS connection error</p>
            <p className={styles.accountsAlertText}>{surfaceError}</p>
          </div>
        ) : null}

        {isLoading ? (
          <div className={styles.accountsEmptyState}>
            <h3 className={styles.accountsEmptyTitle}>Loading AWS connections...</h3>
            <p className={styles.accountsEmptyText}>Reading the encrypted AWS registry from the local core.</p>
          </div>
        ) : filteredConnections.length > 0 ? (
          <div className={styles.accountsGrid}>
            {filteredConnections.map((connection) => (
              <article key={connection.id} className={styles.accountCard}>
                <div className={styles.accountCardHead}>
                  <div className={styles.accountCardIdentity}>
                    <h3 className={styles.accountCardTitle}>{connection.label}</h3>
                    <p className={styles.accountCardNumber}>
                      {connection.expectedAccountId
                        ? `Expected ${formatAWSAccountId(connection.expectedAccountId)}`
                        : connection.resolvedAccountId
                          ? `Resolved ${formatAWSAccountId(connection.resolvedAccountId)}`
                          : "No account resolved yet"}
                    </p>
                  </div>
                  <div className={styles.accountCardBadges}>
                    <Badge
                      variant="secondary"
                      className={statusBadgeClass(connection.connectionStatus)}
                    >
                      {awsConnectionStatusLabel(connection.connectionStatus)}
                    </Badge>
                  </div>
                </div>

                <div className={styles.accountCardMetaGrid}>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Resolved account</span>
                    <span className={styles.accountMetaValue}>
                      {connection.resolvedAccountId ? formatAWSAccountId(connection.resolvedAccountId) : "Not validated"}
                    </span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Primary region</span>
                    <span className={styles.accountMetaValue}>{connection.primaryRegion || "Not set"}</span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Access key</span>
                    <span className={styles.accountMetaValue}>
                      {connection.accessKeyIdLast4 ? `Ending in ${connection.accessKeyIdLast4}` : "Not stored"}
                    </span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Last validated</span>
                    <span className={styles.accountMetaValue}>{formatDateTime(connection.lastValidatedAt)}</span>
                  </div>
                </div>

                {connection.callerArn ? (
                  <div className={styles.accountNotesCard}>
                    <p className={styles.accountNotesText}>
                      <strong>Caller:</strong> {summarizeAWSArn(connection.callerArn)}
                      {connection.userId ? ` • ${connection.userId}` : ""}
                    </p>
                  </div>
                ) : null}

                {connection.lastValidationError ? (
                  <div className={styles.connectionErrorCard}>
                    <p className={styles.connectionErrorText}>{humanizeAWSConnectionError(connection.lastValidationError)}</p>
                  </div>
                ) : null}

                <div className={styles.accountCardActions}>
                  <div className={styles.accountCardActionGroup}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      iconLeft={
                        activeValidationId === connection.id
                          ? <IconRefresh size={15} />
                          : connection.connectionStatus === "valid"
                            ? <IconShieldCheck size={15} />
                            : <IconPlugConnected size={15} />
                      }
                      onClick={() => void handleValidateConnection(connection)}
                      disabled={isSaving || activeValidationId === connection.id}
                    >
                      {activeValidationId === connection.id ? "Validating..." : "Validate"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      iconLeft={<IconEdit size={15} />}
                      onClick={() => openEditModal(connection)}
                      disabled={isSaving}
                    >
                      Edit
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    iconLeft={<IconTrash size={15} />}
                    onClick={() => void handleDeleteConnection(connection)}
                    disabled={isSaving}
                    className={styles.accountDeleteButton}
                  >
                    Delete
                  </Button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className={styles.accountsEmptyState}>
            <h3 className={styles.accountsEmptyTitle}>
              {connections.length === 0 ? "No AWS connections yet" : "No connections match the current filters"}
            </h3>
            <p className={styles.accountsEmptyText}>
              {connections.length === 0
                ? "Create your first connection, save encrypted credentials locally, and validate it against STS before moving into inventory or cost surfaces."
                : "Widen the search or status filter to inspect more AWS connections."}
            </p>
          </div>
        )}
      </section>

      <AddonModal
        open={isModalOpen}
        title={isEditing ? "Edit AWS connection" : "Add AWS connection"}
        onClose={closeModal}
        size="lg"
      >
        <form className={styles.accountForm} onSubmit={handleSubmit}>
          <div className={styles.accountFormGrid}>
            <Input
              label="Label"
              value={form.label}
              onChange={(event) => updateForm("label", event.target.value)}
              placeholder="Production platform"
            />

            <Input
              label="Expected account ID"
              value={form.expectedAccountId}
              onChange={(event) => updateForm("expectedAccountId", normalizeAWSExpectedAccountId(event.target.value))}
              placeholder="123456789012"
              helperText="Optional. Used to detect account mismatch during validation."
            />

            <div className={styles.fieldBlock}>
              <span className={styles.fieldLabel}>Primary region</span>
              <Dropdown
                options={awsRegionOptions}
                value={form.primaryRegion}
                onChange={(value) => updateForm("primaryRegion", String(value))}
                displayValue={getAWSRegionLabel(form.primaryRegion)}
                ariaLabel="Primary region"
                searchable
                searchPlaceholder="Search AWS regions..."
                className={styles.accountSelect}
                buttonClassName={styles.accountSelectButton}
                menuClassName={styles.accountSelectMenu}
              />
              <p className={styles.fieldHelpText}>Choose the region used for STS validation and future AWS probes.</p>
            </div>

            <Input
              label="Access key ID"
              value={form.accessKeyId}
              onChange={(event) => updateForm("accessKeyId", normalizeAWSAccessKeyId(event.target.value))}
              placeholder="AKIA..."
              helperText={isEditing ? formatAWSAccessKeyHint(editingConnection?.accessKeyIdLast4 ?? "") : "Required to create a connection."}
            />

            <Input
              label="Secret access key"
              type="password"
              showPasswordToggle
              value={form.secretAccessKey}
              onChange={(event) => updateForm("secretAccessKey", event.target.value)}
              placeholder={isEditing ? "Leave blank to keep current secret" : "Required"}
              helperText={isEditing ? "Leave blank to keep the stored secret access key." : "Required to create a connection."}
            />
          </div>

          {isEditing ? (
            <div className={styles.connectionEditHint}>
              <IconAlertCircle size={16} />
              <span>Leave credential fields blank to keep the current encrypted credentials unchanged.</span>
            </div>
          ) : null}

          {formError ? (
            <p className={styles.formErrorText} role="alert">{formError}</p>
          ) : null}

          <div className={styles.accountFormActions}>
            <Button type="button" variant="outline" onClick={closeModal}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSaving}>
              {isSaving ? "Saving..." : isEditing ? "Save connection" : "Create connection"}
            </Button>
          </div>
        </form>
      </AddonModal>
    </div>
  );
}
