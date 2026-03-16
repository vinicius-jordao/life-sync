package store

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

const (
	defaultDataDirName = ".lifehub-core"
	defaultListLimit   = 100
	maxListLimit       = 250
	keyFileName        = "master.key"
	dbFileName         = "lifehub.db"
)

var (
	ErrNotFound      = errors.New("record not found")
	ErrInvalidRecord = errors.New("invalid record")
)

type Config struct {
	DataDir string
	KeyPath string
	DBPath  string
}

type RuntimeInfo struct {
	DataDir string
	DBPath  string
	KeyPath string
}

type Record struct {
	ID        string          `json:"id"`
	Kind      string          `json:"kind"`
	Payload   json.RawMessage `json:"payload"`
	CreatedAt time.Time       `json:"createdAt"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

type MutationSource string

const (
	MutationSourceLocal MutationSource = "local"
	MutationSourceSync  MutationSource = "sync"
)

type MutationEvent struct {
	Source    MutationSource
	RecordID  string
	Kind      string
	UpdatedAt time.Time
	Deleted   bool
}

type MutationObserver func(MutationEvent)

type SchemaColumn struct {
	Name         string `json:"name"`
	Type         string `json:"type"`
	NotNull      bool   `json:"notNull"`
	DefaultValue string `json:"defaultValue"`
	PrimaryKey   bool   `json:"primaryKey"`
}

type SchemaIndex struct {
	Name   string `json:"name"`
	Unique bool   `json:"unique"`
	Origin string `json:"origin"`
}

type SchemaTable struct {
	Name     string         `json:"name"`
	RowCount int64          `json:"rowCount"`
	Columns  []SchemaColumn `json:"columns"`
	Indexes  []SchemaIndex  `json:"indexes"`
}

type SchemaSnapshot struct {
	Tables      []SchemaTable `json:"tables"`
	GeneratedAt time.Time     `json:"generatedAt"`
}

type Store struct {
	db  *sql.DB
	key []byte
	cfg Config

	observerMu sync.RWMutex
	observer   MutationObserver
}

func DefaultConfig() (Config, error) {
	dataDir := strings.TrimSpace(os.Getenv("LIFEHUB_CORE_DATA_DIR"))
	if dataDir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return Config{}, fmt.Errorf("resolve user home dir: %w", err)
		}
		dataDir = filepath.Join(home, defaultDataDirName)
	}

	keyPath := strings.TrimSpace(os.Getenv("LIFEHUB_CORE_KEY_PATH"))
	if keyPath == "" {
		keyPath = filepath.Join(dataDir, keyFileName)
	}

	dbPath := strings.TrimSpace(os.Getenv("LIFEHUB_CORE_DB_PATH"))
	if dbPath == "" {
		dbPath = filepath.Join(dataDir, dbFileName)
	}

	return Config{
		DataDir: dataDir,
		KeyPath: keyPath,
		DBPath:  dbPath,
	}, nil
}

func Open(cfg Config) (*Store, error) {
	if strings.TrimSpace(cfg.DataDir) == "" {
		return nil, fmt.Errorf("%w: data dir is required", ErrInvalidRecord)
	}

	if strings.TrimSpace(cfg.KeyPath) == "" {
		cfg.KeyPath = filepath.Join(cfg.DataDir, keyFileName)
	}

	if strings.TrimSpace(cfg.DBPath) == "" {
		cfg.DBPath = filepath.Join(cfg.DataDir, dbFileName)
	}

	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}

	if err := os.MkdirAll(filepath.Dir(cfg.KeyPath), 0o700); err != nil {
		return nil, fmt.Errorf("create key dir: %w", err)
	}

	if err := os.MkdirAll(filepath.Dir(cfg.DBPath), 0o700); err != nil {
		return nil, fmt.Errorf("create db dir: %w", err)
	}

	key, err := loadOrCreateMasterKey(cfg.KeyPath)
	if err != nil {
		return nil, fmt.Errorf("load master key: %w", err)
	}

	dsn := fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)", cfg.DBPath)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite db: %w", err)
	}

	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	pingCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	if err := db.PingContext(pingCtx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("ping sqlite db: %w", err)
	}

	if err := initSchema(db); err != nil {
		_ = db.Close()
		return nil, err
	}

	return &Store{
		db:  db,
		key: key,
		cfg: cfg,
	}, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Store) RuntimeInfo() RuntimeInfo {
	return RuntimeInfo{
		DataDir: s.cfg.DataDir,
		DBPath:  s.cfg.DBPath,
		KeyPath: s.cfg.KeyPath,
	}
}

func (s *Store) SetMutationObserver(observer MutationObserver) {
	s.observerMu.Lock()
	s.observer = observer
	s.observerMu.Unlock()
}

func (s *Store) notifyMutation(event MutationEvent) {
	s.observerMu.RLock()
	observer := s.observer
	s.observerMu.RUnlock()
	if observer == nil {
		return
	}
	observer(event)
}

func (s *Store) Put(ctx context.Context, kind string, payload json.RawMessage) (Record, error) {
	kind = strings.TrimSpace(kind)
	if kind == "" {
		return Record{}, fmt.Errorf("%w: kind is required", ErrInvalidRecord)
	}

	if len(payload) == 0 || !json.Valid(payload) {
		return Record{}, fmt.Errorf("%w: payload must be valid JSON", ErrInvalidRecord)
	}

	id, err := newRecordID()
	if err != nil {
		return Record{}, fmt.Errorf("generate record id: %w", err)
	}

	nonce, encrypted, err := encryptPayload(s.key, payload)
	if err != nil {
		return Record{}, fmt.Errorf("encrypt payload: %w", err)
	}

	now := time.Now().UTC()
	nowRaw := now.Format(time.RFC3339Nano)

	_, err = s.db.ExecContext(
		ctx,
		`INSERT INTO encrypted_records (id, kind, payload, nonce, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
		id,
		kind,
		encrypted,
		nonce,
		nowRaw,
		nowRaw,
	)
	if err != nil {
		return Record{}, fmt.Errorf("insert record: %w", err)
	}

	s.notifyMutation(MutationEvent{
		Source:    MutationSourceLocal,
		RecordID:  id,
		Kind:      kind,
		UpdatedAt: now,
	})

	return Record{
		ID:        id,
		Kind:      kind,
		Payload:   copyBytes(payload),
		CreatedAt: now,
		UpdatedAt: now,
	}, nil
}

