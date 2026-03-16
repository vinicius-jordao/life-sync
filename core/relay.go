package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultRelayMessageTTL      = 48 * time.Hour
	maxRelayMessagesPerChannel  = 512
	maxRelayAckIDsPerRequest    = 512
	maxRelayPullLimitRequest    = maxRelayPullLimit
	defaultRelayPullLimitServer = defaultRelayPullLimit
	defaultRelayChannel         = "_default"
)

type relayBackend interface {
	push(channelKey string, fromDeviceID string, clientMessageID string, snapshot syncSnapshot, encryptedSnapshot *relayEncryptedSnapshot) (relaySyncMessage, error)
	pull(channelKey string, deviceID string, limit int) ([]relaySyncMessage, error)
	ack(channelKey string, deviceID string, messageIDs []string) (int, error)
}

type relayPushRequest struct {
	FromDeviceID      string                  `json:"fromDeviceId"`
	MessageID         string                  `json:"messageId,omitempty"`
	Snapshot          syncSnapshot            `json:"snapshot,omitempty"`
	EncryptedSnapshot *relayEncryptedSnapshot `json:"encryptedSnapshot,omitempty"`
}

type relayAckRequest struct {
	DeviceID   string   `json:"deviceId"`
	MessageIDs []string `json:"messageIds"`
}

type relayStoredMessage struct {
	ID                string                  `json:"id"`
	FromDeviceID      string                  `json:"fromDeviceId"`
	ClientMessageID   string                  `json:"clientMessageId,omitempty"`
	Snapshot          syncSnapshot            `json:"snapshot,omitempty"`
	EncryptedSnapshot *relayEncryptedSnapshot `json:"encryptedSnapshot,omitempty"`
	CreatedAt         string                  `json:"createdAt"`
	AckedBy           map[string]bool         `json:"ackedBy,omitempty"`
}

type relayHubState struct {
	Channels    map[string][]relayStoredMessage `json:"channels"`
	Idempotency map[string]string               `json:"idempotency,omitempty"`
}

type relayHub struct {
	mu            sync.Mutex
	channels      map[string][]relayStoredMessage
	idempotency   map[string]string
	maxPerChannel int
	ttl           time.Duration
	statePath     string
}

func newRelayHub(maxPerChannel int, ttl time.Duration, statePath string) *relayHub {
	hub := &relayHub{
		channels:      make(map[string][]relayStoredMessage),
		idempotency:   make(map[string]string),
		maxPerChannel: maxPerChannel,
		ttl:           ttl,
		statePath:     strings.TrimSpace(statePath),
	}
	if err := hub.loadState(); err != nil {
		// Relay persistence failure should not block core startup.
		// Requests still work in-memory and can recover once disk issues are fixed.
		log.Printf("relay state load failed: %v", err)
	}
	return hub
}

