package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"lifehub/core/internal/store"
)

const (
	filesDirName               = "files"
	defaultMaxFileUploadBytes  = 10 * 1024 * 1024
	minMaxFileUploadBytes      = 1 * 1024 * 1024
	maxMaxFileUploadBytes      = 100 * 1024 * 1024
	maxFileListLimit           = 250
	defaultFileListLimit       = 100
	defaultFilesConfigSchemaV1 = 1
)

var allowedFileMimes = map[string]struct{}{
	"application/pdf":    {},
	"text/plain":         {},
	"text/csv":           {},
	"text/markdown":      {},
	"application/json":   {},
	"application/rtf":    {},
	"application/msword": {},
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": {},
	"application/vnd.ms-excel": {},
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":         {},
	"application/vnd.ms-powerpoint":                                             {},
	"application/vnd.openxmlformats-officedocument.presentationml.presentation": {},
	"application/vnd.oasis.opendocument.text":                                   {},
	"application/vnd.oasis.opendocument.spreadsheet":                            {},
	"application/vnd.oasis.opendocument.presentation":                           {},
}

type filesConfigV1 struct {
	SchemaVersion  int    `json:"schemaVersion"`
	AccountID      string `json:"accountId"`
	MaxUploadBytes int64  `json:"maxUploadBytes"`
	UpdatedAt      string `json:"updatedAt"`
}

type fileItemMetaV1 struct {
	FileID                 string   `json:"fileId"`
	AccountID              string   `json:"accountId"`
	FolderID               string   `json:"folderId"`
	Name                   string   `json:"name"`
	MimeType               string   `json:"mimeType"`
	Size                   int64    `json:"size"`
	SHA256                 string   `json:"sha256"`
	Tags                   []string `json:"tags"`
	Favorite               bool     `json:"favorite"`
	RelativePath           string   `json:"relativePath"`
	CreatedAt              string   `json:"createdAt"`
	UpdatedAt              string   `json:"updatedAt"`
	DeletedAt              string   `json:"deletedAt"`
	DeletedByCascadeRootID string   `json:"deletedByCascadeRootId"`
}

type fileFolderV1 struct {
	FolderID               string `json:"folderId"`
	AccountID              string `json:"accountId"`
	Name                   string `json:"name"`
	ParentID               string `json:"parentId"`
	CreatedAt              string `json:"createdAt"`
	UpdatedAt              string `json:"updatedAt"`
	DeletedAt              string `json:"deletedAt"`
	DeletedByCascadeRootID string `json:"deletedByCascadeRootId"`
}

type fileItemRecord struct {
	RecordID string         `json:"recordId"`
	Meta     fileItemMetaV1 `json:"meta"`
}

type fileFolderRecord struct {
	RecordID string       `json:"recordId"`
	Meta     fileFolderV1 `json:"meta"`
}

type updateFilesConfigRequest struct {
	AccountID      string `json:"accountId"`
	MaxUploadBytes int64  `json:"maxUploadBytes"`
}

type updateFileRequest struct {
	AccountID string    `json:"accountId"`
	Name      *string   `json:"name"`
	FolderID  *string   `json:"folderId"`
	Tags      *[]string `json:"tags"`
	Favorite  *bool     `json:"favorite"`
}

type createFolderRequest struct {
	AccountID string `json:"accountId"`
	Name      string `json:"name"`
	ParentID  string `json:"parentId"`
}

type updateFolderRequest struct {
	AccountID string  `json:"accountId"`
	Name      *string `json:"name"`
	ParentID  *string `json:"parentId"`
}

