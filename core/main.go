package main

import (
	"context"
	"crypto/rand"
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
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"lifehub/core/internal/store"
)

const (
	defaultPort            = "43123"
	maxAttachmentSizeBytes = 10 * 1024 * 1024
	attachmentDirName      = "finance-attachments"
)

var allowedAttachmentMimes = map[string]struct{}{
	"application/pdf": {},
	"image/jpeg":      {},
	"image/png":       {},
	"image/webp":      {},
}

const appleRemindersJXAScript = `
function toIso(value) {
  try {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    return date.toISOString();
  } catch (error) {
    return "";
  }
}

function toLocalDate(value) {
  try {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    var year = date.getFullYear();
    var month = String(date.getMonth() + 1).padStart(2, "0");
    var day = String(date.getDate()).padStart(2, "0");
    return String(year) + "-" + month + "-" + day;
  } catch (error) {
    return "";
  }
}

function toPriority(value) {
  var numeric = Number(value);
  if (!isFinite(numeric) || numeric <= 0) return "medium";
  if (numeric <= 3) return "high";
  if (numeric >= 7) return "low";
  return "medium";
}

function safeString(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

function run() {
  var remindersApp = Application("Reminders");
  var lists = remindersApp.lists();
  var rows = [];

  for (var listIndex = 0; listIndex < lists.length; listIndex += 1) {
    var list = lists[listIndex];
    var listName = safeString(list.name());
    var reminders = list.reminders();

    for (var reminderIndex = 0; reminderIndex < reminders.length; reminderIndex += 1) {
      var reminder = reminders[reminderIndex];

      rows.push({
        id: safeString(reminder.id()),
        title: safeString(reminder.name()),
        notes: safeString(reminder.body()),
        list: listName || "Reminders",
        dueDate: toLocalDate(reminder.dueDate()),
        remindAt: toIso(reminder.remindMeDate()),
        completed: Boolean(reminder.completed()),
        completedAt: toIso(reminder.completionDate()),
        priority: toPriority(reminder.priority()),
        createdAt: toIso(reminder.creationDate()),
        updatedAt: toIso(reminder.modificationDate())
      });
    }
  }

  return JSON.stringify({ reminders: rows, count: rows.length });
}
`

type healthResponse struct {
	Status         string    `json:"status"`
	Mode           string    `json:"mode"`
	Encryption     string    `json:"encryption"`
	Sync           string    `json:"sync"`
	CoreVersion    string    `json:"coreVersion"`
	CurrentTime    time.Time `json:"currentTime"`
	DeviceScoped   bool      `json:"deviceScoped"`
	Storage        string    `json:"storage"`
	DataDir        string    `json:"dataDir"`
	DatabasePath   string    `json:"databasePath"`
	KeyFingerprint string    `json:"keyFingerprint"`
}

type createRecordRequest struct {
	Kind    string          `json:"kind"`
	Payload json.RawMessage `json:"payload"`
}

type financeAttachmentMeta struct {
	AttachmentID  string  `json:"attachmentId"`
	AccountID     string  `json:"accountId"`
	VersionID     string  `json:"versionId"`
	ObligationKey string  `json:"obligationKey"`
	Item          string  `json:"item"`
	Amount        float64 `json:"amount"`
	PaidDate      string  `json:"paidDate"`
	PlannedDate   string  `json:"plannedDate"`
	FileName      string  `json:"fileName"`
	MimeType      string  `json:"mimeType"`
	Size          int64   `json:"size"`
	SHA256        string  `json:"sha256"`
	RelativePath  string  `json:"relativePath"`
	UploadedAt    string  `json:"uploadedAt"`
}

type financeAttachmentRecord struct {
	RecordID string                `json:"recordId"`
	Meta     financeAttachmentMeta `json:"meta"`
}

