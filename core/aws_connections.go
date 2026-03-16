package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/sts"
	smithy "github.com/aws/smithy-go"

	"lifehub/core/internal/store"
)

const (
	awsConnectionsSchemaV1      = 1
	awsConnectionsKindPrefix    = "aws.connections.v1:"
	legacyAWSAccountsKindPrefix = "aws.accounts.v1:"
	awsConnectionAuthModeKeys   = "access_keys"
	awsConnectionStatusUnknown  = "unknown"
	awsConnectionStatusValid    = "valid"
	awsConnectionStatusInvalid  = "invalid"
)

var (
	errAWSRegionRequired  = errors.New("aws-region-required")
	errAWSAccountMismatch = errors.New("aws-account-mismatch")
)

type awsConnectionsStateV1 struct {
	SchemaVersion int                        `json:"schemaVersion"`
	AccountID     string                     `json:"accountId"`
	Connections   []awsConnectionSecretState `json:"connections"`
	UpdatedAt     string                     `json:"updatedAt"`
}

type awsConnectionSecretState struct {
	ID                  string                   `json:"id"`
	Label               string                   `json:"label"`
	ExpectedAccountID   string                   `json:"expectedAccountId"`
	PrimaryRegion       string                   `json:"primaryRegion"`
	AuthMode            string                   `json:"authMode"`
	Credentials         awsConnectionCredentials `json:"credentials"`
	ConnectionStatus    string                   `json:"connectionStatus"`
	ResolvedAccountID   string                   `json:"resolvedAccountId"`
	CallerARN           string                   `json:"callerArn"`
	UserID              string                   `json:"userId"`
	LastValidatedAt     string                   `json:"lastValidatedAt"`
	LastValidationError string                   `json:"lastValidationError"`
	CreatedAt           string                   `json:"createdAt"`
	UpdatedAt           string                   `json:"updatedAt"`
}

type awsConnectionCredentials struct {
	AccessKeyID     string `json:"accessKeyId"`
	SecretAccessKey string `json:"secretAccessKey"`
}

type awsConnectionSummary struct {
	ID                  string `json:"id"`
	Label               string `json:"label"`
	ExpectedAccountID   string `json:"expectedAccountId"`
	ResolvedAccountID   string `json:"resolvedAccountId"`
	PrimaryRegion       string `json:"primaryRegion"`
	AuthMode            string `json:"authMode"`
	ConnectionStatus    string `json:"connectionStatus"`
	CallerARN           string `json:"callerArn"`
	UserID              string `json:"userId"`
	LastValidatedAt     string `json:"lastValidatedAt"`
	LastValidationError string `json:"lastValidationError"`
	AccessKeyIDLast4    string `json:"accessKeyIdLast4"`
	CreatedAt           string `json:"createdAt"`
	UpdatedAt           string `json:"updatedAt"`
}

type awsConnectionUpsertRequest struct {
	AccountID         string `json:"accountId"`
	Label             string `json:"label"`
	ExpectedAccountID string `json:"expectedAccountId"`
	PrimaryRegion     string `json:"primaryRegion"`
	AccessKeyID       string `json:"accessKeyId"`
	SecretAccessKey   string `json:"secretAccessKey"`
}

type awsValidationIdentity struct {
	AccountID string
	ARN       string
	UserID    string
}

type legacyAWSAccountsState struct {
	SchemaVersion int                       `json:"schemaVersion"`
	AccountID     string                    `json:"accountId"`
	Accounts      []legacyAWSAccountSummary `json:"accounts"`
	UpdatedAt     string                    `json:"updatedAt"`
}

type legacyAWSAccountSummary struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	AccountNumber string `json:"accountNumber"`
	PrimaryRegion string `json:"primaryRegion"`
}

