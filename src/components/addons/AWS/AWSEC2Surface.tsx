import { useCallback, useEffect, useMemo, useState } from "react";
import {
  IconPlus,
  IconRefresh,
  IconServer2,
} from "@tabler/icons-react";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dropdown, type DropdownOption } from "@/components/ui/Dropdown";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import {
  launchAWSEC2Instance,
  listAWSEC2Instances,
  listAWSEC2LaunchOptions,
  listAWSConnections,
  validateAWSEC2Launch,
} from "@/lib/core-client";
import { hashAccountId } from "@/features/finances/utils";
import type {
  AWSEC2ImagePreset,
  AWSEC2InstanceSummary,
  AWSEC2LaunchDraft,
  AWSEC2LaunchOptions,
  AWSEC2LaunchValidationResult,
  AWSConnectionSummary,
} from "@/features/aws/types";
import {
  awsConnectionStatusLabel,
  formatAWSAccountId,
  formatAWSEC2InstanceName,
  formatAWSEC2ResourceName,
  formatAWSEC2State,
  humanizeAWSRequestError,
} from "@/features/aws/utils";
import styles from "./index.module.css";

type AWSEC2SurfaceProps = {
  title: string;
  summary: string;
};

type LaunchStepId = 0 | 1 | 2 | 3;

const launchSteps: Array<{ id: LaunchStepId; label: string }> = [
  { id: 0, label: "Basics" },
  { id: 1, label: "Access & network" },
  { id: 2, label: "Storage" },
  { id: 3, label: "Review & launch" },
];

const volumeTypeOptions: DropdownOption[] = [
  { value: "gp3", label: "gp3" },
  { value: "gp2", label: "gp2" },
  { value: "io1", label: "io1" },
  { value: "io2", label: "io2" },
  { value: "st1", label: "st1" },
  { value: "sc1", label: "sc1" },
  { value: "standard", label: "standard" },
];

function formatDateTime(value: string) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return "Unknown";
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

function formatHourlyPriceUSD(value?: number) {
  if (typeof value !== "number" || Number.isNaN(value) || value <= 0) {
    return "";
  }
  return `$${value.toFixed(4)}/hour`;
}

function formatConnectionDisplay(connection: AWSConnectionSummary) {
  const accountId = connection.resolvedAccountId || connection.expectedAccountId;
  if (!accountId) {
    return connection.label;
  }
  return `${connection.label} · ${formatAWSAccountId(accountId)}`;
}

function instanceStateClass(value: string) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (normalized === "running") return styles.connectionStatusValid;
  if (normalized === "stopped" || normalized === "stopping" || normalized === "terminated") {
    return styles.connectionStatusInvalid;
  }
  return styles.connectionStatusUnknown;
}

function createEmptyLaunchDraft(accountId: string, connectionId: string): AWSEC2LaunchDraft {
  return {
    accountId,
    connectionId,
    name: "",
    imagePresetId: "",
    customAmiId: "",
    instanceType: "",
    keyName: "",
    vpcId: "",
    subnetId: "",
    securityGroupIds: [],
    assignPublicIp: false,
    deleteOnTermination: true,
    additionalTags: [],
  };
}

function normalizeArchitecture(value: string) {
  return String(value ?? "").trim().toLowerCase();
}

function resolveCompatibleInstanceTypes(options: AWSEC2LaunchOptions | null, architecture: string) {
  if (!options) return [];

  const normalizedArchitecture = normalizeArchitecture(architecture);
  if (!normalizedArchitecture) {
    return options.instanceTypes;
  }

  const compatible = options.instanceTypes.filter((instanceType) => (
    normalizeArchitecture(instanceType.architecture) === normalizedArchitecture
  ));

  return compatible.length > 0 ? compatible : options.instanceTypes;
}

function resolveDefaultInstanceType(options: AWSEC2LaunchOptions, architecture: string, currentValue = "") {
  const compatible = resolveCompatibleInstanceTypes(options, architecture);
  if (currentValue && compatible.some((instanceType) => instanceType.value === currentValue)) {
    return currentValue;
  }
  return compatible[0]?.value ?? options.instanceTypes[0]?.value ?? "";
}

function createLaunchDraftFromOptions(accountId: string, connectionId: string, options: AWSEC2LaunchOptions): AWSEC2LaunchDraft {
  const nextDraft = createEmptyLaunchDraft(accountId, connectionId);
  const defaultPreset = options.imagePresets[0] ?? null;
  const defaultVpc = options.vpcs.find((vpc) => vpc.isDefault) ?? (options.vpcs.length === 1 ? options.vpcs[0] : null);
  const nextVpcId = defaultVpc?.vpcId ?? (options.vpcs.length === 1 ? options.vpcs[0].vpcId : "");
  const nextSubnets = nextVpcId ? options.subnets.filter((subnet) => subnet.vpcId === nextVpcId) : options.subnets;
  const nextSecurityGroups = nextVpcId ? options.securityGroups.filter((group) => group.vpcId === nextVpcId) : options.securityGroups;
  const defaultSecurityGroup = nextSecurityGroups.find((group) => group.groupName.toLowerCase() === "default");

  return {
    ...nextDraft,
    imagePresetId: defaultPreset?.id ?? "",
    instanceType: resolveDefaultInstanceType(options, defaultPreset?.architecture ?? ""),
    keyName: options.keyPairs.length === 1 ? options.keyPairs[0].keyName : "",
    vpcId: nextVpcId,
    subnetId: nextSubnets.length === 1 ? nextSubnets[0].subnetId : "",
    securityGroupIds: nextSecurityGroups.length === 1
      ? [nextSecurityGroups[0].groupId]
      : defaultSecurityGroup
        ? [defaultSecurityGroup.groupId]
        : [],
  };
}