type appleReminderItem struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Notes       string `json:"notes"`
	List        string `json:"list"`
	DueDate     string `json:"dueDate"`
	RemindAt    string `json:"remindAt"`
	Completed   bool   `json:"completed"`
	CompletedAt string `json:"completedAt"`
	Priority    string `json:"priority"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

type appleRemindersSyncPayload struct {
	Reminders []appleReminderItem `json:"reminders"`
	Count     int                 `json:"count"`
}

type macOSPortEntry struct {
	Protocol    string `json:"protocol"`
	Port        int    `json:"port"`
	ProcessName string `json:"processName"`
	PID         int    `json:"pid"`
	User        string `json:"user"`
	Host        string `json:"host"`
	State       string `json:"state"`
	Endpoint    string `json:"endpoint"`
}

type macOSPortsPayload struct {
	Ports       []macOSPortEntry `json:"ports"`
	Count       int              `json:"count"`
	GeneratedAt string           `json:"generatedAt"`
}

type macOSUsageCPU struct {
	UserPct       float64 `json:"userPct"`
	SysPct        float64 `json:"sysPct"`
	IdlePct       float64 `json:"idlePct"`
	UsedPct       float64 `json:"usedPct"`
	LoadAverage1  float64 `json:"loadAverage1"`
	LoadAverage5  float64 `json:"loadAverage5"`
	LoadAverage15 float64 `json:"loadAverage15"`
}

type macOSUsageMemory struct {
	TotalBytes int64   `json:"totalBytes"`
	UsedBytes  int64   `json:"usedBytes"`
	FreeBytes  int64   `json:"freeBytes"`
	UsedPct    float64 `json:"usedPct"`
}

type macOSUsageGPU struct {
	Available              bool    `json:"available"`
	Model                  string  `json:"model"`
	Cores                  int     `json:"cores"`
	UtilizationPct         float64 `json:"utilizationPct"`
	RendererUtilizationPct float64 `json:"rendererUtilizationPct"`
	TilerUtilizationPct    float64 `json:"tilerUtilizationPct"`
	MemoryInUseBytes       int64   `json:"memoryInUseBytes"`
}

type macOSUsageNetwork struct {
	PrimaryInterface string `json:"primaryInterface"`
	RxBytes          int64  `json:"rxBytes"`
	TxBytes          int64  `json:"txBytes"`
}

type macOSUsageStorage struct {
	MountPoint     string  `json:"mountPoint"`
	TotalBytes     int64   `json:"totalBytes"`
	UsedBytes      int64   `json:"usedBytes"`
	AvailableBytes int64   `json:"availableBytes"`
	UsedPct        float64 `json:"usedPct"`
}

type macOSUsagePayload struct {
	CPU         macOSUsageCPU     `json:"cpu"`
	Memory      macOSUsageMemory  `json:"memory"`
	GPU         macOSUsageGPU     `json:"gpu"`
	Network     macOSUsageNetwork `json:"network"`
	Storage     macOSUsageStorage `json:"storage"`
	Warnings    []string          `json:"warnings"`
	GeneratedAt string            `json:"generatedAt"`
}

func main() {
	host := strings.TrimSpace(os.Getenv("LIFEHUB_CORE_HOST"))
	if host == "" {
		host = "127.0.0.1"
	}

	port := os.Getenv("LIFEHUB_CORE_PORT")
	if port == "" {
		port = defaultPort
	}

	cfg, err := store.DefaultConfig()
	if err != nil {
		log.Fatalf("failed to resolve core config: %v", err)
	}

	encryptedStore, err := store.Open(cfg)
	if err != nil {
		log.Fatalf("failed to initialize encrypted store: %v", err)
	}
	defer func() {
		if closeErr := encryptedStore.Close(); closeErr != nil {
			log.Printf("failed to close store: %v", closeErr)
		}
	}()

	info := encryptedStore.RuntimeInfo()
	keyFingerprint, err := fingerprintKeyFile(info.KeyPath)
	if err != nil {
		log.Printf("failed to compute key fingerprint: %v", err)
		keyFingerprint = "unavailable"
	}
	syncManager := newSyncManager(encryptedStore, info)
	encryptedStore.SetMutationObserver(syncManager.handleStoreMutation)
	relay := buildRelayBackend(info.DataDir)

	mux := http.NewServeMux()
	mux.HandleFunc("/health", withCORS(func(w http.ResponseWriter, r *http.Request) {
		syncMode := "p2p-ready"
		cfg := syncManager.getConfig()
		if cfg.Enabled {
			if cfg.SyncMode == syncModeRelay && strings.TrimSpace(cfg.RelayURL) != "" {
				syncMode = "relay-auto"
			} else if strings.TrimSpace(cfg.PeerURL) != "" {
				syncMode = "peer-http-auto"
			}
		}
		handleHealth(w, r, info, keyFingerprint, syncMode)
	}))
	mux.HandleFunc("/records", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleRecords(w, r, encryptedStore)
	}))
	mux.HandleFunc("/records/latest", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleLatestRecord(w, r, encryptedStore)
	}))
	mux.HandleFunc("/records/", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleRecordByID(w, r, encryptedStore)
	}))
	mux.HandleFunc("/db/schema", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleDatabaseSchema(w, r, encryptedStore, info)
	}))
	mux.HandleFunc("/finance/attachments", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFinanceAttachments(w, r, encryptedStore, info)
	}))
	mux.HandleFunc("/finance/attachments/", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFinanceAttachmentByID(w, r, encryptedStore, info)
	}))
	mux.HandleFunc("/files/config", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFilesConfig(w, r, encryptedStore)
	}))
	mux.HandleFunc("/files/folders", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFileFolders(w, r, encryptedStore)
	}))
	mux.HandleFunc("/files/folders/", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFileFolderByID(w, r, encryptedStore, info)
	}))
	mux.HandleFunc("/files/trash/empty", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFilesTrashEmpty(w, r, encryptedStore, info)
	}))
	mux.HandleFunc("/files", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFiles(w, r, encryptedStore, info)
	}))
	mux.HandleFunc("/files/", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleFileByID(w, r, encryptedStore, info)
	}))
	mux.HandleFunc("/aws/connections", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnections(w, r, encryptedStore)
	}))
	mux.HandleFunc("/aws/connections/", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnectionByID(w, r, encryptedStore)
	}))
	mux.HandleFunc("/aws/ec2/instances", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2Instances(w, r, encryptedStore)
	}))
	mux.HandleFunc("/aws/ec2/launch/options", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2LaunchOptions(w, r, encryptedStore)
	}))
	mux.HandleFunc("/aws/ec2/launch/validate", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2LaunchValidate(w, r, encryptedStore)
	}))
	mux.HandleFunc("/aws/ec2/launch", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2Launch(w, r, encryptedStore)
	}))
	mux.HandleFunc("/sync/config", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleSyncConfig(w, r, syncManager)
	}))
	mux.HandleFunc("/sync/status", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleSyncStatus(w, r, syncManager)
	}))
	mux.HandleFunc("/sync/run", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleSyncRun(w, r, syncManager)
	}))
	mux.HandleFunc("/sync/export", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleSyncExport(w, r, syncManager)
	}))
	mux.HandleFunc("/sync/import", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleSyncImport(w, r, syncManager)
	}))
	mux.HandleFunc("/relay/sync/push", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleRelaySyncPush(w, r, relay)
	}))
	mux.HandleFunc("/relay/sync/pull", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleRelaySyncPull(w, r, relay)
	}))
	mux.HandleFunc("/relay/sync/ack", withCORS(func(w http.ResponseWriter, r *http.Request) {
		handleRelaySyncAck(w, r, relay)
	}))
	mux.HandleFunc("/integrations/apple-reminders/sync", withCORS(handleAppleRemindersSync))
	mux.HandleFunc("/integrations/macos/ports", withCORS(handleMacOSPorts))
	mux.HandleFunc("/integrations/macos/usage", withCORS(handleMacOSUsage))
	mux.HandleFunc("/", withCORS(handleRoot))

	srv := &http.Server{
		Addr:              host + ":" + port,
		Handler:           requestLogger(mux),
		ReadHeaderTimeout: 2 * time.Second,
		ReadTimeout:       20 * time.Second,
		WriteTimeout:      30 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	syncManager.start(ctx)

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("core shutdown error: %v", err)
		}
	}()

	log.Printf("lifesync core running on http://%s", srv.Addr)
	log.Printf("encrypted sqlite store initialized at %s", info.DBPath)

	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("core stopped unexpectedly: %v", err)
	}
}

func handleRoot(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"name":    "LifeSync Core",
		"offline": true,
		"local":   true,
		"version": "0.3.0",
		"storage": "encrypted-sqlite",
		"recordEndpoints": []string{
			"GET /records",
			"POST /records",
			"GET /records/latest?kind=",
			"GET /records/{id}",
			"PUT /records/{id}",
			"DELETE /records/{id}",
			"GET /db/schema",
			"GET /files/config?accountId=",
			"PUT /files/config",
			"GET /files?accountId=&folderId=&q=&tag=&favorite=&type=&scope=&limit=&offset=",
			"POST /files",
			"GET /files/{fileId}?accountId=",
			"PUT /files/{fileId}",
			"POST /files/{fileId}/trash?accountId=",
			"POST /files/{fileId}/restore?accountId=",
			"DELETE /files/{fileId}/permanent?accountId=",
			"GET /files/{fileId}/download?accountId=",
			"GET /files/folders?accountId=&scope=",
			"POST /files/folders",
			"PUT /files/folders/{folderId}",
			"POST /files/folders/{folderId}/trash?accountId=",
			"POST /files/folders/{folderId}/restore?accountId=",
			"DELETE /files/folders/{folderId}/permanent?accountId=",
			"POST /files/trash/empty?accountId=",
			"GET /aws/connections?accountId=",
			"POST /aws/connections",
			"PUT /aws/connections/{connectionId}",
			"DELETE /aws/connections/{connectionId}?accountId=",
			"POST /aws/connections/{connectionId}/validate?accountId=",
			"GET /aws/ec2/instances?accountId=&connectionId=",
			"GET /aws/ec2/launch/options?accountId=&connectionId=",
			"POST /aws/ec2/launch/validate",
			"POST /aws/ec2/launch",
			"GET /sync/config",
			"PUT /sync/config",
			"GET /sync/status",
			"POST /sync/run",
			"GET /sync/export",
			"POST /sync/import",
			"POST /relay/sync/push",
			"GET /relay/sync/pull?deviceId=&limit=",
			"POST /relay/sync/ack",
			"GET /integrations/apple-reminders/sync",
			"GET /integrations/macos/ports?protocol=tcp|udp|both",
			"GET /integrations/macos/usage",
		},
	})
}

func handleAppleRemindersSync(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	if runtime.GOOS != "darwin" {
		writeError(w, http.StatusBadRequest, "apple-reminders-unsupported-platform")
		return
	}

	cmd := exec.Command("osascript", "-l", "JavaScript", "-e", appleRemindersJXAScript)
	output, err := cmd.CombinedOutput()
	if err != nil {
		log.Printf("apple reminders sync failed: %v output=%s", err, strings.TrimSpace(string(output)))
		writeError(w, http.StatusInternalServerError, "apple-reminders-sync-failed")
		return
	}

	var payload appleRemindersSyncPayload
	if err := json.Unmarshal(output, &payload); err != nil {
		log.Printf("apple reminders payload parse failed: %v", err)
		writeError(w, http.StatusInternalServerError, "apple-reminders-parse-failed")
		return
	}

	writeJSON(w, http.StatusOK, normalizeAppleRemindersPayload(payload))
}

func normalizeAppleRemindersPayload(payload appleRemindersSyncPayload) appleRemindersSyncPayload {
	rows := make([]appleReminderItem, 0, len(payload.Reminders))
	for _, item := range payload.Reminders {
		next := appleReminderItem{
			ID:          strings.TrimSpace(item.ID),
			Title:       strings.TrimSpace(item.Title),
			Notes:       strings.TrimSpace(item.Notes),
			List:        strings.TrimSpace(item.List),
			DueDate:     strings.TrimSpace(item.DueDate),
			RemindAt:    strings.TrimSpace(item.RemindAt),
			Completed:   item.Completed,
			CompletedAt: strings.TrimSpace(item.CompletedAt),
			Priority:    normalizeApplePriority(item.Priority),
			CreatedAt:   strings.TrimSpace(item.CreatedAt),
			UpdatedAt:   strings.TrimSpace(item.UpdatedAt),
		}

		if next.Title == "" {
			if next.Notes != "" {
				next.Title = next.Notes
			} else {
				next.Title = "Untitled reminder"
			}
		}
		if next.List == "" {
			next.List = "Reminders"
		}
		if next.ID == "" {
			next.ID = fallbackAppleReminderID(next.List, next.Title, next.DueDate, next.RemindAt, next.Notes)
		}

		rows = append(rows, next)
	}

	return appleRemindersSyncPayload{
		Reminders: rows,
		Count:     len(rows),
	}
}

var errMacOSPortsCommand = errors.New("macos-ports-command-failed")
var errMacOSPortsParse = errors.New("macos-ports-parse-failed")
var lsofNameFieldPattern = regexp.MustCompile(`\b(?:TCP|UDP)\b\s+.+$`)
var errMacOSUsageCommand = errors.New("macos-usage-command-failed")
var topLoadAvgPattern = regexp.MustCompile(`Load Avg:\s*([0-9.]+),\s*([0-9.]+),\s*([0-9.]+)`)
var topCPUUsagePattern = regexp.MustCompile(`CPU usage:\s*([0-9.]+)% user,\s*([0-9.]+)% sys,\s*([0-9.]+)% idle`)
var topPhysMemPattern = regexp.MustCompile(`PhysMem:\s*([0-9.]+[KMGTPE]?B?)\s*used.*,\s*([0-9.]+[KMGTPE]?B?)\s*unused`)
var topNetworkPattern = regexp.MustCompile(`Networks:\s*packets:\s*\d+\/([0-9.]+[KMGTPE]?B?)\s*in,\s*\d+\/([0-9.]+[KMGTPE]?B?)\s*out`)
var humanSizePattern = regexp.MustCompile(`^([0-9]+(?:\.[0-9]+)?)([KMGTPE]?)(?:B)?$`)

func handleMacOSPorts(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	protocol := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("protocol")))
	if protocol == "" {
		protocol = "tcp"
	}
	if protocol != "tcp" && protocol != "udp" && protocol != "both" {
		writeError(w, http.StatusBadRequest, "invalid-protocol")
		return
	}

	if runtime.GOOS != "darwin" {
		writeError(w, http.StatusBadRequest, "macos-ports-unsupported-platform")
		return
	}

	if _, err := exec.LookPath("lsof"); err != nil {
		writeError(w, http.StatusInternalServerError, "macos-ports-command-not-found")
		return
	}

	rows, err := collectMacOSPorts(protocol)
	if err != nil {
		if errors.Is(err, errMacOSPortsParse) {
			writeError(w, http.StatusInternalServerError, "macos-ports-parse-failed")
			return
		}
		if errors.Is(err, errMacOSPortsCommand) {
			writeError(w, http.StatusInternalServerError, "macos-ports-command-failed")
			return
		}
		writeError(w, http.StatusInternalServerError, "macos-ports-command-failed")
		return
	}

	writeJSON(w, http.StatusOK, macOSPortsPayload{
		Ports:       rows,
		Count:       len(rows),
		GeneratedAt: time.Now().UTC().Format(time.RFC3339Nano),
	})
}

func handleMacOSUsage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	if runtime.GOOS != "darwin" {
		writeError(w, http.StatusBadRequest, "macos-usage-unsupported-platform")
		return
	}

	snapshot, err := collectMacOSUsage()
	if err != nil {
		if errors.Is(err, errMacOSUsageCommand) {
			writeError(w, http.StatusInternalServerError, "macos-usage-command-failed")
			return
		}
		writeError(w, http.StatusInternalServerError, "macos-usage-command-failed")
		return
	}

	writeJSON(w, http.StatusOK, snapshot)
}

func collectMacOSUsage() (macOSUsagePayload, error) {
	payload := macOSUsagePayload{
		Warnings: make([]string, 0),
	}

	topOutput, err := exec.Command("top", "-l", "1", "-n", "0").CombinedOutput()
	if err != nil {
		log.Printf("macos usage top command failed: %v output=%s", err, strings.TrimSpace(string(topOutput)))
		return macOSUsagePayload{}, errMacOSUsageCommand
	}

	cpu, memoryUsedBytes, memoryFreeBytes, rxBytes, txBytes := parseTopUsageSnapshot(string(topOutput))
	payload.CPU = cpu
	payload.Network = macOSUsageNetwork{
		RxBytes: rxBytes,
		TxBytes: txBytes,
	}

	memoryTotalBytes, err := readMemTotalBytes()
	if err != nil {
		payload.Warnings = append(payload.Warnings, "memory-total-unavailable")
	} else {
		payload.Memory.TotalBytes = memoryTotalBytes
	}

	payload.Memory.UsedBytes = memoryUsedBytes
	payload.Memory.FreeBytes = memoryFreeBytes
	if payload.Memory.TotalBytes <= 0 {
		if payload.Memory.UsedBytes > 0 || payload.Memory.FreeBytes > 0 {
			payload.Memory.TotalBytes = payload.Memory.UsedBytes + payload.Memory.FreeBytes
		}
	}
	if payload.Memory.FreeBytes <= 0 && payload.Memory.TotalBytes > 0 && payload.Memory.UsedBytes >= 0 {
		estimatedFree := payload.Memory.TotalBytes - payload.Memory.UsedBytes
		if estimatedFree > 0 {
			payload.Memory.FreeBytes = estimatedFree
		}
	}
	if payload.Memory.TotalBytes > 0 && payload.Memory.UsedBytes > 0 {
		payload.Memory.UsedPct = (float64(payload.Memory.UsedBytes) / float64(payload.Memory.TotalBytes)) * 100
	}

	storage, err := readStorageUsage("/")
	if err != nil {
		payload.Warnings = append(payload.Warnings, "storage-unavailable")
	} else {
		payload.Storage = storage
	}

	primaryInterface, err := readPrimaryNetworkInterface()
	if err != nil {
		payload.Warnings = append(payload.Warnings, "network-interface-unavailable")
	} else {
		payload.Network.PrimaryInterface = primaryInterface
	}

	gpu, err := readGPUUsage()
	if err != nil {
		payload.Warnings = append(payload.Warnings, "gpu-unavailable")
	} else {
		payload.GPU = gpu
	}

	payload.GeneratedAt = time.Now().UTC().Format(time.RFC3339Nano)
	return payload, nil
}

func parseTopUsageSnapshot(raw string) (macOSUsageCPU, int64, int64, int64, int64) {
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")
	cpu := macOSUsageCPU{}
	var memoryUsedBytes int64
	var memoryFreeBytes int64
	var rxBytes int64
	var txBytes int64

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}

		if matches := topLoadAvgPattern.FindStringSubmatch(trimmed); len(matches) == 4 {
			cpu.LoadAverage1 = parseFloatOrZero(matches[1])
			cpu.LoadAverage5 = parseFloatOrZero(matches[2])
			cpu.LoadAverage15 = parseFloatOrZero(matches[3])
			continue
		}

		if matches := topCPUUsagePattern.FindStringSubmatch(trimmed); len(matches) == 4 {
			cpu.UserPct = parseFloatOrZero(matches[1])
			cpu.SysPct = parseFloatOrZero(matches[2])
			cpu.IdlePct = parseFloatOrZero(matches[3])
			cpu.UsedPct = cpu.UserPct + cpu.SysPct
			continue
		}

		if matches := topPhysMemPattern.FindStringSubmatch(trimmed); len(matches) == 3 {
			memoryUsedBytes = parseHumanBytes(matches[1])
			memoryFreeBytes = parseHumanBytes(matches[2])
			continue
		}

		if matches := topNetworkPattern.FindStringSubmatch(trimmed); len(matches) == 3 {
			rxBytes = parseHumanBytes(matches[1])
			txBytes = parseHumanBytes(matches[2])
		}
	}

	return cpu, memoryUsedBytes, memoryFreeBytes, rxBytes, txBytes
}

func readMemTotalBytes() (int64, error) {
	output, err := exec.Command("sysctl", "-n", "hw.memsize").CombinedOutput()
	if err != nil {
		log.Printf("macos usage sysctl memsize failed: %v output=%s", err, strings.TrimSpace(string(output)))
		return 0, err
	}

	value := strings.TrimSpace(string(output))
	if value == "" {
		return 0, errors.New("empty-memsize")
	}

	total, parseErr := strconv.ParseInt(value, 10, 64)
	if parseErr != nil || total <= 0 {
		return 0, errors.New("invalid-memsize")
	}

	return total, nil
}

func readStorageUsage(path string) (macOSUsageStorage, error) {
	output, err := exec.Command("df", "-k", path).CombinedOutput()
	if err != nil {
		log.Printf("macos usage df failed: %v output=%s", err, strings.TrimSpace(string(output)))
		return macOSUsageStorage{}, err
	}

	lines := strings.Split(strings.ReplaceAll(string(output), "\r\n", "\n"), "\n")
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "Filesystem ") {
			continue
		}

		fields := strings.Fields(trimmed)
		if len(fields) < 6 {
			continue
		}

		totalKB, totalErr := strconv.ParseInt(fields[1], 10, 64)
		usedKB, usedErr := strconv.ParseInt(fields[2], 10, 64)
		availableKB, availableErr := strconv.ParseInt(fields[3], 10, 64)
		if totalErr != nil || usedErr != nil || availableErr != nil {
			continue
		}

		totalBytes := totalKB * 1024
		usedBytes := usedKB * 1024
		availableBytes := availableKB * 1024
		usedPct := 0.0
		if totalBytes > 0 {
			usedPct = (float64(usedBytes) / float64(totalBytes)) * 100
		}

		return macOSUsageStorage{
			MountPoint:     fields[len(fields)-1],
			TotalBytes:     totalBytes,
			UsedBytes:      usedBytes,
			AvailableBytes: availableBytes,
			UsedPct:        usedPct,
		}, nil
	}

	return macOSUsageStorage{}, errors.New("df-parse-failed")
}

func readPrimaryNetworkInterface() (string, error) {
	output, err := exec.Command("route", "-n", "get", "default").CombinedOutput()
	if err != nil {
		log.Printf("macos usage route default failed: %v output=%s", err, strings.TrimSpace(string(output)))
		return "", err
	}

	lines := strings.Split(strings.ReplaceAll(string(output), "\r\n", "\n"), "\n")
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if !strings.HasPrefix(trimmed, "interface:") {
			continue
		}
		parts := strings.SplitN(trimmed, ":", 2)
		if len(parts) != 2 {
			continue
		}
		name := strings.TrimSpace(parts[1])
		if name != "" {
			return name, nil
		}
	}

	return "", errors.New("route-interface-not-found")
}

func readGPUUsage() (macOSUsageGPU, error) {
	output, err := exec.Command("ioreg", "-r", "-d", "1", "-w", "0", "-c", "IOAccelerator").CombinedOutput()
	if err != nil {
		log.Printf("macos usage ioreg failed: %v output=%s", err, strings.TrimSpace(string(output)))
		return macOSUsageGPU{}, err
	}

	lines := strings.Split(strings.ReplaceAll(string(output), "\r\n", "\n"), "\n")
	result := macOSUsageGPU{}

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}

		if result.Model == "" && strings.Contains(trimmed, `"model" = "`) {
			result.Model = extractQuotedValue(trimmed, `"model" = "`)
		}

		if result.Cores == 0 && strings.Contains(trimmed, `"gpu-core-count" =`) {
			result.Cores = int(extractIntValue(trimmed, `"gpu-core-count" =`))
		}

		if strings.Contains(trimmed, `"PerformanceStatistics" = {`) {
			result.UtilizationPct = extractNamedFloat(trimmed, "Device Utilization %")
			result.RendererUtilizationPct = extractNamedFloat(trimmed, "Renderer Utilization %")
			result.TilerUtilizationPct = extractNamedFloat(trimmed, "Tiler Utilization %")
			result.MemoryInUseBytes = int64(extractNamedFloat(trimmed, "In use system memory"))
		}
	}

	result.Available = result.Model != "" || result.UtilizationPct > 0 || result.RendererUtilizationPct > 0 || result.TilerUtilizationPct > 0
	if !result.Available {
		return macOSUsageGPU{}, errors.New("gpu-metrics-unavailable")
	}

	return result, nil
}

