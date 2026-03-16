package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/sqs"
	sqstypes "github.com/aws/aws-sdk-go-v2/service/sqs/types"
)

const (
	relaySQSDefaultPullWaitSeconds       = 10
	relaySQSDefaultVisibilityTimeoutSec  = 60
	relaySQSDefaultMaxInflightHandles    = 10000
	relaySQSDefaultReceiveBatchAttempts  = 4
	relaySQSMaxWaitSeconds               = 20
	relaySQSMinVisibilityTimeoutSeconds  = 1
	relaySQSMaxVisibilityTimeoutSeconds  = 43200
	relaySQSMinInflightHandles           = 100
	relaySQSMaxInflightHandles           = 100000
	relaySQSMessageAttributeChannelKey   = "channelKey"
	relaySQSMessageAttributeTargetDevice = "targetDeviceId"
)

type relaySQSBackendState struct {
	Channels    map[string][]string         `json:"channels"`
	Idempotency map[string]relaySyncMessage `json:"idempotency,omitempty"`
}

type relaySQSQueuedMessage struct {
	ChannelKey     string           `json:"channelKey"`
	TargetDeviceID string           `json:"targetDeviceId"`
	Message        relaySyncMessage `json:"message"`
}

type relaySQSBackend struct {
	mu                   sync.Mutex
	client               *sqs.Client
	queueURL             string
	isFIFO               bool
	statePath            string
	ddb                  *relayDynamoStore
	idempotencyTTL       time.Duration
	inflightTTL          time.Duration
	pullWaitSeconds      int32
	visibilityTimeoutSec int32
	maxInflightHandles   int
	channels             map[string]map[string]bool
	idempotency          map[string]relaySyncMessage
	inflight             map[string]string
}

func newSQSRelayBackendFromEnv(statePath string) (*relaySQSBackend, error) {
	queueURL := strings.TrimSpace(os.Getenv("LIFEHUB_RELAY_SQS_QUEUE_URL"))
	if queueURL == "" {
		return nil, errors.New("relay-sqs-queue-url-required")
	}

	region := strings.TrimSpace(os.Getenv("AWS_REGION"))
	if region == "" {
		region = "us-east-1"
	}

	awsCfg, err := config.LoadDefaultConfig(context.Background(), config.WithRegion(region))
	if err != nil {
		return nil, fmt.Errorf("relay-sqs-aws-config: %w", err)
	}

	dynamoStore, err := newRelayDynamoStoreFromEnv(awsCfg)
	if err != nil {
		return nil, fmt.Errorf("relay-ddb-config: %w", err)
	}

	backend := &relaySQSBackend{
		client:               sqs.NewFromConfig(awsCfg),
		queueURL:             queueURL,
		isFIFO:               strings.HasSuffix(strings.ToLower(queueURL), ".fifo"),
		statePath:            strings.TrimSpace(statePath),
		ddb:                  dynamoStore,
		idempotencyTTL:       defaultRelayMessageTTL,
		inflightTTL:          10 * time.Minute,
		pullWaitSeconds:      int32(parseRelayEnvInt("LIFEHUB_RELAY_PULL_WAIT_SEC", relaySQSDefaultPullWaitSeconds, 0, relaySQSMaxWaitSeconds)),
		visibilityTimeoutSec: int32(parseRelayEnvInt("LIFEHUB_RELAY_VISIBILITY_TIMEOUT_SEC", relaySQSDefaultVisibilityTimeoutSec, relaySQSMinVisibilityTimeoutSeconds, relaySQSMaxVisibilityTimeoutSeconds)),
		maxInflightHandles:   parseRelayEnvInt("LIFEHUB_RELAY_MAX_INFLIGHT_ACK_HANDLES", relaySQSDefaultMaxInflightHandles, relaySQSMinInflightHandles, relaySQSMaxInflightHandles),
		channels:             make(map[string]map[string]bool),
		idempotency:          make(map[string]relaySyncMessage),
		inflight:             make(map[string]string),
	}

	if ttlSec := parseRelayEnvInt("LIFEHUB_RELAY_IDEMPOTENCY_TTL_SEC", int(defaultRelayMessageTTL/time.Second), 60, 7*24*3600); ttlSec > 0 {
		backend.idempotencyTTL = time.Duration(ttlSec) * time.Second
	}
	if inflightTTL := parseRelayEnvInt("LIFEHUB_RELAY_INFLIGHT_TTL_SEC", int((10*time.Minute)/time.Second), 60, 7*24*3600); inflightTTL > 0 {
		backend.inflightTTL = time.Duration(inflightTTL) * time.Second
	}

	if backend.ddb == nil {
		if err := backend.loadState(); err != nil {
			log.Printf("relay sqs state load failed: %v", err)
		}
	} else {
		log.Printf("relay sqs dynamodb state enabled table=%s", backend.ddb.table)
	}

	return backend, nil
}