func (h *relayHub) loadState() error {
	if h.statePath == "" {
		return nil
	}

	raw, err := os.ReadFile(h.statePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}

	var state relayHubState
	if err := json.Unmarshal(raw, &state); err != nil {
		return err
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	if state.Channels == nil {
		h.channels = make(map[string][]relayStoredMessage)
		h.idempotency = make(map[string]string)
		return nil
	}

	h.channels = state.Channels
	if state.Idempotency != nil {
		h.idempotency = state.Idempotency
	} else {
		h.idempotency = make(map[string]string)
	}
	changed := h.sanitizeLocked(time.Now().UTC())
	if changed {
		if err := h.saveStateLocked(); err != nil {
			return err
		}
	}
	return nil
}

func (h *relayHub) push(channelKey string, fromDeviceID string, clientMessageID string, snapshot syncSnapshot, encryptedSnapshot *relayEncryptedSnapshot) (relaySyncMessage, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	now := time.Now().UTC()
	if h.pruneLocked(channelKey, now) {
		h.rebuildIdempotencyLocked()
	}

	if clientMessageID != "" {
		key := relayIdempotencyKey(channelKey, fromDeviceID, clientMessageID)
		if existingID, ok := h.idempotency[key]; ok {
			if existing, ok := h.findMessageByIDLocked(channelKey, existingID); ok {
				return relaySyncMessage{
					ID:                existing.ID,
					FromDeviceID:      existing.FromDeviceID,
					ClientMessageID:   existing.ClientMessageID,
					Snapshot:          existing.Snapshot,
					EncryptedSnapshot: existing.EncryptedSnapshot,
					CreatedAt:         existing.CreatedAt,
				}, nil
			}
			delete(h.idempotency, key)
		}
	}

	messageID, err := newOpaqueID("relaymsg")
	if err != nil {
		return relaySyncMessage{}, err
	}

	stored := relayStoredMessage{
		ID:                messageID,
		FromDeviceID:      fromDeviceID,
		ClientMessageID:   clientMessageID,
		Snapshot:          normalizeSyncSnapshot(snapshot),
		EncryptedSnapshot: nil,
		CreatedAt:         now.Format(time.RFC3339Nano),
		AckedBy: map[string]bool{
			fromDeviceID: true,
		},
	}
	if encryptedSnapshot != nil {
		envelope := *encryptedSnapshot
		stored.EncryptedSnapshot = &envelope
		stored.Snapshot = syncSnapshot{}
	}

	channel := h.channels[channelKey]
	channel = append(channel, stored)
	h.channels[channelKey] = channel
	if h.pruneLocked(channelKey, now) {
		// prune can drop old messages and stale idempotency entries.
	}
	h.rebuildIdempotencyLocked()

	if err := h.saveStateLocked(); err != nil {
		return relaySyncMessage{}, err
	}

	return relaySyncMessage{
		ID:                stored.ID,
		FromDeviceID:      stored.FromDeviceID,
		ClientMessageID:   stored.ClientMessageID,
		Snapshot:          stored.Snapshot,
		EncryptedSnapshot: stored.EncryptedSnapshot,
		CreatedAt:         stored.CreatedAt,
	}, nil
}

func (h *relayHub) pull(channelKey string, deviceID string, limit int) ([]relaySyncMessage, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if limit <= 0 {
		limit = defaultRelayPullLimitServer
	}
	if limit > maxRelayPullLimitRequest {
		limit = maxRelayPullLimitRequest
	}

	now := time.Now().UTC()
	if h.pruneLocked(channelKey, now) {
		h.rebuildIdempotencyLocked()
		if err := h.saveStateLocked(); err != nil {
			return nil, err
		}
	}

	channel := h.channels[channelKey]
	if len(channel) == 0 {
		return []relaySyncMessage{}, nil
	}

	messages := make([]relaySyncMessage, 0, limit)
	for _, item := range channel {
		if item.FromDeviceID == deviceID {
			continue
		}
		if item.AckedBy != nil && item.AckedBy[deviceID] {
			continue
		}

		messages = append(messages, relaySyncMessage{
			ID:                item.ID,
			FromDeviceID:      item.FromDeviceID,
			ClientMessageID:   item.ClientMessageID,
			Snapshot:          item.Snapshot,
			EncryptedSnapshot: item.EncryptedSnapshot,
			CreatedAt:         item.CreatedAt,
		})
		if len(messages) >= limit {
			break
		}
	}

	return messages, nil
}

func (h *relayHub) ack(channelKey string, deviceID string, messageIDs []string) (int, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	now := time.Now().UTC()
	changed := h.pruneLocked(channelKey, now)

	channel := h.channels[channelKey]
	if len(channel) == 0 || len(messageIDs) == 0 {
		if changed {
			h.rebuildIdempotencyLocked()
			if err := h.saveStateLocked(); err != nil {
				return 0, err
			}
		}
		return 0, nil
	}

	target := make(map[string]struct{}, len(messageIDs))
	for _, rawID := range messageIDs {
		messageID := strings.TrimSpace(rawID)
		if messageID == "" {
			continue
		}
		target[messageID] = struct{}{}
	}
	if len(target) == 0 {
		if changed {
			h.rebuildIdempotencyLocked()
			if err := h.saveStateLocked(); err != nil {
				return 0, err
			}
		}
		return 0, nil
	}

	acked := 0
	for index := range channel {
		item := &channel[index]
		if _, ok := target[item.ID]; !ok {
			continue
		}
		if item.FromDeviceID == deviceID {
			continue
		}
		if item.AckedBy == nil {
			item.AckedBy = make(map[string]bool, 1)
		}
		if item.AckedBy[deviceID] {
			continue
		}
		item.AckedBy[deviceID] = true
		acked += 1
		changed = true
	}

	h.channels[channelKey] = channel
	if changed {
		h.rebuildIdempotencyLocked()
		if err := h.saveStateLocked(); err != nil {
			return 0, err
		}
	}
	return acked, nil
}

func (h *relayHub) sanitizeLocked(now time.Time) bool {
	changed := false
	for channelKey, channel := range h.channels {
		sanitized := channel[:0]
		for _, item := range channel {
			item.ID = strings.TrimSpace(item.ID)
			item.FromDeviceID = sanitizeIDToken(item.FromDeviceID)
			item.ClientMessageID = sanitizeIDToken(item.ClientMessageID)
			item.CreatedAt = strings.TrimSpace(item.CreatedAt)

			if item.ID == "" || item.FromDeviceID == "" {
				changed = true
				continue
			}

			hasPlain := item.Snapshot.SchemaVersion > 0 || len(item.Snapshot.Records) > 0 || len(item.Snapshot.Attachments) > 0
			if !hasPlain && item.EncryptedSnapshot == nil {
				changed = true
				continue
			}

			if item.EncryptedSnapshot == nil {
				item.Snapshot = normalizeSyncSnapshot(item.Snapshot)
			}

			if _, ok := parseRelayCreatedAt(item.CreatedAt); !ok {
				item.CreatedAt = now.Format(time.RFC3339Nano)
				changed = true
			}

			ack := make(map[string]bool)
			for key, value := range item.AckedBy {
				normalized := sanitizeIDToken(key)
				if normalized == "" || !value {
					if key != "" {
						changed = true
					}
					continue
				}
				ack[normalized] = true
				if normalized != key {
					changed = true
				}
			}
			if !ack[item.FromDeviceID] {
				ack[item.FromDeviceID] = true
				changed = true
			}
			item.AckedBy = ack

			sanitized = append(sanitized, item)
		}

		h.channels[channelKey] = sanitized
		if h.pruneLocked(channelKey, now) {
			changed = true
		}
	}

	for channelKey := range h.channels {
		if len(h.channels[channelKey]) == 0 {
			delete(h.channels, channelKey)
			changed = true
		}
	}

	if h.rebuildIdempotencyLocked() {
		changed = true
	}

	return changed
}

func (h *relayHub) pruneLocked(channelKey string, now time.Time) bool {
	channel := h.channels[channelKey]
	if len(channel) == 0 {
		return false
	}

	changed := false
	filtered := channel[:0]
	cutoff := now.Add(-h.ttl)
	for _, item := range channel {
		createdAt, ok := parseRelayCreatedAt(item.CreatedAt)
		if !ok {
			createdAt = now
			item.CreatedAt = now.Format(time.RFC3339Nano)
			changed = true
		}

		if h.ttl > 0 && createdAt.Before(cutoff) {
			changed = true
			continue
		}
		filtered = append(filtered, item)
	}
	channel = filtered

	if h.maxPerChannel > 0 && len(channel) > h.maxPerChannel {
		channel = channel[len(channel)-h.maxPerChannel:]
		changed = true
	}

	if len(channel) == 0 {
		delete(h.channels, channelKey)
		return true
	}

	h.channels[channelKey] = channel
	return changed
}

func relayIdempotencyKey(channelKey string, fromDeviceID string, clientMessageID string) string {
	return channelKey + "|" + fromDeviceID + "|" + clientMessageID
}

func (h *relayHub) findMessageByIDLocked(channelKey string, messageID string) (relayStoredMessage, bool) {
	channel := h.channels[channelKey]
	for _, item := range channel {
		if item.ID == messageID {
			return item, true
		}
	}
	return relayStoredMessage{}, false
}

func (h *relayHub) rebuildIdempotencyLocked() bool {
	next := make(map[string]string)
	for channelKey, channel := range h.channels {
		for _, item := range channel {
			if item.ClientMessageID == "" {
				continue
			}
			if item.FromDeviceID == "" || item.ID == "" {
				continue
			}
			key := relayIdempotencyKey(channelKey, item.FromDeviceID, item.ClientMessageID)
			next[key] = item.ID
		}
	}

	if relayStringMapEqual(h.idempotency, next) {
		return false
	}
	h.idempotency = next
	return true
}

func relayStringMapEqual(a map[string]string, b map[string]string) bool {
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

func parseRelayCreatedAt(raw string) (time.Time, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return time.Time{}, false
	}
	parsed, err := time.Parse(time.RFC3339Nano, trimmed)
	if err != nil {
		return time.Time{}, false
	}
	return parsed.UTC(), true
}

func (h *relayHub) saveStateLocked() error {
	if h.statePath == "" {
		return nil
	}

	state := relayHubState{
		Channels:    h.channels,
		Idempotency: h.idempotency,
	}

	raw, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(h.statePath), 0o700); err != nil {
		return err
	}

	tempPath := h.statePath + ".tmp"
	if err := os.WriteFile(tempPath, raw, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tempPath, h.statePath); err != nil {
		return err
	}
	return nil
}

