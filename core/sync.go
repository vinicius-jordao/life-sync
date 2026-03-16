package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"lifehub/core/internal/store"
)

const (
	syncConfigFileName                = "sync-config.v1.json"
	syncRelayStateFileName            = "sync-relay-state.v1.json"
	syncSnapshotVersion               = 1
	syncTokenHeader                   = "X-LifeSync-Token"
	syncModePeerHTTP                  = "peer-http"
	syncModeRelay                     = "relay"
	defaultSyncIntervalSec            = 60
	minSyncIntervalSec                = 15
	maxSyncIntervalSec                = 3600
	syncLoopTickSec                   = 5
	defaultRelayPullLimit             = 64
	maxRelayPullLimit                 = 256
	defaultRelayDeltaBatchLimit       = 250
	localChangeDebounceSec            = 3
	startupSyncDelaySec               = 2
	initialRetryBackoffSec            = 5
	maxRetryBackoffSec                = 300
	relayProcessedMessageTTL          = 14 * 24 * time.Hour
	relayEnvelopeVersion              = 1
	maxSyncPayloadBytes         int64 = 256 * 1024 * 1024
)

var relayEnvelopeAAD = []byte("lifehub-relay-envelope-v1")

var syncAttachmentKindPrefixes = []string{
	"finance.attach.meta.v1:",
	"files.item.meta.v1:",
}

type coreSyncConfig struct {
	SyncMode        string `json:"syncMode"`
	Enabled         bool   `json:"enabled"`
	PeerURL         string `json:"peerUrl"`
	RelayURL        string `json:"relayUrl"`
	DeviceID        string `json:"deviceId"`
	Token           string `json:"token"`
	IntervalSeconds int    `json:"intervalSeconds"`
	UpdatedAt       string `json:"updatedAt"`
}

type coreSyncStatus struct {
	Running                 bool   `json:"running"`
	LastRunAt               string `json:"lastRunAt"`
	LastSuccessAt           string `json:"lastSuccessAt"`
	LastError               string `json:"lastError"`
	LastTrigger             string `json:"lastTrigger"`
	LastImportedInserted    int    `json:"lastImportedInserted"`
	LastImportedUpdated     int    `json:"lastImportedUpdated"`
	LastImportedSkipped     int    `json:"lastImportedSkipped"`
	LastImportedFailed      int    `json:"lastImportedFailed"`
	LastImportedAttachments int    `json:"lastImportedAttachments"`
	LastPushedRecords       int    `json:"lastPushedRecords"`
	LastPushedAttachments   int    `json:"lastPushedAttachments"`
	LastPulledMessages      int    `json:"lastPulledMessages"`
	LastAckedMessages       int    `json:"lastAckedMessages"`
}

type syncAttachmentBundle struct {
	Kind         string          `json:"kind"`
	RelativePath string          `json:"relativePath"`
	Meta         json.RawMessage `json:"meta,omitempty"`
	FileBase64   string          `json:"fileBase64"`
}

type syncSnapshot struct {
	SchemaVersion   int                    `json:"schemaVersion"`
	ExportedAt      string                 `json:"exportedAt"`
	Delta           bool                   `json:"delta,omitempty"`
	CursorUpdatedAt string                 `json:"cursorUpdatedAt,omitempty"`
	CursorRecordID  string                 `json:"cursorRecordId,omitempty"`
	Records         []store.Record         `json:"records"`
	Attachments     []syncAttachmentBundle `json:"attachments"`
}

type syncImportResult struct {
	Inserted        int `json:"inserted"`
	Updated         int `json:"updated"`
	Skipped         int `json:"skipped"`
	Failed          int `json:"failed"`
	AttachmentFiles int `json:"attachmentFiles"`
}

type relayEncryptedSnapshot struct {
	Version    int    `json:"version"`
	Nonce      string `json:"nonce"`
	Ciphertext string `json:"ciphertext"`
}

type relaySyncMessage struct {
	ID                string                  `json:"id"`
	FromDeviceID      string                  `json:"fromDeviceId"`
	ClientMessageID   string                  `json:"clientMessageId,omitempty"`
	Snapshot          syncSnapshot            `json:"snapshot,omitempty"`
	EncryptedSnapshot *relayEncryptedSnapshot `json:"encryptedSnapshot,omitempty"`
	CreatedAt         string                  `json:"createdAt"`
}

type relaySyncState struct {
	LastCursorUpdatedAt string            `json:"lastCursorUpdatedAt"`
	LastCursorRecordID  string            `json:"lastCursorRecordId"`
	ProcessedInbound    map[string]string `json:"processedInbound,omitempty"`
}

type syncManager struct {
	encryptedStore *store.Store
	info           store.RuntimeInfo
	client         *http.Client
	configPath     string
	relayStatePath string

	cfgMu sync.RWMutex
	cfg   coreSyncConfig

	statusMu sync.RWMutex
	status   coreSyncStatus

	runMu sync.Mutex

	relayStateMu sync.RWMutex
	relayState   relaySyncState

	autoMu            sync.RWMutex
	localChangeSeq    uint64
	syncedLocalSeq    uint64
	lastLocalChangeAt time.Time
	nextRetryAt       time.Time
	retryBackoff      time.Duration
}

func newSyncManager(encryptedStore *store.Store, info store.RuntimeInfo) *syncManager {
	manager := &syncManager{
		encryptedStore: encryptedStore,
		info:           info,
		client: &http.Client{
			Timeout: 90 * time.Second,
		},
		configPath:     filepath.Join(info.DataDir, syncConfigFileName),
		relayStatePath: filepath.Join(info.DataDir, syncRelayStateFileName),
		cfg: coreSyncConfig{
			SyncMode:        syncModePeerHTTP,
			Enabled:         false,
			PeerURL:         "",
			RelayURL:        "",
			DeviceID:        "",
			Token:           "",
			IntervalSeconds: defaultSyncIntervalSec,
			UpdatedAt:       time.Now().UTC().Format(time.RFC3339Nano),
		},
	}

	if err := manager.loadConfig(); err != nil {
		log.Printf("sync config load failed: %v", err)
	}
	if err := manager.loadRelayState(); err != nil {
		log.Printf("sync relay state load failed: %v", err)
	}

	return manager
}

func (m *syncManager) loadConfig() error {
	raw, err := os.ReadFile(m.configPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}

	var cfg coreSyncConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return err
	}

	normalized, err := normalizeSyncConfig(cfg)
	if err != nil {
		return err
	}
	loaded := normalized
	loaded.UpdatedAt = strings.TrimSpace(cfg.UpdatedAt)
	if loaded != cfg {
		if loaded.UpdatedAt == "" {
			loaded.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		}
		if err := m.saveConfig(loaded); err != nil {
			return err
		}
	}

	m.cfgMu.Lock()
	m.cfg = loaded
	m.cfgMu.Unlock()
	return nil
}

func (m *syncManager) saveConfig(next coreSyncConfig) error {
	raw, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(m.configPath, raw, 0o600)
}