func handleFilesConfig(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	switch r.Method {
	case http.MethodGet:
		getFilesConfig(w, r, encryptedStore)
	case http.MethodPut:
		updateFilesConfig(w, r, encryptedStore)
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func getFilesConfig(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	config, recordID, err := readFilesConfig(r.Context(), encryptedStore, accountID)
	if err != nil {
		log.Printf("failed to read files config: %v", err)
		writeError(w, http.StatusInternalServerError, "read-files-config-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"recordId": recordID,
		"config":   config,
	})
}

func updateFilesConfig(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	req, err := decodeUpdateFilesConfigRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	accountID := sanitizeIDToken(req.AccountID)
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	nextLimit := req.MaxUploadBytes
	if nextLimit < minMaxFileUploadBytes {
		nextLimit = minMaxFileUploadBytes
	}
	if nextLimit > maxMaxFileUploadBytes {
		nextLimit = maxMaxFileUploadBytes
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	nextConfig := filesConfigV1{
		SchemaVersion:  defaultFilesConfigSchemaV1,
		AccountID:      accountID,
		MaxUploadBytes: nextLimit,
		UpdatedAt:      now,
	}

	record, err := putOrUpdateLatestByKind(r.Context(), encryptedStore, filesConfigKind(accountID), nextConfig)
	if err != nil {
		log.Printf("failed to persist files config: %v", err)
		writeError(w, http.StatusInternalServerError, "update-files-config-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"recordId": record.ID,
		"config":   nextConfig,
	})
}

func handleFiles(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	switch r.Method {
	case http.MethodGet:
		listFiles(w, r, encryptedStore)
	case http.MethodPost:
		uploadFile(w, r, encryptedStore, info)
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func handleFileByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	path := strings.TrimPrefix(r.URL.Path, "/files/")
	path = strings.Trim(path, "/")
	if path == "" {
		writeError(w, http.StatusBadRequest, "invalid-file-id")
		return
	}

	segments := strings.Split(path, "/")
	fileID := sanitizeIDToken(segments[0])
	if fileID == "" {
		writeError(w, http.StatusBadRequest, "invalid-file-id")
		return
	}

	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		if r.Method == http.MethodPut {
			// account is read from body for updates.
		} else {
			writeError(w, http.StatusBadRequest, "account-id-required")
			return
		}
	}

	if len(segments) == 1 {
		switch r.Method {
		case http.MethodGet:
			getFileByID(w, r, encryptedStore, accountID, fileID)
		case http.MethodPut:
			updateFileByID(w, r, encryptedStore, fileID)
		default:
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		}
		return
	}

	action := strings.TrimSpace(strings.ToLower(segments[1]))
	switch action {
	case "download":
		if r.Method != http.MethodGet {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		downloadFileByID(w, r, encryptedStore, info, accountID, fileID)
	case "trash":
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		moveFileToTrash(w, r, encryptedStore, accountID, fileID)
	case "restore":
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		restoreFile(w, r, encryptedStore, accountID, fileID)
	case "permanent":
		if r.Method != http.MethodDelete {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		deleteFilePermanent(w, r, encryptedStore, info, accountID, fileID)
	default:
		writeError(w, http.StatusNotFound, "route-not-found")
	}
}

func handleFileFolders(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	switch r.Method {
	case http.MethodGet:
		listFileFolders(w, r, encryptedStore)
	case http.MethodPost:
		createFileFolder(w, r, encryptedStore)
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func handleFileFolderByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	path := strings.TrimPrefix(r.URL.Path, "/files/folders/")
	path = strings.Trim(path, "/")
	if path == "" {
		writeError(w, http.StatusBadRequest, "invalid-folder-id")
		return
	}

	segments := strings.Split(path, "/")
	folderID := sanitizeIDToken(segments[0])
	if folderID == "" {
		writeError(w, http.StatusBadRequest, "invalid-folder-id")
		return
	}

	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		if r.Method == http.MethodPut {
			// account is read from body.
		} else {
			writeError(w, http.StatusBadRequest, "account-id-required")
			return
		}
	}

	if len(segments) == 1 {
		if r.Method != http.MethodPut {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		updateFileFolder(w, r, encryptedStore, folderID)
		return
	}

	action := strings.TrimSpace(strings.ToLower(segments[1]))
	switch action {
	case "trash":
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		moveFileFolderToTrash(w, r, encryptedStore, accountID, folderID)
	case "restore":
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		restoreFileFolder(w, r, encryptedStore, accountID, folderID)
	case "permanent":
		if r.Method != http.MethodDelete {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		deleteFileFolderPermanent(w, r, encryptedStore, info, accountID, folderID)
	default:
		writeError(w, http.StatusNotFound, "route-not-found")
	}
}

func handleFilesTrashEmpty(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	fileKind := filesItemKind(accountID)
	folderKind := filesFolderKind(accountID)
	fileRows, err := readFileItemRecords(r.Context(), encryptedStore, fileKind)
	if err != nil {
		log.Printf("failed to read file records: %v", err)
		writeError(w, http.StatusInternalServerError, "empty-trash-failed")
		return
	}
	folderRows, err := readFileFolderRecords(r.Context(), encryptedStore, folderKind)
	if err != nil {
		log.Printf("failed to read folder records: %v", err)
		writeError(w, http.StatusInternalServerError, "empty-trash-failed")
		return
	}

	folderMap := make(map[string]fileFolderRecord, len(folderRows))
	for _, row := range folderRows {
		folderMap[row.Meta.FolderID] = row
	}

	deletedFiles := 0
	for _, row := range fileRows {
		inTrash := strings.TrimSpace(row.Meta.DeletedAt) != "" || folderHasDeletedAncestor(row.Meta.FolderID, folderMap)
		if !inTrash {
			continue
		}
		if err := encryptedStore.Delete(r.Context(), row.RecordID); err != nil && !errors.Is(err, store.ErrNotFound) {
			log.Printf("failed to delete file metadata: %v", err)
			writeError(w, http.StatusInternalServerError, "empty-trash-failed")
			return
		}
		if strings.TrimSpace(row.Meta.RelativePath) != "" {
			removeEncryptedFileBlob(info.DataDir, row.Meta.RelativePath)
		}
		deletedFiles += 1
	}

	deletedFolders := 0
	for _, row := range folderRows {
		if strings.TrimSpace(row.Meta.DeletedAt) == "" {
			continue
		}
		if err := encryptedStore.Delete(r.Context(), row.RecordID); err != nil && !errors.Is(err, store.ErrNotFound) {
			log.Printf("failed to delete folder metadata: %v", err)
			writeError(w, http.StatusInternalServerError, "empty-trash-failed")
			return
		}
		deletedFolders += 1
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"deletedFiles":   deletedFiles,
		"deletedFolders": deletedFolders,
	})
}

func listFiles(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	scope := normalizeFileScope(r.URL.Query().Get("scope"))
	folderID := sanitizeIDToken(r.URL.Query().Get("folderId"))
	query := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	tag := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("tag")))
	typeFilter := normalizeFileTypeFilter(r.URL.Query().Get("type"))
	favoriteFilter, hasFavoriteFilter := parseOptionalBool(r.URL.Query().Get("favorite"))
	limit := parseFileListLimit(r.URL.Query().Get("limit"))
	offset := parseOffset(r.URL.Query().Get("offset"))

	fileRows, err := readFileItemRecords(r.Context(), encryptedStore, filesItemKind(accountID))
	if err != nil {
		log.Printf("failed to list file records: %v", err)
		writeError(w, http.StatusInternalServerError, "list-files-failed")
		return
	}
	folderRows, err := readFileFolderRecords(r.Context(), encryptedStore, filesFolderKind(accountID))
	if err != nil {
		log.Printf("failed to list folder records: %v", err)
		writeError(w, http.StatusInternalServerError, "list-files-failed")
		return
	}

	folderMap := make(map[string]fileFolderRecord, len(folderRows))
	for _, row := range folderRows {
		folderMap[row.Meta.FolderID] = row
	}

	filtered := make([]fileItemRecord, 0, len(fileRows))
	for _, row := range fileRows {
		meta := row.Meta
		isDeleted := strings.TrimSpace(meta.DeletedAt) != ""
		hasDeletedFolderAncestor := folderHasDeletedAncestor(meta.FolderID, folderMap)

		switch scope {
		case "active":
			if isDeleted || hasDeletedFolderAncestor {
				continue
			}
		case "trash":
			if !isDeleted && !hasDeletedFolderAncestor {
				continue
			}
		}

		if folderID != "" && meta.FolderID != folderID {
			continue
		}
		if query != "" {
			searchBase := strings.ToLower(meta.Name + " " + meta.MimeType + " " + strings.Join(meta.Tags, " "))
			if !strings.Contains(searchBase, query) {
				continue
			}
		}
		if tag != "" && !tagsContain(meta.Tags, tag) {
			continue
		}
		if hasFavoriteFilter && meta.Favorite != favoriteFilter {
			continue
		}
		if typeFilter == "images" && !strings.HasPrefix(strings.ToLower(strings.TrimSpace(meta.MimeType)), "image/") {
			continue
		}
		if typeFilter == "documents" && strings.HasPrefix(strings.ToLower(strings.TrimSpace(meta.MimeType)), "image/") {
			continue
		}

		filtered = append(filtered, row)
	}

	sort.SliceStable(filtered, func(i, j int) bool {
		return strings.TrimSpace(filtered[i].Meta.UpdatedAt) > strings.TrimSpace(filtered[j].Meta.UpdatedAt)
	})

	total := len(filtered)
	if offset > total {
		offset = total
	}
	end := offset + limit
	if end > total {
		end = total
	}
	paged := filtered[offset:end]

	writeJSON(w, http.StatusOK, map[string]any{
		"records": paged,
		"count":   len(paged),
		"total":   total,
	})
}

func getFileByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, accountID string, fileID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	row, err := findFileItemRecordByID(r.Context(), encryptedStore, filesItemKind(accountID), fileID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "file-not-found")
			return
		}
		log.Printf("failed to read file metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "get-file-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"record": row,
	})
}

func uploadFile(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	if err := r.ParseMultipartForm(maxMaxFileUploadBytes + (256 * 1024)); err != nil {
		writeError(w, http.StatusBadRequest, "invalid-form-data")
		return
	}

	accountID := sanitizeIDToken(r.FormValue("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	folderID := sanitizeIDToken(r.FormValue("folderId"))
	if folderID != "" {
		folderRow, err := findFileFolderRecordByID(r.Context(), encryptedStore, filesFolderKind(accountID), folderID)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeError(w, http.StatusBadRequest, "folder-not-found")
				return
			}
			log.Printf("failed to read folder metadata: %v", err)
			writeError(w, http.StatusInternalServerError, "create-file-failed")
			return
		}
		if strings.TrimSpace(folderRow.Meta.DeletedAt) != "" {
			writeError(w, http.StatusBadRequest, "folder-in-trash")
			return
		}
	}

	config, _, err := readFilesConfig(r.Context(), encryptedStore, accountID)
	if err != nil {
		log.Printf("failed to read files config for upload: %v", err)
		writeError(w, http.StatusInternalServerError, "create-file-failed")
		return
	}
	maxBytes := config.MaxUploadBytes
	if maxBytes < minMaxFileUploadBytes {
		maxBytes = defaultMaxFileUploadBytes
	}
	if maxBytes > maxMaxFileUploadBytes {
		maxBytes = maxMaxFileUploadBytes
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "file-is-required")
		return
	}
	defer file.Close()

	limited := io.LimitReader(file, maxBytes+1)
	fileBytes, err := io.ReadAll(limited)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-file")
		return
	}
	if len(fileBytes) == 0 {
		writeError(w, http.StatusBadRequest, "empty-file")
		return
	}
	if int64(len(fileBytes)) > maxBytes {
		writeError(w, http.StatusBadRequest, "file-too-large")
		return
	}

	detectedMime := strings.ToLower(strings.TrimSpace(http.DetectContentType(fileBytes)))
	if !isAllowedFileMime(detectedMime) {
		writeError(w, http.StatusBadRequest, "unsupported-file-type")
		return
	}

	fileID, err := newOpaqueID("file")
	if err != nil {
		log.Printf("failed to generate file id: %v", err)
		writeError(w, http.StatusInternalServerError, "create-file-failed")
		return
	}

	ext := strings.ToLower(strings.TrimSpace(filepath.Ext(header.Filename)))
	if ext == "" {
		exts, _ := mime.ExtensionsByType(detectedMime)
		if len(exts) > 0 {
			ext = strings.ToLower(strings.TrimSpace(exts[0]))
		}
	}
	if ext == "" {
		ext = ".bin"
	}

	relativePath := filepath.ToSlash(filepath.Join(filesDirName, accountID, fileID+ext))
	absolutePath := filepath.Join(info.DataDir, filepath.FromSlash(relativePath))
	if err := os.MkdirAll(filepath.Dir(absolutePath), 0o700); err != nil {
		log.Printf("failed to create files dir: %v", err)
		writeError(w, http.StatusInternalServerError, "create-file-failed")
		return
	}

	if err := writeAttachmentPlaintextFile(encryptedStore, absolutePath, fileBytes); err != nil {
		log.Printf("failed to persist file payload: %v", err)
		writeError(w, http.StatusInternalServerError, "create-file-failed")
		return
	}

	hash := sha256.Sum256(fileBytes)
	now := time.Now().UTC().Format(time.RFC3339Nano)
	meta := fileItemMetaV1{
		FileID:                 fileID,
		AccountID:              accountID,
		FolderID:               folderID,
		Name:                   sanitizeFileName(header.Filename),
		MimeType:               detectedMime,
		Size:                   int64(len(fileBytes)),
		SHA256:                 hex.EncodeToString(hash[:]),
		Tags:                   parseTagsFromRaw(r.FormValue("tags")),
		Favorite:               parseBoolSafe(r.FormValue("favorite")),
		RelativePath:           relativePath,
		CreatedAt:              now,
		UpdatedAt:              now,
		DeletedAt:              "",
		DeletedByCascadeRootID: "",
	}
	if meta.Name == "" {
		meta.Name = fileID + ext
	}

	metaRaw, err := json.Marshal(meta)
	if err != nil {
		log.Printf("failed to encode file metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "create-file-failed")
		return
	}

	record, err := encryptedStore.Put(r.Context(), filesItemKind(accountID), metaRaw)
	if err != nil {
		log.Printf("failed to save file metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "create-file-failed")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"record": fileItemRecord{RecordID: record.ID, Meta: meta},
	})
}

func updateFileByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, fileID string) {
	req, err := decodeUpdateFileRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	accountID := sanitizeIDToken(req.AccountID)
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	itemKind := filesItemKind(accountID)
	row, err := findFileItemRecordByID(r.Context(), encryptedStore, itemKind, fileID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "file-not-found")
			return
		}
		log.Printf("failed to read file metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "update-file-failed")
		return
	}

	if strings.TrimSpace(row.Meta.DeletedAt) != "" {
		writeError(w, http.StatusBadRequest, "file-in-trash")
		return
	}

	if req.Name != nil {
		nextName := sanitizeFileName(*req.Name)
		if nextName == "" {
			writeError(w, http.StatusBadRequest, "invalid-file-name")
			return
		}
		row.Meta.Name = nextName
	}

	if req.FolderID != nil {
		nextFolderID := sanitizeIDToken(*req.FolderID)
		if nextFolderID != "" {
			folderRow, folderErr := findFileFolderRecordByID(r.Context(), encryptedStore, filesFolderKind(accountID), nextFolderID)
			if folderErr != nil {
				if errors.Is(folderErr, store.ErrNotFound) {
					writeError(w, http.StatusBadRequest, "folder-not-found")
					return
				}
				log.Printf("failed to validate folder for file update: %v", folderErr)
				writeError(w, http.StatusInternalServerError, "update-file-failed")
				return
			}
			if strings.TrimSpace(folderRow.Meta.DeletedAt) != "" {
				writeError(w, http.StatusBadRequest, "folder-in-trash")
				return
			}
		}
		row.Meta.FolderID = nextFolderID
	}

	if req.Tags != nil {
		row.Meta.Tags = normalizeTags(*req.Tags)
	}
	if req.Favorite != nil {
		row.Meta.Favorite = *req.Favorite
	}
	row.Meta.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)

	nextRaw, err := json.Marshal(row.Meta)
	if err != nil {
		log.Printf("failed to encode file metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "update-file-failed")
		return
	}
	updated, err := encryptedStore.Update(r.Context(), row.RecordID, itemKind, nextRaw)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "file-not-found")
			return
		}
		log.Printf("failed to update file metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "update-file-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"record": fileItemRecord{RecordID: updated.ID, Meta: row.Meta},
	})
}