func (s *Store) Get(ctx context.Context, id string) (Record, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return Record{}, fmt.Errorf("%w: id is required", ErrInvalidRecord)
	}

	var (
		kind       string
		encrypted  []byte
		nonce      []byte
		createdRaw string
		updatedRaw string
	)

	err := s.db.QueryRowContext(
		ctx,
		`SELECT kind, payload, nonce, created_at, updated_at FROM encrypted_records WHERE id = ?`,
		id,
	).Scan(&kind, &encrypted, &nonce, &createdRaw, &updatedRaw)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Record{}, ErrNotFound
		}
		return Record{}, fmt.Errorf("get record: %w", err)
	}

	payload, err := decryptPayload(s.key, nonce, encrypted)
	if err != nil {
		return Record{}, fmt.Errorf("decrypt payload: %w", err)
	}

	createdAt, err := parseTimestamp(createdRaw)
	if err != nil {
		return Record{}, err
	}

	updatedAt, err := parseTimestamp(updatedRaw)
	if err != nil {
		return Record{}, err
	}

	return Record{
		ID:        id,
		Kind:      kind,
		Payload:   payload,
		CreatedAt: createdAt,
		UpdatedAt: updatedAt,
	}, nil
}

func (s *Store) List(ctx context.Context, kind string, limit int) ([]Record, error) {
	kind = strings.TrimSpace(kind)
	if limit <= 0 {
		limit = defaultListLimit
	}
	if limit > maxListLimit {
		limit = maxListLimit
	}

	query := `SELECT id, kind, payload, nonce, created_at, updated_at FROM encrypted_records`
	args := make([]any, 0, 2)

	if kind != "" {
		query += ` WHERE kind = ?`
		args = append(args, kind)
	}

	query += ` ORDER BY updated_at DESC LIMIT ?`
	args = append(args, limit)

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list records: %w", err)
	}
	defer rows.Close()

	records := make([]Record, 0)
	for rows.Next() {
		var (
			recordID   string
			recordKind string
			encrypted  []byte
			nonce      []byte
			createdRaw string
			updatedRaw string
		)

		if err := rows.Scan(&recordID, &recordKind, &encrypted, &nonce, &createdRaw, &updatedRaw); err != nil {
			return nil, fmt.Errorf("scan record: %w", err)
		}

		payload, err := decryptPayload(s.key, nonce, encrypted)
		if err != nil {
			return nil, fmt.Errorf("decrypt record %s: %w", recordID, err)
		}

		createdAt, err := parseTimestamp(createdRaw)
		if err != nil {
			return nil, err
		}

		updatedAt, err := parseTimestamp(updatedRaw)
		if err != nil {
			return nil, err
		}

		records = append(records, Record{
			ID:        recordID,
			Kind:      recordKind,
			Payload:   payload,
			CreatedAt: createdAt,
			UpdatedAt: updatedAt,
		})
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate records: %w", err)
	}

	return records, nil
}

