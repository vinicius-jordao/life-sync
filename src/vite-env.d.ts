/// <reference types="vite/client" />

type CoreHealthPayload = {
  status: string;
  mode: string;
  encryption: string;
  sync: string;
  coreVersion: string;
  currentTime: string;
  deviceScoped: boolean;
};

type CoreHealthResult =
  | { ok: true; data: CoreHealthPayload }
  | { ok: false; error: string };

type CoreDatabaseSchemaPayload = {
  storage: string;
  dataDir: string;
  databasePath: string;
  generatedAt: string;
  tables: Array<{
    name: string;
    rowCount: number;
    columns: Array<{
      name: string;
      type: string;
      notNull: boolean;
      defaultValue: string;
      primaryKey: boolean;
    }>;
    indexes: Array<{
      name: string;
      unique: boolean;
      origin: string;
    }>;
  }>;
};

type AppUpdateStatusPayload = {
  state: "idle" | "checking" | "available" | "unavailable" | "error" | "disabled";
  configured: boolean;
  currentVersion: string;
  latestVersion: string;
  downloadUrl: string;
  notes: string;
  publishedAt: string;
  checkedAt: string;
  channel: string;
  manifestUrl: string;
  error: string;
};

type AWSConnectionSummaryPayload = {
  id: string;
  label: string;
  expectedAccountId: string;
  resolvedAccountId: string;
  primaryRegion: string;
  authMode: "access_keys";
  connectionStatus: "unknown" | "valid" | "invalid";
  callerArn: string;
  userId: string;
  lastValidatedAt: string;
  lastValidationError: string;
  accessKeyIdLast4: string;
  createdAt: string;
  updatedAt: string;
};

type AWSEC2InstanceSummaryPayload = {
  connectionId: string;
  connectionLabel: string;
  instanceId: string;
  name: string;
  state: string;
  instanceType: string;
  availabilityZone: string;
  privateIpAddress: string;
  publicIpAddress: string;
  vpcId: string;
  subnetId: string;
  architecture: string;
  platform: string;
  launchTime: string;
};

type AWSEC2ImagePresetPayload = {
  id: string;
  label: string;
  description: string;
  amiId: string;
  architecture: string;
  platform: string;
  rootDeviceName: string;
  rootVolumeSizeGiB: number;
  rootVolumeType: string;
};

type AWSEC2InstanceTypeOptionPayload = {
  value: string;
  label: string;
  summary: string;
  architecture: string;
  hourlyPriceUSD?: number;
};

type AWSEC2KeyPairOptionPayload = {
  keyName: string;
  keyType: string;
  fingerprint: string;
};

type AWSEC2VpcOptionPayload = {
  vpcId: string;
  name: string;
  cidrBlock: string;
  isDefault: boolean;
};

type AWSEC2SubnetOptionPayload = {
  subnetId: string;
  vpcId: string;
  name: string;
  availabilityZone: string;
  cidrBlock: string;
  mapPublicIpOnLaunch: boolean;
};

type AWSEC2SecurityGroupOptionPayload = {
  groupId: string;
  vpcId: string;
  groupName: string;
  description: string;
};

type AWSEC2TagInputPayload = {
  key: string;
  value: string;
};