var awsResolveConnectionIdentity = func(ctx context.Context, connection awsConnectionSecretState) (awsValidationIdentity, error) {
	region := strings.ToLower(strings.TrimSpace(connection.PrimaryRegion))
	if region == "" {
		return awsValidationIdentity{}, errAWSRegionRequired
	}

	accessKeyID := strings.TrimSpace(connection.Credentials.AccessKeyID)
	secretAccessKey := strings.TrimSpace(connection.Credentials.SecretAccessKey)
	if accessKeyID == "" || secretAccessKey == "" {
		return awsValidationIdentity{}, errors.New("missing-static-credentials")
	}

	cfg := aws.Config{
		Region: region,
		Credentials: aws.NewCredentialsCache(credentials.NewStaticCredentialsProvider(
			accessKeyID,
			secretAccessKey,
			"",
		)),
	}

	client := sts.NewFromConfig(cfg)
	response, err := client.GetCallerIdentity(ctx, &sts.GetCallerIdentityInput{})
	if err != nil {
		return awsValidationIdentity{}, err
	}

	identity := awsValidationIdentity{
		AccountID: normalizeAWSExpectedAccountID(aws.ToString(response.Account)),
		ARN:       strings.TrimSpace(aws.ToString(response.Arn)),
		UserID:    strings.TrimSpace(aws.ToString(response.UserId)),
	}

	expectedAccountID := normalizeAWSExpectedAccountID(connection.ExpectedAccountID)
	if expectedAccountID != "" && identity.AccountID != "" && identity.AccountID != expectedAccountID {
		return identity, errAWSAccountMismatch
	}

	return identity, nil
}

func handleAWSConnections(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	switch r.Method {
	case http.MethodGet:
		accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
		if accountID == "" {
			writeError(w, http.StatusBadRequest, "account-id-required")
			return
		}

		state, _, err := readAWSConnectionsState(r.Context(), encryptedStore, accountID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "aws-connections-read-failed")
			return
		}

		summaries := summarizeAWSConnections(state.Connections)
		writeJSON(w, http.StatusOK, map[string]any{
			"connections": summaries,
			"count":       len(summaries),
		})
	case http.MethodPost:
		req, err := decodeAWSConnectionUpsertRequest(r.Body)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid-json-body")
			return
		}

		accountID := sanitizeIDToken(req.AccountID)
		if accountID == "" {
			writeError(w, http.StatusBadRequest, "account-id-required")
			return
		}

		connection, code, err := buildNewAWSConnection(req)
		if err != nil {
			writeError(w, http.StatusBadRequest, code)
			return
		}

		state, _, err := readAWSConnectionsState(r.Context(), encryptedStore, accountID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "aws-connections-read-failed")
			return
		}
		state.Connections = append(state.Connections, connection)
		state.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)

		if _, err := saveAWSConnectionsState(r.Context(), encryptedStore, state); err != nil {
			writeError(w, http.StatusInternalServerError, "aws-connections-write-failed")
			return
		}

		writeJSON(w, http.StatusCreated, map[string]any{
			"connection": summarizeAWSConnection(connection),
		})
	default:
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
	}
}

func handleAWSConnectionByID(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	trimmed := strings.Trim(strings.TrimPrefix(r.URL.Path, "/aws/connections/"), "/")
	if trimmed == "" {
		writeError(w, http.StatusNotFound, "route-not-found")
		return
	}

	parts := strings.Split(trimmed, "/")
	connectionID := sanitizeIDToken(parts[0])
	if connectionID == "" {
		writeError(w, http.StatusBadRequest, "aws-connection-id-invalid")
		return
	}

	if len(parts) == 1 {
		switch r.Method {
		case http.MethodPut:
			handleAWSConnectionUpdate(w, r, encryptedStore, connectionID)
		case http.MethodDelete:
			handleAWSConnectionDelete(w, r, encryptedStore, connectionID)
		default:
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		}
		return
	}

	if len(parts) == 2 && parts[1] == "validate" {
		if r.Method != http.MethodPost {
			writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
			return
		}
		handleAWSConnectionValidate(w, r, encryptedStore, connectionID)
		return
	}

	writeError(w, http.StatusNotFound, "route-not-found")
}

func handleAWSConnectionUpdate(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, connectionID string) {
	req, err := decodeAWSConnectionUpsertRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	accountID := sanitizeIDToken(req.AccountID)
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	state, _, err := readAWSConnectionsState(r.Context(), encryptedStore, accountID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "aws-connections-read-failed")
		return
	}

	index := findAWSConnectionIndex(state.Connections, connectionID)
	if index < 0 {
		writeError(w, http.StatusNotFound, "aws-connection-not-found")
		return
	}

	updated, code, err := applyAWSConnectionUpdate(state.Connections[index], req)
	if err != nil {
		writeError(w, http.StatusBadRequest, code)
		return
	}

	state.Connections[index] = updated
	state.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)

	if _, err := saveAWSConnectionsState(r.Context(), encryptedStore, state); err != nil {
		writeError(w, http.StatusInternalServerError, "aws-connections-write-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"connection": summarizeAWSConnection(updated),
	})
}