func (s *Store) ListAll(ctx context.Context) ([]Record, error) {
	rows, err := s.db.QueryContext(
		ctx,
		`SELECT id, kind, payload, nonce, created_at, updated_at FROM encrypted_records ORDER BY updated_at DESC`,
	)
	if err != nil {
		return nil, fmt.Errorf("list all records: %w", err)
	}
	defer rows.Close()

	records := make([]Record, 0)
	for rows.Next() {
		var (
			recordID   string
			recordKind string
			encrypted  []byte
			nonce      []byte
			createdRaw string
			updatedRaw string
		)

		if err := rows.Scan(&recordID, &recordKind, &encrypted, &nonce, &createdRaw, &updatedRaw); err != nil {
			return nil, fmt.Errorf("scan record: %w", err)
		}

		payload, err := decryptPayload(s.key, nonce, encrypted)
		if err != nil {
			return nil, fmt.Errorf("decrypt record %s: %w", recordID, err)
		}

		createdAt, err := parseTimestamp(createdRaw)
		if err != nil {
			return nil, err
		}

		updatedAt, err := parseTimestamp(updatedRaw)
		if err != nil {
			return nil, err
		}

		records = append(records, Record{
			ID:        recordID,
			Kind:      recordKind,
			Payload:   payload,
			CreatedAt: createdAt,
			UpdatedAt: updatedAt,
		})
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate records: %w", err)
	}

	return records, nil
}

func (s *Store) ListUpdatedAfter(ctx context.Context, updatedAfter time.Time, afterID string, limit int) ([]Record, error) {
	if limit <= 0 {
		limit = defaultListLimit
	}
	if limit > maxListLimit {
		limit = maxListLimit
	}

	afterID = strings.TrimSpace(afterID)
	args := make([]any, 0, 3)
	query := `SELECT id, kind, payload, nonce, created_at, updated_at FROM encrypted_records`

	if !updatedAfter.IsZero() {
		afterRaw := updatedAfter.UTC().Format(time.RFC3339Nano)
		query += ` WHERE (updated_at > ?) OR (updated_at = ? AND id > ?)`
		args = append(args, afterRaw, afterRaw, afterID)
	}

	query += ` ORDER BY updated_at ASC, id ASC LIMIT ?`
	args = append(args, limit)

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list updated records: %w", err)
	}
	defer rows.Close()

	records := make([]Record, 0)
	for rows.Next() {
		var (
			recordID   string
			recordKind string
			encrypted  []byte
			nonce      []byte
			createdRaw string
			updatedRaw string
		)

		if err := rows.Scan(&recordID, &recordKind, &encrypted, &nonce, &createdRaw, &updatedRaw); err != nil {
			return nil, fmt.Errorf("scan record: %w", err)
		}

		payload, err := decryptPayload(s.key, nonce, encrypted)
		if err != nil {
			return nil, fmt.Errorf("decrypt record %s: %w", recordID, err)
		}

		createdAt, err := parseTimestamp(createdRaw)
		if err != nil {
			return nil, err
		}

		updatedAt, err := parseTimestamp(updatedRaw)
		if err != nil {
			return nil, err
		}

		records = append(records, Record{
			ID:        recordID,
			Kind:      recordKind,
			Payload:   payload,
			CreatedAt: createdAt,
			UpdatedAt: updatedAt,
		})
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate records: %w", err)
	}

	return records, nil
}

