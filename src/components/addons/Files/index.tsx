import {
  ChangeEvent,
  FormEvent,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  IconDots,
  IconFile,
  IconFolder,
  IconFolderPlus,
  IconPhoto,
  IconSearch,
  IconSettings,
  IconStar,
  IconTrash,
  IconTrashX,
  IconUpload,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/Button";
import { ContextMenu, type ContextMenuOption, useContextMenu } from "@/components/ui/ContextMenu";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { Switch } from "@/components/ui/Switch";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import {
  createFileFolder,
  deleteFileFolderPermanent,
  deleteFilePermanent,
  emptyFilesTrash,
  getFinanceAttachmentDownloadUrl,
  getFileDownloadUrl,
  getFilesConfig,
  getLatestCoreRecord,
  listFinanceAttachments,
  listFileFolders,
  listFiles,
  moveFileFolderToTrash,
  moveFileToTrash,
  restoreFile,
  restoreFileFolder,
  updateFile,
  updateFileFolder,
  updateFilesConfig,
  uploadFile,
  type FinanceAttachmentRecord,
  type FileFolderRecord,
  type FileScope,
  type FileItemRecord,
  type FilesConfigV1,
  type FilesTypeFilter,
} from "@/lib/core-client";
import styles from "./index.module.css";

type UploadForm = {
  file: File | null;
  folderId: string;
  tags: string;
  favorite: boolean;
};

type FolderForm = {
  name: string;
  parentId: string;
};

type FileEditForm = {
  name: string;
  folderId: string;
  tags: string;
  favorite: boolean;
};

type ConfirmDialog = {
  type:
    | "trash-file"
    | "delete-file"
    | "trash-folder"
    | "delete-folder"
    | "empty-trash";
  id?: string;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
};

type FolderTreeNode = {
  folder: FileFolderRecord;
  children: FolderTreeNode[];
};

type FilesModuleFilter = "files" | "finances";

type DisplayItem =
  | { source: "files"; id: string; file: FileItemRecord }
  | { source: "finances"; id: string; attachment: FinanceAttachmentRecord };

type FilesContextPayload =
  | { type: "folder"; folder: FileFolderRecord }
  | { type: "file"; file: FileItemRecord }
  | { type: "finance-attachment"; attachment: FinanceAttachmentRecord };

function toDateTimeLabel(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let next = value;
  let unitIndex = 0;
  while (next >= 1024 && unitIndex < units.length - 1) {
    next /= 1024;
    unitIndex += 1;
  }
  return `${next.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function mbToBytes(valueMb: number) {
  return Math.round(valueMb * 1024 * 1024);
}

function bytesToMb(valueBytes: number) {
  return valueBytes / (1024 * 1024);
}

function normalizeTagsInput(raw: string) {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const chunk of raw.split(",")) {
    const value = chunk.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(value);
  }
  return list;
}

function tagsToInput(tags: string[]) {
  return tags.join(", ");
}

function folderIsDeleted(folder: FileFolderRecord) {
  return folder.meta.deletedAt.trim().length > 0;
}

function folderHasDeletedAncestor(folderId: string, map: Map<string, FileFolderRecord>) {
  let current = folderId.trim();
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current)) break;
    seen.add(current);
    const folder = map.get(current);
    if (!folder) return false;
    if (folderIsDeleted(folder)) return true;
    current = folder.meta.parentId.trim();
  }
  return false;
}

function buildFolderTree(rows: FileFolderRecord[], scope: FileScope): FolderTreeNode[] {
  const map = new Map<string, FileFolderRecord>();
  for (const row of rows) {
    map.set(row.meta.folderId, row);
  }

  const visible = rows.filter((row) => {
    const deleted = folderIsDeleted(row);
    const deletedAncestor = folderHasDeletedAncestor(row.meta.parentId, map);
    if (scope === "trash") {
      return deleted || deletedAncestor;
    }
    if (scope === "all") {
      return true;
    }
    return !deleted && !deletedAncestor;
  });

  const nodeMap = new Map<string, FolderTreeNode>();
  for (const folder of visible) {
    nodeMap.set(folder.meta.folderId, { folder, children: [] });
  }

  const roots: FolderTreeNode[] = [];
  for (const node of nodeMap.values()) {
    const parentId = node.folder.meta.parentId.trim();
    if (!parentId || !nodeMap.has(parentId)) {
      roots.push(node);
      continue;
    }
    nodeMap.get(parentId)?.children.push(node);
  }

  const sortNodes = (nodes: FolderTreeNode[]) => {
    nodes.sort((left, right) => left.folder.meta.name.localeCompare(right.folder.meta.name));
    for (const node of nodes) {
      sortNodes(node.children);
    }
  };
  sortNodes(roots);

  return roots;
}

function fileIsImage(file: FileItemRecord) {
  return file.meta.mimeType.toLowerCase().startsWith("image/");
}

function fileInTrash(file: FileItemRecord) {
  return file.meta.deletedAt.trim().length > 0;
}

function asCoreError(error: string) {
  switch (error) {
    case "file-too-large":
      return "File is larger than the configured upload limit.";
    case "unsupported-file-type":
      return "Unsupported file type. Allowed: images and documents.";
    case "folder-not-found":
      return "Folder not found.";
    case "folder-in-trash":
      return "This folder is in Trash. Restore it first.";
    default:
      return error;
  }
}

function parseFinanceVersionIds(payload: unknown) {
  const ids = new Set<string>();
  if (!payload || typeof payload !== "object") {
    return ["default"];
  }

  const raw = payload as {
    activeVersionId?: unknown;
    defaultVersionId?: unknown;
    versions?: Array<{ id?: unknown }>;
  };

  if (Array.isArray(raw.versions)) {
    for (const version of raw.versions) {
      const id = String(version?.id ?? "").trim();
      if (id) ids.add(id);
    }
  }

  const activeVersionId = String(raw.activeVersionId ?? "").trim();
  if (activeVersionId) ids.add(activeVersionId);
  const defaultVersionId = String(raw.defaultVersionId ?? "").trim();
  if (defaultVersionId) ids.add(defaultVersionId);

  if (ids.size === 0) {
    ids.add("default");
  }
  return Array.from(ids);
}

export function FilesAddon() {
  const { userEmail } = useAuth();

  const [accountId, setAccountId] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");

  const [files, setFiles] = useState<FileItemRecord[]>([]);
  const [financeAttachments, setFinanceAttachments] = useState<FinanceAttachmentRecord[]>([]);
  const [folders, setFolders] = useState<FileFolderRecord[]>([]);
  const [filesConfig, setFilesConfig] = useState<FilesConfigV1 | null>(null);

  const [scope, setScope] = useState<FileScope>("active");
  const [selectedFolderId, setSelectedFolderId] = useState("");
  const [moduleFilter, setModuleFilter] = useState<FilesModuleFilter>("files");
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState<FilesTypeFilter>("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  const [reloadToken, setReloadToken] = useState(0);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadForm, setUploadForm] = useState<UploadForm>({
    file: null,
    folderId: "",
    tags: "",
    favorite: false,
  });

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [createFolderForm, setCreateFolderForm] = useState<FolderForm>({ name: "", parentId: "" });

  const [editFolderOpen, setEditFolderOpen] = useState(false);
  const [editFolderTarget, setEditFolderTarget] = useState<FileFolderRecord | null>(null);
  const [editFolderForm, setEditFolderForm] = useState<FolderForm>({ name: "", parentId: "" });

  const [editFileOpen, setEditFileOpen] = useState(false);
  const [editFileTarget, setEditFileTarget] = useState<FileItemRecord | null>(null);
  const [editFileForm, setEditFileForm] = useState<FileEditForm>({
    name: "",
    folderId: "",
    tags: "",
    favorite: false,
  });

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [maxUploadMb, setMaxUploadMb] = useState("10");

  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog | null>(null);
  const [dropFolderId, setDropFolderId] = useState("");
  const {
    state: contextMenuState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<FilesContextPayload>();

  const activeFolders = useMemo(() => {
    const map = new Map<string, FileFolderRecord>();
    for (const row of folders) {
      map.set(row.meta.folderId, row);
    }

    return folders.filter((row) => {
      if (folderIsDeleted(row)) return false;
      return !folderHasDeletedAncestor(row.meta.parentId, map);
    });
  }, [folders]);

  const folderTree = useMemo(() => buildFolderTree(folders, scope), [folders, scope]);
  const isRootView = moduleFilter === "files" && scope === "active" && !selectedFolderId && !favoritesOnly;
  const rootFolders = useMemo(() => {
    const rows = activeFolders.filter((folder) => folder.meta.parentId.trim() === "");
    rows.sort((left, right) => left.meta.name.localeCompare(right.meta.name));
    return rows;
  }, [activeFolders]);

  const folderOptions = useMemo(() => {
    const options = [{ value: "", label: "Root" }];
    const ordered = [...activeFolders].sort((a, b) => a.meta.name.localeCompare(b.meta.name));
    for (const folder of ordered) {
      options.push({ value: folder.meta.folderId, label: folder.meta.name });
    }
    return options;
  }, [activeFolders]);

  const filteredTagOptions = useMemo(() => {
    if (moduleFilter !== "files") {
      return [{ value: "", label: "All tags" }];
    }
    const seen = new Set<string>();
    const options: Array<{ value: string; label: string }> = [{ value: "", label: "All tags" }];
    const source = isRootView ? files.filter((file) => file.meta.folderId.trim() === "") : files;
    for (const file of source) {
      for (const tag of file.meta.tags) {
        const normalized = tag.trim().toLowerCase();
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        options.push({ value: tag, label: tag });
      }
    }
    return options;
  }, [files, isRootView, moduleFilter]);

  const visibleFiles = useMemo(() => {
    if (moduleFilter !== "files") return [];
    if (!isRootView) return files;
    return files.filter((file) => file.meta.folderId.trim() === "");
  }, [files, isRootView, moduleFilter]);

  const visibleFinanceAttachments = useMemo(() => {
    if (moduleFilter !== "finances") return [];
    return financeAttachments.filter((attachment) => {
      if (typeFilter === "images" && !attachment.meta.mimeType.toLowerCase().startsWith("image/")) {
        return false;
      }
      if (typeFilter === "documents" && attachment.meta.mimeType.toLowerCase().startsWith("image/")) {
        return false;
      }
      return true;
    });
  }, [financeAttachments, moduleFilter, typeFilter]);

  const displayItems = useMemo<DisplayItem[]>(() => {
    if (moduleFilter === "finances") {
      return visibleFinanceAttachments.map((attachment) => ({
        source: "finances",
        id: `fin:${attachment.meta.versionId}:${attachment.meta.attachmentId}`,
        attachment,
      }));
    }
    return visibleFiles.map((file) => ({
      source: "files",
      id: `files:${file.meta.fileId}`,
      file,
    }));
  }, [moduleFilter, visibleFiles, visibleFinanceAttachments]);

  const refresh = useCallback(() => {
    setReloadToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function resolveAccount() {
      if (!userEmail) {
        if (cancelled) return;
        setAccountId("");
        setFiles([]);
        setFinanceAttachments([]);
        setFolders([]);
        setFilesConfig(null);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      const nextAccount = await hashAccountId(userEmail).catch(() => "anon");
      if (cancelled) return;
      setAccountId(nextAccount);
    }

    void resolveAccount();

    return () => {
      cancelled = true;
    };
  }, [userEmail]);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!accountId) {
        return;
      }

      setError("");
      setIsLoading(true);

      const [configResult, foldersResult] = await Promise.all([
        getFilesConfig({ accountId }),
        listFileFolders({ accountId, scope: "all" }),
      ]);

      if (cancelled) return;

      if (configResult.ok) {
        setFilesConfig(configResult.data.config);
        setMaxUploadMb(String(Math.max(1, Math.round(bytesToMb(configResult.data.config.maxUploadBytes)))));
      } else {
        setError(`Could not load files settings: ${configResult.error}`);
      }

      if (foldersResult.ok) {
        setFolders(foldersResult.data.records);
      } else {
        setError(`Could not load folders: ${foldersResult.error}`);
      }

      setIsLoading(false);
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [accountId, reloadToken]);

  useEffect(() => {
    let cancelled = false;

    async function loadFilesData() {
      if (!accountId) return;
      setError("");
      setIsLoading(true);

      if (moduleFilter === "files") {
        const result = await listFiles({
          accountId,
          folderId: selectedFolderId || undefined,
          q: search.trim() || undefined,
          tag: tagFilter.trim() || undefined,
          favorite: favoritesOnly ? true : undefined,
          type: typeFilter,
          scope,
          limit: 250,
        });

        if (cancelled) return;

        if (!result.ok) {
          setError(`Could not load files: ${result.error}`);
          setIsLoading(false);
          return;
        }

        setFiles(result.data.records);
        setFinanceAttachments([]);
        setIsLoading(false);
        return;
      }

      setFiles([]);

      const indexResult = await getLatestCoreRecord<unknown>(`finance.index.v2:${accountId}`);
      let versionIds: string[] = [];
      if (indexResult.ok) {
        versionIds = parseFinanceVersionIds(indexResult.data.record.payload);
      } else {
        versionIds = ["default"];
      }

      const attachments: FinanceAttachmentRecord[] = [];
      for (const versionId of versionIds) {
        const response = await listFinanceAttachments({
          accountId,
          versionId,
          q: search.trim() || undefined,
        });
        if (response.ok) {
          attachments.push(...response.data.records);
        }
      }

      const deduped = new Map<string, FinanceAttachmentRecord>();
      for (const item of attachments) {
        deduped.set(`${item.meta.versionId}:${item.meta.attachmentId}`, item);
      }
      const ordered = Array.from(deduped.values()).sort((left, right) =>
        String(right.meta.uploadedAt).localeCompare(String(left.meta.uploadedAt))
      );

      if (cancelled) return;
      setFinanceAttachments(ordered);

      setIsLoading(false);
    }

    void loadFilesData();

    return () => {
      cancelled = true;
    };
  }, [accountId, moduleFilter, scope, selectedFolderId, search, tagFilter, typeFilter, favoritesOnly, reloadToken]);

  useEffect(() => {
    setDropFolderId("");
  }, [moduleFilter, scope, selectedFolderId]);

  const handleUploadSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!accountId) return;
    if (!uploadForm.file) {
      setError("Please select a file to upload.");
      return;
    }

    setIsBusy(true);
    setError("");

    const result = await uploadFile({
      accountId,
      file: uploadForm.file,
      folderId: uploadForm.folderId || undefined,
      tags: normalizeTagsInput(uploadForm.tags),
      favorite: uploadForm.favorite,
    });

    setIsBusy(false);

    if (!result.ok) {
      setError(`Could not upload file: ${asCoreError(result.error)}`);
      return;
    }

    setUploadOpen(false);
    setUploadForm({ file: null, folderId: "", tags: "", favorite: false });
    refresh();
  };

  const handleCreateFolderSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!accountId) return;

    const name = createFolderForm.name.trim();
    if (!name) {
      setError("Folder name is required.");
      return;
    }

    setIsBusy(true);
    setError("");
    const result = await createFileFolder({
      accountId,
      name,
      parentId: createFolderForm.parentId || undefined,
    });
    setIsBusy(false);

    if (!result.ok) {
      setError(`Could not create folder: ${asCoreError(result.error)}`);
      return;
    }

    setCreateFolderOpen(false);
    setCreateFolderForm({ name: "", parentId: "" });
    refresh();
  };

  const handleEditFolderSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!accountId || !editFolderTarget) return;

    const name = editFolderForm.name.trim();
    if (!name) {
      setError("Folder name is required.");
      return;
    }

    setIsBusy(true);
    setError("");
    const result = await updateFileFolder({
      accountId,
      folderId: editFolderTarget.meta.folderId,
      name,
      parentId: editFolderForm.parentId || "",
    });
    setIsBusy(false);

    if (!result.ok) {
      setError(`Could not update folder: ${asCoreError(result.error)}`);
      return;
    }

    setEditFolderOpen(false);
    setEditFolderTarget(null);
    refresh();
  };

  const handleEditFileSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!accountId || !editFileTarget) return;

    const name = editFileForm.name.trim();
    if (!name) {
      setError("File name is required.");
      return;
    }

    setIsBusy(true);
    setError("");
    const result = await updateFile({
      accountId,
      fileId: editFileTarget.meta.fileId,
      name,
      folderId: editFileForm.folderId,
      tags: normalizeTagsInput(editFileForm.tags),
      favorite: editFileForm.favorite,
    });
    setIsBusy(false);

    if (!result.ok) {
      setError(`Could not update file: ${asCoreError(result.error)}`);
      return;
    }

    setEditFileOpen(false);
    setEditFileTarget(null);
    refresh();
  };

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!accountId) return;

    const mb = Number(maxUploadMb);
    if (!Number.isFinite(mb) || mb <= 0) {
      setError("Enter a valid size in MB.");
      return;
    }

    setIsBusy(true);
    setError("");
    const result = await updateFilesConfig({
      accountId,
      maxUploadBytes: mbToBytes(mb),
    });
    setIsBusy(false);

    if (!result.ok) {
      setError(`Could not update files settings: ${asCoreError(result.error)}`);
      return;
    }

    setFilesConfig(result.data.config);
    setMaxUploadMb(String(Math.max(1, Math.round(bytesToMb(result.data.config.maxUploadBytes)))));
    setSettingsOpen(false);
  };

  const handleOpenFile = async (file: FileItemRecord, download = false) => {
    if (!accountId) return;
    const result = await getFileDownloadUrl({ accountId, fileId: file.meta.fileId });
    if (!result.ok) {
      setError(`Could not open file: ${result.error}`);
      return;
    }

    if (download) {
      const link = document.createElement("a");
      link.href = result.data.url;
      link.download = file.meta.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }

    window.open(result.data.url, "_blank", "noopener,noreferrer");
  };

  const handleUploadFilesToFolder = useCallback(async (folderId: string, filesToUpload: File[]) => {
    if (!accountId || filesToUpload.length === 0) return;

    setIsBusy(true);
    setError("");

    let uploadedCount = 0;
    let firstError = "";

    for (const file of filesToUpload) {
      const result = await uploadFile({
        accountId,
        file,
        folderId: folderId || undefined,
        tags: [],
        favorite: false,
      });
      if (result.ok) {
        uploadedCount += 1;
        continue;
      }
      if (!firstError) {
        firstError = `${file.name}: ${asCoreError(result.error)}`;
      }
    }

    setIsBusy(false);

    if (uploadedCount > 0) {
      refresh();
    }

    if (firstError) {
      const prefix = uploadedCount > 0
        ? `Uploaded ${uploadedCount}/${filesToUpload.length}. `
        : "Could not upload files. ";
      setError(`${prefix}${firstError}`);
    }
  }, [accountId, refresh]);

  const handleOpenFinanceAttachment = async (attachment: FinanceAttachmentRecord, download = false) => {
    if (!accountId) return;
    const result = await getFinanceAttachmentDownloadUrl({
      accountId,
      versionId: attachment.meta.versionId,
      attachmentId: attachment.meta.attachmentId,
    });
    if (!result.ok) {
      setError(`Could not open finance attachment: ${result.error}`);
      return;
    }

    const fileName = attachment.meta.fileName || attachment.meta.item || "attachment.bin";
    if (download) {
      const link = document.createElement("a");
      link.href = result.data.url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }

    window.open(result.data.url, "_blank", "noopener,noreferrer");
  };

  const runConfirmAction = async () => {
    if (!confirmDialog || !accountId) return;

    setIsBusy(true);
    setError("");
    let success = true;
    let nextError = "";

    if (confirmDialog.type === "trash-file" && confirmDialog.id) {
      const result = await moveFileToTrash({ accountId, fileId: confirmDialog.id });
      success = result.ok;
      nextError = result.ok ? "" : result.error;
    } else if (confirmDialog.type === "delete-file" && confirmDialog.id) {
      const result = await deleteFilePermanent({ accountId, fileId: confirmDialog.id });
      success = result.ok;
      nextError = result.ok ? "" : result.error;
    } else if (confirmDialog.type === "trash-folder" && confirmDialog.id) {
      const result = await moveFileFolderToTrash({ accountId, folderId: confirmDialog.id });
      success = result.ok;
      nextError = result.ok ? "" : result.error;
    } else if (confirmDialog.type === "delete-folder" && confirmDialog.id) {
      const result = await deleteFileFolderPermanent({ accountId, folderId: confirmDialog.id });
      success = result.ok;
      nextError = result.ok ? "" : result.error;
    } else if (confirmDialog.type === "empty-trash") {
      const result = await emptyFilesTrash({ accountId });
      success = result.ok;
      nextError = result.ok ? "" : result.error;
    }

    setIsBusy(false);

    if (!success) {
      setError(`Could not complete action: ${asCoreError(nextError)}`);
      return;
    }

    setConfirmDialog(null);
    refresh();
  };

  const handleFileAction = async (file: FileItemRecord, action: string) => {
    if (!accountId) return;

    if (action === "preview") {
      await handleOpenFile(file, false);
      return;
    }

    if (action === "download") {
      await handleOpenFile(file, true);
      return;
    }

    if (action === "edit") {
      setEditFileTarget(file);
      setEditFileForm({
        name: file.meta.name,
        folderId: file.meta.folderId,
        tags: tagsToInput(file.meta.tags),
        favorite: file.meta.favorite,
      });
      setEditFileOpen(true);
      return;
    }

    if (action === "toggle-favorite") {
      const result = await updateFile({
        accountId,
        fileId: file.meta.fileId,
        favorite: !file.meta.favorite,
      });
      if (!result.ok) {
        setError(`Could not update file: ${asCoreError(result.error)}`);
      } else {
        refresh();
      }
      return;
    }

    if (action === "restore") {
      const result = await restoreFile({ accountId, fileId: file.meta.fileId });
      if (!result.ok) {
        setError(`Could not restore file: ${asCoreError(result.error)}`);
      } else {
        refresh();
      }
      return;
    }

    if (action === "trash") {
      setConfirmDialog({
        type: "trash-file",
        id: file.meta.fileId,
        title: "Move file to Trash",
        description: `Move "${file.meta.name}" to Trash?`,
        confirmLabel: "Move to Trash",
      });
      return;
    }

    if (action === "delete") {
      setConfirmDialog({
        type: "delete-file",
        id: file.meta.fileId,
        title: "Delete file permanently",
        description: `Delete "${file.meta.name}" permanently? This cannot be undone.`,
        confirmLabel: "Delete permanently",
        destructive: true,
      });
    }
  };

  const handleFinanceAttachmentAction = async (attachment: FinanceAttachmentRecord, action: string) => {
    if (action === "preview") {
      await handleOpenFinanceAttachment(attachment, false);
      return;
    }

    if (action === "download") {
      await handleOpenFinanceAttachment(attachment, true);
    }
  };

  const handleFolderAction = async (folder: FileFolderRecord, action: string) => {
    if (!accountId) return;

    if (action === "edit") {
      setEditFolderTarget(folder);
      setEditFolderForm({
        name: folder.meta.name,
        parentId: folder.meta.parentId,
      });
      setEditFolderOpen(true);
      return;
    }

    if (action === "restore") {
      const result = await restoreFileFolder({
        accountId,
        folderId: folder.meta.folderId,
      });
      if (!result.ok) {
        setError(`Could not restore folder: ${asCoreError(result.error)}`);
      } else {
        refresh();
      }
      return;
    }

    if (action === "trash") {
      setConfirmDialog({
        type: "trash-folder",
        id: folder.meta.folderId,
        title: "Move folder to Trash",
        description: `Move "${folder.meta.name}" and its full tree to Trash?`,
        confirmLabel: "Move to Trash",
      });
      return;
    }

    if (action === "delete") {
      setConfirmDialog({
        type: "delete-folder",
        id: folder.meta.folderId,
        title: "Delete folder permanently",
        description: `Delete "${folder.meta.name}" and all its content permanently?`,
        confirmLabel: "Delete permanently",
        destructive: true,
      });
    }
  };

  const handleOpenFolder = (folderId: string) => {
    setScope("active");
    setSelectedFolderId(folderId);
    setFavoritesOnly(false);
  };

  const handleSelectModule = (next: FilesModuleFilter) => {
    setModuleFilter(next);
    setScope("active");
    setSelectedFolderId("");
    setFavoritesOnly(false);
    setTagFilter("");
  };

  const buildFolderActions = (folder: FileFolderRecord): ContextMenuOption[] => {
    const inTrash = folderIsDeleted(folder);
    if (inTrash) {
      return [
        { value: "restore", label: "Restore" },
        { value: "delete", label: "Delete permanently", destructive: true },
      ];
    }
    return [
      { value: "edit", label: "Edit" },
      { value: "trash", label: "Move to Trash" },
    ];
  };

  const buildDisplayItemActions = (item: DisplayItem): ContextMenuOption[] => {
    if (item.source === "files") {
      const inTrash = fileInTrash(item.file);
      const isImage = fileIsImage(item.file);
      if (inTrash) {
        return [
          { value: "restore", label: "Restore" },
          { value: "delete", label: "Delete permanently", destructive: true },
        ];
      }
      return [
        ...(isImage ? [{ value: "preview", label: "Preview" }] : []),
        { value: "download", label: "Download" },
        { value: "edit", label: "Edit" },
        { value: "toggle-favorite", label: item.file.meta.favorite ? "Remove favorite" : "Add favorite" },
        { value: "trash", label: "Move to Trash" },
      ];
    }

    const isImage = item.attachment.meta.mimeType.toLowerCase().startsWith("image/");
    return [
      ...(isImage ? [{ value: "preview", label: "Preview" }] : []),
      { value: "download", label: "Download" },
    ];
  };

  const handleOpenFolderContextMenu = (event: ReactMouseEvent, folder: FileFolderRecord) => {
    openContextMenu(event, buildFolderActions(folder), {
      type: "folder",
      folder,
    });
  };

  const handleOpenDisplayItemContextMenu = (event: ReactMouseEvent, item: DisplayItem) => {
    const options = buildDisplayItemActions(item);
    if (item.source === "files") {
      openContextMenu(event, options, {
        type: "file",
        file: item.file,
      });
      return;
    }
    openContextMenu(event, options, {
      type: "finance-attachment",
      attachment: item.attachment,
    });
  };

  const handleContextMenuAction = (action: string, payload: FilesContextPayload) => {
    if (payload.type === "folder") {
      void handleFolderAction(payload.folder, action);
      return;
    }

    if (payload.type === "file") {
      void handleFileAction(payload.file, action);
      return;
    }

    void handleFinanceAttachmentAction(payload.attachment, action);
  };

  const canDropUploadInFolders = moduleFilter === "files" && scope !== "trash";

  const handleFolderDragOver = (
    event: ReactDragEvent<HTMLElement>,
    folder: FileFolderRecord,
  ) => {
    if (!canDropUploadInFolders || folderIsDeleted(folder) || isBusy) return;
    const fileCount = event.dataTransfer?.files?.length ?? 0;
    if (fileCount <= 0) return;

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropFolderId(folder.meta.folderId);
  };

  const handleFolderDragLeave = (event: ReactDragEvent<HTMLElement>, folderId: string) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && event.currentTarget.contains(nextTarget)) return;
    setDropFolderId((prev) => (prev === folderId ? "" : prev));
  };

  const handleFolderDropUpload = async (
    event: ReactDragEvent<HTMLElement>,
    folder: FileFolderRecord,
  ) => {
    event.preventDefault();
    if (!canDropUploadInFolders || folderIsDeleted(folder) || isBusy) return;
    setDropFolderId("");

    const droppedFiles = Array.from(event.dataTransfer.files ?? []);
    if (droppedFiles.length === 0) return;

    await handleUploadFilesToFolder(folder.meta.folderId, droppedFiles);
  };

  const renderFolderTree = (nodes: FolderTreeNode[], depth = 0) => {
    return nodes.map((node) => {
      const folder = node.folder;
      const selected = selectedFolderId === folder.meta.folderId;
      const actions = buildFolderActions(folder);
      const folderDropActive = dropFolderId === folder.meta.folderId;

      return (
        <div key={folder.meta.folderId} className={styles.folderNode}>
          <div
            className={`${styles.folderRow} ${selected ? styles.folderRowSelected : ""} ${folderDropActive ? styles.folderRowDropTarget : ""}`}
            style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}
            onContextMenu={(event) => handleOpenFolderContextMenu(event, folder)}
            onDragOver={(event) => handleFolderDragOver(event, folder)}
            onDragLeave={(event) => handleFolderDragLeave(event, folder.meta.folderId)}
            onDrop={(event) => {
              void handleFolderDropUpload(event, folder);
            }}
          >
            <button
              type="button"
              className={styles.folderButton}
              onClick={() => {
                handleOpenFolder(folder.meta.folderId);
              }}
            >
              <IconFolder className={styles.folderIcon} />
              <span className={styles.folderLabel}>{folder.meta.name}</span>
            </button>
            <Dropdown
              className={styles.folderActions}
              buttonClassName={styles.actionButton}
              displayValue={<IconDots size={14} />}
              ariaLabel="Folder actions"
              position="right"
              hideCaret
              showCheckIcon={false}
              value={null}
              options={actions}
              onChange={(value) => {
                void handleFolderAction(folder, String(value));
              }}
            />
          </div>
          {node.children.length > 0 && renderFolderTree(node.children, depth + 1)}
        </div>
      );
    });
  };

  const typeFilterOptions = [
    { value: "all", label: "All types" },
    { value: "images", label: "Images" },
    { value: "documents", label: "Documents" },
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerMeta}>
          <h1 className={styles.title}>Files</h1>
          <p className={styles.subtitle}>Encrypted files, folders, and trash management.</p>
        </div>
        <div className={styles.headerActions}>
          <Button
            type="button"
            variant="outline"
            iconLeft={<IconSettings size={16} />}
            onClick={() => setSettingsOpen(true)}
            disabled={moduleFilter !== "files"}
          >
            Settings
          </Button>
          <Button
            type="button"
            variant="outline"
            iconLeft={<IconFolderPlus size={16} />}
            onClick={() => setCreateFolderOpen(true)}
            disabled={moduleFilter !== "files" || scope === "trash"}
          >
            New folder
          </Button>
          <Button
            type="button"
            iconLeft={<IconUpload size={16} />}
            onClick={() => setUploadOpen(true)}
            disabled={moduleFilter !== "files" || scope === "trash"}
          >
            Upload
          </Button>
        </div>
      </header>

      <div className={styles.shell}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarInner}>
            <div className={styles.sidebarSection}>
              <p className={styles.sidebarSectionTitle}>Module</p>
              <Dropdown
                className={styles.moduleDropdown}
                value={moduleFilter}
                options={[
                  { value: "files", label: "Files" },
                  { value: "finances", label: "Finances" },
                ]}
                onChange={(value) => handleSelectModule(String(value) as FilesModuleFilter)}
              />
            </div>

            <div className={styles.sidebarSection}>
              <p className={styles.sidebarSectionTitle}>Shortcuts</p>
              <button
                type="button"
                className={`${styles.sidebarShortcut} ${isRootView ? styles.sidebarShortcutActive : ""}`}
                onClick={() => {
                  setModuleFilter("files");
                  setScope("active");
                  setSelectedFolderId("");
                  setFavoritesOnly(false);
                }}
              >
                Root
              </button>
              <button
                type="button"
                className={`${styles.sidebarShortcut} ${moduleFilter === "files" && scope === "active" && favoritesOnly ? styles.sidebarShortcutActive : ""}`}
                onClick={() => {
                  setModuleFilter("files");
                  setScope("active");
                  setSelectedFolderId("");
                  setFavoritesOnly(true);
                }}
              >
                <IconStar size={14} />
                Favorites
              </button>
              <button
                type="button"
                className={`${styles.sidebarShortcut} ${moduleFilter === "files" && scope === "trash" ? styles.sidebarShortcutActive : ""}`}
                onClick={() => {
                  setModuleFilter("files");
                  setScope("trash");
                  setSelectedFolderId("");
                  setFavoritesOnly(false);
                }}
              >
                <IconTrash size={14} />
                Trash
              </button>
            </div>

            <div className={styles.sidebarSection}>
              <p className={styles.sidebarSectionTitle}>{scope === "trash" ? "Trash folders" : "Folders"}</p>
              {moduleFilter === "files" ? (
                <div className={styles.folderTree}>{renderFolderTree(folderTree)}</div>
              ) : (
                <p className={styles.sidebarMuted}>Folders are available in the Files module view.</p>
              )}
            </div>
          </div>
        </aside>

        <section className={styles.content}>
          <div className={styles.toolbar}>
            <div className={styles.filtersGrid}>
              <div className={styles.searchWrap}>
                <IconSearch className={styles.searchIcon} />
                <input
                  className={styles.searchInput}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search files"
                />
              </div>

              <Dropdown
                className={styles.filterDropdown}
                value={typeFilter}
                options={typeFilterOptions}
                onChange={(value) => setTypeFilter(String(value) as FilesTypeFilter)}
              />

              <Dropdown
                className={styles.filterDropdown}
                value={tagFilter}
                options={filteredTagOptions}
                onChange={(value) => setTagFilter(String(value))}
                disabled={moduleFilter !== "files"}
              />
            </div>

            <div className={styles.toolbarActions}>
              {moduleFilter === "files" && scope === "trash" && (
                <Button
                  type="button"
                  variant="destructive"
                  iconLeft={<IconTrashX size={14} />}
                  onClick={() => setConfirmDialog({
                    type: "empty-trash",
                    title: "Empty Trash",
                    description: "Delete everything currently in Trash permanently?",
                    confirmLabel: "Empty Trash",
                    destructive: true,
                  })}
                >
                  Empty Trash
                </Button>
              )}
            </div>
          </div>

          {moduleFilter === "files" && filesConfig && (
            <p className={styles.limitHint}>
              Max upload size: {formatBytes(filesConfig.maxUploadBytes)}
            </p>
          )}

          {error && (
            <p className={styles.errorText}>{error}</p>
          )}

          {!isLoading && moduleFilter === "files" && isRootView && rootFolders.length > 0 && (
            <section className={styles.rootFoldersSection}>
              <p className={styles.rootFoldersTitle}>Root folders</p>
              <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 ${styles.rootFoldersGrid}`}>
                {rootFolders.map((folder) => (
                  <article
                    key={`root-folder-${folder.meta.folderId}`}
                    className={`${styles.rootFolderCard} ${dropFolderId === folder.meta.folderId ? styles.rootFolderCardDropTarget : ""}`}
                    onContextMenu={(event) => handleOpenFolderContextMenu(event, folder)}
                    onDragOver={(event) => handleFolderDragOver(event, folder)}
                    onDragLeave={(event) => handleFolderDragLeave(event, folder.meta.folderId)}
                    onDrop={(event) => {
                      void handleFolderDropUpload(event, folder);
                    }}
                  >
                    <button
                      type="button"
                      className={styles.rootFolderButton}
                      onClick={() => handleOpenFolder(folder.meta.folderId)}
                    >
                      <span className={styles.rootFolderIconWrap}>
                        <IconFolder className={styles.rootFolderIcon} />
                      </span>
                      <span className={styles.rootFolderName}>{folder.meta.name}</span>
                    </button>
                    <Dropdown
                      className={styles.rootFolderActions}
                      buttonClassName={styles.actionButton}
                      displayValue={<IconDots size={16} />}
                      ariaLabel="Root folder actions"
                      position="right"
                      hideCaret
                      showCheckIcon={false}
                      value={null}
                      options={buildFolderActions(folder)}
                      onChange={(value) => {
                        void handleFolderAction(folder, String(value));
                      }}
                    />
                  </article>
                ))}
              </div>
            </section>
          )}

          {isLoading ? (
            <p className={styles.infoText}>
              {moduleFilter === "finances" ? "Loading finance attachments..." : "Loading files..."}
            </p>
          ) : displayItems.length === 0 && !(moduleFilter === "files" && isRootView && rootFolders.length > 0) ? (
            <div className={styles.emptyState}>
              <IconFile className={styles.emptyIcon} />
              <p className={styles.emptyTitle}>
                {moduleFilter === "finances"
                  ? "No finance attachments found"
                  : moduleFilter === "files" && isRootView
                    ? "No root items found"
                    : "No files found"}
              </p>
              <p className={styles.emptySubtitle}>
                {moduleFilter === "finances"
                  ? "Attach files in Finances and they will appear here."
                  : moduleFilter === "files" && isRootView
                  ? "This root is empty. Create a folder or upload a file."
                  : "Try changing filters or upload a new file."}
              </p>
            </div>
          ) : (
            <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 ${styles.filesGrid}`}>
              {displayItems.map((item) => {
                const isFilesItem = item.source === "files";
                const isImage = isFilesItem
                  ? fileIsImage(item.file)
                  : item.attachment.meta.mimeType.toLowerCase().startsWith("image/");
                const itemName = isFilesItem
                  ? item.file.meta.name
                  : (item.attachment.meta.fileName || item.attachment.meta.item || "Finance attachment");
                const itemSize = isFilesItem ? item.file.meta.size : item.attachment.meta.size;
                const itemUpdatedAt = isFilesItem ? item.file.meta.updatedAt : item.attachment.meta.uploadedAt;
                const itemTags = isFilesItem ? item.file.meta.tags : [item.attachment.meta.item].filter(Boolean);
                const options = buildDisplayItemActions(item);

                return (
                  <article
                    key={item.id}
                    className={styles.fileCard}
                    onContextMenu={(event) => handleOpenDisplayItemContextMenu(event, item)}
                  >
                    <div className={styles.fileCardHead}>
                      <div className={styles.fileCardIconWrap}>
                        {isImage ? <IconPhoto className={styles.fileCardIcon} /> : <IconFile className={styles.fileCardIcon} />}
                      </div>
                      <Dropdown
                        className={styles.cardActionMenu}
                        buttonClassName={styles.actionButton}
                        displayValue={<IconDots size={16} />}
                        ariaLabel="File actions"
                        position="right"
                        hideCaret
                        showCheckIcon={false}
                        value={null}
                        options={options}
                        onChange={(value) => {
                          if (isFilesItem) {
                            void handleFileAction(item.file, String(value));
                            return;
                          }
                          void handleFinanceAttachmentAction(item.attachment, String(value));
                        }}
                      />
                    </div>
                    <p className={styles.fileCardName}>{itemName}</p>
                    <p className={styles.fileCardMeta}>{formatBytes(itemSize)} • {toDateTimeLabel(itemUpdatedAt)}</p>
                    {itemTags.length > 0 && (
                      <div className={styles.tagsWrap}>
                        {itemTags.map((tag) => (
                          <span key={`${item.id}-${tag}`} className={styles.tagChip}>{tag}</span>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <ContextMenu
        state={contextMenuState}
        onClose={closeContextMenu}
        onSelect={handleContextMenuAction}
      />

      <AddonModal open={uploadOpen} onClose={() => setUploadOpen(false)} title="Upload file" size="md">
        <form className={styles.modalForm} onSubmit={handleUploadSubmit}>
          <div className={styles.fieldStack}>
            <span className={styles.fieldLabel}>File</span>
            <input
              className={styles.fileInput}
              type="file"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setUploadForm((prev) => ({ ...prev, file: event.target.files?.[0] ?? null }));
              }}
            />
          </div>

          <div className={styles.fieldStack}>
            <span className={styles.fieldLabel}>Folder</span>
            <Dropdown
              value={uploadForm.folderId}
              options={folderOptions}
              onChange={(value) => setUploadForm((prev) => ({ ...prev, folderId: String(value) }))}
            />
          </div>

          <Input
            label="Tags"
            placeholder="invoice, travel, insurance"
            value={uploadForm.tags}
            onChange={(event) => setUploadForm((prev) => ({ ...prev, tags: event.target.value }))}
          />

          <div className={styles.switchRow}>
            <span className={styles.switchLabel}>Favorite</span>
            <Switch
              checked={uploadForm.favorite}
              onCheckedChange={(checked) => setUploadForm((prev) => ({ ...prev, favorite: checked }))}
            />
          </div>

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isBusy}>Upload</Button>
          </div>
        </form>
      </AddonModal>

      <AddonModal open={createFolderOpen} onClose={() => setCreateFolderOpen(false)} title="New folder" size="md">
        <form className={styles.modalForm} onSubmit={handleCreateFolderSubmit}>
          <Input
            label="Folder name"
            value={createFolderForm.name}
            onChange={(event) => setCreateFolderForm((prev) => ({ ...prev, name: event.target.value }))}
            placeholder="Trips 2026"
          />

          <div className={styles.fieldStack}>
            <span className={styles.fieldLabel}>Parent folder</span>
            <Dropdown
              value={createFolderForm.parentId}
              options={folderOptions}
              onChange={(value) => setCreateFolderForm((prev) => ({ ...prev, parentId: String(value) }))}
            />
          </div>

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={() => setCreateFolderOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isBusy}>Create</Button>
          </div>
        </form>
      </AddonModal>

      <AddonModal open={editFolderOpen} onClose={() => setEditFolderOpen(false)} title="Edit folder" size="md">
        <form className={styles.modalForm} onSubmit={handleEditFolderSubmit}>
          <Input
            label="Folder name"
            value={editFolderForm.name}
            onChange={(event) => setEditFolderForm((prev) => ({ ...prev, name: event.target.value }))}
            placeholder="Folder"
          />

          <div className={styles.fieldStack}>
            <span className={styles.fieldLabel}>Parent folder</span>
            <Dropdown
              value={editFolderForm.parentId}
              options={folderOptions.filter((option) => String(option.value) !== editFolderTarget?.meta.folderId)}
              onChange={(value) => setEditFolderForm((prev) => ({ ...prev, parentId: String(value) }))}
            />
          </div>

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={() => setEditFolderOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isBusy}>Save</Button>
          </div>
        </form>
      </AddonModal>

      <AddonModal open={editFileOpen} onClose={() => setEditFileOpen(false)} title="Edit file" size="md">
        <form className={styles.modalForm} onSubmit={handleEditFileSubmit}>
          <Input
            label="File name"
            value={editFileForm.name}
            onChange={(event) => setEditFileForm((prev) => ({ ...prev, name: event.target.value }))}
            placeholder="File name"
          />

          <div className={styles.fieldStack}>
            <span className={styles.fieldLabel}>Folder</span>
            <Dropdown
              value={editFileForm.folderId}
              options={folderOptions}
              onChange={(value) => setEditFileForm((prev) => ({ ...prev, folderId: String(value) }))}
            />
          </div>

          <Input
            label="Tags"
            value={editFileForm.tags}
            onChange={(event) => setEditFileForm((prev) => ({ ...prev, tags: event.target.value }))}
            placeholder="invoice, trip"
          />

          <div className={styles.switchRow}>
            <span className={styles.switchLabel}>Favorite</span>
            <Switch
              checked={editFileForm.favorite}
              onCheckedChange={(checked) => setEditFileForm((prev) => ({ ...prev, favorite: checked }))}
            />
          </div>

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={() => setEditFileOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isBusy}>Save</Button>
          </div>
        </form>
      </AddonModal>

      <AddonModal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Files settings" size="md">
        <form className={styles.modalForm} onSubmit={handleSaveSettings}>
          <Input
            label="Max upload size (MB)"
            type="number"
            min={1}
            max={100}
            step={1}
            value={maxUploadMb}
            onChange={(event) => setMaxUploadMb(event.target.value)}
          />
          <p className={styles.infoText}>Allowed range: 1 MB to 100 MB.</p>
          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isBusy}>Save</Button>
          </div>
        </form>
      </AddonModal>

      <AddonModal open={Boolean(confirmDialog)} onClose={() => setConfirmDialog(null)} title={confirmDialog?.title ?? "Confirm"} size="sm">
        {confirmDialog && (
          <div className={styles.confirmContent}>
            <p className={styles.confirmText}>{confirmDialog.description}</p>
            <div className={styles.modalActions}>
              <Button type="button" variant="outline" onClick={() => setConfirmDialog(null)}>Cancel</Button>
              <Button
                type="button"
                variant={confirmDialog.destructive ? "destructive" : "default"}
                onClick={() => { void runConfirmAction(); }}
                disabled={isBusy}
              >
                {confirmDialog.confirmLabel}
              </Button>
            </div>
          </div>
        )}
      </AddonModal>
    </div>
  );
}