func moveFileToTrash(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, accountID string, fileID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	row, err := findFileItemRecordByID(r.Context(), encryptedStore, filesItemKind(accountID), fileID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "file-not-found")
			return
		}
		log.Printf("failed to load file for trash: %v", err)
		writeError(w, http.StatusInternalServerError, "trash-file-failed")
		return
	}

	if strings.TrimSpace(row.Meta.DeletedAt) == "" {
		now := time.Now().UTC().Format(time.RFC3339Nano)
		row.Meta.DeletedAt = now
		row.Meta.DeletedByCascadeRootID = ""
		row.Meta.UpdatedAt = now
		raw, _ := json.Marshal(row.Meta)
		if _, err := encryptedStore.Update(r.Context(), row.RecordID, filesItemKind(accountID), raw); err != nil {
			log.Printf("failed to update file trash state: %v", err)
			writeError(w, http.StatusInternalServerError, "trash-file-failed")
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func restoreFile(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, accountID string, fileID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	row, err := findFileItemRecordByID(r.Context(), encryptedStore, filesItemKind(accountID), fileID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "file-not-found")
			return
		}
		log.Printf("failed to load file for restore: %v", err)
		writeError(w, http.StatusInternalServerError, "restore-file-failed")
		return
	}

	if strings.TrimSpace(row.Meta.DeletedAt) == "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}

	if strings.TrimSpace(row.Meta.FolderID) != "" {
		folders, folderErr := readFileFolderRecords(r.Context(), encryptedStore, filesFolderKind(accountID))
		if folderErr == nil {
			folderMap := make(map[string]fileFolderRecord, len(folders))
			for _, item := range folders {
				folderMap[item.Meta.FolderID] = item
			}
			if folderHasDeletedAncestor(row.Meta.FolderID, folderMap) {
				row.Meta.FolderID = ""
			}
		} else {
			row.Meta.FolderID = ""
		}
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	row.Meta.DeletedAt = ""
	row.Meta.DeletedByCascadeRootID = ""
	row.Meta.UpdatedAt = now

	raw, _ := json.Marshal(row.Meta)
	if _, err := encryptedStore.Update(r.Context(), row.RecordID, filesItemKind(accountID), raw); err != nil {
		log.Printf("failed to restore file: %v", err)
		writeError(w, http.StatusInternalServerError, "restore-file-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func deleteFilePermanent(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo, accountID string, fileID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	row, err := findFileItemRecordByID(r.Context(), encryptedStore, filesItemKind(accountID), fileID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "file-not-found")
			return
		}
		log.Printf("failed to load file for permanent delete: %v", err)
		writeError(w, http.StatusInternalServerError, "delete-file-failed")
		return
	}

	if strings.TrimSpace(row.Meta.DeletedAt) == "" {
		writeError(w, http.StatusBadRequest, "file-not-in-trash")
		return
	}

	if err := encryptedStore.Delete(r.Context(), row.RecordID); err != nil && !errors.Is(err, store.ErrNotFound) {
		log.Printf("failed to delete file metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "delete-file-failed")
		return
	}

	if strings.TrimSpace(row.Meta.RelativePath) != "" {
		removeEncryptedFileBlob(info.DataDir, row.Meta.RelativePath)
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func downloadFileByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo, accountID string, fileID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	row, err := findFileItemRecordByID(r.Context(), encryptedStore, filesItemKind(accountID), fileID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "file-not-found")
			return
		}
		log.Printf("failed to load file for download: %v", err)
		writeError(w, http.StatusInternalServerError, "read-file-failed")
		return
	}

	if strings.TrimSpace(row.Meta.DeletedAt) != "" {
		writeError(w, http.StatusBadRequest, "file-in-trash")
		return
	}

	if strings.TrimSpace(row.Meta.RelativePath) == "" {
		writeError(w, http.StatusNotFound, "file-payload-not-found")
		return
	}

	absolutePath, err := safeDataPath(info.DataDir, row.Meta.RelativePath)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-file-path")
		return
	}

	decoded, err := readAttachmentPlaintextFile(encryptedStore, absolutePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeError(w, http.StatusNotFound, "file-payload-not-found")
			return
		}
		log.Printf("failed to decode file payload: %v", err)
		writeError(w, http.StatusInternalServerError, "read-file-failed")
		return
	}

	fileName := sanitizeFileName(row.Meta.Name)
	if fileName == "" {
		fileName = "file.bin"
	}
	mimeType := strings.TrimSpace(row.Meta.MimeType)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fileName))
	w.Header().Set("Content-Length", strconv.Itoa(len(decoded)))
	w.WriteHeader(http.StatusOK)
	if _, err := w.Write(decoded); err != nil {
		log.Printf("failed to stream file: %v", err)
	}
}

