import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("lifehubCore", {
  getAppUpdateStatus: () => ipcRenderer.invoke("app:get-update-status"),
  checkForAppUpdates: () => ipcRenderer.invoke("app:check-for-updates"),
  openAppUpdateDownload: () => ipcRenderer.invoke("app:open-update-download"),
  getHealth: () => ipcRenderer.invoke("core:get-health"),
  getDatabaseSchema: () => ipcRenderer.invoke("core:get-db-schema"),
  listRecords: (input?: { kind?: string; limit?: number }) => ipcRenderer.invoke("core:list-records", input),
  getRecordLatest: (input: { kind: string }) => ipcRenderer.invoke("core:get-record-latest", input),
  createRecord: (input: { kind: string; payload: unknown }) => ipcRenderer.invoke("core:create-record", input),
  updateRecord: (input: { id: string; kind: string; payload: unknown }) => ipcRenderer.invoke("core:update-record", input),
  deleteRecord: (input: { id: string }) => ipcRenderer.invoke("core:delete-record", input),
  listFinanceAttachments: (input: { accountId: string; versionId: string; month?: string; q?: string; mode?: string }) => ipcRenderer.invoke("core:list-finance-attachments", input),
  uploadFinanceAttachment: (input: { accountId: string; versionId: string; obligationKey?: string; item?: string; amount?: number; paidDate?: string; plannedDate?: string; fileName: string; fileType: string; fileBase64: string }) => ipcRenderer.invoke("core:upload-finance-attachment", input),
  deleteFinanceAttachment: (input: { attachmentId: string; accountId: string; versionId: string }) => ipcRenderer.invoke("core:delete-finance-attachment", input),
  getFinanceAttachmentDownloadUrl: (input: { attachmentId: string; accountId: string; versionId: string }) => ipcRenderer.invoke("core:get-finance-attachment-download-url", input),
  getFilesConfig: (input: { accountId: string }) => ipcRenderer.invoke("core:get-files-config", input),
  updateFilesConfig: (input: { accountId: string; maxUploadBytes: number }) => ipcRenderer.invoke("core:update-files-config", input),
  listFiles: (input: { accountId: string; folderId?: string; q?: string; tag?: string; favorite?: boolean; type?: string; scope?: string; limit?: number; offset?: number }) => ipcRenderer.invoke("core:list-files", input),
  uploadFile: (input: { accountId: string; folderId?: string; tags?: string[]; favorite?: boolean; fileName: string; fileType: string; fileBase64: string }) => ipcRenderer.invoke("core:upload-file", input),
  getFile: (input: { accountId: string; fileId: string }) => ipcRenderer.invoke("core:get-file", input),
  updateFile: (input: { accountId: string; fileId: string; name?: string; folderId?: string; tags?: string[]; favorite?: boolean }) => ipcRenderer.invoke("core:update-file", input),
  moveFileToTrash: (input: { accountId: string; fileId: string }) => ipcRenderer.invoke("core:move-file-to-trash", input),
  restoreFile: (input: { accountId: string; fileId: string }) => ipcRenderer.invoke("core:restore-file", input),
  deleteFilePermanent: (input: { accountId: string; fileId: string }) => ipcRenderer.invoke("core:delete-file-permanent", input),
  getFileDownloadUrl: (input: { accountId: string; fileId: string }) => ipcRenderer.invoke("core:get-file-download-url", input),
  listFileFolders: (input: { accountId: string; scope?: string }) => ipcRenderer.invoke("core:list-file-folders", input),
  createFileFolder: (input: { accountId: string; name: string; parentId?: string }) => ipcRenderer.invoke("core:create-file-folder", input),
  updateFileFolder: (input: { accountId: string; folderId: string; name?: string; parentId?: string }) => ipcRenderer.invoke("core:update-file-folder", input),
  moveFileFolderToTrash: (input: { accountId: string; folderId: string }) => ipcRenderer.invoke("core:move-file-folder-to-trash", input),
  restoreFileFolder: (input: { accountId: string; folderId: string }) => ipcRenderer.invoke("core:restore-file-folder", input),
  deleteFileFolderPermanent: (input: { accountId: string; folderId: string }) => ipcRenderer.invoke("core:delete-file-folder-permanent", input),
  emptyFilesTrash: (input: { accountId: string }) => ipcRenderer.invoke("core:empty-files-trash", input),
  listAWSConnections: (input: { accountId: string }) => ipcRenderer.invoke("core:list-aws-connections", input),
  listAWSEC2Instances: (input: { accountId: string; connectionId: string }) => ipcRenderer.invoke("core:list-aws-ec2-instances", input),
  listAWSEC2LaunchOptions: (input: { accountId: string; connectionId: string }) => ipcRenderer.invoke("core:list-aws-ec2-launch-options", input),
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
    additionalTags?: Array<{ key: string; value: string }>;
  }) => ipcRenderer.invoke("core:validate-aws-ec2-launch", input),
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
    additionalTags?: Array<{ key: string; value: string }>;
  }) => ipcRenderer.invoke("core:launch-aws-ec2-instance", input),
  createAWSConnection: (input: { accountId: string; label: string; expectedAccountId?: string; primaryRegion: string; accessKeyId: string; secretAccessKey: string }) => ipcRenderer.invoke("core:create-aws-connection", input),
  updateAWSConnection: (input: { accountId: string; connectionId: string; label: string; expectedAccountId?: string; primaryRegion: string; accessKeyId?: string; secretAccessKey?: string }) => ipcRenderer.invoke("core:update-aws-connection", input),
  deleteAWSConnection: (input: { accountId: string; connectionId: string }) => ipcRenderer.invoke("core:delete-aws-connection", input),
  validateAWSConnection: (input: { accountId: string; connectionId: string }) => ipcRenderer.invoke("core:validate-aws-connection", input),
  syncAppleReminders: () => ipcRenderer.invoke("integrations:apple-reminders-sync"),
  listMacOSPorts: (input?: { protocol?: "tcp" | "udp" | "both" }) => ipcRenderer.invoke("integrations:macos-ports-list", input),
  getMacOSUsage: () => ipcRenderer.invoke("integrations:macos-usage-get"),
  getMeta: () => ipcRenderer.invoke("core:get-meta"),
});