function formatSecurityGroupsDisplay(values: string[], options: AWSEC2LaunchOptions | null) {
  if (!values.length) {
    return "Select security groups";
  }

  if (!options) {
    return `${values.length} selected`;
  }

  const selected = values
    .map((groupId) => options.securityGroups.find((item) => item.groupId === groupId)?.groupName ?? groupId)
    .filter(Boolean);

  if (selected.length <= 2) {
    return selected.join(", ");
  }
  return `${selected.length} groups selected`;
}

function formatLaunchStepError(step: LaunchStepId, draft: AWSEC2LaunchDraft, options: AWSEC2LaunchOptions | null, advancedMode: boolean) {
  if (options && options.missingRequirements.length > 0) {
    return options.missingRequirements[0];
  }

  if (step === 0) {
    if (!draft.name.trim()) return "Instance name is required.";
    if (!draft.customAmiId?.trim() && !draft.imagePresetId?.trim()) return "Choose an AMI preset or provide a custom AMI ID.";
    if (!draft.instanceType.trim()) return "Choose an EC2 instance type before continuing.";
    return "";
  }

  if (step === 1) {
    if (!draft.keyName.trim()) return "Select an EC2 key pair before continuing.";
    if (!draft.vpcId.trim()) return "Select a VPC before continuing.";
    if (!draft.subnetId.trim()) return "Select a subnet before continuing.";
    if (draft.securityGroupIds.length === 0) return "Select at least one security group before continuing.";
    return "";
  }

  if (step === 2 && advancedMode) {
    if (typeof draft.rootVolumeSizeGiB === "number" && draft.rootVolumeSizeGiB <= 0) {
      return "Root volume size must be greater than zero.";
    }
  }

  return "";
}