interface Window {
  lifehubCore?: {
    getAppUpdateStatus: () => Promise<{ ok: true; data: AppUpdateStatusPayload } | { ok: false; error: string }>;
    checkForAppUpdates: () => Promise<{ ok: true; data: AppUpdateStatusPayload } | { ok: false; error: string }>;
    openAppUpdateDownload: () => Promise<{ ok: true; data: { opened: boolean } } | { ok: false; error: string }>;
    getHealth: () => Promise<CoreHealthResult>;
    getDatabaseSchema: () => Promise<{ ok: true; data: CoreDatabaseSchemaPayload } | { ok: false; error: string }>;
    listRecords: (input?: { kind?: string; limit?: number }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getRecordLatest: (input: { kind: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    createRecord: (input: { kind: string; payload: unknown }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    updateRecord: (input: { id: string; kind: string; payload: unknown }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    deleteRecord: (input: { id: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    listFinanceAttachments: (input: { accountId: string; versionId: string; month?: string; q?: string; mode?: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    uploadFinanceAttachment: (input: { accountId: string; versionId: string; obligationKey?: string; item?: string; amount?: number; paidDate?: string; plannedDate?: string; fileName: string; fileType: string; fileBase64: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    deleteFinanceAttachment: (input: { attachmentId: string; accountId: string; versionId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getFinanceAttachmentDownloadUrl: (input: { attachmentId: string; accountId: string; versionId: string }) => Promise<{ ok: true; data: string } | { ok: false; error: string }>;
    getFilesConfig: (input: { accountId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    updateFilesConfig: (input: { accountId: string; maxUploadBytes: number }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    listFiles: (input: { accountId: string; folderId?: string; q?: string; tag?: string; favorite?: boolean; type?: string; scope?: string; limit?: number; offset?: number }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    uploadFile: (input: { accountId: string; folderId?: string; tags?: string[]; favorite?: boolean; fileName: string; fileType: string; fileBase64: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getFile: (input: { accountId: string; fileId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    updateFile: (input: { accountId: string; fileId: string; name?: string; folderId?: string; tags?: string[]; favorite?: boolean }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    moveFileToTrash: (input: { accountId: string; fileId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    restoreFile: (input: { accountId: string; fileId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    deleteFilePermanent: (input: { accountId: string; fileId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getFileDownloadUrl: (input: { accountId: string; fileId: string }) => Promise<{ ok: true; data: string } | { ok: false; error: string }>;
    listFileFolders: (input: { accountId: string; scope?: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    createFileFolder: (input: { accountId: string; name: string; parentId?: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    updateFileFolder: (input: { accountId: string; folderId: string; name?: string; parentId?: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    moveFileFolderToTrash: (input: { accountId: string; folderId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    restoreFileFolder: (input: { accountId: string; folderId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    deleteFileFolderPermanent: (input: { accountId: string; folderId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    emptyFilesTrash: (input: { accountId: string }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    listAWSConnections: (input: { accountId: string }) => Promise<{ ok: true; data: { connections: AWSConnectionSummaryPayload[]; count: number } } | { ok: false; error: string }>;
    listAWSEC2Instances: (input: { accountId: string; connectionId: string }) => Promise<{ ok: true; data: { connection: AWSConnectionSummaryPayload; instances: AWSEC2InstanceSummaryPayload[]; count: number } } | { ok: false; error: string }>;
    listAWSEC2LaunchOptions: (input: { accountId: string; connectionId: string }) => Promise<{ ok: true; data: {
      connection: AWSConnectionSummaryPayload;
      region: string;
      imagePresets: AWSEC2ImagePresetPayload[];
      instanceTypes: AWSEC2InstanceTypeOptionPayload[];
      keyPairs: AWSEC2KeyPairOptionPayload[];
      vpcs: AWSEC2VpcOptionPayload[];
      subnets: AWSEC2SubnetOptionPayload[];
      securityGroups: AWSEC2SecurityGroupOptionPayload[];
      missingRequirements: string[];
      warnings: string[];
    } } | { ok: false; error: string }>;
    validateAWSEC2Launch: (input: {
      accountId: string;
      connectionId: string;
      name: string;
      imagePresetId?: string;
      customAmiId?: string;
      instanceType: string;
      keyName: string;
      vpcId: string;
      subnetId: string;
      securityGroupIds: string[];
      assignPublicIp?: boolean;
      rootVolumeSizeGiB?: number;
      rootVolumeType?: string;
      deleteOnTermination?: boolean;
      additionalTags?: AWSEC2TagInputPayload[];
    }) => Promise<{ ok: true; data: {
      connection: AWSConnectionSummaryPayload;
      region: string;
      warnings: string[];
      summary: {
        name: string;
        region: string;
        imageLabel: string;
        resolvedAmiId: string;
        instanceType: string;
        keyName: string;
        vpcId: string;
        subnetId: string;
        securityGroupIds: string[];
        assignPublicIp: boolean;
        rootVolumeSizeGiB: number;
        rootVolumeType: string;
        deleteOnTermination: boolean;
        tags: AWSEC2TagInputPayload[];
      };
    } } | { ok: false; error: string }>;
    launchAWSEC2Instance: (input: {
      accountId: string;
      connectionId: string;
      name: string;
      imagePresetId?: string;
      customAmiId?: string;
      instanceType: string;
      keyName: string;
      vpcId: string;
      subnetId: string;
      securityGroupIds: string[];
      assignPublicIp?: boolean;
      rootVolumeSizeGiB?: number;
      rootVolumeType?: string;
      deleteOnTermination?: boolean;
      additionalTags?: AWSEC2TagInputPayload[];
    }) => Promise<{ ok: true; data: {
      reservationId: string;
      instanceId: string;
      instance: AWSEC2InstanceSummaryPayload;
    } } | { ok: false; error: string }>;
    createAWSConnection: (input: { accountId: string; label: string; expectedAccountId?: string; primaryRegion: string; accessKeyId: string; secretAccessKey: string }) => Promise<{ ok: true; data: { connection: AWSConnectionSummaryPayload } } | { ok: false; error: string }>;
    updateAWSConnection: (input: { accountId: string; connectionId: string; label: string; expectedAccountId?: string; primaryRegion: string; accessKeyId?: string; secretAccessKey?: string }) => Promise<{ ok: true; data: { connection: AWSConnectionSummaryPayload } } | { ok: false; error: string }>;
    deleteAWSConnection: (input: { accountId: string; connectionId: string }) => Promise<{ ok: true; data: { ok: boolean } } | { ok: false; error: string }>;
    validateAWSConnection: (input: { accountId: string; connectionId: string }) => Promise<{ ok: true; data: { connection: AWSConnectionSummaryPayload } } | { ok: false; error: string }>;
    syncAppleReminders: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    listMacOSPorts: (input?: { protocol?: "tcp" | "udp" | "both" }) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getMacOSUsage: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;
    getMeta: () => Promise<{
      url: string;
      port: string;
      managed: boolean;
      runtime: string;
    }>;
  };
}