func listFileFolders(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	scope := normalizeFileScope(r.URL.Query().Get("scope"))
	rows, err := readFileFolderRecords(r.Context(), encryptedStore, filesFolderKind(accountID))
	if err != nil {
		log.Printf("failed to read folders: %v", err)
		writeError(w, http.StatusInternalServerError, "list-folders-failed")
		return
	}

	folderMap := make(map[string]fileFolderRecord, len(rows))
	for _, row := range rows {
		folderMap[row.Meta.FolderID] = row
	}

	filtered := make([]fileFolderRecord, 0, len(rows))
	for _, row := range rows {
		isDeleted := strings.TrimSpace(row.Meta.DeletedAt) != ""
		hasDeletedAncestor := folderHasDeletedAncestor(row.Meta.ParentID, folderMap)

		switch scope {
		case "active":
			if isDeleted || hasDeletedAncestor {
				continue
			}
		case "trash":
			if !isDeleted && !hasDeletedAncestor {
				continue
			}
		}

		filtered = append(filtered, row)
	}

	sort.SliceStable(filtered, func(i, j int) bool {
		left := strings.TrimSpace(filtered[i].Meta.Name)
		right := strings.TrimSpace(filtered[j].Meta.Name)
		if left == right {
			return strings.TrimSpace(filtered[i].Meta.UpdatedAt) > strings.TrimSpace(filtered[j].Meta.UpdatedAt)
		}
		return strings.ToLower(left) < strings.ToLower(right)
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"records": filtered,
		"count":   len(filtered),
	})
}