func (b *relaySQSBackend) push(channelKey string, fromDeviceID string, clientMessageID string, snapshot syncSnapshot, encryptedSnapshot *relayEncryptedSnapshot) (relaySyncMessage, error) {
	now := time.Now().UTC()
	var envelope *relayEncryptedSnapshot
	normalizedSnapshot := syncSnapshot{}
	if encryptedSnapshot != nil {
		next := *encryptedSnapshot
		envelope = &next
	} else {
		normalizedSnapshot = normalizeSyncSnapshot(snapshot)
	}

	if err := b.registerDevice(channelKey, fromDeviceID); err != nil {
		return relaySyncMessage{}, err
	}

	idempotencyKey := ""
	if clientMessageID != "" {
		idempotencyKey = relayIdempotencyKey(channelKey, fromDeviceID, clientMessageID)
		existing, ok, err := b.getIdempotentMessage(idempotencyKey)
		if err != nil {
			return relaySyncMessage{}, err
		}
		if ok {
			return existing, nil
		}
	}

	targets, err := b.channelTargets(channelKey, fromDeviceID)
	if err != nil {
		return relaySyncMessage{}, err
	}

	messageID, err := newOpaqueID("relaymsg")
	if err != nil {
		return relaySyncMessage{}, err
	}

	message := relaySyncMessage{
		ID:                messageID,
		FromDeviceID:      fromDeviceID,
		ClientMessageID:   clientMessageID,
		Snapshot:          normalizedSnapshot,
		EncryptedSnapshot: envelope,
		CreatedAt:         now.Format(time.RFC3339Nano),
	}

	for _, targetDeviceID := range targets {
		if err := b.sendToDevice(channelKey, targetDeviceID, message); err != nil {
			return relaySyncMessage{}, err
		}
	}

	if idempotencyKey != "" {
		existing, inserted, err := b.putIdempotentMessage(idempotencyKey, message, now.Add(b.idempotencyTTL))
		if err != nil {
			return relaySyncMessage{}, err
		}
		if !inserted {
			return existing, nil
		}
	}

	return message, nil
}

func (b *relaySQSBackend) pull(channelKey string, deviceID string, limit int) ([]relaySyncMessage, error) {
	if limit <= 0 {
		limit = defaultRelayPullLimitServer
	}
	if limit > maxRelayPullLimitRequest {
		limit = maxRelayPullLimitRequest
	}

	if err := b.registerDevice(channelKey, deviceID); err != nil {
		return nil, err
	}

	messages := make([]relaySyncMessage, 0, limit)
	for attempt := 0; attempt < relaySQSDefaultReceiveBatchAttempts && len(messages) < limit; attempt += 1 {
		batchSize := limit - len(messages)
		if batchSize > 10 {
			batchSize = 10
		}

		output, err := b.client.ReceiveMessage(context.Background(), &sqs.ReceiveMessageInput{
			QueueUrl:              aws.String(b.queueURL),
			MaxNumberOfMessages:   int32(batchSize),
			MessageAttributeNames: []string{"All"},
			WaitTimeSeconds:       b.pullWaitSeconds,
			VisibilityTimeout:     b.visibilityTimeoutSec,
		})
		if err != nil {
			return nil, fmt.Errorf("relay-sqs-receive-failed: %w", err)
		}
		if len(output.Messages) == 0 {
			break
		}

		for _, rawItem := range output.Messages {
			receiptHandle := strings.TrimSpace(aws.ToString(rawItem.ReceiptHandle))
			if receiptHandle == "" {
				continue
			}

			item, parseErr := parseSQSRelayQueuedMessage(rawItem)
			if parseErr != nil {
				b.deleteReceiptHandle(receiptHandle)
				continue
			}

			if item.ChannelKey != channelKey || item.TargetDeviceID != deviceID {
				b.releaseReceiptHandle(receiptHandle)
				continue
			}

			message := item.Message
			message.ID = strings.TrimSpace(message.ID)
			message.FromDeviceID = sanitizeIDToken(message.FromDeviceID)
			message.ClientMessageID = sanitizeIDToken(message.ClientMessageID)
			message.CreatedAt = strings.TrimSpace(message.CreatedAt)
			if message.ID == "" || message.FromDeviceID == "" || message.FromDeviceID == deviceID {
				b.deleteReceiptHandle(receiptHandle)
				continue
			}
			if message.EncryptedSnapshot == nil {
				hasPlainSnapshot := message.Snapshot.SchemaVersion > 0 || len(message.Snapshot.Records) > 0 || len(message.Snapshot.Attachments) > 0
				if !hasPlainSnapshot {
					b.deleteReceiptHandle(receiptHandle)
					continue
				}
				message.Snapshot = normalizeSyncSnapshot(message.Snapshot)
			} else {
				message.Snapshot = syncSnapshot{}
			}

			if !b.trackInflightReceipt(channelKey, deviceID, message.ID, receiptHandle) {
				b.releaseReceiptHandle(receiptHandle)
				continue
			}

			messages = append(messages, message)
			if len(messages) >= limit {
				break
			}
		}
	}

	return messages, nil
}