func handleAWSConnectionDelete(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, connectionID string) {
	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	state, _, err := readAWSConnectionsState(r.Context(), encryptedStore, accountID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "aws-connections-read-failed")
		return
	}

	index := findAWSConnectionIndex(state.Connections, connectionID)
	if index < 0 {
		writeError(w, http.StatusNotFound, "aws-connection-not-found")
		return
	}

	state.Connections = append(state.Connections[:index], state.Connections[index+1:]...)
	state.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)

	if _, err := saveAWSConnectionsState(r.Context(), encryptedStore, state); err != nil {
		writeError(w, http.StatusInternalServerError, "aws-connections-write-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func handleAWSConnectionValidate(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store, connectionID string) {
	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	state, _, err := readAWSConnectionsState(r.Context(), encryptedStore, accountID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "aws-connections-read-failed")
		return
	}

	index := findAWSConnectionIndex(state.Connections, connectionID)
	if index < 0 {
		writeError(w, http.StatusNotFound, "aws-connection-not-found")
		return
	}

	connection := state.Connections[index]
	timeoutCtx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	identity, validateErr := awsResolveConnectionIdentity(timeoutCtx, connection)
	if validateErr != nil {
		code := classifyAWSValidationError(validateErr)
		connection.ConnectionStatus = awsConnectionStatusInvalid
		connection.LastValidationError = code
		connection.LastValidatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		connection.UpdatedAt = connection.LastValidatedAt
		if errors.Is(validateErr, errAWSAccountMismatch) {
			connection.ResolvedAccountID = identity.AccountID
			connection.CallerARN = identity.ARN
			connection.UserID = identity.UserID
		}
		state.Connections[index] = connection
		state.UpdatedAt = connection.LastValidatedAt
		if _, err := saveAWSConnectionsState(r.Context(), encryptedStore, state); err != nil {
			writeError(w, http.StatusInternalServerError, "aws-connections-write-failed")
			return
		}

		status := http.StatusBadRequest
		if code == "aws-connection-not-found" {
			status = http.StatusNotFound
		} else if code == "aws-account-mismatch" {
			status = http.StatusConflict
		}
		writeError(w, status, code)
		return
	}

	connection.ResolvedAccountID = normalizeAWSExpectedAccountID(identity.AccountID)
	connection.CallerARN = identity.ARN
	connection.UserID = identity.UserID
	connection.ConnectionStatus = awsConnectionStatusValid
	connection.LastValidationError = ""
	connection.LastValidatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	connection.UpdatedAt = connection.LastValidatedAt
	state.Connections[index] = connection
	state.UpdatedAt = connection.LastValidatedAt

	if _, err := saveAWSConnectionsState(r.Context(), encryptedStore, state); err != nil {
		writeError(w, http.StatusInternalServerError, "aws-connections-write-failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"connection": summarizeAWSConnection(connection),
	})
}

func readAWSConnectionsState(ctx context.Context, encryptedStore *store.Store, accountID string) (awsConnectionsStateV1, string, error) {
	kind := awsConnectionsKind(accountID)
	record, err := encryptedStore.GetLatestByKind(ctx, kind)
	if err == nil {
		var state awsConnectionsStateV1
		if unmarshalErr := json.Unmarshal(record.Payload, &state); unmarshalErr != nil {
			return defaultAWSConnectionsState(accountID), record.ID, nil
		}
		return normalizeAWSConnectionsState(state, accountID), record.ID, nil
	}
	if !errors.Is(err, store.ErrNotFound) {
		return awsConnectionsStateV1{}, "", err
	}

	migratedState, migratedRecordID, migrated, migrateErr := migrateLegacyAWSAccountsState(ctx, encryptedStore, accountID)
	if migrateErr != nil {
		return awsConnectionsStateV1{}, "", migrateErr
	}
	if migrated {
		return migratedState, migratedRecordID, nil
	}

	return defaultAWSConnectionsState(accountID), "", nil
}

func saveAWSConnectionsState(ctx context.Context, encryptedStore *store.Store, state awsConnectionsStateV1) (store.Record, error) {
	normalized := normalizeAWSConnectionsState(state, state.AccountID)
	return putOrUpdateLatestByKind(ctx, encryptedStore, awsConnectionsKind(normalized.AccountID), normalized)
}