func (m *syncManager) getConfig() coreSyncConfig {
	m.cfgMu.RLock()
	defer m.cfgMu.RUnlock()
	return m.cfg
}

func (m *syncManager) updateConfig(next coreSyncConfig) (coreSyncConfig, error) {
	normalized, err := normalizeSyncConfig(next)
	if err != nil {
		return coreSyncConfig{}, err
	}

	if err := m.saveConfig(normalized); err != nil {
		return coreSyncConfig{}, err
	}

	m.cfgMu.Lock()
	m.cfg = normalized
	m.cfgMu.Unlock()
	m.clearRetrySchedule()
	return normalized, nil
}

func (m *syncManager) loadRelayState() error {
	raw, err := os.ReadFile(m.relayStatePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}

	var state relaySyncState
	if err := json.Unmarshal(raw, &state); err != nil {
		return err
	}

	normalized, err := normalizeRelaySyncState(state)
	if err != nil {
		return err
	}
	if err := m.saveRelayState(normalized); err != nil {
		return err
	}

	m.relayStateMu.Lock()
	m.relayState = normalized
	m.relayStateMu.Unlock()
	return nil
}

func (m *syncManager) saveRelayState(next relaySyncState) error {
	raw, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(m.relayStatePath, raw, 0o600)
}

func (m *syncManager) getRelayState() relaySyncState {
	m.relayStateMu.RLock()
	defer m.relayStateMu.RUnlock()
	return cloneRelaySyncState(m.relayState)
}

func (m *syncManager) updateRelayState(cursorUpdatedAt string, cursorRecordID string) error {
	current := m.getRelayState()
	next, err := advanceRelayCursor(current, cursorUpdatedAt, cursorRecordID)
	if err != nil {
		return err
	}
	normalizedNext, err := normalizeRelaySyncState(next)
	if err != nil {
		return err
	}
	if relaySyncStateEqual(normalizedNext, current) {
		return nil
	}
	if err := m.saveRelayState(normalizedNext); err != nil {
		return err
	}

	m.relayStateMu.Lock()
	m.relayState = normalizedNext
	m.relayStateMu.Unlock()
	return nil
}

func (m *syncManager) markRelayMessagesProcessed(messageIDs []string) error {
	if len(messageIDs) == 0 {
		return nil
	}

	current := m.getRelayState()
	if current.ProcessedInbound == nil {
		current.ProcessedInbound = make(map[string]string)
	}

	nowRaw := time.Now().UTC().Format(time.RFC3339Nano)
	changed := false
	for _, rawID := range messageIDs {
		messageID := strings.TrimSpace(rawID)
		if messageID == "" {
			continue
		}
		if _, exists := current.ProcessedInbound[messageID]; !exists {
			changed = true
		}
		current.ProcessedInbound[messageID] = nowRaw
	}
	normalized, err := normalizeRelaySyncState(current)
	if err != nil {
		return err
	}
	if !changed && relaySyncStateEqual(normalized, current) {
		return nil
	}

	if err := m.saveRelayState(normalized); err != nil {
		return err
	}

	m.relayStateMu.Lock()
	m.relayState = normalized
	m.relayStateMu.Unlock()
	return nil
}

func (m *syncManager) getStatus() coreSyncStatus {
	m.statusMu.RLock()
	defer m.statusMu.RUnlock()
	return m.status
}

func (m *syncManager) setRunning(running bool, trigger string) {
	m.statusMu.Lock()
	defer m.statusMu.Unlock()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	m.status.Running = running
	if running {
		m.status.LastRunAt = now
		m.status.LastTrigger = trigger
		m.status.LastError = ""
	}
}

func (m *syncManager) setSuccess(imported syncImportResult, pushedRecords int, pushedAttachments int, pulledMessages int, ackedMessages int) {
	m.statusMu.Lock()
	defer m.statusMu.Unlock()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	m.status.LastSuccessAt = now
	m.status.LastError = ""
	m.status.LastImportedInserted = imported.Inserted
	m.status.LastImportedUpdated = imported.Updated
	m.status.LastImportedSkipped = imported.Skipped
	m.status.LastImportedFailed = imported.Failed
	m.status.LastImportedAttachments = imported.AttachmentFiles
	m.status.LastPushedRecords = pushedRecords
	m.status.LastPushedAttachments = pushedAttachments
	m.status.LastPulledMessages = pulledMessages
	m.status.LastAckedMessages = ackedMessages
}

func (m *syncManager) setError(err error) {
	m.statusMu.Lock()
	defer m.statusMu.Unlock()
	if err != nil {
		m.status.LastError = err.Error()
	}
}

func (m *syncManager) handleStoreMutation(event store.MutationEvent) {
	if event.Source != store.MutationSourceLocal {
		return
	}

	m.autoMu.Lock()
	m.localChangeSeq += 1
	m.lastLocalChangeAt = time.Now().UTC()
	m.autoMu.Unlock()
}

func (m *syncManager) snapshotLocalChangeSeq() uint64 {
	m.autoMu.RLock()
	defer m.autoMu.RUnlock()
	return m.localChangeSeq
}

func (m *syncManager) markLocalChangesSynced(seq uint64) {
	m.autoMu.Lock()
	if seq > m.syncedLocalSeq {
		m.syncedLocalSeq = seq
	}
	m.autoMu.Unlock()
}

func (m *syncManager) hasPendingLocalChange(now time.Time) bool {
	m.autoMu.RLock()
	defer m.autoMu.RUnlock()
	if m.localChangeSeq <= m.syncedLocalSeq {
		return false
	}
	if m.lastLocalChangeAt.IsZero() {
		return false
	}
	return now.Sub(m.lastLocalChangeAt) >= (localChangeDebounceSec * time.Second)
}

func (m *syncManager) clearRetrySchedule() {
	m.autoMu.Lock()
	m.nextRetryAt = time.Time{}
	m.retryBackoff = 0
	m.autoMu.Unlock()
}

func (m *syncManager) scheduleRetry(now time.Time) time.Time {
	m.autoMu.Lock()
	defer m.autoMu.Unlock()

	nextBackoff := m.retryBackoff
	if nextBackoff <= 0 {
		nextBackoff = initialRetryBackoffSec * time.Second
	} else {
		nextBackoff *= 2
		maxBackoff := maxRetryBackoffSec * time.Second
		if nextBackoff > maxBackoff {
			nextBackoff = maxBackoff
		}
	}

	m.retryBackoff = nextBackoff
	m.nextRetryAt = now.Add(nextBackoff)
	return m.nextRetryAt
}

func (m *syncManager) shouldRunRetry(now time.Time) bool {
	m.autoMu.RLock()
	defer m.autoMu.RUnlock()
	if m.nextRetryAt.IsZero() {
		return false
	}
	return !now.Before(m.nextRetryAt)
}