func extractQuotedValue(line string, prefix string) string {
	start := strings.Index(line, prefix)
	if start < 0 {
		return ""
	}
	offset := start + len(prefix)
	rest := line[offset:]
	end := strings.Index(rest, `"`)
	if end < 0 {
		return strings.TrimSpace(rest)
	}
	return strings.TrimSpace(rest[:end])
}

func extractIntValue(line string, prefix string) int64 {
	start := strings.Index(line, prefix)
	if start < 0 {
		return 0
	}
	rest := strings.TrimSpace(line[start+len(prefix):])
	if rest == "" {
		return 0
	}
	value, err := strconv.ParseInt(strings.Fields(rest)[0], 10, 64)
	if err != nil {
		return 0
	}
	return value
}

func extractNamedFloat(line string, key string) float64 {
	target := `"` + key + `"=`
	index := strings.Index(line, target)
	if index < 0 {
		return 0
	}
	rest := line[index+len(target):]
	end := strings.IndexAny(rest, ",}")
	if end >= 0 {
		rest = rest[:end]
	}
	return parseFloatOrZero(strings.TrimSpace(rest))
}

func parseFloatOrZero(raw string) float64 {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0
	}
	value, err := strconv.ParseFloat(trimmed, 64)
	if err != nil {
		return 0
	}
	return value
}