func (s *Store) UpsertFromSync(ctx context.Context, incoming Record) (string, error) {
	incoming.ID = strings.TrimSpace(incoming.ID)
	incoming.Kind = strings.TrimSpace(incoming.Kind)
	if incoming.ID == "" || incoming.Kind == "" {
		return "", fmt.Errorf("%w: id and kind are required", ErrInvalidRecord)
	}
	if len(incoming.Payload) == 0 || !json.Valid(incoming.Payload) {
		return "", fmt.Errorf("%w: payload must be valid JSON", ErrInvalidRecord)
	}
	if incoming.CreatedAt.IsZero() || incoming.UpdatedAt.IsZero() {
		return "", fmt.Errorf("%w: createdAt and updatedAt are required", ErrInvalidRecord)
	}

	var (
		currentCreatedRaw string
		currentUpdatedRaw string
	)

	err := s.db.QueryRowContext(
		ctx,
		`SELECT created_at, updated_at FROM encrypted_records WHERE id = ?`,
		incoming.ID,
	).Scan(&currentCreatedRaw, &currentUpdatedRaw)

	nonce, encrypted, errEncrypt := encryptPayload(s.key, incoming.Payload)
	if errEncrypt != nil {
		return "", fmt.Errorf("encrypt payload: %w", errEncrypt)
	}

	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			return "", fmt.Errorf("read existing record: %w", err)
		}

		_, insertErr := s.db.ExecContext(
			ctx,
			`INSERT INTO encrypted_records (id, kind, payload, nonce, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
			incoming.ID,
			incoming.Kind,
			encrypted,
			nonce,
			incoming.CreatedAt.UTC().Format(time.RFC3339Nano),
			incoming.UpdatedAt.UTC().Format(time.RFC3339Nano),
		)
		if insertErr != nil {
			return "", fmt.Errorf("insert synced record: %w", insertErr)
		}
		s.notifyMutation(MutationEvent{
			Source:    MutationSourceSync,
			RecordID:  incoming.ID,
			Kind:      incoming.Kind,
			UpdatedAt: incoming.UpdatedAt.UTC(),
		})
		return "inserted", nil
	}

	currentCreatedAt, err := parseTimestamp(currentCreatedRaw)
	if err != nil {
		return "", err
	}
	currentUpdatedAt, err := parseTimestamp(currentUpdatedRaw)
	if err != nil {
		return "", err
	}

	// Last write wins by updatedAt. Equal timestamps are treated as no-op.
	if !incoming.UpdatedAt.After(currentUpdatedAt) {
		return "skipped", nil
	}

	createdAt := currentCreatedAt
	if incoming.CreatedAt.Before(currentCreatedAt) {
		createdAt = incoming.CreatedAt
	}

	_, updateErr := s.db.ExecContext(
		ctx,
		`UPDATE encrypted_records SET kind = ?, payload = ?, nonce = ?, created_at = ?, updated_at = ? WHERE id = ?`,
		incoming.Kind,
		encrypted,
		nonce,
		createdAt.UTC().Format(time.RFC3339Nano),
		incoming.UpdatedAt.UTC().Format(time.RFC3339Nano),
		incoming.ID,
	)
	if updateErr != nil {
		return "", fmt.Errorf("update synced record: %w", updateErr)
	}

	s.notifyMutation(MutationEvent{
		Source:    MutationSourceSync,
		RecordID:  incoming.ID,
		Kind:      incoming.Kind,
		UpdatedAt: incoming.UpdatedAt.UTC(),
	})

	return "updated", nil
}

func (s *Store) Update(ctx context.Context, id string, kind string, payload json.RawMessage) (Record, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return Record{}, fmt.Errorf("%w: id is required", ErrInvalidRecord)
	}

	kind = strings.TrimSpace(kind)
	if kind == "" {
		return Record{}, fmt.Errorf("%w: kind is required", ErrInvalidRecord)
	}

	if len(payload) == 0 || !json.Valid(payload) {
		return Record{}, fmt.Errorf("%w: payload must be valid JSON", ErrInvalidRecord)
	}

	current, err := s.Get(ctx, id)
	if err != nil {
		return Record{}, err
	}

	nonce, encrypted, err := encryptPayload(s.key, payload)
	if err != nil {
		return Record{}, fmt.Errorf("encrypt payload: %w", err)
	}

	updatedAt := time.Now().UTC()
	updatedRaw := updatedAt.Format(time.RFC3339Nano)

	result, err := s.db.ExecContext(
		ctx,
		`UPDATE encrypted_records SET kind = ?, payload = ?, nonce = ?, updated_at = ? WHERE id = ?`,
		kind,
		encrypted,
		nonce,
		updatedRaw,
		id,
	)
	if err != nil {
		return Record{}, fmt.Errorf("update record: %w", err)
	}

	affected, err := result.RowsAffected()
	if err != nil {
		return Record{}, fmt.Errorf("read update affected rows: %w", err)
	}
	if affected < 1 {
		return Record{}, ErrNotFound
	}

	s.notifyMutation(MutationEvent{
		Source:    MutationSourceLocal,
		RecordID:  id,
		Kind:      kind,
		UpdatedAt: updatedAt,
	})

	return Record{
		ID:        id,
		Kind:      kind,
		Payload:   copyBytes(payload),
		CreatedAt: current.CreatedAt,
		UpdatedAt: updatedAt,
	}, nil
}

func (s *Store) Delete(ctx context.Context, id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return fmt.Errorf("%w: id is required", ErrInvalidRecord)
	}

	result, err := s.db.ExecContext(ctx, `DELETE FROM encrypted_records WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete record: %w", err)
	}

	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("read delete affected rows: %w", err)
	}
	if affected < 1 {
		return ErrNotFound
	}

	s.notifyMutation(MutationEvent{
		Source:    MutationSourceLocal,
		RecordID:  id,
		UpdatedAt: time.Now().UTC(),
		Deleted:   true,
	})

	return nil
}