func createFileFolder(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	req, err := decodeCreateFolderRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	accountID := sanitizeIDToken(req.AccountID)
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "folder-name-required")
		return
	}

	parentID := sanitizeIDToken(req.ParentID)
	if parentID != "" {
		parent, err := findFileFolderRecordByID(r.Context(), encryptedStore, filesFolderKind(accountID), parentID)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeError(w, http.StatusBadRequest, "parent-folder-not-found")
				return
			}
			log.Printf("failed to read parent folder: %v", err)
			writeError(w, http.StatusInternalServerError, "create-folder-failed")
			return
		}
		if strings.TrimSpace(parent.Meta.DeletedAt) != "" {
			writeError(w, http.StatusBadRequest, "parent-folder-in-trash")
			return
		}
	}

	folderID, err := newOpaqueID("fld")
	if err != nil {
		log.Printf("failed to generate folder id: %v", err)
		writeError(w, http.StatusInternalServerError, "create-folder-failed")
		return
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	meta := fileFolderV1{
		FolderID:               folderID,
		AccountID:              accountID,
		Name:                   name,
		ParentID:               parentID,
		CreatedAt:              now,
		UpdatedAt:              now,
		DeletedAt:              "",
		DeletedByCascadeRootID: "",
	}

	metaRaw, err := json.Marshal(meta)
	if err != nil {
		log.Printf("failed to encode folder metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "create-folder-failed")
		return
	}

	record, err := encryptedStore.Put(r.Context(), filesFolderKind(accountID), metaRaw)
	if err != nil {
		log.Printf("failed to persist folder metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "create-folder-failed")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"record": fileFolderRecord{RecordID: record.ID, Meta: meta},
	})
}

func updateFileFolder(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, folderID string) {
	req, err := decodeUpdateFolderRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	accountID := sanitizeIDToken(req.AccountID)
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	kind := filesFolderKind(accountID)
	rows, err := readFileFolderRecords(r.Context(), encryptedStore, kind)
	if err != nil {
		log.Printf("failed to read folders for update: %v", err)
		writeError(w, http.StatusInternalServerError, "update-folder-failed")
		return
	}

	folderMap := make(map[string]fileFolderRecord, len(rows))
	for _, row := range rows {
		folderMap[row.Meta.FolderID] = row
	}

	row, ok := folderMap[folderID]
	if !ok {
		writeError(w, http.StatusNotFound, "folder-not-found")
		return
	}
	if strings.TrimSpace(row.Meta.DeletedAt) != "" {
		writeError(w, http.StatusBadRequest, "folder-in-trash")
		return
	}

	if req.Name != nil {
		nextName := strings.TrimSpace(*req.Name)
		if nextName == "" {
			writeError(w, http.StatusBadRequest, "folder-name-required")
			return
		}
		row.Meta.Name = nextName
	}

	if req.ParentID != nil {
		nextParentID := sanitizeIDToken(*req.ParentID)
		if nextParentID == folderID {
			writeError(w, http.StatusBadRequest, "folder-parent-invalid")
			return
		}
		if nextParentID != "" {
			parentRow, found := folderMap[nextParentID]
			if !found {
				writeError(w, http.StatusBadRequest, "parent-folder-not-found")
				return
			}
			if strings.TrimSpace(parentRow.Meta.DeletedAt) != "" {
				writeError(w, http.StatusBadRequest, "parent-folder-in-trash")
				return
			}
			if wouldCreateFolderCycle(folderID, nextParentID, folderMap) {
				writeError(w, http.StatusBadRequest, "folder-parent-invalid")
				return
			}
		}
		row.Meta.ParentID = nextParentID
	}

	row.Meta.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	raw, _ := json.Marshal(row.Meta)
	updated, err := encryptedStore.Update(r.Context(), row.RecordID, kind, raw)
	if err != nil {
		log.Printf("failed to update folder metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "update-folder-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"record": fileFolderRecord{RecordID: updated.ID, Meta: row.Meta},
	})
}

func moveFileFolderToTrash(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, accountID string, folderID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	folderKind := filesFolderKind(accountID)
	folders, err := readFileFolderRecords(r.Context(), encryptedStore, folderKind)
	if err != nil {
		log.Printf("failed to load folders for trash: %v", err)
		writeError(w, http.StatusInternalServerError, "trash-folder-failed")
		return
	}

	folderMap := make(map[string]fileFolderRecord, len(folders))
	children := make(map[string][]string)
	for _, row := range folders {
		folderMap[row.Meta.FolderID] = row
		parentID := strings.TrimSpace(row.Meta.ParentID)
		children[parentID] = append(children[parentID], row.Meta.FolderID)
	}

	rootRow, ok := folderMap[folderID]
	if !ok {
		writeError(w, http.StatusNotFound, "folder-not-found")
		return
	}
	if strings.TrimSpace(rootRow.Meta.DeletedAt) != "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}

	subtree := collectFolderSubtreeIDs(folderID, children)
	subtreeSet := make(map[string]struct{}, len(subtree))
	for _, id := range subtree {
		subtreeSet[id] = struct{}{}
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	updatedFolders := 0
	for _, id := range subtree {
		row := folderMap[id]
		if strings.TrimSpace(row.Meta.DeletedAt) != "" {
			continue
		}
		row.Meta.DeletedAt = now
		row.Meta.DeletedByCascadeRootID = folderID
		row.Meta.UpdatedAt = now
		raw, _ := json.Marshal(row.Meta)
		if _, err := encryptedStore.Update(r.Context(), row.RecordID, folderKind, raw); err != nil {
			log.Printf("failed to trash folder: %v", err)
			writeError(w, http.StatusInternalServerError, "trash-folder-failed")
			return
		}
		updatedFolders += 1
	}

	fileKind := filesItemKind(accountID)
	files, err := readFileItemRecords(r.Context(), encryptedStore, fileKind)
	if err != nil {
		log.Printf("failed to load files for folder trash: %v", err)
		writeError(w, http.StatusInternalServerError, "trash-folder-failed")
		return
	}

	updatedFiles := 0
	for _, row := range files {
		if _, ok := subtreeSet[row.Meta.FolderID]; !ok {
			continue
		}
		if strings.TrimSpace(row.Meta.DeletedAt) != "" {
			continue
		}
		row.Meta.DeletedAt = now
		row.Meta.DeletedByCascadeRootID = folderID
		row.Meta.UpdatedAt = now
		raw, _ := json.Marshal(row.Meta)
		if _, err := encryptedStore.Update(r.Context(), row.RecordID, fileKind, raw); err != nil {
			log.Printf("failed to trash file in folder cascade: %v", err)
			writeError(w, http.StatusInternalServerError, "trash-folder-failed")
			return
		}
		updatedFiles += 1
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"updatedFolders": updatedFolders,
		"updatedFiles":   updatedFiles,
	})
}

func restoreFileFolder(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, accountID string, folderID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	folderKind := filesFolderKind(accountID)
	folders, err := readFileFolderRecords(r.Context(), encryptedStore, folderKind)
	if err != nil {
		log.Printf("failed to load folders for restore: %v", err)
		writeError(w, http.StatusInternalServerError, "restore-folder-failed")
		return
	}

	folderMap := make(map[string]fileFolderRecord, len(folders))
	children := make(map[string][]string)
	for _, row := range folders {
		folderMap[row.Meta.FolderID] = row
		parentID := strings.TrimSpace(row.Meta.ParentID)
		children[parentID] = append(children[parentID], row.Meta.FolderID)
	}

	rootRow, ok := folderMap[folderID]
	if !ok {
		writeError(w, http.StatusNotFound, "folder-not-found")
		return
	}
	if strings.TrimSpace(rootRow.Meta.DeletedAt) == "" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}

	subtree := collectFolderSubtreeIDs(folderID, children)
	subtreeSet := make(map[string]struct{}, len(subtree))
	for _, id := range subtree {
		subtreeSet[id] = struct{}{}
	}

	restoreParentID := strings.TrimSpace(rootRow.Meta.ParentID)
	if restoreParentID != "" {
		parentRow, parentFound := folderMap[restoreParentID]
		if !parentFound || strings.TrimSpace(parentRow.Meta.DeletedAt) != "" {
			restoreParentID = ""
		}
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	for index, id := range subtree {
		row := folderMap[id]
		if index == 0 {
			row.Meta.ParentID = restoreParentID
		}
		row.Meta.DeletedAt = ""
		row.Meta.DeletedByCascadeRootID = ""
		row.Meta.UpdatedAt = now
		raw, _ := json.Marshal(row.Meta)
		if _, err := encryptedStore.Update(r.Context(), row.RecordID, folderKind, raw); err != nil {
			log.Printf("failed to restore folder: %v", err)
			writeError(w, http.StatusInternalServerError, "restore-folder-failed")
			return
		}
	}

	fileKind := filesItemKind(accountID)
	files, err := readFileItemRecords(r.Context(), encryptedStore, fileKind)
	if err != nil {
		log.Printf("failed to load files for folder restore: %v", err)
		writeError(w, http.StatusInternalServerError, "restore-folder-failed")
		return
	}

	for _, row := range files {
		if _, ok := subtreeSet[row.Meta.FolderID]; !ok {
			continue
		}
		if strings.TrimSpace(row.Meta.DeletedAt) == "" {
			continue
		}
		row.Meta.DeletedAt = ""
		row.Meta.DeletedByCascadeRootID = ""
		row.Meta.UpdatedAt = now
		raw, _ := json.Marshal(row.Meta)
		if _, err := encryptedStore.Update(r.Context(), row.RecordID, fileKind, raw); err != nil {
			log.Printf("failed to restore file in folder restore: %v", err)
			writeError(w, http.StatusInternalServerError, "restore-folder-failed")
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func deleteFileFolderPermanent(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo, accountID string, folderID string) {
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	folderKind := filesFolderKind(accountID)
	folders, err := readFileFolderRecords(r.Context(), encryptedStore, folderKind)
	if err != nil {
		log.Printf("failed to load folders for permanent delete: %v", err)
		writeError(w, http.StatusInternalServerError, "delete-folder-failed")
		return
	}

	folderMap := make(map[string]fileFolderRecord, len(folders))
	children := make(map[string][]string)
	for _, row := range folders {
		folderMap[row.Meta.FolderID] = row
		parentID := strings.TrimSpace(row.Meta.ParentID)
		children[parentID] = append(children[parentID], row.Meta.FolderID)
	}

	rootRow, ok := folderMap[folderID]
	if !ok {
		writeError(w, http.StatusNotFound, "folder-not-found")
		return
	}
	if strings.TrimSpace(rootRow.Meta.DeletedAt) == "" {
		writeError(w, http.StatusBadRequest, "folder-not-in-trash")
		return
	}

	subtree := collectFolderSubtreeIDs(folderID, children)
	subtreeSet := make(map[string]struct{}, len(subtree))
	for _, id := range subtree {
		subtreeSet[id] = struct{}{}
	}

	fileKind := filesItemKind(accountID)
	files, err := readFileItemRecords(r.Context(), encryptedStore, fileKind)
	if err != nil {
		log.Printf("failed to load files for folder permanent delete: %v", err)
		writeError(w, http.StatusInternalServerError, "delete-folder-failed")
		return
	}

	for _, row := range files {
		if _, ok := subtreeSet[row.Meta.FolderID]; !ok {
			continue
		}
		if err := encryptedStore.Delete(r.Context(), row.RecordID); err != nil && !errors.Is(err, store.ErrNotFound) {
			log.Printf("failed to delete cascaded file metadata: %v", err)
			writeError(w, http.StatusInternalServerError, "delete-folder-failed")
			return
		}
		if strings.TrimSpace(row.Meta.RelativePath) != "" {
			removeEncryptedFileBlob(info.DataDir, row.Meta.RelativePath)
		}
	}

	for _, id := range subtree {
		row := folderMap[id]
		if err := encryptedStore.Delete(r.Context(), row.RecordID); err != nil && !errors.Is(err, store.ErrNotFound) {
			log.Printf("failed to delete folder metadata: %v", err)
			writeError(w, http.StatusInternalServerError, "delete-folder-failed")
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func readFilesConfig(ctx context.Context, encryptedStore *store.Store, accountID string) (filesConfigV1, string, error) {
	kind := filesConfigKind(accountID)
	record, err := encryptedStore.GetLatestByKind(ctx, kind)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return defaultFilesConfig(accountID), "", nil
		}
		return filesConfigV1{}, "", err
	}

	var cfg filesConfigV1
	if err := json.Unmarshal(record.Payload, &cfg); err != nil {
		return defaultFilesConfig(accountID), record.ID, nil
	}

	normalized := normalizeFilesConfig(cfg, accountID)
	return normalized, record.ID, nil
}

func defaultFilesConfig(accountID string) filesConfigV1 {
	return filesConfigV1{
		SchemaVersion:  defaultFilesConfigSchemaV1,
		AccountID:      accountID,
		MaxUploadBytes: defaultMaxFileUploadBytes,
		UpdatedAt:      time.Now().UTC().Format(time.RFC3339Nano),
	}
}

func normalizeFilesConfig(input filesConfigV1, accountID string) filesConfigV1 {
	next := input
	next.SchemaVersion = defaultFilesConfigSchemaV1
	next.AccountID = accountID
	if next.MaxUploadBytes < minMaxFileUploadBytes || next.MaxUploadBytes > maxMaxFileUploadBytes {
		next.MaxUploadBytes = defaultMaxFileUploadBytes
	}
	if strings.TrimSpace(next.UpdatedAt) == "" {
		next.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}
	return next
}

func readFileItemRecords(ctx context.Context, encryptedStore *store.Store, kind string) ([]fileItemRecord, error) {
	records, err := encryptedStore.List(ctx, kind, maxFileListLimit)
	if err != nil {
		return nil, err
	}

	rows := make([]fileItemRecord, 0, len(records))
	for _, record := range records {
		var meta fileItemMetaV1
		if err := json.Unmarshal(record.Payload, &meta); err != nil {
			continue
		}
		meta.FileID = sanitizeIDToken(meta.FileID)
		meta.AccountID = sanitizeIDToken(meta.AccountID)
		meta.FolderID = sanitizeIDToken(meta.FolderID)
		meta.Name = sanitizeFileName(meta.Name)
		meta.Tags = normalizeTags(meta.Tags)
		if meta.FileID == "" || meta.AccountID == "" || meta.Name == "" {
			continue
		}
		rows = append(rows, fileItemRecord{RecordID: record.ID, Meta: meta})
	}
	return rows, nil
}

func readFileFolderRecords(ctx context.Context, encryptedStore *store.Store, kind string) ([]fileFolderRecord, error) {
	records, err := encryptedStore.List(ctx, kind, maxFileListLimit)
	if err != nil {
		return nil, err
	}

	rows := make([]fileFolderRecord, 0, len(records))
	for _, record := range records {
		var meta fileFolderV1
		if err := json.Unmarshal(record.Payload, &meta); err != nil {
			continue
		}
		meta.FolderID = sanitizeIDToken(meta.FolderID)
		meta.AccountID = sanitizeIDToken(meta.AccountID)
		meta.ParentID = sanitizeIDToken(meta.ParentID)
		meta.Name = strings.TrimSpace(meta.Name)
		if meta.FolderID == "" || meta.AccountID == "" || meta.Name == "" {
			continue
		}
		rows = append(rows, fileFolderRecord{RecordID: record.ID, Meta: meta})
	}
	return rows, nil
}

func findFileItemRecordByID(ctx context.Context, encryptedStore *store.Store, kind string, fileID string) (fileItemRecord, error) {
	rows, err := readFileItemRecords(ctx, encryptedStore, kind)
	if err != nil {
		return fileItemRecord{}, err
	}
	for _, row := range rows {
		if row.Meta.FileID == fileID {
			return row, nil
		}
	}
	return fileItemRecord{}, store.ErrNotFound
}

func findFileFolderRecordByID(ctx context.Context, encryptedStore *store.Store, kind string, folderID string) (fileFolderRecord, error) {
	rows, err := readFileFolderRecords(ctx, encryptedStore, kind)
	if err != nil {
		return fileFolderRecord{}, err
	}
	for _, row := range rows {
		if row.Meta.FolderID == folderID {
			return row, nil
		}
	}
	return fileFolderRecord{}, store.ErrNotFound
}

func putOrUpdateLatestByKind(ctx context.Context, encryptedStore *store.Store, kind string, payload any) (store.Record, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return store.Record{}, err
	}

	latest, err := encryptedStore.GetLatestByKind(ctx, kind)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return encryptedStore.Put(ctx, kind, raw)
		}
		return store.Record{}, err
	}

	return encryptedStore.Update(ctx, latest.ID, kind, raw)
}

func parseTagsFromRaw(raw string) []string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return []string{}
	}

	if strings.HasPrefix(trimmed, "[") {
		var values []string
		if err := json.Unmarshal([]byte(trimmed), &values); err == nil {
			return normalizeTags(values)
		}
	}

	parts := strings.Split(trimmed, ",")
	return normalizeTags(parts)
}

