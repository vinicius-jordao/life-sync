import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  IconArchive,
  IconClock,
  IconDots,
  IconPaperclip,
  IconPinned,
  IconPlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Switch } from "@/components/ui/Switch";
import { ContextMenu, type ContextMenuOption, useContextMenu } from "@/components/ui/ContextMenu";
import { Dropdown } from "@/components/ui/Dropdown";
import { AddonModal } from "@/components/addons/shared/AddonModal";
import { useAuth } from "@/hooks/use-auth";
import { hashAccountId } from "@/features/finances/utils";
import {
  createCoreRecord,
  getLatestCoreRecord,
  updateCoreRecord,
} from "@/lib/core-client";
import { MODULE_CATALOG } from "@/modules/registry";
import styles from "./index.module.css";

type StorageMode = "core" | "local";
type NoteAttachmentKind = "image" | "file";
type NoteBlockType = "paragraph" | "h1" | "h2" | "h3" | "quote" | "bullet" | "todo" | "divider" | "image" | "file";

type NoteAttachment = {
  id: string;
  kind: NoteAttachmentKind;
  name: string;
  mime: string;
  size: number;
  dataUrl: string;
  createdAt: string;
};

type NoteBlock = {
  id: string;
  type: NoteBlockType;
  text: string;
  checked: boolean;
  attachment: NoteAttachment | null;
};

type NoteItem = {
  id: string;
  title: string;
  tags: string[];
  linkedAddonIds: string[];
  session: string;
  pinned: boolean;
  archived: boolean;
  blocks: NoteBlock[];
  createdAt: string;
  updatedAt: string;
};

type NotesState = {
  schemaVersion: 1 | 2 | 3;
  accountId: string;
  notes: NoteItem[];
  updatedAt: string;
};

type NoteFormState = {
  title: string;
  tagsText: string;
  linkedAddonIds: string[];
  session: string;
  pinned: boolean;
  archived: boolean;
};

type NoteSection = {
  key: string;
  title: string;
  notes: NoteItem[];
  order: number;
};

type PendingBlockUpload = {
  blockId: string;
  kind: NoteAttachmentKind;
};

type NotesContextPayload = {
  note: NoteItem;
};

type SlashState = {
  blockId: string;
  query: string;
};

type SlashCommand = {
  id: NoteBlockType;
  label: string;
  description: string;
  keywords: string;
  uploadKind?: NoteAttachmentKind;
};

const CORE_KIND_PREFIX = "notes.state.v1:";
const LOCAL_STORAGE_KEY_PREFIX = "lifehub-notes-local-v1:";
const DEFAULT_SESSION = "General";
const MAX_TITLE_LENGTH = 140;
const MAX_BLOCK_TEXT_LENGTH = 2000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_BLOCKS_PER_NOTE = 500;
const MIN_BLOCK_TEXTAREA_HEIGHT = 30;

const ALLOWED_ADDON_IDS = new Set(MODULE_CATALOG.map((addon) => addon.id));
const moduleOptions = MODULE_CATALOG.map((addon) => ({
  value: addon.id,
  label: addon.name,
}));

const BLOCK_TYPE_OPTIONS = [
  { value: "paragraph", label: "Paragraph" },
  { value: "h1", label: "Heading 1" },
  { value: "h2", label: "Heading 2" },
  { value: "h3", label: "Heading 3" },
  { value: "quote", label: "Quote" },
  { value: "bullet", label: "Bullet" },
  { value: "todo", label: "Todo" },
  { value: "divider", label: "Divider" },
  { value: "image", label: "Image" },
  { value: "file", label: "File" },
] as const;

const SLASH_COMMANDS: SlashCommand[] = [
  {
    id: "paragraph",
    label: "Paragraph",
    description: "Standard text block.",
    keywords: "text paragraph p",
  },
  {
    id: "h1",
    label: "Heading 1",
    description: "Large section title.",
    keywords: "title heading h1",
  },
  {
    id: "h2",
    label: "Heading 2",
    description: "Medium section title.",
    keywords: "subtitle heading h2",
  },
  {
    id: "h3",
    label: "Heading 3",
    description: "Small section title.",
    keywords: "small heading h3",
  },
  {
    id: "quote",
    label: "Quote",
    description: "Callout quote style.",
    keywords: "quote callout",
  },
  {
    id: "bullet",
    label: "Bullet list",
    description: "Single bullet line block.",
    keywords: "bullet list ul",
  },
  {
    id: "todo",
    label: "Todo",
    description: "Checkbox task block.",
    keywords: "todo task checkbox",
  },
  {
    id: "divider",
    label: "Divider",
    description: "Horizontal divider.",
    keywords: "divider line hr",
  },
  {
    id: "image",
    label: "Image",
    description: "Upload an image block.",
    keywords: "image photo media",
    uploadKind: "image",
  },
  {
    id: "file",
    label: "File",
    description: "Upload a file block.",
    keywords: "file attachment document",
    uploadKind: "file",
  },
];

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

function isRecordNotFound(error: string) {
  return error.includes("record-not-found");
}

function isCoreUnavailable(error: string) {
  return error.includes("core-unreachable") || error.includes("core-request-failed");
}

function normalizeStringArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  const dedup = new Set<string>();
  const next: string[] = [];
  for (const item of value) {
    const parsed = String(item ?? "").trim();
    if (!parsed) continue;
    const key = parsed.toLowerCase();
    if (dedup.has(key)) continue;
    dedup.add(key);
    next.push(parsed);
  }
  return next;
}

function normalizeLinkedAddonIds(value: unknown) {
  const source = normalizeStringArray(value);
  return source.filter((id) => ALLOWED_ADDON_IDS.has(id));
}

function parseTags(input: string) {
  const parts = input
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const dedup = new Set<string>();
  const tags: string[] = [];
  for (const tag of parts) {
    const key = tag.toLowerCase();
    if (dedup.has(key)) continue;
    dedup.add(key);
    tags.push(tag);
  }
  return tags;
}

function normalizeTags(value: unknown) {
  if (typeof value === "string") {
    return parseTags(value);
  }
  return normalizeStringArray(value);
}

function toTagsText(tags: string[]) {
  return tags.join(", ");
}