func parseHumanBytes(raw string) int64 {
	trimmed := strings.TrimSpace(strings.ToUpper(raw))
	if trimmed == "" {
		return 0
	}

	matches := humanSizePattern.FindStringSubmatch(trimmed)
	if len(matches) != 3 {
		return 0
	}

	value := parseFloatOrZero(matches[1])
	if value <= 0 {
		return 0
	}

	multiplier := float64(1)
	switch matches[2] {
	case "K":
		multiplier = 1024
	case "M":
		multiplier = 1024 * 1024
	case "G":
		multiplier = 1024 * 1024 * 1024
	case "T":
		multiplier = 1024 * 1024 * 1024 * 1024
	case "P":
		multiplier = 1024 * 1024 * 1024 * 1024 * 1024
	case "E":
		multiplier = 1024 * 1024 * 1024 * 1024 * 1024 * 1024
	}

	return int64(value * multiplier)
}

func collectMacOSPorts(protocol string) ([]macOSPortEntry, error) {
	rows := make([]macOSPortEntry, 0)

	if protocol == "tcp" || protocol == "both" {
		parsed, err := runAndParseLsof([]string{"-nP", "-iTCP", "-sTCP:LISTEN"}, "tcp")
		if err != nil {
			return nil, err
		}
		rows = append(rows, parsed...)
	}

	if protocol == "udp" || protocol == "both" {
		parsed, err := runAndParseLsof([]string{"-nP", "-iUDP"}, "udp")
		if err != nil {
			return nil, err
		}
		rows = append(rows, parsed...)
	}

	return dedupeAndSortMacOSPorts(rows), nil
}