func isRetryableSyncError(err error) bool {
	if err == nil {
		return false
	}

	message := strings.TrimSpace(err.Error())
	if message == "" {
		return true
	}

	nonRetryable := []string{
		"sync-disabled",
		"sync-peer-url-required",
		"sync-relay-url-required",
		"sync-device-id-required",
		"sync-relay-token-required",
		"invalid-sync-mode",
		"invalid-peer-url",
		"invalid-relay-url",
	}

	for _, code := range nonRetryable {
		if strings.Contains(message, code) {
			return false
		}
	}
	return true
}

func (m *syncManager) runAutoSyncAttempt(ctx context.Context, trigger string) {
	seqBeforeRun := m.snapshotLocalChangeSeq()
	if err := m.runOnce(ctx, trigger); err != nil {
		if isRetryableSyncError(err) {
			nextRetryAt := m.scheduleRetry(time.Now().UTC())
			log.Printf("%s sync failed: %v (next retry at %s)", trigger, err, nextRetryAt.Format(time.RFC3339Nano))
		} else {
			m.clearRetrySchedule()
			log.Printf("%s sync failed: %v", trigger, err)
		}
		return
	}

	m.markLocalChangesSynced(seqBeforeRun)
	m.clearRetrySchedule()
}

func (m *syncManager) start(ctx context.Context) {
	ticker := time.NewTicker(syncLoopTickSec * time.Second)
	startupTimer := time.NewTimer(startupSyncDelaySec * time.Second)
	go func() {
		defer ticker.Stop()
		defer startupTimer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-startupTimer.C:
				cfg := m.getConfig()
				if !cfg.Enabled {
					continue
				}
				m.runAutoSyncAttempt(context.Background(), "startup")
			case <-ticker.C:
				cfg := m.getConfig()
				if !cfg.Enabled {
					m.clearRetrySchedule()
					continue
				}

				now := time.Now().UTC()
				if m.shouldRunRetry(now) {
					m.runAutoSyncAttempt(context.Background(), "retry")
					continue
				}

				if m.hasPendingLocalChange(now) {
					m.runAutoSyncAttempt(context.Background(), "event")
					continue
				}

				if !m.shouldRunNow(cfg.IntervalSeconds) {
					continue
				}

				m.runAutoSyncAttempt(context.Background(), "auto")
			}
		}
	}()
}

func (m *syncManager) shouldRunNow(intervalSeconds int) bool {
	if intervalSeconds < minSyncIntervalSec {
		intervalSeconds = minSyncIntervalSec
	}

	status := m.getStatus()
	if status.Running {
		return false
	}
	if strings.TrimSpace(status.LastRunAt) == "" {
		return true
	}

	lastRunAt, err := time.Parse(time.RFC3339Nano, status.LastRunAt)
	if err != nil {
		return true
	}

	return time.Since(lastRunAt) >= (time.Duration(intervalSeconds) * time.Second)
}

func (m *syncManager) runOnce(ctx context.Context, trigger string) error {
	m.runMu.Lock()
	defer m.runMu.Unlock()

	cfg := m.getConfig()
	if !cfg.Enabled {
		return errors.New("sync-disabled")
	}
	if cfg.SyncMode == syncModeRelay {
		if strings.TrimSpace(cfg.RelayURL) == "" {
			return errors.New("sync-relay-url-required")
		}
		if strings.TrimSpace(cfg.DeviceID) == "" {
			return errors.New("sync-device-id-required")
		}
		if strings.TrimSpace(cfg.Token) == "" {
			return errors.New("sync-relay-token-required")
		}
	} else if strings.TrimSpace(cfg.PeerURL) == "" {
		return errors.New("sync-peer-url-required")
	}

	m.setRunning(true, trigger)
	defer m.setRunning(false, trigger)

	runCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()

	switch cfg.SyncMode {
	case syncModeRelay:
		return m.runRelaySync(runCtx, cfg)
	default:
		return m.runPeerHTTPSync(runCtx, cfg)
	}
}

func (m *syncManager) runPeerHTTPSync(ctx context.Context, cfg coreSyncConfig) error {
	localSnapshot, err := m.exportSnapshot(ctx)
	if err != nil {
		m.setError(err)
		return err
	}

	remoteSnapshot, err := m.fetchRemoteSnapshot(ctx, cfg)
	if err != nil {
		m.setError(err)
		return err
	}

	imported, err := m.importSnapshot(ctx, remoteSnapshot)
	if err != nil {
		m.setError(err)
		return err
	}

	if err := m.pushSnapshot(ctx, cfg, localSnapshot); err != nil {
		m.setError(err)
		return err
	}

	m.setSuccess(imported, len(localSnapshot.Records), len(localSnapshot.Attachments), 0, 0)
	return nil
}

func (m *syncManager) runRelaySync(ctx context.Context, cfg coreSyncConfig) error {
	cursor := m.getRelayState()
	localSnapshot, nextCursorUpdatedAt, nextCursorRecordID, cursorAdvanced, err := m.exportRelayDeltaSnapshot(ctx, cursor, defaultRelayDeltaBatchLimit)
	if err != nil {
		m.setError(err)
		return err
	}

	pushedRecords := 0
	pushedAttachments := 0
	if len(localSnapshot.Records) > 0 || len(localSnapshot.Attachments) > 0 {
		if err := m.pushRelaySnapshot(ctx, cfg, localSnapshot); err != nil {
			m.setError(err)
			return err
		}
		pushedRecords = len(localSnapshot.Records)
		pushedAttachments = len(localSnapshot.Attachments)
		if err := m.updateRelayState(nextCursorUpdatedAt, nextCursorRecordID); err != nil {
			m.setError(err)
			return err
		}
	} else if cursorAdvanced {
		if err := m.updateRelayState(nextCursorUpdatedAt, nextCursorRecordID); err != nil {
			m.setError(err)
			return err
		}
	}

	relayMessages, err := m.pullRelaySnapshots(ctx, cfg, defaultRelayPullLimit)
	if err != nil {
		m.setError(err)
		return err
	}
	sortRelayMessagesForImport(relayMessages)

	imported := syncImportResult{}
	ackIDs := make([]string, 0, len(relayMessages))
	seenBatchIDs := make(map[string]struct{}, len(relayMessages))
	stateAfterImport := m.getRelayState()
	for _, message := range relayMessages {
		messageID := strings.TrimSpace(message.ID)
		if messageID == "" {
			continue
		}
		if _, seen := seenBatchIDs[messageID]; seen {
			ackIDs = append(ackIDs, messageID)
			continue
		}
		seenBatchIDs[messageID] = struct{}{}

		if relayMessageProcessed(stateAfterImport, messageID) {
			ackIDs = append(ackIDs, messageID)
			continue
		}

		importResult, importErr := m.importSnapshot(ctx, message.Snapshot)
		if importErr != nil {
			continue
		}
		imported.Inserted += importResult.Inserted
		imported.Updated += importResult.Updated
		imported.Skipped += importResult.Skipped
		imported.Failed += importResult.Failed
		imported.AttachmentFiles += importResult.AttachmentFiles
		ackIDs = append(ackIDs, messageID)
	}

	ackedMessages := 0
	if len(ackIDs) > 0 {
		ackedMessages, err = m.ackRelaySnapshots(ctx, cfg, ackIDs)
		if err != nil {
			m.setError(err)
			return err
		}
		if err := m.markRelayMessagesProcessed(ackIDs); err != nil {
			m.setError(err)
			return err
		}
	}

	m.setSuccess(imported, pushedRecords, pushedAttachments, len(relayMessages), ackedMessages)
	return nil
}