func (s *Store) GetLatestByKind(ctx context.Context, kind string) (Record, error) {
	kind = strings.TrimSpace(kind)
	if kind == "" {
		return Record{}, fmt.Errorf("%w: kind is required", ErrInvalidRecord)
	}

	records, err := s.List(ctx, kind, 1)
	if err != nil {
		return Record{}, err
	}
	if len(records) == 0 {
		return Record{}, ErrNotFound
	}

	return records[0], nil
}

func (s *Store) InspectSchema(ctx context.Context) (SchemaSnapshot, error) {
	rows, err := s.db.QueryContext(
		ctx,
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
	)
	if err != nil {
		return SchemaSnapshot{}, fmt.Errorf("list schema tables: %w", err)
	}

	tableNames := make([]string, 0)
	for rows.Next() {
		var tableName string
		if err := rows.Scan(&tableName); err != nil {
			return SchemaSnapshot{}, fmt.Errorf("scan schema table: %w", err)
		}
		tableNames = append(tableNames, tableName)
	}

	if err := rows.Close(); err != nil {
		return SchemaSnapshot{}, fmt.Errorf("close schema tables reader: %w", err)
	}

	if err := rows.Err(); err != nil {
		return SchemaSnapshot{}, fmt.Errorf("iterate schema tables: %w", err)
	}

	tables := make([]SchemaTable, 0, len(tableNames))
	for _, tableName := range tableNames {
		columns, err := s.inspectTableColumns(ctx, tableName)
		if err != nil {
			return SchemaSnapshot{}, err
		}

		indexes, err := s.inspectTableIndexes(ctx, tableName)
		if err != nil {
			return SchemaSnapshot{}, err
		}

		rowCount, err := s.inspectTableRowCount(ctx, tableName)
		if err != nil {
			return SchemaSnapshot{}, err
		}

		tables = append(tables, SchemaTable{
			Name:     tableName,
			RowCount: rowCount,
			Columns:  columns,
			Indexes:  indexes,
		})
	}

	return SchemaSnapshot{
		Tables:      tables,
		GeneratedAt: time.Now().UTC(),
	}, nil
}

func (s *Store) inspectTableColumns(ctx context.Context, tableName string) ([]SchemaColumn, error) {
	query := fmt.Sprintf("PRAGMA table_info(%s)", quoteIdentifier(tableName))
	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("read table %s columns: %w", tableName, err)
	}
	defer rows.Close()

	columns := make([]SchemaColumn, 0)
	for rows.Next() {
		var (
			cid        int
			name       string
			columnType string
			notNull    int
			defaultRaw sql.NullString
			primaryKey int
		)

		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultRaw, &primaryKey); err != nil {
			return nil, fmt.Errorf("scan table %s column: %w", tableName, err)
		}

		columns = append(columns, SchemaColumn{
			Name:         name,
			Type:         columnType,
			NotNull:      notNull > 0,
			DefaultValue: defaultRaw.String,
			PrimaryKey:   primaryKey > 0,
		})
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate table %s columns: %w", tableName, err)
	}

	return columns, nil
}