func dedupeAndSortMacOSPorts(rows []macOSPortEntry) []macOSPortEntry {
	seen := make(map[string]struct{}, len(rows))
	deduped := make([]macOSPortEntry, 0, len(rows))
	for _, row := range rows {
		key := fmt.Sprintf("%s|%d|%d|%s|%s|%s", row.Protocol, row.Port, row.PID, row.User, row.Host, row.State)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		deduped = append(deduped, row)
	}

	sort.Slice(deduped, func(i, j int) bool {
		left := deduped[i]
		right := deduped[j]
		if left.Port != right.Port {
			return left.Port < right.Port
		}
		if left.ProcessName != right.ProcessName {
			return left.ProcessName < right.ProcessName
		}
		return left.PID < right.PID
	})

	return deduped
}

func runAndParseLsof(args []string, protocol string) ([]macOSPortEntry, error) {
	cmd := exec.Command("lsof", args...)
	output, err := cmd.CombinedOutput()
	outputText := strings.TrimSpace(string(output))

	if err != nil && outputText == "" {
		// lsof can exit non-zero when there are no matching rows.
		return []macOSPortEntry{}, nil
	}

	rows, parseErr := parseLsofOutput(string(output), protocol)
	if parseErr != nil {
		return nil, parseErr
	}

	if err != nil && len(rows) == 0 {
		log.Printf("lsof command failed for protocol=%s args=%v output=%s", protocol, args, outputText)
		return nil, errMacOSPortsCommand
	}

	return rows, nil
}

func parseLsofOutput(raw string, expectedProtocol string) ([]macOSPortEntry, error) {
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")
	rows := make([]macOSPortEntry, 0)

	for _, rawLine := range lines {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "COMMAND ") || strings.HasPrefix(line, "lsof:") {
			continue
		}

		fields := strings.Fields(line)
		if len(fields) < 3 {
			continue
		}

		pid, err := strconv.Atoi(strings.TrimSpace(fields[1]))
		if err != nil {
			continue
		}

		nameField := ""
		if len(fields) >= 9 {
			nameField = strings.Join(fields[8:], " ")
		}
		normalizedName := strings.ToUpper(strings.TrimSpace(nameField))
		if !strings.HasPrefix(normalizedName, "TCP ") && !strings.HasPrefix(normalizedName, "UDP ") {
			nameField = strings.TrimSpace(lsofNameFieldPattern.FindString(line))
		}
		if nameField == "" {
			continue
		}

		entry, ok := parseLsofNameField(nameField, expectedProtocol)
		if !ok {
			continue
		}

		entry.ProcessName = strings.TrimSpace(fields[0])
		entry.PID = pid
		entry.User = strings.TrimSpace(fields[2])
		rows = append(rows, entry)
	}

	return rows, nil
}