func (m *syncManager) exportSnapshot(ctx context.Context) (syncSnapshot, error) {
	records, err := m.encryptedStore.ListAll(ctx)
	if err != nil {
		return syncSnapshot{}, err
	}

	exportedRecords := make([]store.Record, 0, len(records))
	attachments := make([]syncAttachmentBundle, 0)
	for _, record := range records {
		if !shouldSyncKind(record.Kind) {
			continue
		}
		exportedRecords = append(exportedRecords, record)

		if !isSyncAttachmentKind(record.Kind) {
			continue
		}
		relativePath, ok := extractAttachmentRelativePath(record.Kind, record.Payload)
		if !ok {
			continue
		}

		absolutePath, err := safeDataPath(m.info.DataDir, relativePath)
		if err != nil {
			continue
		}

		decoded, err := readAttachmentPlaintextFile(m.encryptedStore, absolutePath)
		if err != nil {
			continue
		}

		attachments = append(attachments, syncAttachmentBundle{
			Kind:         strings.TrimSpace(record.Kind),
			RelativePath: relativePath,
			FileBase64:   base64.StdEncoding.EncodeToString(decoded),
		})
	}

	return syncSnapshot{
		SchemaVersion: syncSnapshotVersion,
		ExportedAt:    time.Now().UTC().Format(time.RFC3339Nano),
		Records:       exportedRecords,
		Attachments:   attachments,
	}, nil
}

func (m *syncManager) exportRelayDeltaSnapshot(ctx context.Context, cursor relaySyncState, limit int) (syncSnapshot, string, string, bool, error) {
	normalizedCursor, err := normalizeRelaySyncState(cursor)
	if err != nil {
		return syncSnapshot{}, "", "", false, err
	}
	cursorUpdatedAt, err := parseRelayCursorUpdatedAt(normalizedCursor.LastCursorUpdatedAt)
	if err != nil {
		return syncSnapshot{}, "", "", false, err
	}

	records, err := m.encryptedStore.ListUpdatedAfter(ctx, cursorUpdatedAt, normalizedCursor.LastCursorRecordID, limit)
	if err != nil {
		return syncSnapshot{}, "", "", false, err
	}

	exportedRecords := make([]store.Record, 0, len(records))
	attachments := make([]syncAttachmentBundle, 0)
	seenAttachmentPaths := make(map[string]struct{})

	nextCursorUpdatedAt := normalizedCursor.LastCursorUpdatedAt
	nextCursorRecordID := normalizedCursor.LastCursorRecordID

	for _, record := range records {
		nextCursorUpdatedAt = record.UpdatedAt.UTC().Format(time.RFC3339Nano)
		nextCursorRecordID = strings.TrimSpace(record.ID)

		if !shouldSyncKind(record.Kind) {
			continue
		}
		exportedRecords = append(exportedRecords, record)

		if !isSyncAttachmentKind(record.Kind) {
			continue
		}
		relativePath, ok := extractAttachmentRelativePath(record.Kind, record.Payload)
		if !ok {
			continue
		}
		if _, exists := seenAttachmentPaths[relativePath]; exists {
			continue
		}

		absolutePath, err := safeDataPath(m.info.DataDir, relativePath)
		if err != nil {
			continue
		}

		decoded, err := readAttachmentPlaintextFile(m.encryptedStore, absolutePath)
		if err != nil {
			continue
		}
		seenAttachmentPaths[relativePath] = struct{}{}
		attachments = append(attachments, syncAttachmentBundle{
			Kind:         strings.TrimSpace(record.Kind),
			RelativePath: relativePath,
			FileBase64:   base64.StdEncoding.EncodeToString(decoded),
		})
	}

	nextState, err := advanceRelayCursor(normalizedCursor, nextCursorUpdatedAt, nextCursorRecordID)
	if err != nil {
		return syncSnapshot{}, "", "", false, err
	}
	cursorAdvanced := !relaySyncStateEqual(nextState, normalizedCursor)

	return syncSnapshot{
		SchemaVersion:   syncSnapshotVersion,
		ExportedAt:      time.Now().UTC().Format(time.RFC3339Nano),
		Delta:           true,
		CursorUpdatedAt: nextState.LastCursorUpdatedAt,
		CursorRecordID:  nextState.LastCursorRecordID,
		Records:         exportedRecords,
		Attachments:     attachments,
	}, nextState.LastCursorUpdatedAt, nextState.LastCursorRecordID, cursorAdvanced, nil
}

func (m *syncManager) fetchRemoteSnapshot(ctx context.Context, cfg coreSyncConfig) (syncSnapshot, error) {
	endpoint := strings.TrimRight(cfg.PeerURL, "/") + "/sync/export"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return syncSnapshot{}, err
	}
	if strings.TrimSpace(cfg.Token) != "" {
		req.Header.Set(syncTokenHeader, cfg.Token)
	}

	response, err := m.client.Do(req)
	if err != nil {
		return syncSnapshot{}, err
	}
	defer response.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(response.Body, maxSyncPayloadBytes))
	if err != nil {
		return syncSnapshot{}, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return syncSnapshot{}, fmt.Errorf("remote-export-failed:%d", response.StatusCode)
	}

	return decodeSyncSnapshot(raw)
}

func (m *syncManager) pushSnapshot(ctx context.Context, cfg coreSyncConfig, snapshot syncSnapshot) error {
	endpoint := strings.TrimRight(cfg.PeerURL, "/") + "/sync/import"
	raw, err := json.Marshal(map[string]any{
		"snapshot": snapshot,
	})
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(cfg.Token) != "" {
		req.Header.Set(syncTokenHeader, cfg.Token)
	}

	response, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer response.Body.Close()

	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("remote-import-failed:%d", response.StatusCode)
	}
	return nil
}

func (m *syncManager) pushRelaySnapshot(ctx context.Context, cfg coreSyncConfig, snapshot syncSnapshot) error {
	envelope, err := encryptRelaySnapshot(snapshot, cfg.Token)
	if err != nil {
		return err
	}
	clientMessageID := relayClientMessageID(cfg.DeviceID, envelope)

	endpoint := strings.TrimRight(cfg.RelayURL, "/") + "/relay/sync/push"
	raw, err := json.Marshal(map[string]any{
		"fromDeviceId":      cfg.DeviceID,
		"messageId":         clientMessageID,
		"encryptedSnapshot": envelope,
	})
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(cfg.Token) != "" {
		req.Header.Set(syncTokenHeader, cfg.Token)
	}

	response, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer response.Body.Close()

	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("relay-push-failed:%d", response.StatusCode)
	}

	return nil
}