function plainTextFromHtml(html: string) {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function createBlock(type: NoteBlockType, text = "", attachment: NoteAttachment | null = null): NoteBlock {
  return {
    id: uid("note-block"),
    type,
    text: text.slice(0, MAX_BLOCK_TEXT_LENGTH),
    checked: false,
    attachment,
  };
}

function ensureBlocks(blocks: NoteBlock[]) {
  if (blocks.length > 0) return blocks.slice(0, MAX_BLOCKS_PER_NOTE);
  return [createBlock("paragraph")];
}

function isTextBlockType(type: NoteBlockType) {
  return type === "paragraph"
    || type === "h1"
    || type === "h2"
    || type === "h3"
    || type === "quote"
    || type === "bullet"
    || type === "todo";
}

function normalizeAttachment(value: unknown): NoteAttachment | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<NoteAttachment>;
  const dataUrl = String(raw.dataUrl ?? "").trim();
  if (!dataUrl.startsWith("data:")) return null;

  const mime = String(raw.mime ?? "application/octet-stream").trim() || "application/octet-stream";
  const name = String(raw.name ?? "Attachment").trim() || "Attachment";
  const kindSource = String(raw.kind ?? "").trim().toLowerCase();
  const kind: NoteAttachmentKind = kindSource === "image" || mime.startsWith("image/") ? "image" : "file";

  return {
    id: String(raw.id ?? "").trim() || uid("note-asset"),
    kind,
    name: name.slice(0, 180),
    mime,
    size: Number(raw.size ?? 0) > 0 ? Number(raw.size) : 0,
    dataUrl,
    createdAt: String(raw.createdAt ?? "").trim() || nowIso(),
  };
}

function normalizeAttachments(value: unknown) {
  if (!Array.isArray(value)) return [];
  const result: NoteAttachment[] = [];
  for (const item of value) {
    const next = normalizeAttachment(item);
    if (!next) continue;
    result.push(next);
  }
  return result;
}

function normalizeBlock(value: unknown): NoteBlock | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<NoteBlock>;
  const id = String(raw.id ?? "").trim() || uid("note-block");
  const typeRaw = String(raw.type ?? "paragraph").trim().toLowerCase();

  const allowed: NoteBlockType[] = [
    "paragraph",
    "h1",
    "h2",
    "h3",
    "quote",
    "bullet",
    "todo",
    "divider",
    "image",
    "file",
  ];
  const type = (allowed.includes(typeRaw as NoteBlockType) ? typeRaw : "paragraph") as NoteBlockType;
  const text = String(raw.text ?? "").slice(0, MAX_BLOCK_TEXT_LENGTH);
  const attachment = normalizeAttachment(raw.attachment);

  if (type === "image" || type === "file") {
    if (!attachment) {
      return {
        id,
        type,
        text: "",
        checked: false,
        attachment: null,
      };
    }

    return {
      id,
      type,
      text: "",
      checked: false,
      attachment: {
        ...attachment,
        kind: type === "image" ? "image" : "file",
      },
    };
  }

  if (type === "divider") {
    return {
      id,
      type,
      text: "",
      checked: false,
      attachment: null,
    };
  }

  return {
    id,
    type,
    text,
    checked: type === "todo" ? Boolean(raw.checked) : false,
    attachment: null,
  };
}

function normalizeBlocks(value: unknown) {
  if (!Array.isArray(value)) return [];
  const blocks: NoteBlock[] = [];
  for (const item of value) {
    const next = normalizeBlock(item);
    if (!next) continue;
    blocks.push(next);
    if (blocks.length >= MAX_BLOCKS_PER_NOTE) break;
  }
  return ensureBlocks(blocks);
}

function legacyToBlocks(contentHtml: string, attachments: NoteAttachment[]) {
  const legacyText = plainTextFromHtml(contentHtml);
  const lines = legacyText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const blocks: NoteBlock[] = lines.length > 0
    ? lines.map((line) => createBlock("paragraph", line))
    : [createBlock("paragraph")];

  for (const attachment of attachments) {
    blocks.push(createBlock(attachment.kind === "image" ? "image" : "file", "", attachment));
    if (blocks.length >= MAX_BLOCKS_PER_NOTE) {
      break;
    }
  }

  return ensureBlocks(blocks);
}

function deriveTitleFromBlocks(blocks: NoteBlock[]) {
  for (const block of blocks) {
    if (isTextBlockType(block.type)) {
      const text = block.text.trim();
      if (text) return text.slice(0, MAX_TITLE_LENGTH);
      continue;
    }

    if ((block.type === "image" || block.type === "file") && block.attachment?.name) {
      return block.attachment.name.slice(0, MAX_TITLE_LENGTH);
    }
  }

  return "Untitled note";
}

function normalizeNote(value: unknown): NoteItem | null {
  if (!value || typeof value !== "object") return null;

  const raw = value as Partial<NoteItem> & {
    content?: string;
    contentHtml?: string;
    attachments?: unknown;
    blocks?: unknown;
  };

  const legacyText = String(raw.content ?? "").trim();
  const legacyHtml = String(raw.contentHtml ?? "").trim();
  const contentHtml = legacyHtml || (legacyText ? `<p>${legacyText.replace(/\n/g, "<br />")}</p>` : "");
  const legacyAttachments = normalizeAttachments(raw.attachments);

  const parsedBlocks = normalizeBlocks(raw.blocks);
  const blocks = Array.isArray(raw.blocks)
    ? parsedBlocks
    : legacyToBlocks(contentHtml, legacyAttachments);

  const titleInput = String(raw.title ?? "").trim();
  const title = (titleInput || deriveTitleFromBlocks(blocks)).slice(0, MAX_TITLE_LENGTH);

  return {
    id: String(raw.id ?? "").trim() || uid("note"),
    title: title || "Untitled note",
    tags: normalizeTags(raw.tags),
    linkedAddonIds: normalizeLinkedAddonIds(raw.linkedAddonIds),
    session: String(raw.session ?? "").trim() || DEFAULT_SESSION,
    pinned: Boolean(raw.pinned),
    archived: Boolean(raw.archived),
    blocks: ensureBlocks(blocks),
    createdAt: String(raw.createdAt ?? "").trim() || nowIso(),
    updatedAt: String(raw.updatedAt ?? "").trim() || nowIso(),
  };
}

function sortNotes(notes: NoteItem[]) {
  return [...notes].sort((a, b) => {
    if (a.archived !== b.archived) return a.archived ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt.localeCompare(a.updatedAt);
    return a.title.localeCompare(b.title);
  });
}

function normalizeNotesPayload(value: unknown, accountId: string): NotesState {
  if (!value || typeof value !== "object") {
    return {
      schemaVersion: 3,
      accountId,
      notes: [],
      updatedAt: nowIso(),
    };
  }

  const raw = value as Partial<NotesState>;
  const notes = Array.isArray(raw.notes)
    ? raw.notes
      .map((note) => normalizeNote(note))
      .filter((note): note is NoteItem => Boolean(note))
    : [];

  return {
    schemaVersion: 3,
    accountId,
    notes: sortNotes(notes),
    updatedAt: String(raw.updatedAt ?? "").trim() || nowIso(),
  };
}