func normalizeTags(values []string) []string {
	seen := map[string]struct{}{}
	result := make([]string, 0, len(values))
	for _, value := range values {
		tag := strings.TrimSpace(value)
		if tag == "" {
			continue
		}
		normalized := strings.ToLower(tag)
		if _, exists := seen[normalized]; exists {
			continue
		}
		seen[normalized] = struct{}{}
		result = append(result, tag)
	}
	return result
}

func tagsContain(tags []string, targetLower string) bool {
	for _, tag := range tags {
		if strings.ToLower(strings.TrimSpace(tag)) == targetLower {
			return true
		}
	}
	return false
}

func parseBoolSafe(raw string) bool {
	normalized := strings.ToLower(strings.TrimSpace(raw))
	return normalized == "1" || normalized == "true" || normalized == "yes" || normalized == "on"
}

func parseOptionalBool(raw string) (bool, bool) {
	normalized := strings.ToLower(strings.TrimSpace(raw))
	switch normalized {
	case "1", "true", "yes", "on":
		return true, true
	case "0", "false", "no", "off":
		return false, true
	default:
		return false, false
	}
}

func normalizeFileScope(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "trash":
		return "trash"
	case "all":
		return "all"
	default:
		return "active"
	}
}

func normalizeFileTypeFilter(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "images":
		return "images"
	case "documents":
		return "documents"
	default:
		return "all"
	}
}