func relayTokenFromRequest(r *http.Request) string {
	token := strings.TrimSpace(r.Header.Get(syncTokenHeader))
	if token == "" {
		return defaultRelayChannel
	}
	return token
}

func relayChannelKey(token string) string {
	normalized := strings.TrimSpace(token)
	if normalized == "" || normalized == defaultRelayChannel {
		return defaultRelayChannel
	}
	sum := sha256.Sum256([]byte("lifehub-relay-channel-v1:" + normalized))
	return "ch-" + hex.EncodeToString(sum[:16])
}

func relayTokenRequired() bool {
	raw := strings.TrimSpace(strings.ToLower(os.Getenv("LIFEHUB_RELAY_REQUIRE_TOKEN")))
	switch raw {
	case "", "0", "false", "no", "off":
		return false
	default:
		return true
	}
}

func relayPlaintextAllowed() bool {
	raw := strings.TrimSpace(strings.ToLower(os.Getenv("LIFEHUB_RELAY_ALLOW_PLAINTEXT")))
	switch raw {
	case "", "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func parseRelayPullLimit(raw string) (int, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return defaultRelayPullLimitServer, nil
	}

	value, err := strconv.Atoi(trimmed)
	if err != nil {
		return 0, errors.New("invalid-limit")
	}
	if value <= 0 {
		return 0, errors.New("invalid-limit")
	}
	if value > maxRelayPullLimitRequest {
		return maxRelayPullLimitRequest, nil
	}
	return value, nil
}