func (b *relaySQSBackend) ack(channelKey string, deviceID string, messageIDs []string) (int, error) {
	cleanIDs := make([]string, 0, len(messageIDs))
	seen := make(map[string]struct{}, len(messageIDs))
	for _, rawID := range messageIDs {
		messageID := strings.TrimSpace(rawID)
		if messageID == "" {
			continue
		}
		if _, ok := seen[messageID]; ok {
			continue
		}
		seen[messageID] = struct{}{}
		cleanIDs = append(cleanIDs, messageID)
		if len(cleanIDs) >= maxRelayAckIDsPerRequest {
			break
		}
	}
	if len(cleanIDs) == 0 {
		return 0, nil
	}

	if err := b.registerDevice(channelKey, deviceID); err != nil {
		return 0, err
	}

	type ackTarget struct {
		batchID     string
		messageID   string
		receipt     string
		inflightKey string
	}
	targets := make([]ackTarget, 0, len(cleanIDs))
	for index, messageID := range cleanIDs {
		key := relaySQSInflightKey(channelKey, deviceID, messageID)
		receipt, ok, err := b.getInflightReceipt(key)
		if err != nil {
			return 0, err
		}
		if !ok || strings.TrimSpace(receipt) == "" {
			continue
		}
		targets = append(targets, ackTarget{
			batchID:     fmt.Sprintf("m%d", index),
			messageID:   messageID,
			receipt:     receipt,
			inflightKey: key,
		})
	}

	if len(targets) == 0 {
		return 0, nil
	}

	acked := 0
	for start := 0; start < len(targets); start += 10 {
		end := start + 10
		if end > len(targets) {
			end = len(targets)
		}
		chunk := targets[start:end]

		entries := make([]sqstypes.DeleteMessageBatchRequestEntry, 0, len(chunk))
		batchKeyByID := make(map[string]string, len(chunk))
		for _, item := range chunk {
			entries = append(entries, sqstypes.DeleteMessageBatchRequestEntry{
				Id:            aws.String(item.batchID),
				ReceiptHandle: aws.String(item.receipt),
			})
			batchKeyByID[item.batchID] = item.inflightKey
		}

		output, err := b.client.DeleteMessageBatch(context.Background(), &sqs.DeleteMessageBatchInput{
			QueueUrl: aws.String(b.queueURL),
			Entries:  entries,
		})
		if err != nil {
			return acked, fmt.Errorf("relay-sqs-ack-delete-failed: %w", err)
		}

		if len(output.Failed) > 0 {
			for _, failure := range output.Failed {
				log.Printf("relay sqs ack failed id=%s code=%s message=%s", aws.ToString(failure.Id), aws.ToString(failure.Code), aws.ToString(failure.Message))
			}
		}

		successKeys := make([]string, 0, len(output.Successful))
		for _, success := range output.Successful {
			key, ok := batchKeyByID[aws.ToString(success.Id)]
			if !ok {
				continue
			}
			successKeys = append(successKeys, key)
			acked += 1
		}

		if len(successKeys) > 0 {
			for _, key := range successKeys {
				if err := b.clearInflightReceipt(key); err != nil {
					log.Printf("relay sqs clear inflight failed key=%s err=%v", key, err)
				}
			}
		}
	}

	return acked, nil
}