func (m *syncManager) pullRelaySnapshots(ctx context.Context, cfg coreSyncConfig, limit int) ([]relaySyncMessage, error) {
	if limit <= 0 {
		limit = defaultRelayPullLimit
	}
	if limit > maxRelayPullLimit {
		limit = maxRelayPullLimit
	}

	endpoint := strings.TrimRight(cfg.RelayURL, "/") + "/relay/sync/pull"
	requestURL, err := url.Parse(endpoint)
	if err != nil {
		return nil, errors.New("invalid-relay-url")
	}

	query := requestURL.Query()
	query.Set("deviceId", cfg.DeviceID)
	query.Set("limit", fmt.Sprintf("%d", limit))
	requestURL.RawQuery = query.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, requestURL.String(), nil)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(cfg.Token) != "" {
		req.Header.Set(syncTokenHeader, cfg.Token)
	}

	response, err := m.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(response.Body, maxSyncPayloadBytes))
	if err != nil {
		return nil, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("relay-pull-failed:%d", response.StatusCode)
	}

	var payload struct {
		Messages []relaySyncMessage `json:"messages"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, errors.New("invalid-relay-pull-payload")
	}

	messages := make([]relaySyncMessage, 0, len(payload.Messages))
	for _, message := range payload.Messages {
		messageID := strings.TrimSpace(message.ID)
		fromDeviceID := sanitizeIDToken(message.FromDeviceID)
		if messageID == "" || fromDeviceID == "" || fromDeviceID == cfg.DeviceID {
			continue
		}

		var snapshot syncSnapshot
		if message.EncryptedSnapshot != nil {
			decoded, decryptErr := decryptRelaySnapshot(*message.EncryptedSnapshot, cfg.Token)
			if decryptErr != nil {
				continue
			}
			snapshot = decoded
		} else {
			snapshot = normalizeSyncSnapshot(message.Snapshot)
		}

		message.ID = messageID
		message.FromDeviceID = fromDeviceID
		message.ClientMessageID = sanitizeIDToken(message.ClientMessageID)
		message.Snapshot = snapshot
		message.EncryptedSnapshot = nil
		message.CreatedAt = strings.TrimSpace(message.CreatedAt)
		messages = append(messages, message)
	}

	return messages, nil
}

func (m *syncManager) ackRelaySnapshots(ctx context.Context, cfg coreSyncConfig, messageIDs []string) (int, error) {
	cleanIDs := make([]string, 0, len(messageIDs))
	seen := make(map[string]struct{}, len(messageIDs))
	for _, messageID := range messageIDs {
		normalized := strings.TrimSpace(messageID)
		if normalized == "" {
			continue
		}
		if _, ok := seen[normalized]; ok {
			continue
		}
		seen[normalized] = struct{}{}
		cleanIDs = append(cleanIDs, normalized)
	}
	if len(cleanIDs) == 0 {
		return 0, nil
	}

	endpoint := strings.TrimRight(cfg.RelayURL, "/") + "/relay/sync/ack"
	raw, err := json.Marshal(map[string]any{
		"deviceId":   cfg.DeviceID,
		"messageIds": cleanIDs,
	})
	if err != nil {
		return 0, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(cfg.Token) != "" {
		req.Header.Set(syncTokenHeader, cfg.Token)
	}

	response, err := m.client.Do(req)
	if err != nil {
		return 0, err
	}
	defer response.Body.Close()

	rawResponse, err := io.ReadAll(io.LimitReader(response.Body, 64*1024))
	if err != nil {
		return 0, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return 0, fmt.Errorf("relay-ack-failed:%d", response.StatusCode)
	}

	var payload struct {
		Acked int `json:"acked"`
	}
	if err := json.Unmarshal(rawResponse, &payload); err != nil {
		return len(cleanIDs), nil
	}
	if payload.Acked < 0 {
		return 0, nil
	}
	return payload.Acked, nil
}

func (m *syncManager) importSnapshot(ctx context.Context, snapshot syncSnapshot) (syncImportResult, error) {
	result := syncImportResult{}

	for _, record := range snapshot.Records {
		if !shouldSyncKind(record.Kind) {
			continue
		}

		action, err := m.encryptedStore.UpsertFromSync(ctx, record)
		if err != nil {
			result.Failed += 1
			continue
		}

		switch action {
		case "inserted":
			result.Inserted += 1
		case "updated":
			result.Updated += 1
		default:
			result.Skipped += 1
		}
	}

	for _, item := range snapshot.Attachments {
		relativePath := resolveSyncAttachmentRelativePath(item)
		if relativePath == "" || strings.TrimSpace(item.FileBase64) == "" {
			continue
		}

		decoded, err := base64.StdEncoding.DecodeString(item.FileBase64)
		if err != nil {
			continue
		}

		absolutePath, err := safeDataPath(m.info.DataDir, relativePath)
		if err != nil {
			continue
		}

		if err := os.MkdirAll(filepath.Dir(absolutePath), 0o700); err != nil {
			continue
		}
		if err := writeAttachmentPlaintextFile(m.encryptedStore, absolutePath, decoded); err != nil {
			continue
		}

		result.AttachmentFiles += 1
	}

	return result, nil
}

func normalizeSyncConfig(input coreSyncConfig) (coreSyncConfig, error) {
	mode := strings.ToLower(strings.TrimSpace(input.SyncMode))
	switch mode {
	case "", syncModePeerHTTP:
		mode = syncModePeerHTTP
	case syncModeRelay:
	default:
		return coreSyncConfig{}, errors.New("invalid-sync-mode")
	}

	peerURL := strings.TrimSpace(input.PeerURL)
	if peerURL != "" {
		parsed, err := url.Parse(peerURL)
		if err != nil {
			return coreSyncConfig{}, errors.New("invalid-peer-url")
		}
		scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
		if scheme != "http" && scheme != "https" {
			return coreSyncConfig{}, errors.New("invalid-peer-url")
		}
		if strings.TrimSpace(parsed.Host) == "" {
			return coreSyncConfig{}, errors.New("invalid-peer-url")
		}
		parsed.Path = ""
		parsed.RawQuery = ""
		parsed.Fragment = ""
		peerURL = strings.TrimRight(parsed.String(), "/")
	}

	relayURL := strings.TrimSpace(input.RelayURL)
	if relayURL != "" {
		parsed, err := url.Parse(relayURL)
		if err != nil {
			return coreSyncConfig{}, errors.New("invalid-relay-url")
		}
		scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
		if scheme != "http" && scheme != "https" {
			return coreSyncConfig{}, errors.New("invalid-relay-url")
		}
		if strings.TrimSpace(parsed.Host) == "" {
			return coreSyncConfig{}, errors.New("invalid-relay-url")
		}
		parsed.Path = ""
		parsed.RawQuery = ""
		parsed.Fragment = ""
		relayURL = strings.TrimRight(parsed.String(), "/")
	}

	deviceID := sanitizeIDToken(input.DeviceID)
	if mode == syncModeRelay && deviceID == "" {
		generated, err := newSyncDeviceID()
		if err != nil {
			return coreSyncConfig{}, errors.New("sync-device-id-generate-failed")
		}
		deviceID = generated
	}

	interval := input.IntervalSeconds
	if interval <= 0 {
		interval = defaultSyncIntervalSec
	}
	if interval < minSyncIntervalSec {
		interval = minSyncIntervalSec
	}
	if interval > maxSyncIntervalSec {
		interval = maxSyncIntervalSec
	}

	if input.Enabled {
		if mode == syncModeRelay {
			if relayURL == "" {
				return coreSyncConfig{}, errors.New("sync-relay-url-required")
			}
			if deviceID == "" {
				return coreSyncConfig{}, errors.New("sync-device-id-required")
			}
			if strings.TrimSpace(input.Token) == "" {
				return coreSyncConfig{}, errors.New("sync-relay-token-required")
			}
		} else if peerURL == "" {
			return coreSyncConfig{}, errors.New("sync-peer-url-required")
		}
	}

	return coreSyncConfig{
		SyncMode:        mode,
		Enabled:         input.Enabled,
		PeerURL:         peerURL,
		RelayURL:        relayURL,
		DeviceID:        deviceID,
		Token:           strings.TrimSpace(input.Token),
		IntervalSeconds: interval,
		UpdatedAt:       time.Now().UTC().Format(time.RFC3339Nano),
	}, nil
}

func newSyncDeviceID() (string, error) {
	raw := make([]byte, 12)
	if _, err := io.ReadFull(rand.Reader, raw); err != nil {
		return "", err
	}
	return "device-" + hex.EncodeToString(raw), nil
}

func normalizeRelaySyncState(input relaySyncState) (relaySyncState, error) {
	next := relaySyncState{
		LastCursorUpdatedAt: strings.TrimSpace(input.LastCursorUpdatedAt),
		LastCursorRecordID:  strings.TrimSpace(input.LastCursorRecordID),
	}

	if next.LastCursorUpdatedAt != "" {
		parsed, err := time.Parse(time.RFC3339Nano, next.LastCursorUpdatedAt)
		if err != nil {
			return relaySyncState{}, errors.New("invalid-relay-cursor")
		}
		next.LastCursorUpdatedAt = parsed.UTC().Format(time.RFC3339Nano)
	} else {
		next.LastCursorRecordID = ""
	}

	if len(input.ProcessedInbound) > 0 {
		cutoff := time.Now().UTC().Add(-relayProcessedMessageTTL)
		next.ProcessedInbound = make(map[string]string, len(input.ProcessedInbound))
		for rawID, rawSeenAt := range input.ProcessedInbound {
			messageID := strings.TrimSpace(rawID)
			if messageID == "" {
				continue
			}

			seenAtRaw := strings.TrimSpace(rawSeenAt)
			seenAt, err := time.Parse(time.RFC3339Nano, seenAtRaw)
			if err != nil {
				continue
			}
			seenAt = seenAt.UTC()
			if seenAt.Before(cutoff) {
				continue
			}
			next.ProcessedInbound[messageID] = seenAt.Format(time.RFC3339Nano)
		}
		if len(next.ProcessedInbound) == 0 {
			next.ProcessedInbound = nil
		}
	}

	return next, nil
}

func parseRelayCursorUpdatedAt(raw string) (time.Time, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return time.Time{}, nil
	}
	parsed, err := time.Parse(time.RFC3339Nano, trimmed)
	if err != nil {
		return time.Time{}, errors.New("invalid-relay-cursor")
	}
	return parsed.UTC(), nil
}

func advanceRelayCursor(current relaySyncState, nextUpdatedAt string, nextRecordID string) (relaySyncState, error) {
	normalizedCurrent, err := normalizeRelaySyncState(current)
	if err != nil {
		return relaySyncState{}, err
	}

	candidateUpdatedAt := strings.TrimSpace(nextUpdatedAt)
	candidateRecordID := strings.TrimSpace(nextRecordID)
	if candidateUpdatedAt == "" {
		return normalizedCurrent, nil
	}

	parsed, err := time.Parse(time.RFC3339Nano, candidateUpdatedAt)
	if err != nil {
		return relaySyncState{}, errors.New("invalid-relay-cursor")
	}
	normalizedCandidate := cloneRelaySyncState(normalizedCurrent)
	normalizedCandidate.LastCursorUpdatedAt = parsed.UTC().Format(time.RFC3339Nano)
	normalizedCandidate.LastCursorRecordID = candidateRecordID

	cmp := compareRelayCursor(normalizedCandidate.LastCursorUpdatedAt, normalizedCandidate.LastCursorRecordID, normalizedCurrent.LastCursorUpdatedAt, normalizedCurrent.LastCursorRecordID)
	if cmp <= 0 {
		return normalizedCurrent, nil
	}
	return normalizedCandidate, nil
}

func compareRelayCursor(updatedAtA string, recordIDA string, updatedAtB string, recordIDB string) int {
	timeA, errA := parseRelayCursorUpdatedAt(updatedAtA)
	timeB, errB := parseRelayCursorUpdatedAt(updatedAtB)
	if errA != nil || errB != nil {
		return strings.Compare(strings.TrimSpace(updatedAtA)+"|"+strings.TrimSpace(recordIDA), strings.TrimSpace(updatedAtB)+"|"+strings.TrimSpace(recordIDB))
	}
	if timeA.Before(timeB) {
		return -1
	}
	if timeA.After(timeB) {
		return 1
	}
	return strings.Compare(strings.TrimSpace(recordIDA), strings.TrimSpace(recordIDB))
}

func cloneRelaySyncState(input relaySyncState) relaySyncState {
	next := relaySyncState{
		LastCursorUpdatedAt: strings.TrimSpace(input.LastCursorUpdatedAt),
		LastCursorRecordID:  strings.TrimSpace(input.LastCursorRecordID),
	}
	if len(input.ProcessedInbound) > 0 {
		next.ProcessedInbound = make(map[string]string, len(input.ProcessedInbound))
		for key, value := range input.ProcessedInbound {
			next.ProcessedInbound[key] = value
		}
	}
	return next
}

func relaySyncStateEqual(a relaySyncState, b relaySyncState) bool {
	if strings.TrimSpace(a.LastCursorUpdatedAt) != strings.TrimSpace(b.LastCursorUpdatedAt) {
		return false
	}
	if strings.TrimSpace(a.LastCursorRecordID) != strings.TrimSpace(b.LastCursorRecordID) {
		return false
	}
	return syncStringMapEqual(a.ProcessedInbound, b.ProcessedInbound)
}

func syncStringMapEqual(a map[string]string, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for key, valueA := range a {
		valueB, ok := b[key]
		if !ok || valueA != valueB {
			return false
		}
	}
	return true
}

func relayMessageProcessed(state relaySyncState, messageID string) bool {
	messageID = strings.TrimSpace(messageID)
	if messageID == "" || len(state.ProcessedInbound) == 0 {
		return false
	}
	_, ok := state.ProcessedInbound[messageID]
	return ok
}

func sortRelayMessagesForImport(messages []relaySyncMessage) {
	sort.SliceStable(messages, func(i int, j int) bool {
		a := messages[i]
		b := messages[j]

		ack := compareRelayCursor(a.Snapshot.CursorUpdatedAt, a.Snapshot.CursorRecordID, b.Snapshot.CursorUpdatedAt, b.Snapshot.CursorRecordID)
		if ack != 0 {
			return ack < 0
		}

		aCreated := strings.TrimSpace(a.CreatedAt)
		bCreated := strings.TrimSpace(b.CreatedAt)
		if aCreated != bCreated {
			aTime, aErr := time.Parse(time.RFC3339Nano, aCreated)
			bTime, bErr := time.Parse(time.RFC3339Nano, bCreated)
			if aErr == nil && bErr == nil {
				if aTime.Before(bTime) {
					return true
				}
				if aTime.After(bTime) {
					return false
				}
			} else {
				return aCreated < bCreated
			}
		}

		return strings.TrimSpace(a.ID) < strings.TrimSpace(b.ID)
	})
}

func relayClientMessageID(deviceID string, envelope relayEncryptedSnapshot) string {
	base := sanitizeIDToken(deviceID) + "|" + strings.TrimSpace(envelope.Nonce) + "|" + strings.TrimSpace(envelope.Ciphertext)
	sum := sha256.Sum256([]byte(base))
	return "msg-" + hex.EncodeToString(sum[:12])
}

func relaySyncKey(token string) ([]byte, error) {
	normalized := strings.TrimSpace(token)
	if normalized == "" {
		return nil, errors.New("sync-relay-token-required")
	}
	sum := sha256.Sum256([]byte("lifehub-relay-sync-v1:" + normalized))
	key := make([]byte, len(sum))
	copy(key, sum[:])
	return key, nil
}

func encryptRelaySnapshot(snapshot syncSnapshot, token string) (relayEncryptedSnapshot, error) {
	key, err := relaySyncKey(token)
	if err != nil {
		return relayEncryptedSnapshot{}, err
	}

	raw, err := json.Marshal(snapshot)
	if err != nil {
		return relayEncryptedSnapshot{}, err
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return relayEncryptedSnapshot{}, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return relayEncryptedSnapshot{}, err
	}

	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return relayEncryptedSnapshot{}, err
	}

	ciphertext := gcm.Seal(nil, nonce, raw, relayEnvelopeAAD)
	return relayEncryptedSnapshot{
		Version:    relayEnvelopeVersion,
		Nonce:      base64.StdEncoding.EncodeToString(nonce),
		Ciphertext: base64.StdEncoding.EncodeToString(ciphertext),
	}, nil
}

func decryptRelaySnapshot(envelope relayEncryptedSnapshot, token string) (syncSnapshot, error) {
	if envelope.Version != relayEnvelopeVersion {
		return syncSnapshot{}, errors.New("unsupported-relay-envelope-version")
	}

	key, err := relaySyncKey(token)
	if err != nil {
		return syncSnapshot{}, err
	}

	nonce, err := base64.StdEncoding.DecodeString(strings.TrimSpace(envelope.Nonce))
	if err != nil {
		return syncSnapshot{}, errors.New("invalid-relay-envelope")
	}
	ciphertext, err := base64.StdEncoding.DecodeString(strings.TrimSpace(envelope.Ciphertext))
	if err != nil {
		return syncSnapshot{}, errors.New("invalid-relay-envelope")
	}

	block, err := aes.NewCipher(key)
	if err != nil {
		return syncSnapshot{}, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return syncSnapshot{}, err
	}
	if len(nonce) != gcm.NonceSize() {
		return syncSnapshot{}, errors.New("invalid-relay-envelope")
	}

	decoded, err := gcm.Open(nil, nonce, ciphertext, relayEnvelopeAAD)
	if err != nil {
		return syncSnapshot{}, errors.New("relay-decrypt-failed")
	}

	snapshot, err := decodeSyncSnapshot(decoded)
	if err != nil {
		return syncSnapshot{}, err
	}
	return normalizeSyncSnapshot(snapshot), nil
}

func decodeSyncSnapshot(raw []byte) (syncSnapshot, error) {
	var wrapped struct {
		Snapshot syncSnapshot `json:"snapshot"`
	}
	if err := json.Unmarshal(raw, &wrapped); err == nil && wrapped.Snapshot.SchemaVersion > 0 {
		return normalizeSyncSnapshot(wrapped.Snapshot), nil
	}

	var snapshot syncSnapshot
	if err := json.Unmarshal(raw, &snapshot); err != nil {
		return syncSnapshot{}, errors.New("invalid-sync-payload")
	}
	return normalizeSyncSnapshot(snapshot), nil
}

func normalizeSyncSnapshot(input syncSnapshot) syncSnapshot {
	next := syncSnapshot{
		SchemaVersion:   syncSnapshotVersion,
		ExportedAt:      strings.TrimSpace(input.ExportedAt),
		Delta:           input.Delta,
		CursorUpdatedAt: strings.TrimSpace(input.CursorUpdatedAt),
		CursorRecordID:  strings.TrimSpace(input.CursorRecordID),
		Records:         make([]store.Record, 0, len(input.Records)),
		Attachments:     make([]syncAttachmentBundle, 0, len(input.Attachments)),
	}
	if next.ExportedAt == "" {
		next.ExportedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}
	if next.CursorUpdatedAt != "" {
		parsed, err := time.Parse(time.RFC3339Nano, next.CursorUpdatedAt)
		if err != nil {
			next.CursorUpdatedAt = ""
		} else {
			next.CursorUpdatedAt = parsed.UTC().Format(time.RFC3339Nano)
		}
	}
	if next.CursorRecordID != "" {
		next.CursorRecordID = strings.TrimSpace(next.CursorRecordID)
	}

	for _, record := range input.Records {
		record.ID = strings.TrimSpace(record.ID)
		record.Kind = strings.TrimSpace(record.Kind)
		if record.ID == "" || record.Kind == "" || len(record.Payload) == 0 || !json.Valid(record.Payload) {
			continue
		}
		if record.CreatedAt.IsZero() || record.UpdatedAt.IsZero() {
			continue
		}
		next.Records = append(next.Records, record)
	}

	for _, item := range input.Attachments {
		relativePath := resolveSyncAttachmentRelativePath(item)
		if relativePath == "" || strings.TrimSpace(item.FileBase64) == "" {
			continue
		}
		item.RelativePath = relativePath
		next.Attachments = append(next.Attachments, item)
	}

	return next
}

func shouldSyncKind(kind string) bool {
	switch strings.TrimSpace(kind) {
	case "auth.session.v1:device":
		return false
	default:
		return true
	}
}

func isSyncAttachmentKind(kind string) bool {
	normalized := strings.ToLower(strings.TrimSpace(kind))
	for _, prefix := range syncAttachmentKindPrefixes {
		if strings.HasPrefix(normalized, prefix) {
			return true
		}
	}
	return false
}

func extractAttachmentRelativePath(kind string, payload json.RawMessage) (string, bool) {
	normalizedKind := strings.ToLower(strings.TrimSpace(kind))
	switch {
	case strings.HasPrefix(normalizedKind, "finance.attach.meta.v1:"):
		var meta financeAttachmentMeta
		if err := json.Unmarshal(payload, &meta); err != nil {
			return "", false
		}
		relativePath := strings.TrimSpace(meta.RelativePath)
		if relativePath == "" {
			return "", false
		}
		return relativePath, true
	case strings.HasPrefix(normalizedKind, "files.item.meta.v1:"):
		var meta fileItemMetaV1
		if err := json.Unmarshal(payload, &meta); err != nil {
			return "", false
		}
		relativePath := strings.TrimSpace(meta.RelativePath)
		if relativePath == "" {
			return "", false
		}
		return relativePath, true
	default:
		return "", false
	}
}

func resolveSyncAttachmentRelativePath(item syncAttachmentBundle) string {
	if relativePath := strings.TrimSpace(item.RelativePath); relativePath != "" {
		return relativePath
	}

	// Backward compatibility with sync snapshots that used `meta.relativePath`.
	if len(item.Meta) == 0 {
		return ""
	}

	var financeMeta financeAttachmentMeta
	if err := json.Unmarshal(item.Meta, &financeMeta); err == nil {
		if relativePath := strings.TrimSpace(financeMeta.RelativePath); relativePath != "" {
			return relativePath
		}
	}

	var fileMeta fileItemMetaV1
	if err := json.Unmarshal(item.Meta, &fileMeta); err == nil {
		if relativePath := strings.TrimSpace(fileMeta.RelativePath); relativePath != "" {
			return relativePath
		}
	}

	return ""
}

func safeDataPath(dataDir string, relativePath string) (string, error) {
	baseDir := filepath.Clean(dataDir)
	normalized := filepath.Clean(filepath.FromSlash(relativePath))
	if filepath.IsAbs(normalized) || strings.HasPrefix(normalized, ".."+string(filepath.Separator)) || normalized == ".." {
		return "", errors.New("invalid-relative-path")
	}

	absolute := filepath.Join(baseDir, normalized)
	absoluteClean := filepath.Clean(absolute)
	baseWithSep := baseDir + string(filepath.Separator)
	if absoluteClean != baseDir && !strings.HasPrefix(absoluteClean, baseWithSep) {
		return "", errors.New("invalid-relative-path")
	}
	return absoluteClean, nil
}

func readAttachmentPlaintextFile(encryptedStore *store.Store, absolutePath string) ([]byte, error) {
	raw, err := os.ReadFile(absolutePath)
	if err != nil {
		return nil, err
	}
	nonce, encrypted, err := decodeAttachmentFilePayload(raw)
	if err != nil {
		return nil, err
	}
	return encryptedStore.DecryptBytes(nonce, encrypted)
}

func writeAttachmentPlaintextFile(encryptedStore *store.Store, absolutePath string, plaintext []byte) error {
	if len(plaintext) == 0 {
		return errors.New("attachment-empty")
	}

	nonce, encrypted, err := encryptedStore.EncryptBytes(plaintext)
	if err != nil {
		return err
	}
	payload := append([]byte{byte(len(nonce))}, nonce...)
	payload = append(payload, encrypted...)
	return os.WriteFile(absolutePath, payload, 0o600)
}

func decodeAttachmentFilePayload(raw []byte) ([]byte, []byte, error) {
	if len(raw) < 2 {
		return nil, nil, errors.New("invalid-attachment-payload")
	}
	nonceLen := int(raw[0])
	if nonceLen <= 0 || len(raw) <= 1+nonceLen {
		return nil, nil, errors.New("invalid-attachment-payload")
	}
	nonce := raw[1 : 1+nonceLen]
	encrypted := raw[1+nonceLen:]
	return nonce, encrypted, nil
}

func (m *syncManager) authorizeSyncRequest(r *http.Request) bool {
	cfg := m.getConfig()
	token := strings.TrimSpace(cfg.Token)
	if token == "" {
		return true
	}

	received := strings.TrimSpace(r.Header.Get(syncTokenHeader))
	if received == "" {
		return false
	}

	return subtle.ConstantTimeCompare([]byte(token), []byte(received)) == 1
}

func handleSyncConfig(w http.ResponseWriter, r *http.Request, manager *syncManager) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{
			"config": manager.getConfig(),
		})
	case http.MethodPut:
		var payload coreSyncConfig
		decoder := json.NewDecoder(io.LimitReader(r.Body, 64*1024))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&payload); err != nil {
			writeError(w, http.StatusBadRequest, "invalid-json-body")
			return
		}
		if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			writeError(w, http.StatusBadRequest, "invalid-json-body")
			return
		}

		cfg, err := manager.updateConfig(payload)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}

		writeJSON(w, http.StatusOK, map[string]any{
			"config": cfg,
		})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func handleSyncStatus(w http.ResponseWriter, r *http.Request, manager *syncManager) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"status": manager.getStatus(),
	})
}

func handleSyncRun(w http.ResponseWriter, r *http.Request, manager *syncManager) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	seqBeforeRun := manager.snapshotLocalChangeSeq()
	if err := manager.runOnce(r.Context(), "manual"); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	manager.markLocalChangesSynced(seqBeforeRun)
	manager.clearRetrySchedule()

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"status": manager.getStatus(),
	})
}

func handleSyncExport(w http.ResponseWriter, r *http.Request, manager *syncManager) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}
	if !manager.authorizeSyncRequest(r) {
		writeError(w, http.StatusUnauthorized, "sync-unauthorized")
		return
	}

	snapshot, err := manager.exportSnapshot(r.Context())
	if err != nil {
		log.Printf("sync export failed: %v", err)
		writeError(w, http.StatusInternalServerError, "sync-export-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"snapshot": snapshot,
	})
}

func handleSyncImport(w http.ResponseWriter, r *http.Request, manager *syncManager) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}
	if !manager.authorizeSyncRequest(r) {
		writeError(w, http.StatusUnauthorized, "sync-unauthorized")
		return
	}

	raw, err := io.ReadAll(io.LimitReader(r.Body, maxSyncPayloadBytes))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-sync-payload")
		return
	}
	snapshot, err := decodeSyncSnapshot(raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-sync-payload")
		return
	}

	result, err := manager.importSnapshot(r.Context(), snapshot)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "sync-import-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"result": result,
	})
}