func migrateLegacyAWSAccountsState(ctx context.Context, encryptedStore *store.Store, accountID string) (awsConnectionsStateV1, string, bool, error) {
	record, err := encryptedStore.GetLatestByKind(ctx, legacyAWSAccountsKind(accountID))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return awsConnectionsStateV1{}, "", false, nil
		}
		return awsConnectionsStateV1{}, "", false, err
	}

	var legacy legacyAWSAccountsState
	if err := json.Unmarshal(record.Payload, &legacy); err != nil {
		return awsConnectionsStateV1{}, "", false, nil
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	connections := make([]awsConnectionSecretState, 0, len(legacy.Accounts))
	for _, account := range legacy.Accounts {
		label := strings.TrimSpace(account.Name)
		expectedAccountID := normalizeAWSExpectedAccountID(account.AccountNumber)
		primaryRegion := normalizeAWSPrimaryRegion(account.PrimaryRegion)
		if label == "" && expectedAccountID == "" && primaryRegion == "" {
			continue
		}
		if label == "" {
			label = "AWS connection"
		}
		connectionID, idErr := newOpaqueID("awsconn")
		if idErr != nil {
			return awsConnectionsStateV1{}, "", false, idErr
		}
		connections = append(connections, awsConnectionSecretState{
			ID:                connectionID,
			Label:             label,
			ExpectedAccountID: expectedAccountID,
			PrimaryRegion:     primaryRegion,
			AuthMode:          awsConnectionAuthModeKeys,
			ConnectionStatus:  awsConnectionStatusUnknown,
			CreatedAt:         now,
			UpdatedAt:         now,
		})
	}

	if len(connections) == 0 {
		return defaultAWSConnectionsState(accountID), "", false, nil
	}

	state := awsConnectionsStateV1{
		SchemaVersion: awsConnectionsSchemaV1,
		AccountID:     accountID,
		Connections:   connections,
		UpdatedAt:     now,
	}
	saved, err := saveAWSConnectionsState(ctx, encryptedStore, state)
	if err != nil {
		return awsConnectionsStateV1{}, "", false, err
	}
	return normalizeAWSConnectionsState(state, accountID), saved.ID, true, nil
}

func awsConnectionsKind(accountID string) string {
	return awsConnectionsKindPrefix + accountID
}

func legacyAWSAccountsKind(accountID string) string {
	return legacyAWSAccountsKindPrefix + accountID
}

func defaultAWSConnectionsState(accountID string) awsConnectionsStateV1 {
	return awsConnectionsStateV1{
		SchemaVersion: awsConnectionsSchemaV1,
		AccountID:     accountID,
		Connections:   []awsConnectionSecretState{},
		UpdatedAt:     time.Now().UTC().Format(time.RFC3339Nano),
	}
}

func normalizeAWSConnectionsState(input awsConnectionsStateV1, accountID string) awsConnectionsStateV1 {
	connections := make([]awsConnectionSecretState, 0, len(input.Connections))
	seen := make(map[string]struct{})
	for _, connection := range input.Connections {
		normalized, ok := normalizeAWSConnectionState(connection)
		if !ok {
			continue
		}
		if _, exists := seen[normalized.ID]; exists {
			continue
		}
		seen[normalized.ID] = struct{}{}
		connections = append(connections, normalized)
	}

	updatedAt := strings.TrimSpace(input.UpdatedAt)
	if updatedAt == "" {
		updatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}

	return awsConnectionsStateV1{
		SchemaVersion: awsConnectionsSchemaV1,
		AccountID:     accountID,
		Connections:   connections,
		UpdatedAt:     updatedAt,
	}
}