func (b *relaySQSBackend) sendToDevice(channelKey string, targetDeviceID string, message relaySyncMessage) error {
	target := sanitizeIDToken(targetDeviceID)
	if target == "" {
		return errors.New("relay-sqs-target-device-required")
	}

	payload := relaySQSQueuedMessage{
		ChannelKey:     channelKey,
		TargetDeviceID: target,
		Message:        message,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	input := &sqs.SendMessageInput{
		QueueUrl:    aws.String(b.queueURL),
		MessageBody: aws.String(string(raw)),
		MessageAttributes: map[string]sqstypes.MessageAttributeValue{
			relaySQSMessageAttributeChannelKey: {
				DataType:    aws.String("String"),
				StringValue: aws.String(channelKey),
			},
			relaySQSMessageAttributeTargetDevice: {
				DataType:    aws.String("String"),
				StringValue: aws.String(target),
			},
		},
	}

	if b.isFIFO {
		groupID := relaySQSGroupID(channelKey, target)
		dedupID := relaySQSDedupID(channelKey, target, message)
		input.MessageGroupId = aws.String(groupID)
		input.MessageDeduplicationId = aws.String(dedupID)
	}

	if _, err := b.client.SendMessage(context.Background(), input); err != nil {
		return fmt.Errorf("relay-sqs-send-failed: %w", err)
	}
	return nil
}

func parseSQSRelayQueuedMessage(raw sqstypes.Message) (relaySQSQueuedMessage, error) {
	body := strings.TrimSpace(aws.ToString(raw.Body))
	if body == "" {
		return relaySQSQueuedMessage{}, errors.New("empty-body")
	}

	var payload relaySQSQueuedMessage
	if err := json.Unmarshal([]byte(body), &payload); err != nil {
		return relaySQSQueuedMessage{}, err
	}
	payload.ChannelKey = strings.TrimSpace(payload.ChannelKey)
	payload.TargetDeviceID = sanitizeIDToken(payload.TargetDeviceID)
	if payload.ChannelKey == "" || payload.TargetDeviceID == "" {
		return relaySQSQueuedMessage{}, errors.New("invalid-target")
	}
	return payload, nil
}

func (b *relaySQSBackend) registerDevice(channelKey string, deviceID string) error {
	channel := strings.TrimSpace(channelKey)
	device := sanitizeIDToken(deviceID)
	if channel == "" || device == "" {
		return errors.New("invalid-relay-device")
	}

	if b.ddb != nil {
		if err := b.ddb.registerDevice(channel, device); err != nil {
			return err
		}
		return nil
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	changed := b.pruneIdempotencyLocked(time.Now().UTC())
	if b.registerDeviceLocked(channel, device) {
		changed = true
	}
	if changed {
		if err := b.saveStateLocked(); err != nil {
			return err
		}
	}
	return nil
}

func (b *relaySQSBackend) getIdempotentMessage(idempotencyKey string) (relaySyncMessage, bool, error) {
	key := strings.TrimSpace(idempotencyKey)
	if key == "" {
		return relaySyncMessage{}, false, nil
	}

	if b.ddb != nil {
		return b.ddb.getIdempotency(key)
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	changed := b.pruneIdempotencyLocked(time.Now().UTC())
	item, ok := b.idempotency[key]
	if changed {
		if err := b.saveStateLocked(); err != nil {
			return relaySyncMessage{}, false, err
		}
	}
	return item, ok, nil
}

func (b *relaySQSBackend) putIdempotentMessage(idempotencyKey string, message relaySyncMessage, expiresAt time.Time) (relaySyncMessage, bool, error) {
	key := strings.TrimSpace(idempotencyKey)
	if key == "" {
		return relaySyncMessage{}, false, errors.New("invalid-idempotency-key")
	}

	if b.ddb != nil {
		return b.ddb.putIdempotency(key, message, expiresAt.UTC().Unix())
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	b.idempotency[key] = message
	if err := b.saveStateLocked(); err != nil {
		return relaySyncMessage{}, false, err
	}
	return message, true, nil
}

func (b *relaySQSBackend) channelTargets(channelKey string, fromDeviceID string) ([]string, error) {
	channel := strings.TrimSpace(channelKey)
	fromDevice := sanitizeIDToken(fromDeviceID)
	if channel == "" || fromDevice == "" {
		return []string{}, nil
	}

	if b.ddb != nil {
		devices, err := b.ddb.listChannelDevices(channel)
		if err != nil {
			return nil, err
		}
		targets := make([]string, 0, len(devices))
		for _, device := range devices {
			if device == fromDevice {
				continue
			}
			targets = append(targets, device)
		}
		sort.Strings(targets)
		return targets, nil
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	return b.channelTargetsLocked(channel, fromDevice), nil
}

func (b *relaySQSBackend) getInflightReceipt(inflightKey string) (string, bool, error) {
	key := strings.TrimSpace(inflightKey)
	if key == "" {
		return "", false, nil
	}

	b.mu.Lock()
	receipt, ok := b.inflight[key]
	b.mu.Unlock()
	if ok && strings.TrimSpace(receipt) != "" {
		return receipt, true, nil
	}

	if b.ddb == nil {
		return "", false, nil
	}

	receipt, ok, err := b.ddb.getInflight(key)
	if err != nil {
		return "", false, err
	}
	if ok && strings.TrimSpace(receipt) != "" {
		b.mu.Lock()
		if _, exists := b.inflight[key]; !exists && len(b.inflight) < b.maxInflightHandles {
			b.inflight[key] = receipt
		}
		b.mu.Unlock()
		return receipt, true, nil
	}
	return "", false, nil
}

func (b *relaySQSBackend) clearInflightReceipt(inflightKey string) error {
	key := strings.TrimSpace(inflightKey)
	if key == "" {
		return nil
	}

	b.mu.Lock()
	delete(b.inflight, key)
	b.mu.Unlock()

	if b.ddb != nil {
		if err := b.ddb.deleteInflight(key); err != nil {
			return err
		}
	}
	return nil
}

func (b *relaySQSBackend) loadState() error {
	if b.statePath == "" {
		return nil
	}

	raw, err := os.ReadFile(b.statePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}

	var payload relaySQSBackendState
	if err := json.Unmarshal(raw, &payload); err != nil {
		return err
	}

	nextChannels := make(map[string]map[string]bool, len(payload.Channels))
	for channelKey, rawDevices := range payload.Channels {
		trimmedChannel := strings.TrimSpace(channelKey)
		if trimmedChannel == "" {
			continue
		}
		targets := make(map[string]bool, len(rawDevices))
		for _, rawDevice := range rawDevices {
			deviceID := sanitizeIDToken(rawDevice)
			if deviceID == "" {
				continue
			}
			targets[deviceID] = true
		}
		if len(targets) > 0 {
			nextChannels[trimmedChannel] = targets
		}
	}

	nextIdempotency := make(map[string]relaySyncMessage)
	for key, item := range payload.Idempotency {
		trimmedKey := strings.TrimSpace(key)
		if trimmedKey == "" {
			continue
		}
		item.ID = strings.TrimSpace(item.ID)
		item.FromDeviceID = sanitizeIDToken(item.FromDeviceID)
		item.ClientMessageID = sanitizeIDToken(item.ClientMessageID)
		item.CreatedAt = strings.TrimSpace(item.CreatedAt)
		if item.ID == "" || item.FromDeviceID == "" {
			continue
		}
		nextIdempotency[trimmedKey] = item
	}

	b.mu.Lock()
	b.channels = nextChannels
	b.idempotency = nextIdempotency
	if b.pruneIdempotencyLocked(time.Now().UTC()) {
		if err := b.saveStateLocked(); err != nil {
			b.mu.Unlock()
			return err
		}
	}
	b.mu.Unlock()
	return nil
}

func (b *relaySQSBackend) saveStateLocked() error {
	if b.statePath == "" {
		return nil
	}

	state := relaySQSBackendState{
		Channels:    make(map[string][]string, len(b.channels)),
		Idempotency: b.idempotency,
	}
	for channelKey, devices := range b.channels {
		items := make([]string, 0, len(devices))
		for deviceID := range devices {
			items = append(items, deviceID)
		}
		sort.Strings(items)
		if len(items) > 0 {
			state.Channels[channelKey] = items
		}
	}

	raw, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(b.statePath), 0o700); err != nil {
		return err
	}

	tempPath := b.statePath + ".tmp"
	if err := os.WriteFile(tempPath, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tempPath, b.statePath)
}

func (b *relaySQSBackend) pruneIdempotencyLocked(now time.Time) bool {
	if b.idempotencyTTL <= 0 {
		return false
	}
	changed := false
	cutoff := now.Add(-b.idempotencyTTL)
	for key, item := range b.idempotency {
		createdAt, ok := parseRelayCreatedAt(item.CreatedAt)
		if !ok || createdAt.Before(cutoff) {
			delete(b.idempotency, key)
			changed = true
		}
	}
	return changed
}

func (b *relaySQSBackend) registerDeviceLocked(channelKey string, deviceID string) bool {
	normalizedChannel := strings.TrimSpace(channelKey)
	normalizedDevice := sanitizeIDToken(deviceID)
	if normalizedChannel == "" || normalizedDevice == "" {
		return false
	}
	devices, ok := b.channels[normalizedChannel]
	if !ok {
		devices = make(map[string]bool)
		b.channels[normalizedChannel] = devices
	}
	if devices[normalizedDevice] {
		return false
	}
	devices[normalizedDevice] = true
	return true
}

func (b *relaySQSBackend) channelTargetsLocked(channelKey string, fromDeviceID string) []string {
	devices := b.channels[channelKey]
	if len(devices) == 0 {
		return []string{}
	}
	targets := make([]string, 0, len(devices))
	for deviceID := range devices {
		if deviceID == fromDeviceID {
			continue
		}
		targets = append(targets, deviceID)
	}
	sort.Strings(targets)
	return targets
}

func (b *relaySQSBackend) trackInflightReceipt(channelKey string, deviceID string, messageID string, receiptHandle string) bool {
	key := relaySQSInflightKey(channelKey, deviceID, messageID)
	if key == "" {
		return false
	}
	receipt := strings.TrimSpace(receiptHandle)
	if receipt == "" {
		return false
	}

	b.mu.Lock()
	if _, exists := b.inflight[key]; !exists && len(b.inflight) >= b.maxInflightHandles {
		b.mu.Unlock()
		return false
	}
	b.inflight[key] = receipt
	b.mu.Unlock()

	if b.ddb != nil {
		expiresAt := time.Now().UTC().Add(b.inflightTTL).Unix()
		if err := b.ddb.putInflight(key, receipt, expiresAt); err != nil {
			log.Printf("relay sqs inflight persist failed key=%s err=%v", key, err)
			b.mu.Lock()
			delete(b.inflight, key)
			b.mu.Unlock()
			return false
		}
	}

	return true
}

func (b *relaySQSBackend) deleteReceiptHandle(receiptHandle string) {
	if strings.TrimSpace(receiptHandle) == "" {
		return
	}
	_, err := b.client.DeleteMessage(context.Background(), &sqs.DeleteMessageInput{
		QueueUrl:      aws.String(b.queueURL),
		ReceiptHandle: aws.String(receiptHandle),
	})
	if err != nil {
		log.Printf("relay sqs delete failed: %v", err)
	}
}

func (b *relaySQSBackend) releaseReceiptHandle(receiptHandle string) {
	if strings.TrimSpace(receiptHandle) == "" {
		return
	}
	_, err := b.client.ChangeMessageVisibility(context.Background(), &sqs.ChangeMessageVisibilityInput{
		QueueUrl:          aws.String(b.queueURL),
		ReceiptHandle:     aws.String(receiptHandle),
		VisibilityTimeout: 0,
	})
	if err != nil {
		log.Printf("relay sqs release failed: %v", err)
	}
}

func relaySQSGroupID(channelKey string, targetDeviceID string) string {
	return "grp-" + relaySQSHash32(channelKey+"|"+targetDeviceID)
}

func relaySQSDedupID(channelKey string, targetDeviceID string, message relaySyncMessage) string {
	base := channelKey + "|" + targetDeviceID + "|" + strings.TrimSpace(message.ID) + "|" + sanitizeIDToken(message.ClientMessageID) + "|" + strings.TrimSpace(message.CreatedAt)
	return "dedup-" + relaySQSHash32(base)
}

func relaySQSInflightKey(channelKey string, deviceID string, messageID string) string {
	normalizedChannel := strings.TrimSpace(channelKey)
	normalizedDevice := sanitizeIDToken(deviceID)
	normalizedMessageID := strings.TrimSpace(messageID)
	if normalizedChannel == "" || normalizedDevice == "" || normalizedMessageID == "" {
		return ""
	}
	return normalizedChannel + "|" + normalizedDevice + "|" + normalizedMessageID
}

func relaySQSHash32(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:16])
}

func parseRelayEnvInt(name string, fallback int, min int, max int) int {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}
