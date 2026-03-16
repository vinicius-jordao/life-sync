package main

import (
	"log"
	"os"
	"path/filepath"
	"strings"
)

const (
	relayBackendModeLocal      = "local"
	relayBackendModeDualWrite  = "dual-write"
	relayBackendModeSQSPrimary = "sqs-primary"
)

type dualWriteRelayBackend struct {
	primary relayBackend
	shadow  relayBackend
}

func (b *dualWriteRelayBackend) push(channelKey string, fromDeviceID string, clientMessageID string, snapshot syncSnapshot, encryptedSnapshot *relayEncryptedSnapshot) (relaySyncMessage, error) {
	message, err := b.primary.push(channelKey, fromDeviceID, clientMessageID, snapshot, encryptedSnapshot)
	if err != nil {
		return relaySyncMessage{}, err
	}
	if _, shadowErr := b.shadow.push(channelKey, fromDeviceID, clientMessageID, snapshot, encryptedSnapshot); shadowErr != nil {
		log.Printf("relay dual-write shadow push failed: %v", shadowErr)
	}
	return message, nil
}

func (b *dualWriteRelayBackend) pull(channelKey string, deviceID string, limit int) ([]relaySyncMessage, error) {
	return b.primary.pull(channelKey, deviceID, limit)
}

func (b *dualWriteRelayBackend) ack(channelKey string, deviceID string, messageIDs []string) (int, error) {
	return b.primary.ack(channelKey, deviceID, messageIDs)
}

func buildRelayBackend(dataDir string) relayBackend {
	local := newRelayHub(maxRelayMessagesPerChannel, defaultRelayMessageTTL, filepath.Join(dataDir, "relay-state.v1.json"))
	mode := strings.ToLower(strings.TrimSpace(os.Getenv("LIFEHUB_RELAY_BACKEND")))
	if mode == "" {
		mode = relayBackendModeLocal
	}

	switch mode {
	case relayBackendModeLocal:
		log.Printf("relay backend mode: %s", relayBackendModeLocal)
		return local
	case relayBackendModeDualWrite:
		shadow, err := newSQSRelayBackendFromEnv(filepath.Join(dataDir, "relay-sqs-state.v1.json"))
		if err != nil {
			log.Printf("relay backend mode %q unavailable (%v), falling back to %s", relayBackendModeDualWrite, err, relayBackendModeLocal)
			return local
		}
		log.Printf("relay backend mode: %s (primary=%s shadow=%s)", relayBackendModeDualWrite, relayBackendModeLocal, relayBackendModeSQSPrimary)
		return &dualWriteRelayBackend{
			primary: local,
			shadow:  shadow,
		}
	case relayBackendModeSQSPrimary:
		primary, err := newSQSRelayBackendFromEnv(filepath.Join(dataDir, "relay-sqs-state.v1.json"))
		if err != nil {
			log.Printf("relay backend mode %q unavailable (%v), falling back to %s", relayBackendModeSQSPrimary, err, relayBackendModeLocal)
			return local
		}
		log.Printf("relay backend mode: %s", relayBackendModeSQSPrimary)
		return primary
	default:
		log.Printf("relay backend mode %q unknown, falling back to %s", mode, relayBackendModeLocal)
		return local
	}
}