func (s *Store) inspectTableIndexes(ctx context.Context, tableName string) ([]SchemaIndex, error) {
	query := fmt.Sprintf("PRAGMA index_list(%s)", quoteIdentifier(tableName))
	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("read table %s indexes: %w", tableName, err)
	}
	defer rows.Close()

	indexes := make([]SchemaIndex, 0)
	for rows.Next() {
		var (
			seq     int
			name    string
			unique  int
			origin  string
			partial int
		)

		if err := rows.Scan(&seq, &name, &unique, &origin, &partial); err != nil {
			return nil, fmt.Errorf("scan table %s index: %w", tableName, err)
		}

		indexes = append(indexes, SchemaIndex{
			Name:   name,
			Unique: unique > 0,
			Origin: origin,
		})
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate table %s indexes: %w", tableName, err)
	}

	return indexes, nil
}

func (s *Store) inspectTableRowCount(ctx context.Context, tableName string) (int64, error) {
	query := fmt.Sprintf("SELECT COUNT(*) FROM %s", quoteIdentifier(tableName))
	var count int64
	if err := s.db.QueryRowContext(ctx, query).Scan(&count); err != nil {
		return 0, fmt.Errorf("count rows in table %s: %w", tableName, err)
	}
	return count, nil
}

func quoteIdentifier(value string) string {
	escaped := strings.ReplaceAll(value, `"`, `""`)
	return `"` + escaped + `"`
}

func (s *Store) EncryptBytes(plaintext []byte) ([]byte, []byte, error) {
	if len(plaintext) == 0 {
		return nil, nil, fmt.Errorf("%w: plaintext is required", ErrInvalidRecord)
	}
	nonce, encrypted, err := encryptPayload(s.key, plaintext)
	if err != nil {
		return nil, nil, err
	}
	return nonce, encrypted, nil
}

func (s *Store) DecryptBytes(nonce []byte, encrypted []byte) ([]byte, error) {
	block, err := aes.NewCipher(s.key)
	if err != nil {
		return nil, err
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}

	payload, err := gcm.Open(nil, nonce, encrypted, nil)
	if err != nil {
		return nil, err
	}

	return copyBytes(payload), nil
}

func initSchema(db *sql.DB) error {
	query := `
CREATE TABLE IF NOT EXISTS encrypted_records (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload BLOB NOT NULL,
  nonce BLOB NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_encrypted_records_kind ON encrypted_records(kind);
CREATE INDEX IF NOT EXISTS idx_encrypted_records_updated_at ON encrypted_records(updated_at);
`

	if _, err := db.Exec(query); err != nil {
		return fmt.Errorf("init schema: %w", err)
	}

	return nil
}

func loadOrCreateMasterKey(path string) ([]byte, error) {
	raw, err := os.ReadFile(path)
	if err == nil {
		if len(raw) != 32 {
			return nil, fmt.Errorf("invalid master key length: got %d bytes, want 32", len(raw))
		}
		if chmodErr := os.Chmod(path, 0o600); chmodErr != nil {
			return nil, fmt.Errorf("harden key file permissions: %w", chmodErr)
		}
		return raw, nil
	}

	if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read master key: %w", err)
	}

	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, fmt.Errorf("generate master key: %w", err)
	}

	file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		if errors.Is(err, os.ErrExist) {
			return loadOrCreateMasterKey(path)
		}
		return nil, fmt.Errorf("create master key file: %w", err)
	}

	defer file.Close()

	if _, err := file.Write(key); err != nil {
		return nil, fmt.Errorf("write master key: %w", err)
	}

	return key, nil
}

func newRecordID() (string, error) {
	var raw [16]byte
	if _, err := io.ReadFull(rand.Reader, raw[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw[:]), nil
}

func encryptPayload(key []byte, plaintext []byte) ([]byte, []byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, err
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, nil, err
	}

	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, nil, err
	}

	encrypted := gcm.Seal(nil, nonce, plaintext, nil)
	return nonce, encrypted, nil
}

func decryptPayload(key []byte, nonce []byte, encrypted []byte) (json.RawMessage, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}

	payload, err := gcm.Open(nil, nonce, encrypted, nil)
	if err != nil {
		return nil, err
	}

	if !json.Valid(payload) {
		return nil, fmt.Errorf("decrypted payload is not valid json")
	}

	return copyBytes(payload), nil
}

func parseTimestamp(raw string) (time.Time, error) {
	parsed, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		return time.Time{}, fmt.Errorf("parse timestamp %q: %w", raw, err)
	}
	return parsed, nil
}

func copyBytes(raw []byte) []byte {
	copied := make([]byte, len(raw))
	copy(copied, raw)
	return copied
}