func handleRelaySyncPush(w http.ResponseWriter, r *http.Request, hub relayBackend) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	rawToken := strings.TrimSpace(r.Header.Get(syncTokenHeader))
	if relayTokenRequired() && rawToken == "" {
		writeError(w, http.StatusUnauthorized, "relay-token-required")
		return
	}

	channelKey := relayChannelKey(relayTokenFromRequest(r))

	var payload relayPushRequest
	decoder := json.NewDecoder(io.LimitReader(r.Body, maxSyncPayloadBytes))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	fromDeviceID := sanitizeIDToken(payload.FromDeviceID)
	if fromDeviceID == "" {
		writeError(w, http.StatusBadRequest, "relay-device-id-required")
		return
	}
	clientMessageID := sanitizeIDToken(payload.MessageID)

	hasPlainSnapshot := payload.Snapshot.SchemaVersion > 0 || len(payload.Snapshot.Records) > 0 || len(payload.Snapshot.Attachments) > 0
	if payload.EncryptedSnapshot == nil && !hasPlainSnapshot {
		writeError(w, http.StatusBadRequest, "relay-snapshot-required")
		return
	}
	if payload.EncryptedSnapshot == nil && hasPlainSnapshot && !relayPlaintextAllowed() {
		writeError(w, http.StatusBadRequest, "relay-encrypted-snapshot-required")
		return
	}

	normalizedSnapshot := syncSnapshot{}
	if payload.EncryptedSnapshot == nil {
		normalizedSnapshot = normalizeSyncSnapshot(payload.Snapshot)
	}

	message, err := hub.push(channelKey, fromDeviceID, clientMessageID, normalizedSnapshot, payload.EncryptedSnapshot)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "relay-push-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"message": message,
	})
}

func handleRelaySyncPull(w http.ResponseWriter, r *http.Request, hub relayBackend) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	rawToken := strings.TrimSpace(r.Header.Get(syncTokenHeader))
	if relayTokenRequired() && rawToken == "" {
		writeError(w, http.StatusUnauthorized, "relay-token-required")
		return
	}

	channelKey := relayChannelKey(relayTokenFromRequest(r))

	deviceID := sanitizeIDToken(r.URL.Query().Get("deviceId"))
	if deviceID == "" {
		writeError(w, http.StatusBadRequest, "relay-device-id-required")
		return
	}

	limit, err := parseRelayPullLimit(r.URL.Query().Get("limit"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-limit")
		return
	}

	messages, err := hub.pull(channelKey, deviceID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "relay-pull-failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"messages": messages,
		"count":    len(messages),
	})
}

func handleRelaySyncAck(w http.ResponseWriter, r *http.Request, hub relayBackend) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	rawToken := strings.TrimSpace(r.Header.Get(syncTokenHeader))
	if relayTokenRequired() && rawToken == "" {
		writeError(w, http.StatusUnauthorized, "relay-token-required")
		return
	}

	channelKey := relayChannelKey(relayTokenFromRequest(r))

	var payload relayAckRequest
	decoder := json.NewDecoder(io.LimitReader(r.Body, 128*1024))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	deviceID := sanitizeIDToken(payload.DeviceID)
	if deviceID == "" {
		writeError(w, http.StatusBadRequest, "relay-device-id-required")
		return
	}

	cleanIDs := make([]string, 0, len(payload.MessageIDs))
	seen := make(map[string]struct{}, len(payload.MessageIDs))
	for _, rawID := range payload.MessageIDs {
		messageID := strings.TrimSpace(rawID)
		if messageID == "" {
			continue
		}
		if _, exists := seen[messageID]; exists {
			continue
		}
		seen[messageID] = struct{}{}
		cleanIDs = append(cleanIDs, messageID)
		if len(cleanIDs) >= maxRelayAckIDsPerRequest {
			break
		}
	}

	acked, err := hub.ack(channelKey, deviceID, cleanIDs)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "relay-ack-failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":    true,
		"acked": acked,
	})
}