function readLocalState(accountId: string) {
  try {
    const raw = localStorage.getItem(localStorageKey(accountId));
    if (!raw) return null;
    return normalizeNotesPayload(JSON.parse(raw), accountId);
  } catch {
    return null;
  }
}

function writeLocalState(state: NotesState) {
  localStorage.setItem(localStorageKey(state.accountId), JSON.stringify(state));
}

function toDateTimeLabel(dateTime: string) {
  if (!dateTime) return "No activity";
  const parsed = new Date(dateTime);
  if (Number.isNaN(parsed.getTime())) return dateTime;
  return parsed.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toSidebarTimeLabel(dateTime: string) {
  if (!dateTime) return "--:--";
  const parsed = new Date(dateTime);
  if (Number.isNaN(parsed.getTime())) return "--:--";
  return parsed.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function defaultFormState(): NoteFormState {
  return {
    title: "",
    tagsText: "",
    linkedAddonIds: [],
    session: DEFAULT_SESSION,
    pinned: false,
    archived: false,
  };
}

function toArrayValue(value: string | number | Array<string | number>) {
  if (Array.isArray(value)) return value.map((item) => String(item));
  return [String(value)];
}

function parseIsoDate(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function toDayStart(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayDiffFromToday(date: Date, now: Date) {
  const startA = toDayStart(now).getTime();
  const startB = toDayStart(date).getTime();
  return Math.floor((startA - startB) / 86_400_000);
}

function toMonthTitle(date: Date, now: Date) {
  const sameYear = date.getFullYear() === now.getFullYear();
  if (sameYear) {
    return date.toLocaleDateString("pt-BR", { month: "long" });
  }
  return date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
}

function getTimelineSectionMeta(dateValue: string, now: Date) {
  const parsed = parseIsoDate(dateValue);
  if (!parsed) {
    return {
      key: "unknown",
      title: "No date",
      order: 9999,
    };
  }

  const diff = dayDiffFromToday(parsed, now);
  if (diff <= 0) {
    return {
      key: "today",
      title: "Today",
      order: 0,
    };
  }

  if (diff === 1) {
    return {
      key: "yesterday",
      title: "Yesterday",
      order: 1,
    };
  }

  if (diff <= 7) {
    return {
      key: "previous-7-days",
      title: "Previous 7 Days",
      order: 2,
    };
  }

  if (diff <= 30) {
    return {
      key: "previous-30-days",
      title: "Previous 30 Days",
      order: 3,
    };
  }

  const monthKey = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}`;
  const monthOrder = 100 + ((now.getFullYear() - parsed.getFullYear()) * 12 + (now.getMonth() - parsed.getMonth()));
  return {
    key: `month-${monthKey}`,
    title: toMonthTitle(parsed, now),
    order: monthOrder,
  };
}

function formatBytes(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function moveBlockBefore(blocks: NoteBlock[], sourceId: string, targetId: string) {
  const sourceIndex = blocks.findIndex((block) => block.id === sourceId);
  const targetIndex = blocks.findIndex((block) => block.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return blocks;

  const next = [...blocks];
  const [source] = next.splice(sourceIndex, 1);
  const adjustedTarget = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
  next.splice(adjustedTarget, 0, source);
  return next;
}

function moveBlockToEnd(blocks: NoteBlock[], sourceId: string) {
  const sourceIndex = blocks.findIndex((block) => block.id === sourceId);
  if (sourceIndex < 0 || sourceIndex === blocks.length - 1) return blocks;

  const next = [...blocks];
  const [source] = next.splice(sourceIndex, 1);
  next.push(source);
  return next;
}

function stripSlashPrefix(text: string) {
  const trimmedStart = text.trimStart();
  if (!trimmedStart.startsWith("/")) return text;
  return trimmedStart.replace(/^\/[^\s]*\s*/, "");
}

function extractSlashQuery(text: string) {
  const trimmedStart = text.trimStart();
  if (!trimmedStart.startsWith("/")) return null;
  return trimmedStart.slice(1).trim().toLowerCase();
}

function matchesSlashCommand(command: SlashCommand, query: string) {
  if (!query) return true;
  const haystack = `${command.label} ${command.description} ${command.keywords}`.toLowerCase();
  return haystack.includes(query);
}

function fileDragHasFiles(event: DragEvent<HTMLElement>) {
  const types = Array.from(event.dataTransfer.types || []);
  return types.includes("Files");
}

async function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

async function buildAttachmentFromFile(file: File, forcedKind?: NoteAttachmentKind): Promise<NoteAttachment> {
  const dataUrl = await readFileAsDataUrl(file);
  const kind: NoteAttachmentKind = forcedKind ?? (file.type.startsWith("image/") ? "image" : "file");

  return {
    id: uid("note-asset"),
    kind,
    name: file.name || (kind === "image" ? "Image" : "Attachment"),
    mime: file.type || (kind === "image" ? "image/*" : "application/octet-stream"),
    size: file.size,
    dataUrl,
    createdAt: nowIso(),
  };
}

function blockPlaceholder(type: NoteBlockType) {
  if (type === "h1") return "Heading 1";
  if (type === "h2") return "Heading 2";
  if (type === "h3") return "Heading 3";
  if (type === "quote") return "Quote";
  if (type === "bullet") return "List item";
  if (type === "todo") return "Todo";
  return "Type '/' for commands";
}

function shouldOpenSlashMenu(type: NoteBlockType) {
  return isTextBlockType(type);
}

function buildBlockMenuOptions(currentType: NoteBlockType) {
  const typeOptions = BLOCK_TYPE_OPTIONS
    .filter((option) => option.value !== currentType)
    .map((option) => ({
      value: `type:${option.value}`,
      label: `Turn into ${option.label}`,
    }));

  return [
    ...typeOptions,
    { value: "delete", label: "Delete block" },
  ];
}

export function NotesAddon() {
  const { isReady: isAuthReady, userEmail } = useAuth();

  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState("");
  const [editorError, setEditorError] = useState("");
  const [storageMode, setStorageMode] = useState<StorageMode>("core");
  const [recordId, setRecordId] = useState("");
  const [board, setBoard] = useState<NotesState>(() => normalizeNotesPayload(null, ""));

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState<NoteFormState>(() => defaultFormState());
  const [selectedNoteId, setSelectedNoteId] = useState("");
  const {
    state: contextMenuState,
    openContextMenu,
    closeContextMenu,
  } = useContextMenu<NotesContextPayload>();

  const [draggingBlockId, setDraggingBlockId] = useState("");
  const [dragOverBlockId, setDragOverBlockId] = useState("");
  const [isFileDropActive, setIsFileDropActive] = useState(false);
  const [pendingFocusBlockId, setPendingFocusBlockId] = useState("");

  const [slashState, setSlashState] = useState<SlashState | null>(null);
  const [pendingUpload, setPendingUpload] = useState<PendingBlockUpload | null>(null);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blockTextareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  const persistState = useCallback(async (nextState: NotesState) => {
    if (!nextState.accountId || storageMode === "local") {
      if (nextState.accountId) {
        writeLocalState(nextState);
      }
      return;
    }

    const kind = `${CORE_KIND_PREFIX}${nextState.accountId}`;

    if (recordId) {
      const updated = await updateCoreRecord<NotesState>({
        id: recordId,
        kind,
        payload: nextState,
      });
      if (updated.ok) {
        setRecordId(updated.data.record.id);
        return;
      }

      if (!isRecordNotFound(updated.error) && !isCoreUnavailable(updated.error)) {
        return;
      }
    }

    const created = await createCoreRecord<NotesState>({
      kind,
      payload: nextState,
    });
    if (created.ok) {
      setRecordId(created.data.record.id);
      return;
    }

    if (isCoreUnavailable(created.error)) {
      writeLocalState(nextState);
      setStorageMode("local");
      setRecordId("");
    }
  }, [recordId, storageMode]);

  const commitState = useCallback((updater: (previous: NotesState) => NotesState) => {
    setBoard((previous) => {
      const next = updater(previous);
      void persistState(next);
      return next;
    });
  }, [persistState]);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!isAuthReady) {
        setIsReady(false);
        return;
      }

      if (!userEmail) {
        if (cancelled) return;
        setBoard(normalizeNotesPayload(null, ""));
        setRecordId("");
        setStorageMode("core");
        setError("");
        setIsReady(true);
        return;
      }

      setIsReady(false);
      setError("");

      const accountId = await hashAccountId(userEmail);
      const kind = `${CORE_KIND_PREFIX}${accountId}`;

      try {
        const latest = await getLatestCoreRecord<NotesState>(kind);

        if (latest.ok) {
          if (cancelled) return;
          setBoard(normalizeNotesPayload(latest.data.record.payload, accountId));
          setRecordId(latest.data.record.id);
          setStorageMode("core");
          setIsReady(true);
          return;
        }

        if (!isRecordNotFound(latest.error)) {
          throw new Error(latest.error);
        }

        const localSeed = readLocalState(accountId);
        const payload = localSeed ?? normalizeNotesPayload(null, accountId);
        const created = await createCoreRecord<NotesState>({
          kind,
          payload,
        });
        if (!created.ok) {
          throw new Error(created.error);
        }

        if (cancelled) return;
        setBoard(normalizeNotesPayload(created.data.record.payload, accountId));
        setRecordId(created.data.record.id);
        setStorageMode("core");
        setIsReady(true);
      } catch (loadError) {
        const localState = readLocalState(accountId) ?? normalizeNotesPayload(null, accountId);
        if (cancelled) return;
        setBoard(localState);
        setRecordId("");
        setStorageMode("local");
        setError(loadError instanceof Error ? loadError.message : "Could not load notes from Core.");
        setIsReady(true);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [isAuthReady, userEmail]);

  useEffect(() => {
    setEditorError("");
    setSlashState(null);
    setDraggingBlockId("");
    setDragOverBlockId("");
    setIsFileDropActive(false);
  }, [selectedNoteId]);

  const sections = useMemo<NoteSection[]>(() => {
    const sortedNotes = sortNotes(board.notes);
    if (sortedNotes.length === 0) return [];

    const grouped = new Map<string, NoteSection>();
    const now = new Date();

    for (const note of sortedNotes) {
      const meta = getTimelineSectionMeta(note.updatedAt || note.createdAt, now);
      const existing = grouped.get(meta.key);
      if (existing) {
        existing.notes.push(note);
        continue;
      }

      grouped.set(meta.key, {
        key: meta.key,
        title: meta.title,
        order: meta.order,
        notes: [note],
      });
    }

    return [...grouped.values()]
      .sort((a, b) => {
        if (a.order !== b.order) return a.order - b.order;
        return a.title.localeCompare(b.title);
      })
      .map((section) => ({
        ...section,
        notes: [...section.notes],
      }));
  }, [board.notes]);

  const visibleNotes = useMemo(() => {
    return sections.flatMap((section) => section.notes);
  }, [sections]);

  useEffect(() => {
    if (visibleNotes.length === 0) {
      setSelectedNoteId("");
      return;
    }

    if (!visibleNotes.some((note) => note.id === selectedNoteId)) {
      setSelectedNoteId(visibleNotes[0].id);
    }
  }, [selectedNoteId, visibleNotes]);

  const selectedNote = useMemo(() => {
    if (!selectedNoteId) return null;
    return visibleNotes.find((note) => note.id === selectedNoteId) ?? null;
  }, [selectedNoteId, visibleNotes]);

  const slashOptions = useMemo(() => {
    const query = slashState?.query ?? "";
    return SLASH_COMMANDS.filter((command) => matchesSlashCommand(command, query)).slice(0, 8);
  }, [slashState]);

  const resizeBlockTextarea = useCallback((element: HTMLTextAreaElement | null) => {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(Math.ceil(element.scrollHeight), MIN_BLOCK_TEXTAREA_HEIGHT)}px`;
  }, []);

  useEffect(() => {
    if (!selectedNote) return;
    for (const block of selectedNote.blocks) {
      resizeBlockTextarea(blockTextareaRefs.current[block.id] ?? null);
    }
  }, [resizeBlockTextarea, selectedNote]);

  useEffect(() => {
    if (!pendingFocusBlockId) return;
    const nextTarget = blockTextareaRefs.current[pendingFocusBlockId];
    if (!nextTarget) return;

    nextTarget.focus();
    const cursor = nextTarget.value.length;
    nextTarget.setSelectionRange(cursor, cursor);
    resizeBlockTextarea(nextTarget);
    setPendingFocusBlockId("");
  }, [pendingFocusBlockId, resizeBlockTextarea, selectedNote]);

  const patchNote = useCallback((noteId: string, updater: (note: NoteItem) => NoteItem) => {
    const timestamp = nowIso();

    commitState((previous) => {
      let found = false;
      const nextNotes = previous.notes.map((note) => {
        if (note.id !== noteId) return note;
        found = true;
        const updated = updater(note);
        return {
          ...updated,
          updatedAt: timestamp,
        };
      });

      if (!found) return previous;

      return {
        ...previous,
        schemaVersion: 3,
        notes: sortNotes(nextNotes),
        updatedAt: timestamp,
      };
    });
  }, [commitState]);

  const patchSelectedNote = useCallback((updater: (note: NoteItem) => NoteItem) => {
    if (!selectedNoteId) return;
    patchNote(selectedNoteId, updater);
  }, [patchNote, selectedNoteId]);

  const openCreateModal = () => {
    setEditingId("");
    setForm(defaultFormState());
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (note: NoteItem) => {
    setEditingId(note.id);
    setForm({
      title: note.title,
      tagsText: toTagsText(note.tags),
      linkedAddonIds: note.linkedAddonIds,
      session: note.session,
      pinned: note.pinned,
      archived: note.archived,
    });
    setFormError("");
    setModalOpen(true);
  };

  const handleSaveNote = () => {
    const titleInput = form.title.trim().slice(0, MAX_TITLE_LENGTH);
    const tags = parseTags(form.tagsText);
    const linkedAddonIds = normalizeLinkedAddonIds(form.linkedAddonIds);
    const session = form.session.trim() || DEFAULT_SESSION;
    const timestamp = nowIso();

    if (!editingId) {
      const noteId = uid("note");
      const next: NoteItem = {
        id: noteId,
        title: titleInput || "Untitled note",
        tags,
        linkedAddonIds,
        session,
        pinned: form.pinned,
        archived: form.archived,
        blocks: [createBlock("paragraph")],
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      commitState((previous) => ({
        ...previous,
        schemaVersion: 3,
        notes: sortNotes([...previous.notes, next]),
        updatedAt: timestamp,
      }));

      setSelectedNoteId(noteId);
      setModalOpen(false);
      return;
    }

    patchNote(editingId, (note) => ({
      ...note,
      title: titleInput || deriveTitleFromBlocks(note.blocks),
      tags,
      linkedAddonIds,
      session,
      pinned: form.pinned,
      archived: form.archived,
    }));

    setModalOpen(false);
  };

  const handleDeleteNote = (noteId: string) => {
    commitState((previous) => ({
      ...previous,
      notes: previous.notes.filter((note) => note.id !== noteId),
      updatedAt: nowIso(),
    }));
  };

  const handleTogglePinned = (noteId: string) => {
    patchNote(noteId, (note) => ({
      ...note,
      pinned: !note.pinned,
    }));
  };

  const handleToggleArchived = (noteId: string) => {
    patchNote(noteId, (note) => ({
      ...note,
      archived: !note.archived,
    }));
  };

  const handleNoteAction = (note: NoteItem, value: string) => {
    if (value === "edit") {
      openEditModal(note);
      return;
    }

    if (value === "toggle-pinned") {
      handleTogglePinned(note.id);
      return;
    }

    if (value === "toggle-archived") {
      handleToggleArchived(note.id);
      return;
    }

    if (value === "delete") {
      handleDeleteNote(note.id);
    }
  };

  const buildNoteContextOptions = (note: NoteItem): ContextMenuOption[] => ([
    { value: "edit", label: "Edit properties" },
    { value: "toggle-pinned", label: note.pinned ? "Unpin note" : "Pin note" },
    { value: "toggle-archived", label: note.archived ? "Restore note" : "Archive note" },
    { value: "delete", label: "Delete note", destructive: true },
  ]);

  const openNoteContextMenu = (event: ReactMouseEvent, note: NoteItem) => {
    openContextMenu(event, buildNoteContextOptions(note), { note });
  };

  const handleNoteContextAction = (value: string, payload: NotesContextPayload) => {
    handleNoteAction(payload.note, value);
  };

  const handleSelectedTitleChange = (value: string) => {
    patchSelectedNote((note) => ({
      ...note,
      title: value.slice(0, MAX_TITLE_LENGTH),
    }));
  };

  const handleSelectedTitleBlur = () => {
    patchSelectedNote((note) => {
      if (note.title.trim()) return note;
      return {
        ...note,
        title: deriveTitleFromBlocks(note.blocks),
      };
    });
  };

  const handleAddBlockAfter = (blockId: string, type: NoteBlockType = "paragraph") => {
    const insertedBlock = createBlock(type);
    patchSelectedNote((note) => {
      const index = note.blocks.findIndex((block) => block.id === blockId);
      if (index < 0) return note;

      if (note.blocks.length >= MAX_BLOCKS_PER_NOTE) return note;

      const nextBlocks = [...note.blocks];
      nextBlocks.splice(index + 1, 0, insertedBlock);
      return {
        ...note,
        blocks: ensureBlocks(nextBlocks),
      };
    });
    if (isTextBlockType(type)) {
      setPendingFocusBlockId(insertedBlock.id);
    }
  };

  const handleRemoveBlock = (blockId: string) => {
    patchSelectedNote((note) => {
      const nextBlocks = note.blocks.filter((block) => block.id !== blockId);
      return {
        ...note,
        blocks: ensureBlocks(nextBlocks),
      };
    });

    setSlashState((previous) => (previous?.blockId === blockId ? null : previous));
  };

  const handleBlockTypeChange = (blockId: string, nextType: NoteBlockType) => {
    patchSelectedNote((note) => {
      const nextBlocks = note.blocks.map((block) => {
        if (block.id !== blockId) return block;

        if (nextType === "image" || nextType === "file") {
          return {
            ...block,
            type: nextType,
            text: "",
            checked: false,
            attachment: block.attachment ? {
              ...block.attachment,
              kind: nextType === "image" ? "image" : "file",
            } : null,
          };
        }

        if (nextType === "divider") {
          return {
            ...block,
            type: "divider",
            text: "",
            checked: false,
            attachment: null,
          };
        }

        return {
          ...block,
          type: nextType,
          text: stripSlashPrefix(block.text),
          checked: nextType === "todo" ? block.checked : false,
          attachment: null,
        };
      });

      return {
        ...note,
        blocks: ensureBlocks(nextBlocks),
      };
    });

    if (nextType === "image") {
      setPendingUpload({ blockId, kind: "image" });
      setTimeout(() => imageInputRef.current?.click(), 0);
    }

    if (nextType === "file") {
      setPendingUpload({ blockId, kind: "file" });
      setTimeout(() => fileInputRef.current?.click(), 0);
    }
  };

  const handleToggleTodo = (blockId: string) => {
    patchSelectedNote((note) => ({
      ...note,
      blocks: note.blocks.map((block) => {
        if (block.id !== blockId) return block;
        if (block.type !== "todo") return block;
        return {
          ...block,
          checked: !block.checked,
        };
      }),
    }));
  };

  const handleBlockTextChange = (blockId: string, textValue: string) => {
    const nextText = textValue.slice(0, MAX_BLOCK_TEXT_LENGTH);
    patchSelectedNote((note) => ({
      ...note,
      blocks: note.blocks.map((block) => {
        if (block.id !== blockId) return block;
        return {
          ...block,
          text: nextText,
        };
      }),
    }));

    const query = extractSlashQuery(nextText);
    if (query !== null) {
      setSlashState({ blockId, query });
      return;
    }

    setSlashState((previous) => (previous?.blockId === blockId ? null : previous));
  };

  const handleBlockKeyDown = (block: NoteBlock, event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape" && slashState?.blockId === block.id) {
      event.preventDefault();
      setSlashState(null);
      return;
    }

    if (event.key === "Enter" && !event.shiftKey && isTextBlockType(block.type)) {
      event.preventDefault();
      handleAddBlockAfter(block.id, "paragraph");
      return;
    }

    if (event.key === "Backspace" && block.text.length === 0 && selectedNote && selectedNote.blocks.length > 1) {
      event.preventDefault();
      handleRemoveBlock(block.id);
    }
  };

  const handleSelectSlashCommand = (command: SlashCommand) => {
    if (!slashState) return;
    const blockId = slashState.blockId;

    if (command.uploadKind) {
      setPendingUpload({ blockId, kind: command.uploadKind });
      setSlashState(null);

      if (command.uploadKind === "image") {
        setTimeout(() => imageInputRef.current?.click(), 0);
      } else {
        setTimeout(() => fileInputRef.current?.click(), 0);
      }
      return;
    }

    patchSelectedNote((note) => {
      const nextBlocks = note.blocks.map((block) => {
        if (block.id !== blockId) return block;

        if (command.id === "divider") {
          return {
            ...block,
            type: "divider",
            text: "",
            checked: false,
            attachment: null,
          };
        }

        return {
          ...block,
          type: command.id,
          text: stripSlashPrefix(block.text),
          checked: command.id === "todo" ? block.checked : false,
          attachment: null,
        };
      });

      return {
        ...note,
        blocks: ensureBlocks(nextBlocks),
      };
    });

    setSlashState(null);
  };

  const handleBlockAction = (block: NoteBlock, value: string) => {
    if (value === "delete") {
      handleRemoveBlock(block.id);
      return;
    }

    if (value.startsWith("type:")) {
      const parsed = value.replace("type:", "") as NoteBlockType;
      handleBlockTypeChange(block.id, parsed);
    }
  };

  const handleBlockDragStart = (blockId: string, event: DragEvent<HTMLElement>) => {
    setDraggingBlockId(blockId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", blockId);
  };

  const handleBlockDragEnd = () => {
    setDraggingBlockId("");
    setDragOverBlockId("");
  };

  const handleBlockDragOver = (blockId: string, event: DragEvent<HTMLElement>) => {
    if (fileDragHasFiles(event)) {
      event.preventDefault();
      setIsFileDropActive(true);
      return;
    }

    if (!draggingBlockId) return;
    event.preventDefault();
    setDragOverBlockId(blockId);
  };

  const handleInsertFilesAsBlocks = useCallback(async (files: File[], afterBlockId?: string) => {
    if (files.length === 0) return;

    const acceptedFiles = files.slice(0, 20);
    const rejectedLarge = acceptedFiles.filter((file) => file.size > MAX_FILE_BYTES);
    const allowedFiles = acceptedFiles.filter((file) => file.size <= MAX_FILE_BYTES);

    if (allowedFiles.length === 0) {
      setEditorError(`All files were rejected. Max file size is ${formatBytes(MAX_FILE_BYTES)}.`);
      return;
    }

    try {
      const attachments = await Promise.all(allowedFiles.map((file) => buildAttachmentFromFile(file)));
      const newBlocks = attachments.map((attachment) => createBlock(attachment.kind === "image" ? "image" : "file", "", attachment));

      patchSelectedNote((note) => {
        if (note.blocks.length >= MAX_BLOCKS_PER_NOTE) return note;

        const nextBlocks = [...note.blocks];
        const availableSlots = MAX_BLOCKS_PER_NOTE - nextBlocks.length;
        const blocksToInsert = newBlocks.slice(0, Math.max(0, availableSlots));
        if (blocksToInsert.length === 0) return note;

        if (!afterBlockId) {
          nextBlocks.push(...blocksToInsert);
        } else {
          const anchorIndex = nextBlocks.findIndex((block) => block.id === afterBlockId);
          if (anchorIndex < 0) {
            nextBlocks.push(...blocksToInsert);
          } else {
            nextBlocks.splice(anchorIndex + 1, 0, ...blocksToInsert);
          }
        }

        return {
          ...note,
          blocks: ensureBlocks(nextBlocks),
        };
      });

      if (rejectedLarge.length > 0) {
        setEditorError(`${rejectedLarge.length} file(s) were skipped because they are larger than ${formatBytes(MAX_FILE_BYTES)}.`);
      } else {
        setEditorError("");
      }
    } catch {
      setEditorError("Could not read dropped files.");
    }
  }, [patchSelectedNote]);

  const handleBlockDrop = (blockId: string, event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();

    if (fileDragHasFiles(event)) {
      setIsFileDropActive(false);
      const files = Array.from(event.dataTransfer.files || []);
      void handleInsertFilesAsBlocks(files, blockId);
      return;
    }

    if (!draggingBlockId) return;

    patchSelectedNote((note) => ({
      ...note,
      blocks: ensureBlocks(moveBlockBefore(note.blocks, draggingBlockId, blockId)),
    }));

    setDraggingBlockId("");
    setDragOverBlockId("");
  };

  const handleEditorAreaDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (fileDragHasFiles(event)) {
      event.preventDefault();
      setIsFileDropActive(true);
      return;
    }

    if (draggingBlockId) {
      event.preventDefault();
    }
  };

  const handleEditorAreaDragLeave = () => {
    setIsFileDropActive(false);
  };

  const handleEditorAreaDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();

    if (fileDragHasFiles(event)) {
      setIsFileDropActive(false);
      const files = Array.from(event.dataTransfer.files || []);
      void handleInsertFilesAsBlocks(files);
      return;
    }

    if (!draggingBlockId) return;

    patchSelectedNote((note) => ({
      ...note,
      blocks: ensureBlocks(moveBlockToEnd(note.blocks, draggingBlockId)),
    }));

    setDraggingBlockId("");
    setDragOverBlockId("");
  };

  const handlePendingUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    const target = pendingUpload;
    if (!target || !file) return;

    if (target.kind === "image" && !file.type.startsWith("image/")) {
      setEditorError("Please select an image file for an image block.");
      setPendingUpload(null);
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setEditorError(`File too large. Max file size is ${formatBytes(MAX_FILE_BYTES)}.`);
      setPendingUpload(null);
      return;
    }

    try {
      const attachment = await buildAttachmentFromFile(file, target.kind);
      patchSelectedNote((note) => ({
        ...note,
        blocks: note.blocks.map((block) => {
          if (block.id !== target.blockId) return block;
          return {
            ...block,
            type: target.kind === "image" ? "image" : "file",
            text: "",
            checked: false,
            attachment,
          };
        }),
      }));
      setEditorError("");
    } catch {
      setEditorError("Could not read file.");
    } finally {
      setPendingUpload(null);
    }
  };

  if (!isReady) {
    return (
      <div className={styles.page}>
        <p className={styles.loadingText}>Loading notes module...</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <section className={styles.header}>
        <div className={styles.headerMeta}>
          <h1 className={styles.title}>Notes</h1>
          <p className={styles.subtitle}>
            Block editor with slash commands, drag and drop, and mixed content types.
          </p>
        </div>

        <div className={styles.headerActions}>
          <Button type="button" onClick={openCreateModal} className={styles.headerButton}>
            <IconPlus size={16} />
            New note
          </Button>
        </div>
      </section>

      {error && (
        <section className={styles.errorCard}>
          <p className={styles.errorText}>Could not load notes from Core.</p>
          <p className={styles.errorCode}>{error}</p>
        </section>
      )}

      <section className={styles.notesShell}>
        <aside className={styles.notesSidebar}>
          {sections.length === 0 && (
            <article className={styles.emptySection}>
              <p className={styles.emptyText}>No notes yet.</p>
            </article>
          )}

          {sections.map((section) => (
            <article key={section.key} className={styles.sidebarSection}>
              <div className={styles.sidebarSectionHead}>
                <p className={styles.sidebarSectionTitle}>{section.title}</p>
              </div>

              <div className={styles.sidebarNotesList}>
                {section.notes.map((note) => {
                  const isActive = note.id === selectedNoteId;
                  return (
                    <button
                      key={note.id}
                      type="button"
                      className={`${styles.sidebarNoteRow} ${isActive ? styles.sidebarNoteRowActive : ""}`}
                      onClick={() => setSelectedNoteId(note.id)}
                      onDoubleClick={() => openEditModal(note)}
                      onContextMenu={(event) => openNoteContextMenu(event, note)}
                    >
                      <p className={styles.sidebarNoteTitle}>{note.title || "Untitled note"}</p>
                      <div className={styles.sidebarNoteMetaRow}>
                        <span>{toSidebarTimeLabel(note.updatedAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </article>
          ))}
        </aside>

        <article className={styles.noteDetail}>
          {!selectedNote ? (
            <div className={styles.noteDetailEmpty}>
              <p>Select a note from the sidebar.</p>
            </div>
          ) : (
            <>
              <div
                className={styles.noteDetailHead}
                onContextMenu={(event) => openNoteContextMenu(event, selectedNote)}
              >
                <div className={styles.noteDetailIdentity}>
                  <input
                    className={styles.noteTitleInline}
                    value={selectedNote.title}
                    onChange={(event) => handleSelectedTitleChange(event.target.value)}
                    onBlur={handleSelectedTitleBlur}
                    placeholder="Untitled note"
                    maxLength={MAX_TITLE_LENGTH}
                  />
                  <p className={styles.noteDetailMeta}>
                    <IconClock size={13} />
                    Updated {toDateTimeLabel(selectedNote.updatedAt)}
                  </p>
                </div>

                <div className={styles.noteActions}>
                  {selectedNote.pinned && (
                    <Badge variant="outline" className={styles.statusBadge}>
                      <IconPinned size={12} />
                      Pinned
                    </Badge>
                  )}
                  {selectedNote.archived && (
                    <Badge variant="outline" className={styles.statusBadge}>
                      <IconArchive size={12} />
                      Archived
                    </Badge>
                  )}

                  <Dropdown
                    className={styles.actionDropdownRoot}
                    buttonClassName={styles.actionDropdownButton}
                    displayValue={<IconDots size={16} />}
                    ariaLabel="Note actions"
                    position="right"
                    hideCaret
                    showCheckIcon={false}
                    value={null}
                    options={[
                      { value: "edit", label: "Edit properties" },
                      { value: "toggle-pinned", label: selectedNote.pinned ? "Unpin note" : "Pin note" },
                      { value: "toggle-archived", label: selectedNote.archived ? "Restore note" : "Archive note" },
                      { value: "delete", label: "Delete note" },
                    ]}
                    onChange={(value) => handleNoteAction(selectedNote, String(value))}
                  />
                </div>
              </div>

              {editorError && (
                <div className={styles.formError}>{editorError}</div>
              )}

              <div
                className={`${styles.noteDetailBody} ${isFileDropActive ? styles.noteDetailBodyDropActive : ""}`}
                onDragOver={handleEditorAreaDragOver}
                onDragLeave={handleEditorAreaDragLeave}
                onDrop={handleEditorAreaDrop}
              >
                <div className={styles.blockEditorHint}>
                  Type <code>/</code> in a text block to choose block type. Drag blocks to reorder. Drop files to add blocks.
                </div>

                <div className={styles.blockList}>
                  {selectedNote.blocks.map((block) => {
                    const isSlashTarget = slashState?.blockId === block.id;
                    const dragOver = dragOverBlockId === block.id;
                    const hasTextBlockPrefix = block.type === "quote" || block.type === "bullet" || block.type === "todo";

                    return (
                      <div
                        key={block.id}
                        className={`${styles.blockRow} ${dragOver ? styles.blockRowDropTarget : ""}`}
                        draggable
                        onDragStart={(event) => handleBlockDragStart(block.id, event)}
                        onDragEnd={handleBlockDragEnd}
                        onDragOver={(event) => handleBlockDragOver(block.id, event)}
                        onDrop={(event) => handleBlockDrop(block.id, event)}
                      >
                        <div className={styles.blockHandleRail}>
                          <button
                            type="button"
                            className={styles.blockAddBelowButton}
                            aria-label="Add block below"
                            onClick={() => handleAddBlockAfter(block.id, "paragraph")}
                          >
                            <IconPlus size={13} />
                          </button>

                          <Dropdown
                            className={styles.blockDragMenuRoot}
                            buttonClassName={styles.blockDragMenuButton}
                            displayValue={<span className={styles.blockDragGlyph}>⋮⋮</span>}
                            ariaLabel="Block options"
                            hideCaret
                            showCheckIcon={false}
                            value={null}
                            options={buildBlockMenuOptions(block.type)}
                            onChange={(value) => handleBlockAction(block, String(value))}
                          />
                        </div>

                        <div className={styles.blockMain}>
                          {block.type === "divider" ? (
                            <div className={styles.dividerBlock}>
                              <hr className={styles.dividerLine} />
                            </div>
                          ) : block.type === "image" ? (
                            <div className={styles.assetBlock}>
                              {block.attachment ? (
                                <>
                                  <img src={block.attachment.dataUrl} alt={block.attachment.name} className={styles.assetPreview} />
                                  <div className={styles.assetMetaRow}>
                                    <span className={styles.assetName}>{block.attachment.name}</span>
                                    <span className={styles.assetSize}>{formatBytes(block.attachment.size)}</span>
                                  </div>
                                </>
                              ) : (
                                <p className={styles.assetPlaceholder}>No image selected.</p>
                              )}
                              <div className={styles.assetActions}>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setPendingUpload({ blockId: block.id, kind: "image" });
                                    imageInputRef.current?.click();
                                  }}
                                >
                                  {block.attachment ? "Replace image" : "Upload image"}
                                </Button>
                              </div>
                            </div>
                          ) : block.type === "file" ? (
                            <div className={styles.assetBlock}>
                              {block.attachment ? (
                                <a
                                  className={styles.filePreviewRow}
                                  href={block.attachment.dataUrl}
                                  download={block.attachment.name}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <span className={styles.fileIcon}><IconPaperclip size={14} /></span>
                                  <span className={styles.fileName}>{block.attachment.name}</span>
                                  <span className={styles.fileSize}>{formatBytes(block.attachment.size)}</span>
                                </a>
                              ) : (
                                <p className={styles.assetPlaceholder}>No file selected.</p>
                              )}
                              <div className={styles.assetActions}>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setPendingUpload({ blockId: block.id, kind: "file" });
                                    fileInputRef.current?.click();
                                  }}
                                >
                                  {block.attachment ? "Replace file" : "Upload file"}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className={`${styles.textBlock} ${hasTextBlockPrefix ? styles.textBlockWithPrefix : ""} ${styles[`textType${block.type}`] ?? ""}`}>
                              {block.type === "quote" && (
                                <span className={styles.textPrefix}>❝</span>
                              )}
                              {block.type === "bullet" && (
                                <span className={styles.textPrefix}>•</span>
                              )}
                              {block.type === "todo" && (
                                <span className={styles.todoPrefix}>
                                  <input
                                    type="checkbox"
                                    className={styles.todoCheckbox}
                                    checked={block.checked}
                                    onChange={() => handleToggleTodo(block.id)}
                                  />
                                </span>
                              )}

                              <textarea
                                ref={(node) => {
                                  blockTextareaRefs.current[block.id] = node;
                                  resizeBlockTextarea(node);
                                }}
                                value={block.text}
                                onChange={(event) => handleBlockTextChange(block.id, event.target.value)}
                                onInput={(event) => resizeBlockTextarea(event.currentTarget)}
                                onKeyDown={(event) => handleBlockKeyDown(block, event)}
                                placeholder={blockPlaceholder(block.type)}
                                className={`${styles.blockTextInput} ${styles[`inputType${block.type}`] ?? ""}`}
                                rows={1}
                              />
                            </div>
                          )}

                          {isSlashTarget && shouldOpenSlashMenu(block.type) && (
                            <div className={styles.slashMenu}>
                              {slashOptions.length === 0 ? (
                                <p className={styles.slashEmpty}>No matching command.</p>
                              ) : (
                                slashOptions.map((command) => (
                                  <button
                                    key={command.id}
                                    type="button"
                                    className={styles.slashOption}
                                    onClick={() => handleSelectSlashCommand(command)}
                                  >
                                    <span className={styles.slashOptionTitle}>{command.label}</span>
                                    <span className={styles.slashOptionDescription}>{command.description}</span>
                                  </button>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

            </>
          )}
        </article>
      </section>

      <ContextMenu
        state={contextMenuState}
        onClose={closeContextMenu}
        onSelect={handleNoteContextAction}
      />

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className={styles.hiddenInput}
        onChange={handlePendingUpload}
      />
      <input
        ref={fileInputRef}
        type="file"
        className={styles.hiddenInput}
        onChange={handlePendingUpload}
      />

      <AddonModal
        open={modalOpen}
        title={editingId ? "Edit note properties" : "New note"}
        onClose={() => setModalOpen(false)}
        size="md"
      >
        <div className={styles.modalBody}>
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${styles.modalGrid}`}>
            <div className={styles.field}>
              Title
              <Input
                value={form.title}
                onChange={(event) => setForm((previous) => ({ ...previous, title: event.target.value }))}
                placeholder="Note title"
                maxLength={MAX_TITLE_LENGTH}
              />
            </div>

            <div className={styles.field}>
              Session
              <Input
                value={form.session}
                onChange={(event) => setForm((previous) => ({ ...previous, session: event.target.value }))}
                placeholder="General"
                maxLength={40}
              />
            </div>
          </div>

          <div className={styles.field}>
            Tags (comma separated)
            <Input
              value={form.tagsText}
              onChange={(event) => setForm((previous) => ({ ...previous, tagsText: event.target.value }))}
              placeholder="travel, invoice, personal"
              maxLength={240}
            />
          </div>

          <div className={styles.field}>
            Linked modules
            <Dropdown
              className={styles.dropdownRoot}
              value={form.linkedAddonIds}
              options={moduleOptions}
              multiple
              onChange={(value) => setForm((previous) => ({
                ...previous,
                linkedAddonIds: normalizeLinkedAddonIds(toArrayValue(value)),
              }))}
            />
          </div>

          <div className={`grid grid-cols-1 sm:grid-cols-2 ${styles.modalGrid}`}>
            <div className={styles.switchRow}>
              <Switch
                checked={form.pinned}
                onCheckedChange={(value) => setForm((previous) => ({ ...previous, pinned: value }))}
              />
              Pin note
            </div>

            <div className={styles.switchRow}>
              <Switch
                checked={form.archived}
                onCheckedChange={(value) => setForm((previous) => ({ ...previous, archived: value }))}
              />
              Archive note
            </div>
          </div>

          {formError && (
            <div className={styles.formError}>{formError}</div>
          )}

          <div className={styles.modalActions}>
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="button" onClick={handleSaveNote}>
              {editingId ? "Update note" : "Create note"}
            </Button>
          </div>
        </div>
      </AddonModal>
    </div>
  );
}