export function AWSEC2Surface({ title, summary }: AWSEC2SurfaceProps) {
  const { isReady: isAuthReady, userEmail } = useAuth();

  const [scopedAccountId, setScopedAccountId] = useState("");
  const [connections, setConnections] = useState<AWSConnectionSummary[]>([]);
  const [instances, setInstances] = useState<AWSEC2InstanceSummary[]>([]);
  const [activeConnectionId, setActiveConnectionId] = useState("");
  const [isLoadingConnections, setIsLoadingConnections] = useState(true);
  const [isLoadingInstances, setIsLoadingInstances] = useState(false);
  const [surfaceError, setSurfaceError] = useState("");
  const [highlightedInstanceId, setHighlightedInstanceId] = useState("");

  const [isLaunchModalOpen, setIsLaunchModalOpen] = useState(false);
  const [launchStep, setLaunchStep] = useState<LaunchStepId>(0);
  const [advancedMode, setAdvancedMode] = useState(false);
  const [launchOptions, setLaunchOptions] = useState<AWSEC2LaunchOptions | null>(null);
  const [launchDraft, setLaunchDraft] = useState<AWSEC2LaunchDraft>(createEmptyLaunchDraft("", ""));
  const [launchFormError, setLaunchFormError] = useState("");
  const [launchSubmitError, setLaunchSubmitError] = useState("");
  const [validationResult, setValidationResult] = useState<AWSEC2LaunchValidationResult | null>(null);
  const [isLoadingLaunchOptions, setIsLoadingLaunchOptions] = useState(false);
  const [isValidatingLaunch, setIsValidatingLaunch] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);

  const activeConnection = useMemo(
    () => connections.find((connection) => connection.id === activeConnectionId) ?? null,
    [activeConnectionId, connections],
  );

  const connectionOptions = useMemo<DropdownOption[]>(() => (
    connections.map((connection) => ({
      value: connection.id,
      label: formatConnectionDisplay(connection),
    }))
  ), [connections]);

  const loadConnections = useCallback(async (accountId: string) => {
    setIsLoadingConnections(true);
    const result = await listAWSConnections({ accountId });
    if (result.ok) {
      const nextConnections = result.data.connections;
      setConnections(nextConnections);
      setActiveConnectionId((current) => {
        if (nextConnections.some((connection) => connection.id === current)) {
          return current;
        }
        return nextConnections.find((connection) => connection.connectionStatus === "valid")?.id
          ?? nextConnections[0]?.id
          ?? "";
      });
      setSurfaceError("");
    } else {
      setConnections([]);
      setInstances([]);
      setActiveConnectionId("");
      setSurfaceError(humanizeAWSRequestError(result.error));
    }
    setIsLoadingConnections(false);
  }, []);

  const loadInstances = useCallback(async (
    accountId: string,
    connectionId: string,
    options: { silent?: boolean } = {},
  ) => {
    if (!options.silent) {
      setIsLoadingInstances(true);
    }

    const result = await listAWSEC2Instances({
      accountId,
      connectionId,
    });

    if (result.ok) {
      setInstances(result.data.instances);
      setSurfaceError("");
    } else {
      setInstances([]);
      setSurfaceError(humanizeAWSRequestError(result.error));
    }

    if (!options.silent) {
      setIsLoadingInstances(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!isAuthReady) {
        setIsLoadingConnections(true);
        return;
      }

      if (!userEmail) {
        if (cancelled) return;
        setScopedAccountId("");
        setConnections([]);
        setInstances([]);
        setActiveConnectionId("");
        setIsLoadingConnections(false);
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

  useEffect(() => {
    async function hydrateInstances() {
      if (!scopedAccountId || !activeConnectionId) {
        setInstances([]);
        setIsLoadingInstances(false);
        return;
      }

      await loadInstances(scopedAccountId, activeConnectionId);
    }

    void hydrateInstances();
  }, [activeConnectionId, loadInstances, scopedAccountId]);

  useEffect(() => {
    if (!highlightedInstanceId) {
      return undefined;
    }

    const timeout = window.setTimeout(() => {
      setHighlightedInstanceId("");
    }, 5000);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [highlightedInstanceId]);

  const activePreset = useMemo<AWSEC2ImagePreset | null>(
    () => launchOptions?.imagePresets.find((preset) => preset.id === launchDraft.imagePresetId) ?? null,
    [launchDraft.imagePresetId, launchOptions],
  );

  const compatibleInstanceTypes = useMemo(() => {
    if (!launchOptions) return [];
    if (launchDraft.customAmiId?.trim()) {
      return launchOptions.instanceTypes;
    }
    return resolveCompatibleInstanceTypes(launchOptions, activePreset?.architecture ?? "");
  }, [activePreset?.architecture, launchDraft.customAmiId, launchOptions]);

  const selectedInstanceType = useMemo(
    () => compatibleInstanceTypes.find((item) => item.value === launchDraft.instanceType) ?? null,
    [compatibleInstanceTypes, launchDraft.instanceType],
  );

  const filteredSubnets = useMemo(() => {
    if (!launchOptions || !launchDraft.vpcId) return [];
    return launchOptions.subnets.filter((subnet) => subnet.vpcId === launchDraft.vpcId);
  }, [launchDraft.vpcId, launchOptions]);

  const filteredSecurityGroups = useMemo(() => {
    if (!launchOptions || !launchDraft.vpcId) return [];
    return launchOptions.securityGroups.filter((group) => group.vpcId === launchDraft.vpcId);
  }, [launchDraft.vpcId, launchOptions]);

  const imagePresetOptions = useMemo<DropdownOption[]>(() => (
    launchOptions?.imagePresets.map((preset) => ({
      value: preset.id,
      label: preset.label,
      searchText: `${preset.label} ${preset.description} ${preset.amiId}`,
    })) ?? []
  ), [launchOptions]);

  const instanceTypeOptions = useMemo<DropdownOption[]>(() => (
    compatibleInstanceTypes.map((instanceType) => ({
      value: instanceType.value,
      label: instanceType.label,
      searchText: `${instanceType.value} ${instanceType.summary} ${instanceType.architecture} ${formatHourlyPriceUSD(instanceType.hourlyPriceUSD)}`,
    }))
  ), [compatibleInstanceTypes]);

  const keyPairOptions = useMemo<DropdownOption[]>(() => (
    launchOptions?.keyPairs.map((keyPair) => ({
      value: keyPair.keyName,
      label: keyPair.keyName,
      searchText: `${keyPair.keyName} ${keyPair.keyType} ${keyPair.fingerprint}`,
    })) ?? []
  ), [launchOptions]);

  const vpcOptions = useMemo<DropdownOption[]>(() => (
    launchOptions?.vpcs.map((vpc) => ({
      value: vpc.vpcId,
      label: `${vpc.name} · ${vpc.cidrBlock || vpc.vpcId}`,
      searchText: `${vpc.name} ${vpc.vpcId} ${vpc.cidrBlock}`,
    })) ?? []
  ), [launchOptions]);

  const subnetOptions = useMemo<DropdownOption[]>(() => (
    filteredSubnets.map((subnet) => ({
      value: subnet.subnetId,
      label: `${subnet.name} · ${subnet.availabilityZone}`,
      searchText: `${subnet.name} ${subnet.subnetId} ${subnet.availabilityZone} ${subnet.cidrBlock}`,
    }))
  ), [filteredSubnets]);

  const securityGroupOptions = useMemo<DropdownOption[]>(() => (
    filteredSecurityGroups.map((group) => ({
      value: group.groupId,
      label: `${group.groupName} · ${group.groupId}`,
      searchText: `${group.groupName} ${group.groupId} ${group.description}`,
    }))
  ), [filteredSecurityGroups]);

  function updateLaunchDraft(updater: AWSEC2LaunchDraft | ((current: AWSEC2LaunchDraft) => AWSEC2LaunchDraft)) {
    setLaunchDraft((current) => (typeof updater === "function" ? updater(current) : updater));
    setLaunchFormError("");
    setLaunchSubmitError("");
    setValidationResult(null);
  }

  function closeLaunchModal() {
    setIsLaunchModalOpen(false);
    setLaunchStep(0);
    setAdvancedMode(false);
    setLaunchOptions(null);
    setLaunchDraft(createEmptyLaunchDraft(scopedAccountId, activeConnectionId));
    setLaunchFormError("");
    setLaunchSubmitError("");
    setValidationResult(null);
    setIsLoadingLaunchOptions(false);
    setIsValidatingLaunch(false);
    setIsLaunching(false);
  }

  async function openLaunchModal() {
    if (!activeConnection || !scopedAccountId) return;

    setIsLaunchModalOpen(true);
    setLaunchStep(0);
    setAdvancedMode(false);
    setLaunchOptions(null);
    setLaunchDraft(createEmptyLaunchDraft(scopedAccountId, activeConnection.id));
    setLaunchFormError("");
    setLaunchSubmitError("");
    setValidationResult(null);
    setIsLoadingLaunchOptions(true);

    const result = await listAWSEC2LaunchOptions({
      accountId: scopedAccountId,
      connectionId: activeConnection.id,
    });

    if (result.ok) {
      setLaunchOptions(result.data);
      setLaunchDraft(createLaunchDraftFromOptions(scopedAccountId, activeConnection.id, result.data));
      setLaunchSubmitError("");
    } else {
      setLaunchOptions(null);
      setLaunchSubmitError(humanizeAWSRequestError(result.error));
    }

    setIsLoadingLaunchOptions(false);
  }

  function handleVpcChange(nextVpcId: string) {
    updateLaunchDraft((current) => {
      const nextSubnets = launchOptions?.subnets.filter((subnet) => subnet.vpcId === nextVpcId) ?? [];
      const nextGroups = launchOptions?.securityGroups.filter((group) => group.vpcId === nextVpcId) ?? [];
      const defaultGroup = nextGroups.find((group) => group.groupName.toLowerCase() === "default");
      const nextSubnetId = nextSubnets.some((subnet) => subnet.subnetId === current.subnetId)
        ? current.subnetId
        : nextSubnets.length === 1
          ? nextSubnets[0].subnetId
          : "";
      const nextSecurityGroupIds = current.securityGroupIds.filter((groupId) => nextGroups.some((group) => group.groupId === groupId));
      const resolvedSecurityGroupIds = nextSecurityGroupIds.length > 0
        ? nextSecurityGroupIds
        : nextGroups.length === 1
          ? [nextGroups[0].groupId]
          : defaultGroup
            ? [defaultGroup.groupId]
            : [];
      return {
        ...current,
        vpcId: nextVpcId,
        subnetId: nextSubnetId,
        securityGroupIds: resolvedSecurityGroupIds,
      };
    });
  }

  function handleAdvancedModeChange(nextValue: boolean) {
    setAdvancedMode(nextValue);
    setLaunchFormError("");
    setLaunchSubmitError("");
    setValidationResult(null);

    if (!nextValue) {
      setLaunchDraft((current) => ({
        ...current,
        customAmiId: "",
        assignPublicIp: false,
        rootVolumeSizeGiB: undefined,
        rootVolumeType: "",
        deleteOnTermination: true,
        additionalTags: [],
      }));
    }
  }

  function handleNextStep() {
    const error = formatLaunchStepError(launchStep, launchDraft, launchOptions, advancedMode);
    if (error) {
      setLaunchFormError(error);
      return;
    }

    setLaunchFormError("");
    setLaunchStep((current) => (current < 3 ? (current + 1) as LaunchStepId : current));
  }

  function handleBackStep() {
    setLaunchFormError("");
    setLaunchStep((current) => (current > 0 ? (current - 1) as LaunchStepId : current));
  }

  async function reloadActiveConnection() {
    if (!scopedAccountId || !activeConnectionId) return;
    await loadInstances(scopedAccountId, activeConnectionId);
  }

  async function handleValidateLaunch() {
    const error = formatLaunchStepError(3, launchDraft, launchOptions, advancedMode);
    if (error) {
      setLaunchFormError(error);
      return;
    }

    setLaunchFormError("");
    setLaunchSubmitError("");
    setIsValidatingLaunch(true);

    const result = await validateAWSEC2Launch(launchDraft);
    setIsValidatingLaunch(false);

    if (result.ok) {
      setValidationResult(result.data);
      return;
    }

    setValidationResult(null);
    setLaunchSubmitError(humanizeAWSRequestError(result.error));
  }

  async function handleLaunchInstance() {
    if (!validationResult) {
      setLaunchSubmitError("Validate the configuration before launching the instance.");
      return;
    }

    setIsLaunching(true);
    setLaunchSubmitError("");

    const result = await launchAWSEC2Instance(launchDraft);
    setIsLaunching(false);

    if (!result.ok) {
      setLaunchSubmitError(humanizeAWSRequestError(result.error));
      return;
    }

    setInstances((current) => [
      result.data.instance,
      ...current.filter((instance) => instance.instanceId !== result.data.instance.instanceId),
    ]);
    setHighlightedInstanceId(result.data.instanceId);
    closeLaunchModal();

    if (scopedAccountId && activeConnectionId) {
      void loadInstances(scopedAccountId, activeConnectionId, { silent: true });
    }
  }

  function addTagRow() {
    updateLaunchDraft((current) => ({
      ...current,
      additionalTags: [...(current.additionalTags ?? []), { key: "", value: "" }],
    }));
  }

  function updateTagRow(index: number, field: "key" | "value", value: string) {
    updateLaunchDraft((current) => ({
      ...current,
      additionalTags: (current.additionalTags ?? []).map((tag, currentIndex) => (
        currentIndex === index
          ? { ...tag, [field]: value }
          : tag
      )),
    }));
  }

  function removeTagRow(index: number) {
    updateLaunchDraft((current) => ({
      ...current,
      additionalTags: (current.additionalTags ?? []).filter((_, currentIndex) => currentIndex !== index),
    }));
  }

  if (!userEmail && !isLoadingConnections) {
    return (
      <div className={styles.workspaceStack}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h2 className={styles.panelTitle}>{title}</h2>
            <p className={styles.panelSubtitle}>{summary}</p>
          </div>
          <div className={styles.calloutCard}>
            <p className={styles.calloutText}>Sign in to browse EC2 instances from your saved AWS connections.</p>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.accountsToolbar}>
          <div className={styles.accountsToolbarMeta}>
            <h2 className={styles.panelTitle}>{title}</h2>
            <p className={styles.panelSubtitle}>{summary}</p>
          </div>
          <div className={styles.awsToolbarActions}>
            <div className={styles.fieldBlock}>
              <span className={styles.fieldLabel}>Connection</span>
              <Dropdown
                options={connectionOptions}
                value={activeConnectionId}
                onChange={(value) => setActiveConnectionId(String(value))}
                displayValue={activeConnection ? formatConnectionDisplay(activeConnection) : "Select a connection"}
                ariaLabel="Choose AWS connection for EC2 inventory"
                className={styles.accountSelect}
                buttonClassName={styles.accountSelectButton}
                menuClassName={styles.accountSelectMenu}
                disabled={isLoadingConnections || connections.length === 0}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void reloadActiveConnection()}
              iconLeft={<IconRefresh size={16} />}
              disabled={!activeConnectionId || isLoadingConnections || isLoadingInstances}
            >
              {isLoadingInstances ? "Refreshing..." : "Refresh"}
            </Button>
            <Button
              type="button"
              onClick={() => void openLaunchModal()}
              iconLeft={<IconPlus size={16} />}
              disabled={!activeConnection || activeConnection.connectionStatus !== "valid" || isLoadingConnections}
            >
              Launch instance
            </Button>
          </div>
        </div>

        {activeConnection ? (
          <div className={styles.awsConnectionContext}>
            <Badge variant="secondary">{awsConnectionStatusLabel(activeConnection.connectionStatus)}</Badge>
            <span className={styles.awsConnectionContextText}>
              {activeConnection.resolvedAccountId
                ? `Resolved ${formatAWSAccountId(activeConnection.resolvedAccountId)}`
                : activeConnection.expectedAccountId
                  ? `Expected ${formatAWSAccountId(activeConnection.expectedAccountId)}`
                  : "Account not resolved yet"}
            </span>
            <span className={styles.awsConnectionContextText}>
              Region {activeConnection.primaryRegion || "not set"}
            </span>
          </div>
        ) : null}

        {activeConnection && activeConnection.connectionStatus !== "valid" ? (
          <div className={styles.accountsAlert}>
            <p className={styles.accountsAlertTitle}>Connection not validated yet</p>
            <p className={styles.accountsAlertText}>EC2 inventory can still work, but launching new instances requires a validated AWS connection.</p>
          </div>
        ) : null}

        {surfaceError ? (
          <div className={styles.accountsAlert}>
            <p className={styles.accountsAlertTitle}>EC2 inventory error</p>
            <p className={styles.accountsAlertText}>{surfaceError}</p>
          </div>
        ) : null}

        {isLoadingConnections ? (
          <div className={styles.accountsEmptyState}>
            <h3 className={styles.accountsEmptyTitle}>Loading AWS connections...</h3>
            <p className={styles.accountsEmptyText}>Reading the connection registry before querying EC2.</p>
          </div>
        ) : surfaceError ? null : connections.length === 0 ? (
          <div className={styles.accountsEmptyState}>
            <h3 className={styles.accountsEmptyTitle}>No AWS connections available</h3>
            <p className={styles.accountsEmptyText}>Create a connection first, then come back here to browse or launch EC2 instances.</p>
          </div>
        ) : isLoadingInstances ? (
          <div className={styles.accountsEmptyState}>
            <h3 className={styles.accountsEmptyTitle}>Loading EC2 instances...</h3>
            <p className={styles.accountsEmptyText}>Querying the selected AWS account through the local core.</p>
          </div>
        ) : instances.length === 0 ? (
          <div className={styles.accountsEmptyState}>
            <h3 className={styles.accountsEmptyTitle}>No EC2 instances found</h3>
            <p className={styles.accountsEmptyText}>The selected connection did not return any EC2 instances for its primary region.</p>
          </div>
        ) : (
          <div className={styles.ec2Grid}>
            {instances.map((instance) => (
              <article
                key={instance.instanceId}
                className={cn(
                  styles.ec2Card,
                  instance.instanceId === highlightedInstanceId ? styles.ec2CardHighlighted : undefined,
                )}
              >
                <div className={styles.ec2CardHead}>
                  <div className={styles.ec2CardIdentity}>
                    <h3 className={styles.ec2CardTitle}>{formatAWSEC2InstanceName(instance.instanceId, instance.name)}</h3>
                    <p className={styles.ec2CardSubtitle}>{instance.instanceId}</p>
                  </div>
                  <div className={styles.moduleHeroBadges}>
                    <Badge variant="secondary" className={instanceStateClass(instance.state)}>
                      {formatAWSEC2State(instance.state)}
                    </Badge>
                    <Badge variant="secondary">{instance.instanceType || "Unknown type"}</Badge>
                  </div>
                </div>

                <div className={styles.ec2MetaGrid}>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Availability zone</span>
                    <span className={styles.accountMetaValue}>{instance.availabilityZone || "Unknown"}</span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Private IP</span>
                    <span className={styles.accountMetaValue}>{instance.privateIpAddress || "None"}</span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Public IP</span>
                    <span className={styles.accountMetaValue}>{instance.publicIpAddress || "None"}</span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>VPC / Subnet</span>
                    <span className={styles.accountMetaValue}>
                      {instance.vpcId || "No VPC"} {instance.subnetId ? `• ${instance.subnetId}` : ""}
                    </span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Platform</span>
                    <span className={styles.accountMetaValue}>{instance.platform || instance.architecture || "Unknown"}</span>
                  </div>
                  <div className={styles.accountMetaItem}>
                    <span className={styles.accountMetaLabel}>Launched</span>
                    <span className={styles.accountMetaValue}>{formatDateTime(instance.launchTime)}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <AddonModal
        open={isLaunchModalOpen}
        onClose={() => {
          if (isLaunching) return;
          closeLaunchModal();
        }}
        title="Launch EC2 instance"
        size="xl"
      >
        <div className={styles.launchWizard}>
          <div className={styles.launchWizardHeader}>
            <div className={styles.launchStepList}>
              {launchSteps.map((step) => (
                <div
                  key={step.id}
                  className={cn(
                    styles.launchStepChip,
                    launchStep === step.id ? styles.launchStepChipActive : undefined,
                    launchStep > step.id ? styles.launchStepChipComplete : undefined,
                  )}
                >
                  <span className={styles.launchStepIndex}>{step.id + 1}</span>
                  <span>{step.label}</span>
                </div>
              ))}
            </div>
            <label className={styles.launchAdvancedToggle}>
              <span className={styles.launchAdvancedCopy}>
                <span className={styles.fieldLabel}>Advanced mode</span>
                <span className={styles.fieldHelpText}>Reveal custom AMI, public IP, storage overrides and additional tags.</span>
              </span>
              <Switch checked={advancedMode} onCheckedChange={handleAdvancedModeChange} />
            </label>
          </div>

          {isLoadingLaunchOptions ? (
            <div className={styles.launchWizardBody}>
              <div className={styles.accountsEmptyState}>
                <h3 className={styles.accountsEmptyTitle}>Loading EC2 launch options...</h3>
                <p className={styles.accountsEmptyText}>Reading reusable resources from the selected AWS connection.</p>
              </div>
            </div>
          ) : launchSubmitError && !launchOptions ? (
            <div className={styles.launchWizardBody}>
              <div className={styles.accountsAlert}>
                <p className={styles.accountsAlertTitle}>Launch wizard unavailable</p>
                <p className={styles.accountsAlertText}>{launchSubmitError}</p>
              </div>
            </div>
          ) : (
            <>
              <div className={styles.launchWizardBody}>
                {launchOptions && launchOptions.missingRequirements.length > 0 ? (
                  <div className={styles.accountsAlert}>
                    <p className={styles.accountsAlertTitle}>Launch prerequisites missing</p>
                    <div className={styles.launchListStack}>
                      {launchOptions.missingRequirements.map((message) => (
                        <p key={message} className={styles.accountsAlertText}>{message}</p>
                      ))}
                    </div>
                  </div>
                ) : null}

                {launchOptions && launchOptions.warnings.length > 0 ? (
                  <div className={styles.launchWarningCard}>
                    <p className={styles.launchWarningTitle}>Launch warnings</p>
                    <div className={styles.launchListStack}>
                      {launchOptions.warnings.map((warning) => (
                        <p key={warning} className={styles.accountsAlertText}>{warning}</p>
                      ))}
                    </div>
                  </div>
                ) : null}

                {launchStep === 0 ? (
                  <div className={styles.launchFormGrid}>
                    <Input
                      label="Instance name"
                      value={launchDraft.name}
                      onChange={(event) => updateLaunchDraft((current) => ({ ...current, name: event.target.value }))}
                      placeholder="workle-web"
                      autoFocus
                    />

                    <div className={styles.fieldBlock}>
                      <span className={styles.fieldLabel}>Image preset</span>
                      <Dropdown
                        searchable
                        searchPlaceholder="Search AMI presets"
                        options={imagePresetOptions}
                        value={launchDraft.imagePresetId ?? ""}
                        onChange={(value) => {
                          const nextPresetId = String(value);
                          const nextPreset = launchOptions?.imagePresets.find((preset) => preset.id === nextPresetId) ?? null;
                          updateLaunchDraft((current) => ({
                            ...current,
                            imagePresetId: nextPresetId,
                            instanceType: current.customAmiId?.trim()
                              ? current.instanceType
                              : launchOptions
                                ? resolveDefaultInstanceType(launchOptions, nextPreset?.architecture ?? "", current.instanceType)
                                : current.instanceType,
                          }));
                        }}
                        displayValue={activePreset?.label || "Select an image preset"}
                        ariaLabel="Choose EC2 image preset"
                        className={styles.accountSelect}
                        buttonClassName={styles.accountSelectButton}
                        menuClassName={styles.accountSelectMenu}
                        disabled={!launchOptions || launchOptions.imagePresets.length === 0}
                      />
                      {activePreset ? (
                        <p className={styles.fieldHelpText}>
                          {activePreset.description} · {activePreset.amiId}
                        </p>
                      ) : null}
                    </div>

                    <div className={styles.fieldBlock}>
                      <span className={styles.fieldLabel}>Instance type</span>
                      <Dropdown
                        searchable
                        searchPlaceholder="Search instance types"
                        options={instanceTypeOptions}
                        value={launchDraft.instanceType}
                        onChange={(value) => updateLaunchDraft((current) => ({ ...current, instanceType: String(value) }))}
                        displayValue={launchDraft.instanceType || "Select an instance type"}
                        ariaLabel="Choose EC2 instance type"
                        className={styles.accountSelect}
                        buttonClassName={styles.accountSelectButton}
                        menuClassName={styles.accountSelectMenu}
                        disabled={compatibleInstanceTypes.length === 0}
                      />
                      {selectedInstanceType?.summary ? (
                        <p className={styles.fieldHelpText}>
                          {selectedInstanceType.summary}
                          {selectedInstanceType.hourlyPriceUSD
                            ? ` · ${formatHourlyPriceUSD(selectedInstanceType.hourlyPriceUSD)}`
                            : ""}
                        </p>
                      ) : null}
                    </div>

                    {advancedMode ? (
                      <Input
                        label="Custom AMI ID"
                        value={launchDraft.customAmiId ?? ""}
                        onChange={(event) => {
                          const nextCustomAmiId = event.target.value;
                          updateLaunchDraft((current) => ({
                            ...current,
                            customAmiId: nextCustomAmiId,
                            instanceType: nextCustomAmiId.trim() || !launchOptions
                              ? current.instanceType
                              : resolveDefaultInstanceType(launchOptions, activePreset?.architecture ?? "", current.instanceType),
                          }));
                        }}
                        placeholder="ami-0123456789abcdef0"
                        helperText="Optional. If filled, the custom AMI overrides the preset during validation and launch."
                      />
                    ) : null}
                  </div>
                ) : null}

                {launchStep === 1 ? (
                  <div className={styles.launchFormGrid}>
                    <div className={styles.fieldBlock}>
                      <span className={styles.fieldLabel}>Key pair</span>
                      <Dropdown
                        searchable
                        searchPlaceholder="Search key pairs"
                        options={keyPairOptions}
                        value={launchDraft.keyName}
                        onChange={(value) => updateLaunchDraft((current) => ({ ...current, keyName: String(value) }))}
                        displayValue={launchDraft.keyName || "Select a key pair"}
                        ariaLabel="Choose EC2 key pair"
                        className={styles.accountSelect}
                        buttonClassName={styles.accountSelectButton}
                        menuClassName={styles.accountSelectMenu}
                        disabled={!launchOptions || launchOptions.keyPairs.length === 0}
                      />
                    </div>

                    <div className={styles.fieldBlock}>
                      <span className={styles.fieldLabel}>VPC</span>
                      <Dropdown
                        searchable
                        searchPlaceholder="Search VPCs"
                        options={vpcOptions}
                        value={launchDraft.vpcId}
                        onChange={(value) => handleVpcChange(String(value))}
                        displayValue={launchOptions?.vpcs.find((vpc) => vpc.vpcId === launchDraft.vpcId)?.name || "Select a VPC"}
                        ariaLabel="Choose VPC"
                        className={styles.accountSelect}
                        buttonClassName={styles.accountSelectButton}
                        menuClassName={styles.accountSelectMenu}
                        disabled={!launchOptions || launchOptions.vpcs.length === 0}
                      />
                    </div>

                    <div className={styles.fieldBlock}>
                      <span className={styles.fieldLabel}>Subnet</span>
                      <Dropdown
                        searchable
                        searchPlaceholder="Search subnets"
                        options={subnetOptions}
                        value={launchDraft.subnetId}
                        onChange={(value) => updateLaunchDraft((current) => ({ ...current, subnetId: String(value) }))}
                        displayValue={filteredSubnets.find((subnet) => subnet.subnetId === launchDraft.subnetId)?.name || "Select a subnet"}
                        ariaLabel="Choose subnet"
                        className={styles.accountSelect}
                        buttonClassName={styles.accountSelectButton}
                        menuClassName={styles.accountSelectMenu}
                        disabled={filteredSubnets.length === 0}
                      />
                    </div>

                    <div className={styles.fieldBlock}>
                      <span className={styles.fieldLabel}>Security groups</span>
                      <Dropdown
                        multiple
                        searchable
                        searchPlaceholder="Search security groups"
                        options={securityGroupOptions}
                        value={launchDraft.securityGroupIds}
                        onChange={(value) => updateLaunchDraft((current) => ({
                          ...current,
                          securityGroupIds: Array.isArray(value) ? value.map(String) : [],
                        }))}
                        displayValue={formatSecurityGroupsDisplay(launchDraft.securityGroupIds, launchOptions)}
                        ariaLabel="Choose security groups"
                        className={styles.accountSelect}
                        buttonClassName={styles.accountSelectButton}
                        menuClassName={styles.accountSelectMenu}
                        disabled={filteredSecurityGroups.length === 0}
                      />
                    </div>

                    {advancedMode ? (
                      <label className={styles.launchSwitchRow}>
                        <span className={styles.launchSwitchCopy}>
                          <span className={styles.fieldLabel}>Assign public IPv4</span>
                          <span className={styles.fieldHelpText}>Disabled by default in this wizard to reduce accidental exposure.</span>
                        </span>
                        <Switch
                          checked={Boolean(launchDraft.assignPublicIp)}
                          onCheckedChange={(value) => updateLaunchDraft((current) => ({ ...current, assignPublicIp: value }))}
                        />
                      </label>
                    ) : null}
                  </div>
                ) : null}

                {launchStep === 2 ? (
                  <div className={styles.launchStoragePanel}>
                    <div className={styles.launchStorageCard}>
                      <p className={styles.launchStorageTitle}>Root volume</p>
                      <p className={styles.launchStorageText}>
                        {launchDraft.customAmiId?.trim()
                          ? "Custom AMI defaults will be resolved during validation. You can optionally override the storage settings below."
                          : activePreset
                            ? `${activePreset.label} defaults to ${activePreset.rootVolumeSizeGiB} GiB on ${activePreset.rootVolumeType}.`
                            : "Select an image preset to review the default root volume."}
                      </p>
                    </div>

                    {advancedMode ? (
                      <div className={styles.launchFormGrid}>
                        <Input
                          label="Root volume size (GiB)"
                          type="number"
                          min={1}
                          value={typeof launchDraft.rootVolumeSizeGiB === "number" ? String(launchDraft.rootVolumeSizeGiB) : ""}
                          onChange={(event) => updateLaunchDraft((current) => ({
                            ...current,
                            rootVolumeSizeGiB: event.target.value ? Number(event.target.value) : undefined,
                          }))}
                          placeholder={String(activePreset?.rootVolumeSizeGiB ?? 8)}
                          helperText="Leave blank to keep the AMI or preset default."
                        />

                        <div className={styles.fieldBlock}>
                          <span className={styles.fieldLabel}>Root volume type</span>
                          <Dropdown
                            options={volumeTypeOptions}
                            value={launchDraft.rootVolumeType ?? ""}
                            onChange={(value) => updateLaunchDraft((current) => ({ ...current, rootVolumeType: String(value) }))}
                            displayValue={launchDraft.rootVolumeType || activePreset?.rootVolumeType || "Use AMI default"}
                            ariaLabel="Choose root volume type"
                            className={styles.accountSelect}
                            buttonClassName={styles.accountSelectButton}
                            menuClassName={styles.accountSelectMenu}
                          />
                        </div>

                        <label className={styles.launchSwitchRow}>
                          <span className={styles.launchSwitchCopy}>
                            <span className={styles.fieldLabel}>Delete root volume on termination</span>
                            <span className={styles.fieldHelpText}>Enabled by default to avoid leaving orphaned volumes behind.</span>
                          </span>
                          <Switch
                            checked={launchDraft.deleteOnTermination ?? true}
                            onCheckedChange={(value) => updateLaunchDraft((current) => ({ ...current, deleteOnTermination: value }))}
                          />
                        </label>
                      </div>
                    ) : (
                      <div className={styles.launchReviewGrid}>
                        <div className={styles.launchReviewItem}>
                          <span className={styles.accountMetaLabel}>Size</span>
                          <span className={styles.accountMetaValue}>{activePreset?.rootVolumeSizeGiB ?? 8} GiB</span>
                        </div>
                        <div className={styles.launchReviewItem}>
                          <span className={styles.accountMetaLabel}>Type</span>
                          <span className={styles.accountMetaValue}>{activePreset?.rootVolumeType || "gp3"}</span>
                        </div>
                        <div className={styles.launchReviewItem}>
                          <span className={styles.accountMetaLabel}>Delete on termination</span>
                          <span className={styles.accountMetaValue}>Yes</span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}

                {launchStep === 3 ? (
                  <div className={styles.launchReviewStack}>
                    <div className={styles.launchReviewGrid}>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Name</span>
                        <span className={styles.accountMetaValue}>{launchDraft.name || "Not set"}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Image</span>
                        <span className={styles.accountMetaValue}>{launchDraft.customAmiId?.trim() || activePreset?.label || "Not set"}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Instance type</span>
                        <span className={styles.accountMetaValue}>{launchDraft.instanceType || "Not set"}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Key pair</span>
                        <span className={styles.accountMetaValue}>{launchDraft.keyName || "Not set"}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>VPC</span>
                        <span className={styles.accountMetaValue}>{formatAWSEC2ResourceName(launchOptions?.vpcs.find((item) => item.vpcId === launchDraft.vpcId)?.name ?? "", launchDraft.vpcId)}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Subnet</span>
                        <span className={styles.accountMetaValue}>{formatAWSEC2ResourceName(launchOptions?.subnets.find((item) => item.subnetId === launchDraft.subnetId)?.name ?? "", launchDraft.subnetId)}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Security groups</span>
                        <span className={styles.accountMetaValue}>{formatSecurityGroupsDisplay(launchDraft.securityGroupIds, launchOptions)}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Public IPv4</span>
                        <span className={styles.accountMetaValue}>{launchDraft.assignPublicIp ? "Enabled" : "Disabled"}</span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Root storage</span>
                        <span className={styles.accountMetaValue}>
                          {(launchDraft.rootVolumeSizeGiB ?? activePreset?.rootVolumeSizeGiB ?? 8)} GiB · {launchDraft.rootVolumeType || activePreset?.rootVolumeType || "gp3"}
                        </span>
                      </div>
                      <div className={styles.launchReviewItem}>
                        <span className={styles.accountMetaLabel}>Delete on termination</span>
                        <span className={styles.accountMetaValue}>{launchDraft.deleteOnTermination === false ? "No" : "Yes"}</span>
                      </div>
                    </div>

                    {advancedMode ? (
                      <div className={styles.launchTagEditor}>
                        <div className={styles.launchTagEditorHead}>
                          <div>
                            <p className={styles.launchStorageTitle}>Additional tags</p>
                            <p className={styles.launchStorageText}>The wizard always applies the `Name` tag from the basics step.</p>
                          </div>
                          <Button type="button" variant="outline" size="sm" onClick={addTagRow}>
                            Add tag
                          </Button>
                        </div>
                        {(launchDraft.additionalTags ?? []).length === 0 ? (
                          <p className={styles.fieldHelpText}>No extra tags configured.</p>
                        ) : (
                          <div className={styles.launchTagList}>
                            {(launchDraft.additionalTags ?? []).map((tag, index) => (
                              <div key={`tag-${index}`} className={styles.launchTagRow}>
                                <Input
                                  label="Key"
                                  value={tag.key}
                                  onChange={(event) => updateTagRow(index, "key", event.target.value)}
                                  placeholder="Environment"
                                />
                                <Input
                                  label="Value"
                                  value={tag.value}
                                  onChange={(event) => updateTagRow(index, "value", event.target.value)}
                                  placeholder="production"
                                />
                                <Button type="button" variant="outline" size="sm" onClick={() => removeTagRow(index)}>
                                  Remove
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}

                    <div className={styles.launchValidationPanel}>
                      <div className={styles.launchValidationHead}>
                        <div>
                          <p className={styles.launchStorageTitle}>Validate before launch</p>
                          <p className={styles.launchStorageText}>The core runs an EC2 `DryRun` check before the final launch is enabled.</p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void handleValidateLaunch()}
                          disabled={isValidatingLaunch || isLaunching}
                        >
                          {isValidatingLaunch ? "Validating..." : "Validate configuration"}
                        </Button>
                      </div>

                      {validationResult ? (
                        <div className={styles.launchValidationSuccess}>
                          <p className={styles.launchValidationTitle}>Validation passed</p>
                          <p className={styles.launchStorageText}>
                            {validationResult.summary.imageLabel} · {validationResult.summary.resolvedAmiId}
                          </p>
                          {validationResult.warnings.length > 0 ? (
                            <div className={styles.launchListStack}>
                              {validationResult.warnings.map((warning) => (
                                <p key={warning} className={styles.accountsAlertText}>{warning}</p>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {launchFormError ? (
                  <div className={styles.accountsAlert}>
                    <p className={styles.accountsAlertTitle}>Wizard check</p>
                    <p className={styles.accountsAlertText}>{launchFormError}</p>
                  </div>
                ) : null}

                {launchSubmitError && launchOptions ? (
                  <div className={styles.accountsAlert}>
                    <p className={styles.accountsAlertTitle}>Launch error</p>
                    <p className={styles.accountsAlertText}>{launchSubmitError}</p>
                  </div>
                ) : null}
              </div>

              <div className={styles.launchWizardFooter}>
                <Button type="button" variant="outline" onClick={closeLaunchModal} disabled={isLaunching}>
                  Cancel
                </Button>

                <div className={styles.launchWizardFooterActions}>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleBackStep}
                    disabled={launchStep === 0 || isLaunching}
                  >
                    Back
                  </Button>

                  {launchStep < 3 ? (
                    <Button
                      type="button"
                      onClick={handleNextStep}
                      disabled={isLoadingLaunchOptions || Boolean(launchOptions?.missingRequirements.length)}
                    >
                      Next
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={() => void handleLaunchInstance()}
                      disabled={!validationResult || isLaunching || isValidatingLaunch}
                    >
                      {isLaunching ? "Launching..." : "Launch instance"}
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </AddonModal>
    </div>
  );
}