func parseFileListLimit(raw string) int {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return defaultFileListLimit
	}
	parsed, err := strconv.Atoi(trimmed)
	if err != nil || parsed <= 0 {
		return defaultFileListLimit
	}
	if parsed > maxFileListLimit {
		return maxFileListLimit
	}
	return parsed
}

func parseOffset(raw string) int {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0
	}
	parsed, err := strconv.Atoi(trimmed)
	if err != nil || parsed < 0 {
		return 0
	}
	return parsed
}

func isAllowedFileMime(mimeType string) bool {
	if strings.HasPrefix(mimeType, "image/") {
		return true
	}
	_, ok := allowedFileMimes[mimeType]
	return ok
}

func removeEncryptedFileBlob(dataDir string, relativePath string) {
	absolutePath, err := safeDataPath(dataDir, relativePath)
	if err != nil {
		return
	}
	if err := os.Remove(absolutePath); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("failed to delete file blob %s: %v", absolutePath, err)
	}
}

func folderHasDeletedAncestor(folderID string, folderMap map[string]fileFolderRecord) bool {
	current := strings.TrimSpace(folderID)
	seen := map[string]struct{}{}
	for current != "" {
		if _, exists := seen[current]; exists {
			break
		}
		seen[current] = struct{}{}
		row, found := folderMap[current]
		if !found {
			return false
		}
		if strings.TrimSpace(row.Meta.DeletedAt) != "" {
			return true
		}
		current = strings.TrimSpace(row.Meta.ParentID)
	}
	return false
}

func collectFolderSubtreeIDs(rootID string, children map[string][]string) []string {
	queue := []string{rootID}
	seen := map[string]struct{}{}
	result := make([]string, 0)

	for len(queue) > 0 {
		current := queue[0]
		queue = queue[1:]
		if current == "" {
			continue
		}
		if _, exists := seen[current]; exists {
			continue
		}
		seen[current] = struct{}{}
		result = append(result, current)
		for _, child := range children[current] {
			queue = append(queue, child)
		}
	}

	return result
}

func wouldCreateFolderCycle(folderID string, parentID string, folderMap map[string]fileFolderRecord) bool {
	current := strings.TrimSpace(parentID)
	seen := map[string]struct{}{}
	for current != "" {
		if current == folderID {
			return true
		}
		if _, exists := seen[current]; exists {
			return true
		}
		seen[current] = struct{}{}
		row, found := folderMap[current]
		if !found {
			return false
		}
		current = strings.TrimSpace(row.Meta.ParentID)
	}
	return false
}

func filesConfigKind(accountID string) string {
	return "files.config.v1:" + accountID
}

func filesItemKind(accountID string) string {
	return "files.item.meta.v1:" + accountID
}

func filesFolderKind(accountID string) string {
	return "files.folder.v1:" + accountID
}

func decodeUpdateFilesConfigRequest(body io.Reader) (updateFilesConfigRequest, error) {
	var req updateFilesConfigRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return updateFilesConfigRequest{}, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return updateFilesConfigRequest{}, errors.New("invalid trailing body")
	}
	return req, nil
}

func decodeUpdateFileRequest(body io.Reader) (updateFileRequest, error) {
	var req updateFileRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return updateFileRequest{}, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return updateFileRequest{}, errors.New("invalid trailing body")
	}
	return req, nil
}

func decodeCreateFolderRequest(body io.Reader) (createFolderRequest, error) {
	var req createFolderRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return createFolderRequest{}, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return createFolderRequest{}, errors.New("invalid trailing body")
	}
	return req, nil
}

func decodeUpdateFolderRequest(body io.Reader) (updateFolderRequest, error) {
	var req updateFolderRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return updateFolderRequest{}, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return updateFolderRequest{}, errors.New("invalid trailing body")
	}
	return req, nil
}