func parseLsofNameField(nameField string, expectedProtocol string) (macOSPortEntry, bool) {
	trimmed := strings.TrimSpace(nameField)
	upper := strings.ToUpper(trimmed)
	if trimmed == "" {
		return macOSPortEntry{}, false
	}

	if expectedProtocol == "tcp" {
		if !strings.HasPrefix(upper, "TCP ") {
			return macOSPortEntry{}, false
		}

		rawEndpoint := strings.TrimSpace(trimmed[4:])
		state := ""
		if index := strings.LastIndex(rawEndpoint, " ("); index >= 0 && strings.HasSuffix(rawEndpoint, ")") {
			state = strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(rawEndpoint[index+1:], "("), ")"))
			rawEndpoint = strings.TrimSpace(rawEndpoint[:index])
		}

		if strings.ToUpper(state) != "LISTEN" {
			return macOSPortEntry{}, false
		}

		host, port, ok := parseEndpointHostPort(rawEndpoint)
		if !ok {
			return macOSPortEntry{}, false
		}

		return macOSPortEntry{
			Protocol: "tcp",
			Port:     port,
			Host:     host,
			State:    "LISTEN",
			Endpoint: rawEndpoint,
		}, true
	}

	if expectedProtocol == "udp" {
		if !strings.HasPrefix(upper, "UDP ") {
			return macOSPortEntry{}, false
		}

		rawEndpoint := strings.TrimSpace(trimmed[4:])
		if strings.Contains(rawEndpoint, "->") {
			return macOSPortEntry{}, false
		}

		host, port, ok := parseEndpointHostPort(rawEndpoint)
		if !ok {
			return macOSPortEntry{}, false
		}

		return macOSPortEntry{
			Protocol: "udp",
			Port:     port,
			Host:     host,
			State:    "BOUND",
			Endpoint: rawEndpoint,
		}, true
	}

	return macOSPortEntry{}, false
}

func parseEndpointHostPort(endpoint string) (string, int, bool) {
	trimmed := strings.TrimSpace(endpoint)
	if trimmed == "" {
		return "", 0, false
	}

	lastColon := strings.LastIndex(trimmed, ":")
	if lastColon < 0 {
		return "", 0, false
	}

	host := strings.TrimSpace(trimmed[:lastColon])
	portRaw := strings.TrimSpace(trimmed[lastColon+1:])
	host = strings.TrimPrefix(host, "[")
	host = strings.TrimSuffix(host, "]")
	if host == "" {
		host = "*"
	}

	if portRaw == "" || portRaw == "*" {
		return "", 0, false
	}

	port, err := strconv.Atoi(portRaw)
	if err != nil || port < 1 || port > 65535 {
		return "", 0, false
	}

	return host, port, true
}

func normalizeApplePriority(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "high", "low":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "medium"
	}
}

func fallbackAppleReminderID(parts ...string) string {
	sanitized := make([]string, 0, len(parts))
	for _, part := range parts {
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			continue
		}
		sanitized = append(sanitized, trimmed)
	}

	base := strings.Join(sanitized, "|")
	if base == "" {
		base = time.Now().UTC().Format(time.RFC3339Nano)
	}

	sum := sha256.Sum256([]byte(base))
	return "apple-" + hex.EncodeToString(sum[:8])
}

func handleHealth(w http.ResponseWriter, _ *http.Request, info store.RuntimeInfo, keyFingerprint string, syncMode string) {
	writeJSON(w, http.StatusOK, healthResponse{
		Status:         "ok",
		Mode:           "offline-first",
		Encryption:     "aes-256-gcm-at-rest + local-master-key",
		Sync:           syncMode,
		CoreVersion:    "0.3.0",
		CurrentTime:    time.Now().UTC(),
		DeviceScoped:   true,
		Storage:        "sqlite-local",
		DataDir:        info.DataDir,
		DatabasePath:   info.DBPath,
		KeyFingerprint: keyFingerprint,
	})
}

func handleDatabaseSchema(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	snapshot, err := encryptedStore.InspectSchema(r.Context())
	if err != nil {
		log.Printf("failed to inspect database schema: %v", err)
		writeError(w, http.StatusInternalServerError, "read-schema-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"storage":      "encrypted-sqlite",
		"dataDir":      info.DataDir,
		"databasePath": info.DBPath,
		"tables":       snapshot.Tables,
		"generatedAt":  snapshot.GeneratedAt,
	})
}

func handleRecords(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	switch r.Method {
	case http.MethodGet:
		listRecords(w, r, encryptedStore)
	case http.MethodPost:
		createRecord(w, r, encryptedStore)
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func handleLatestRecord(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	if kind == "" {
		writeError(w, http.StatusBadRequest, "kind-is-required")
		return
	}

	record, err := encryptedStore.GetLatestByKind(r.Context(), kind)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "record-not-found")
			return
		}
		if errors.Is(err, store.ErrInvalidRecord) {
			writeError(w, http.StatusBadRequest, "invalid-record")
			return
		}
		log.Printf("failed to read latest record: %v", err)
		writeError(w, http.StatusInternalServerError, "get-record-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"record": record,
	})
}

func listRecords(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	limit, err := parseLimit(r.URL.Query().Get("limit"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-limit")
		return
	}

	kind := strings.TrimSpace(r.URL.Query().Get("kind"))

	records, err := encryptedStore.List(r.Context(), kind, limit)
	if err != nil {
		log.Printf("failed to list records: %v", err)
		writeError(w, http.StatusInternalServerError, "list-records-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"records": records,
		"count":   len(records),
	})
}

func createRecord(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	req, err := decodeRecordRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	if strings.TrimSpace(req.Kind) == "" {
		writeError(w, http.StatusBadRequest, "kind-is-required")
		return
	}

	if len(req.Payload) == 0 {
		writeError(w, http.StatusBadRequest, "payload-is-required")
		return
	}

	record, err := encryptedStore.Put(r.Context(), req.Kind, req.Payload)
	if err != nil {
		if errors.Is(err, store.ErrInvalidRecord) {
			writeError(w, http.StatusBadRequest, "invalid-record")
			return
		}

		log.Printf("failed to create record: %v", err)
		writeError(w, http.StatusInternalServerError, "create-record-failed")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"record": record,
	})
}

func handleRecordByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	id := strings.TrimSpace(strings.TrimPrefix(r.URL.Path, "/records/"))
	if id == "" || strings.Contains(id, "/") {
		writeError(w, http.StatusBadRequest, "invalid-record-id")
		return
	}

	switch r.Method {
	case http.MethodGet:
		record, err := encryptedStore.Get(r.Context(), id)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeError(w, http.StatusNotFound, "record-not-found")
				return
			}

			log.Printf("failed to read record: %v", err)
			writeError(w, http.StatusInternalServerError, "get-record-failed")
			return
		}

		writeJSON(w, http.StatusOK, map[string]any{
			"record": record,
		})
	case http.MethodPut:
		req, err := decodeRecordRequest(r.Body)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid-json-body")
			return
		}
		if strings.TrimSpace(req.Kind) == "" || len(req.Payload) == 0 {
			writeError(w, http.StatusBadRequest, "invalid-record")
			return
		}

		record, err := encryptedStore.Update(r.Context(), id, req.Kind, req.Payload)
		if err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeError(w, http.StatusNotFound, "record-not-found")
				return
			}
			if errors.Is(err, store.ErrInvalidRecord) {
				writeError(w, http.StatusBadRequest, "invalid-record")
				return
			}
			log.Printf("failed to update record: %v", err)
			writeError(w, http.StatusInternalServerError, "update-record-failed")
			return
		}

		writeJSON(w, http.StatusOK, map[string]any{
			"record": record,
		})
	case http.MethodDelete:
		if err := encryptedStore.Delete(r.Context(), id); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeError(w, http.StatusNotFound, "record-not-found")
				return
			}
			if errors.Is(err, store.ErrInvalidRecord) {
				writeError(w, http.StatusBadRequest, "invalid-record-id")
				return
			}
			log.Printf("failed to delete record: %v", err)
			writeError(w, http.StatusInternalServerError, "delete-record-failed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok": true,
		})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func handleFinanceAttachments(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	switch r.Method {
	case http.MethodGet:
		listFinanceAttachments(w, r, encryptedStore)
	case http.MethodPost:
		uploadFinanceAttachment(w, r, encryptedStore, info)
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func handleFinanceAttachmentByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	path := strings.TrimPrefix(r.URL.Path, "/finance/attachments/")
	path = strings.Trim(path, "/")
	if path == "" {
		writeError(w, http.StatusBadRequest, "invalid-attachment-id")
		return
	}

	segments := strings.Split(path, "/")
	attachmentID := sanitizeIDToken(segments[0])
	if attachmentID == "" {
		writeError(w, http.StatusBadRequest, "invalid-attachment-id")
		return
	}

	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	versionID := sanitizeIDToken(r.URL.Query().Get("versionId"))
	if accountID == "" || versionID == "" {
		writeError(w, http.StatusBadRequest, "account-and-version-required")
		return
	}

	kind := attachmentKind(accountID, versionID)
	row, err := findAttachmentRecordByID(r.Context(), encryptedStore, kind, attachmentID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "attachment-not-found")
			return
		}
		log.Printf("failed to read attachment metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "list-attachments-failed")
		return
	}

	if len(segments) > 1 && segments[1] == "download" {
		if r.Method != http.MethodGet {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		downloadFinanceAttachment(w, encryptedStore, info, row.Meta)
		return
	}

	if r.Method != http.MethodDelete {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	if err := encryptedStore.Delete(r.Context(), row.RecordID); err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			log.Printf("failed to delete attachment metadata: %v", err)
			writeError(w, http.StatusInternalServerError, "delete-attachment-failed")
			return
		}
	}

	if row.Meta.RelativePath != "" {
		abs := filepath.Join(info.DataDir, filepath.FromSlash(row.Meta.RelativePath))
		if err := os.Remove(abs); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("failed to delete attachment file %s: %v", abs, err)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true,
	})
}

func listFinanceAttachments(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	versionID := sanitizeIDToken(r.URL.Query().Get("versionId"))
	if accountID == "" || versionID == "" {
		writeError(w, http.StatusBadRequest, "account-and-version-required")
		return
	}

	kind := attachmentKind(accountID, versionID)
	rows, err := readAttachmentRecords(r.Context(), encryptedStore, kind)
	if err != nil {
		log.Printf("failed to list attachment records: %v", err)
		writeError(w, http.StatusInternalServerError, "list-attachments-failed")
		return
	}

	query := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	month := strings.TrimSpace(r.URL.Query().Get("month"))

	filtered := make([]financeAttachmentRecord, 0, len(rows))
	for _, row := range rows {
		meta := row.Meta
		searchBase := strings.ToLower(meta.Item + " " + meta.FileName + " " + meta.ObligationKey + " " + meta.RelativePath)
		if query != "" && !strings.Contains(searchBase, query) {
			continue
		}

		if month != "" {
			referenceDate := strings.TrimSpace(meta.PaidDate)
			if referenceDate == "" {
				referenceDate = strings.TrimSpace(meta.PlannedDate)
			}
			if !strings.HasPrefix(referenceDate, month) {
				continue
			}
		}

		filtered = append(filtered, row)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"records": filtered,
		"count":   len(filtered),
	})
}

func uploadFinanceAttachment(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, info store.RuntimeInfo) {
	if err := r.ParseMultipartForm(maxAttachmentSizeBytes + (256 * 1024)); err != nil {
		writeError(w, http.StatusBadRequest, "invalid-form-data")
		return
	}

	accountID := sanitizeIDToken(r.FormValue("accountId"))
	versionID := sanitizeIDToken(r.FormValue("versionId"))
	if accountID == "" || versionID == "" {
		writeError(w, http.StatusBadRequest, "account-and-version-required")
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "file-is-required")
		return
	}
	defer file.Close()

	limited := io.LimitReader(file, maxAttachmentSizeBytes+1)
	fileBytes, err := io.ReadAll(limited)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-file")
		return
	}
	if len(fileBytes) == 0 {
		writeError(w, http.StatusBadRequest, "empty-file")
		return
	}
	if len(fileBytes) > maxAttachmentSizeBytes {
		writeError(w, http.StatusBadRequest, "file-too-large")
		return
	}

	detectedMime := strings.ToLower(strings.TrimSpace(http.DetectContentType(fileBytes)))
	if _, ok := allowedAttachmentMimes[detectedMime]; !ok {
		writeError(w, http.StatusBadRequest, "unsupported-file-type")
		return
	}

	attachmentID, err := newOpaqueID("att")
	if err != nil {
		log.Printf("failed to generate attachment id: %v", err)
		writeError(w, http.StatusInternalServerError, "create-attachment-failed")
		return
	}

	ext := strings.ToLower(strings.TrimSpace(filepath.Ext(header.Filename)))
	if ext == "" {
		exts, _ := mime.ExtensionsByType(detectedMime)
		if len(exts) > 0 {
			ext = exts[0]
		}
	}
	if ext == "" {
		ext = ".bin"
	}

	relativePath := filepath.ToSlash(filepath.Join(attachmentDirName, accountID, versionID, attachmentID+ext))
	absolutePath := filepath.Join(info.DataDir, filepath.FromSlash(relativePath))
	if err := os.MkdirAll(filepath.Dir(absolutePath), 0o700); err != nil {
		log.Printf("failed to create attachment dir: %v", err)
		writeError(w, http.StatusInternalServerError, "create-attachment-failed")
		return
	}

	nonce, encrypted, err := encryptedStore.EncryptBytes(fileBytes)
	if err != nil {
		log.Printf("failed to encrypt attachment: %v", err)
		writeError(w, http.StatusInternalServerError, "create-attachment-failed")
		return
	}

	payload := append([]byte{byte(len(nonce))}, nonce...)
	payload = append(payload, encrypted...)
	if err := os.WriteFile(absolutePath, payload, 0o600); err != nil {
		log.Printf("failed to persist attachment payload: %v", err)
		writeError(w, http.StatusInternalServerError, "create-attachment-failed")
		return
	}

	hash := sha256.Sum256(fileBytes)
	now := time.Now().UTC().Format(time.RFC3339Nano)
	meta := financeAttachmentMeta{
		AttachmentID:  attachmentID,
		AccountID:     accountID,
		VersionID:     versionID,
		ObligationKey: strings.TrimSpace(r.FormValue("obligationKey")),
		Item:          strings.TrimSpace(r.FormValue("item")),
		Amount:        parseFloatSafe(r.FormValue("amount")),
		PaidDate:      strings.TrimSpace(r.FormValue("paidDate")),
		PlannedDate:   strings.TrimSpace(r.FormValue("plannedDate")),
		FileName:      sanitizeFileName(header.Filename),
		MimeType:      detectedMime,
		Size:          int64(len(fileBytes)),
		SHA256:        hex.EncodeToString(hash[:]),
		RelativePath:  relativePath,
		UploadedAt:    now,
	}

	if meta.FileName == "" {
		meta.FileName = attachmentID + ext
	}

	metaRaw, err := json.Marshal(meta)
	if err != nil {
		log.Printf("failed to encode attachment metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "create-attachment-failed")
		return
	}

	record, err := encryptedStore.Put(r.Context(), attachmentKind(accountID, versionID), metaRaw)
	if err != nil {
		log.Printf("failed to save attachment metadata: %v", err)
		writeError(w, http.StatusInternalServerError, "create-attachment-failed")
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"record": financeAttachmentRecord{
			RecordID: record.ID,
			Meta:     meta,
		},
	})
}