func normalizeAWSConnectionState(input awsConnectionSecretState) (awsConnectionSecretState, bool) {
	connectionID := sanitizeIDToken(input.ID)
	label := strings.TrimSpace(input.Label)
	if connectionID == "" || label == "" {
		return awsConnectionSecretState{}, false
	}

	createdAt := strings.TrimSpace(input.CreatedAt)
	if createdAt == "" {
		createdAt = time.Now().UTC().Format(time.RFC3339Nano)
	}
	updatedAt := strings.TrimSpace(input.UpdatedAt)
	if updatedAt == "" {
		updatedAt = createdAt
	}

	authMode := strings.TrimSpace(input.AuthMode)
	if authMode != awsConnectionAuthModeKeys {
		authMode = awsConnectionAuthModeKeys
	}

	status := strings.TrimSpace(input.ConnectionStatus)
	if status != awsConnectionStatusValid && status != awsConnectionStatusInvalid {
		status = awsConnectionStatusUnknown
	}

	return awsConnectionSecretState{
		ID:                connectionID,
		Label:             label,
		ExpectedAccountID: normalizeAWSExpectedAccountID(input.ExpectedAccountID),
		PrimaryRegion:     normalizeAWSPrimaryRegion(input.PrimaryRegion),
		AuthMode:          authMode,
		Credentials: awsConnectionCredentials{
			AccessKeyID:     strings.TrimSpace(input.Credentials.AccessKeyID),
			SecretAccessKey: strings.TrimSpace(input.Credentials.SecretAccessKey),
		},
		ConnectionStatus:    status,
		ResolvedAccountID:   normalizeAWSExpectedAccountID(input.ResolvedAccountID),
		CallerARN:           strings.TrimSpace(input.CallerARN),
		UserID:              strings.TrimSpace(input.UserID),
		LastValidatedAt:     strings.TrimSpace(input.LastValidatedAt),
		LastValidationError: strings.TrimSpace(input.LastValidationError),
		CreatedAt:           createdAt,
		UpdatedAt:           updatedAt,
	}, true
}

func summarizeAWSConnections(connections []awsConnectionSecretState) []awsConnectionSummary {
	summaries := make([]awsConnectionSummary, 0, len(connections))
	for _, connection := range connections {
		summaries = append(summaries, summarizeAWSConnection(connection))
	}
	return summaries
}

func summarizeAWSConnection(connection awsConnectionSecretState) awsConnectionSummary {
	last4 := strings.TrimSpace(connection.Credentials.AccessKeyID)
	if len(last4) > 4 {
		last4 = last4[len(last4)-4:]
	}

	return awsConnectionSummary{
		ID:                  connection.ID,
		Label:               connection.Label,
		ExpectedAccountID:   connection.ExpectedAccountID,
		ResolvedAccountID:   connection.ResolvedAccountID,
		PrimaryRegion:       connection.PrimaryRegion,
		AuthMode:            connection.AuthMode,
		ConnectionStatus:    connection.ConnectionStatus,
		CallerARN:           connection.CallerARN,
		UserID:              connection.UserID,
		LastValidatedAt:     connection.LastValidatedAt,
		LastValidationError: connection.LastValidationError,
		AccessKeyIDLast4:    last4,
		CreatedAt:           connection.CreatedAt,
		UpdatedAt:           connection.UpdatedAt,
	}
}

func decodeAWSConnectionUpsertRequest(body io.Reader) (awsConnectionUpsertRequest, error) {
	var req awsConnectionUpsertRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return awsConnectionUpsertRequest{}, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return awsConnectionUpsertRequest{}, errors.New("invalid trailing body")
	}
	return req, nil
}