func downloadFinanceAttachment(w http.ResponseWriter, encryptedStore *store.Store, info store.RuntimeInfo, meta financeAttachmentMeta) {
	if strings.TrimSpace(meta.RelativePath) == "" {
		writeError(w, http.StatusNotFound, "attachment-file-not-found")
		return
	}

	absolutePath := filepath.Join(info.DataDir, filepath.FromSlash(meta.RelativePath))
	raw, err := os.ReadFile(absolutePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeError(w, http.StatusNotFound, "attachment-file-not-found")
			return
		}
		log.Printf("failed to read attachment file: %v", err)
		writeError(w, http.StatusInternalServerError, "read-attachment-failed")
		return
	}
	if len(raw) < 2 {
		writeError(w, http.StatusInternalServerError, "invalid-attachment-payload")
		return
	}

	nonceLen := int(raw[0])
	if nonceLen <= 0 || len(raw) <= 1+nonceLen {
		writeError(w, http.StatusInternalServerError, "invalid-attachment-payload")
		return
	}
	nonce := raw[1 : 1+nonceLen]
	encrypted := raw[1+nonceLen:]

	decoded, err := encryptedStore.DecryptBytes(nonce, encrypted)
	if err != nil {
		log.Printf("failed to decrypt attachment file: %v", err)
		writeError(w, http.StatusInternalServerError, "read-attachment-failed")
		return
	}

	fileName := sanitizeFileName(meta.FileName)
	if fileName == "" {
		fileName = "attachment.bin"
	}
	mimeType := strings.TrimSpace(meta.MimeType)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fileName))
	w.Header().Set("Content-Length", strconv.Itoa(len(decoded)))
	w.WriteHeader(http.StatusOK)
	if _, err := w.Write(decoded); err != nil {
		log.Printf("failed to stream attachment: %v", err)
	}
}

func readAttachmentRecords(ctx context.Context, encryptedStore *store.Store, kind string) ([]financeAttachmentRecord, error) {
	records, err := encryptedStore.List(ctx, kind, 250)
	if err != nil {
		return nil, err
	}

	rows := make([]financeAttachmentRecord, 0, len(records))
	for _, record := range records {
		var meta financeAttachmentMeta
		if err := json.Unmarshal(record.Payload, &meta); err != nil {
			continue
		}
		if strings.TrimSpace(meta.AttachmentID) == "" {
			continue
		}

		rows = append(rows, financeAttachmentRecord{
			RecordID: record.ID,
			Meta:     meta,
		})
	}

	return rows, nil
}

func findAttachmentRecordByID(ctx context.Context, encryptedStore *store.Store, kind string, attachmentID string) (financeAttachmentRecord, error) {
	rows, err := readAttachmentRecords(ctx, encryptedStore, kind)
	if err != nil {
		return financeAttachmentRecord{}, err
	}
	for _, row := range rows {
		if row.Meta.AttachmentID == attachmentID {
			return row, nil
		}
	}
	return financeAttachmentRecord{}, store.ErrNotFound
}

func attachmentKind(accountID string, versionID string) string {
	return "finance.attach.meta.v1:" + accountID + ":" + versionID
}

func decodeRecordRequest(body io.Reader) (createRecordRequest, error) {
	var req createRecordRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return createRecordRequest{}, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return createRecordRequest{}, errors.New("invalid trailing body")
	}
	return req, nil
}

func parseLimit(raw string) (int, error) {
	if raw == "" {
		return 100, nil
	}

	parsed, err := strconv.Atoi(raw)
	if err != nil || parsed < 1 {
		return 0, errors.New("invalid limit")
	}

	if parsed > 250 {
		return 250, nil
	}

	return parsed, nil
}

func fingerprintKeyFile(path string) (string, error) {
	keyRaw, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}

	hash := sha256.Sum256(keyRaw)
	return hex.EncodeToString(hash[:8]), nil
}

func newOpaqueID(prefix string) (string, error) {
	buf := make([]byte, 12)
	if _, err := io.ReadFull(rand.Reader, buf); err != nil {
		return "", err
	}
	return prefix + "-" + hex.EncodeToString(buf), nil
}

func parseFloatSafe(raw string) float64 {
	normalized := strings.TrimSpace(strings.ReplaceAll(raw, ",", "."))
	if normalized == "" {
		return 0
	}
	value, err := strconv.ParseFloat(normalized, 64)
	if err != nil {
		return 0
	}
	return value
}

func sanitizeIDToken(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}

	builder := strings.Builder{}
	for _, char := range raw {
		if (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || (char >= '0' && char <= '9') || char == '-' || char == '_' {
			builder.WriteRune(char)
		}
	}
	return strings.ToLower(strings.TrimSpace(builder.String()))
}

func sanitizeFileName(raw string) string {
	fileName := strings.TrimSpace(filepath.Base(raw))
	if fileName == "." || fileName == "/" || fileName == "" {
		return ""
	}
	fileName = strings.ReplaceAll(fileName, "\"", "")
	fileName = strings.ReplaceAll(fileName, "\\", "-")
	return fileName
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		log.Printf("failed to write json response: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{
		"error": code,
	})
}

func withCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-LifeSync-Token")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next(w, r)
	}
}

func requestLogger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		startedAt := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(startedAt).Truncate(time.Millisecond))
	})
}