func buildNewAWSConnection(input awsConnectionUpsertRequest) (awsConnectionSecretState, string, error) {
	label := strings.TrimSpace(input.Label)
	if label == "" {
		return awsConnectionSecretState{}, "aws-label-required", errors.New("label required")
	}

	expectedAccountID := normalizeAWSExpectedAccountID(input.ExpectedAccountID)
	if strings.TrimSpace(input.ExpectedAccountID) != "" && expectedAccountID == "" {
		return awsConnectionSecretState{}, "aws-expected-account-id-invalid", errors.New("invalid expected account id")
	}

	primaryRegion := normalizeAWSPrimaryRegion(input.PrimaryRegion)
	if primaryRegion == "" {
		return awsConnectionSecretState{}, "aws-region-required", errAWSRegionRequired
	}

	accessKeyID := strings.TrimSpace(input.AccessKeyID)
	secretAccessKey := strings.TrimSpace(input.SecretAccessKey)
	if accessKeyID == "" {
		return awsConnectionSecretState{}, "aws-access-key-required", errors.New("access key required")
	}
	if secretAccessKey == "" {
		return awsConnectionSecretState{}, "aws-secret-key-required", errors.New("secret key required")
	}

	connectionID, err := newOpaqueID("awsconn")
	if err != nil {
		return awsConnectionSecretState{}, "aws-connection-create-failed", err
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	return awsConnectionSecretState{
		ID:                connectionID,
		Label:             label,
		ExpectedAccountID: expectedAccountID,
		PrimaryRegion:     primaryRegion,
		AuthMode:          awsConnectionAuthModeKeys,
		Credentials: awsConnectionCredentials{
			AccessKeyID:     accessKeyID,
			SecretAccessKey: secretAccessKey,
		},
		ConnectionStatus: awsConnectionStatusUnknown,
		CreatedAt:        now,
		UpdatedAt:        now,
	}, "", nil
}

func applyAWSConnectionUpdate(existing awsConnectionSecretState, input awsConnectionUpsertRequest) (awsConnectionSecretState, string, error) {
	label := strings.TrimSpace(input.Label)
	if label == "" {
		return awsConnectionSecretState{}, "aws-label-required", errors.New("label required")
	}

	expectedAccountID := normalizeAWSExpectedAccountID(input.ExpectedAccountID)
	if strings.TrimSpace(input.ExpectedAccountID) != "" && expectedAccountID == "" {
		return awsConnectionSecretState{}, "aws-expected-account-id-invalid", errors.New("invalid expected account id")
	}

	primaryRegion := normalizeAWSPrimaryRegion(input.PrimaryRegion)
	if primaryRegion == "" {
		return awsConnectionSecretState{}, "aws-region-required", errAWSRegionRequired
	}

	accessKeyID := strings.TrimSpace(input.AccessKeyID)
	secretAccessKey := strings.TrimSpace(input.SecretAccessKey)
	replaceCredentials := accessKeyID != "" || secretAccessKey != ""
	if replaceCredentials && (accessKeyID == "" || secretAccessKey == "") {
		return awsConnectionSecretState{}, "aws-credentials-incomplete", errors.New("incomplete credentials")
	}

	next := existing
	next.Label = label
	next.ExpectedAccountID = expectedAccountID
	next.PrimaryRegion = primaryRegion
	next.AuthMode = awsConnectionAuthModeKeys
	next.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	shouldResetValidation := replaceCredentials || next.ExpectedAccountID != existing.ExpectedAccountID || next.PrimaryRegion != existing.PrimaryRegion
	if replaceCredentials {
		next.Credentials = awsConnectionCredentials{
			AccessKeyID:     accessKeyID,
			SecretAccessKey: secretAccessKey,
		}
	}
	if shouldResetValidation {
		next.ConnectionStatus = awsConnectionStatusUnknown
		next.ResolvedAccountID = ""
		next.CallerARN = ""
		next.UserID = ""
		next.LastValidatedAt = ""
		next.LastValidationError = ""
	}
	return next, "", nil
}

func classifyAWSValidationError(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, errAWSRegionRequired) {
		return "aws-region-required"
	}
	if errors.Is(err, errAWSAccountMismatch) {
		return "aws-account-mismatch"
	}

	var apiErr smithy.APIError
	if errors.As(err, &apiErr) {
		switch apiErr.ErrorCode() {
		case "ExpiredToken", "ExpiredTokenException":
			return "aws-expired-session-token"
		case "AccessDenied", "AccessDeniedException", "UnauthorizedOperation", "AuthFailure":
			return "aws-access-denied"
		case "InvalidClientTokenId", "InvalidAccessKeyId", "SignatureDoesNotMatch", "UnrecognizedClientException":
			return "aws-invalid-credentials"
		}
	}

	message := strings.ToLower(strings.TrimSpace(err.Error()))
	if strings.Contains(message, "expired token") {
		return "aws-expired-session-token"
	}
	if strings.Contains(message, "access denied") || strings.Contains(message, "unauthorizedoperation") || strings.Contains(message, "authfailure") {
		return "aws-access-denied"
	}
	if strings.Contains(message, "missing-static-credentials") || strings.Contains(message, "static credentials") {
		return "aws-invalid-credentials"
	}
	return "aws-validation-failed"
}

func normalizeAWSExpectedAccountID(raw string) string {
	builder := strings.Builder{}
	for _, char := range strings.TrimSpace(raw) {
		if char >= '0' && char <= '9' {
			builder.WriteRune(char)
		}
	}
	value := builder.String()
	if len(value) != 12 {
		return ""
	}
	return value
}

func normalizeAWSPrimaryRegion(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

func findAWSConnectionIndex(connections []awsConnectionSecretState, connectionID string) int {
	for index, connection := range connections {
		if connection.ID == connectionID {
			return index
		}
	}
	return -1
}
