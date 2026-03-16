package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	smithy "github.com/aws/smithy-go"

	"lifehub/core/internal/store"
)

type awsTestAPIError struct {
	code string
}

func (err awsTestAPIError) Error() string {
	return err.code
}

func (err awsTestAPIError) ErrorCode() string {
	return err.code
}

func (err awsTestAPIError) ErrorMessage() string {
	return err.code
}

func (err awsTestAPIError) ErrorFault() smithy.ErrorFault {
	return smithy.FaultClient
}

func newTestAWSStore(t *testing.T) *store.Store {
	t.Helper()

	dir := t.TempDir()
	encryptedStore, err := store.Open(store.Config{
		DataDir: dir,
		KeyPath: filepath.Join(dir, "master.key"),
		DBPath:  filepath.Join(dir, "lifehub.db"),
	})
	if err != nil {
		t.Fatalf("open store: %v", err)
	}

	t.Cleanup(func() {
		_ = encryptedStore.Close()
	})

	return encryptedStore
}

func performAWSJSONRequest(t *testing.T, method string, target string, body any, handler http.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()

	var reader *bytes.Reader
	if body == nil {
		reader = bytes.NewReader(nil)
	} else {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal request body: %v", err)
		}
		reader = bytes.NewReader(raw)
	}

	req := httptest.NewRequest(method, target, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	recorder := httptest.NewRecorder()
	handler(recorder, req)
	return recorder
}

func decodeAWSJSONBody[T any](t *testing.T, recorder *httptest.ResponseRecorder) T {
	t.Helper()

	var payload T
	if err := json.Unmarshal(recorder.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode response body: %v", err)
	}
	return payload
}

func decodeAWSErrorCode(t *testing.T, recorder *httptest.ResponseRecorder) string {
	t.Helper()

	payload := decodeAWSJSONBody[map[string]string](t, recorder)
	return payload["error"]
}

func createTestAWSConnection(t *testing.T, encryptedStore *store.Store, accountID string) awsConnectionSummary {
	t.Helper()

	response := performAWSJSONRequest(t, http.MethodPost, "/aws/connections", awsConnectionUpsertRequest{
		AccountID:         accountID,
		Label:             "Platform Prod",
		ExpectedAccountID: "123456789012",
		PrimaryRegion:     "us-east-1",
		AccessKeyID:       "AKIAEXAMPLE7890",
		SecretAccessKey:   "super-secret",
	}, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnections(w, r, encryptedStore)
	})

	if response.Code != http.StatusCreated {
		t.Fatalf("expected create status %d, got %d body=%s", http.StatusCreated, response.Code, response.Body.String())
	}

	payload := decodeAWSJSONBody[struct {
		Connection awsConnectionSummary `json:"connection"`
	}](t, response)
	return payload.Connection
}

func readTestAWSState(t *testing.T, encryptedStore *store.Store, accountID string) awsConnectionsStateV1 {
	t.Helper()

	state, _, err := readAWSConnectionsState(context.Background(), encryptedStore, accountID)
	if err != nil {
		t.Fatalf("read aws connection state: %v", err)
	}
	return state
}

func TestAWSConnectionsCreateAndListRedactsSecrets(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws001"

	created := createTestAWSConnection(t, encryptedStore, accountID)
	if created.AccessKeyIDLast4 != "7890" {
		t.Fatalf("expected access key last4 7890, got %q", created.AccessKeyIDLast4)
	}

	state := readTestAWSState(t, encryptedStore, accountID)
	if len(state.Connections) != 1 {
		t.Fatalf("expected 1 stored connection, got %d", len(state.Connections))
	}
	if state.Connections[0].Credentials.SecretAccessKey != "super-secret" {
		t.Fatalf("expected credentials to remain stored in the core")
	}

	response := performAWSJSONRequest(t, http.MethodGet, "/aws/connections?accountId="+accountID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnections(w, r, encryptedStore)
	})
	if response.Code != http.StatusOK {
		t.Fatalf("expected list status %d, got %d body=%s", http.StatusOK, response.Code, response.Body.String())
	}

	payload := decodeAWSJSONBody[map[string]any](t, response)
	connections, ok := payload["connections"].([]any)
	if !ok || len(connections) != 1 {
		t.Fatalf("expected exactly 1 response connection, got %#v", payload["connections"])
	}

	row, ok := connections[0].(map[string]any)
	if !ok {
		t.Fatalf("expected connection row object, got %#v", connections[0])
	}
	if _, exists := row["secretAccessKey"]; exists {
		t.Fatalf("secretAccessKey must never be returned to the frontend")
	}
	if row["accessKeyIdLast4"] != "7890" {
		t.Fatalf("expected access key hint in response, got %#v", row["accessKeyIdLast4"])
	}
}

func TestAWSConnectionsUpdatePreservesStoredCredentialsWhenBlank(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws002"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	response := performAWSJSONRequest(t, http.MethodPut, "/aws/connections/"+created.ID, awsConnectionUpsertRequest{
		AccountID:         accountID,
		Label:             "Platform Production",
		ExpectedAccountID: "123456789012",
		PrimaryRegion:     "us-west-2",
		AccessKeyID:       "",
		SecretAccessKey:   "",
	}, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnectionByID(w, r, encryptedStore)
	})

	if response.Code != http.StatusOK {
		t.Fatalf("expected update status %d, got %d body=%s", http.StatusOK, response.Code, response.Body.String())
	}

	state := readTestAWSState(t, encryptedStore, accountID)
	connection := state.Connections[0]
	if connection.Label != "Platform Production" {
		t.Fatalf("expected updated label, got %q", connection.Label)
	}
	if connection.PrimaryRegion != "us-west-2" {
		t.Fatalf("expected updated region, got %q", connection.PrimaryRegion)
	}
	if connection.Credentials.AccessKeyID != "AKIAEXAMPLE7890" || connection.Credentials.SecretAccessKey != "super-secret" {
		t.Fatalf("expected stored credentials to remain untouched, got %+v", connection.Credentials)
	}
}

func TestAWSConnectionsUpdateReplacesStoredCredentialsAndClearsValidation(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws003"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	state := readTestAWSState(t, encryptedStore, accountID)
	state.Connections[0].ConnectionStatus = awsConnectionStatusValid
	state.Connections[0].ResolvedAccountID = "123456789012"
	state.Connections[0].CallerARN = "arn:aws:iam::123456789012:user/platform"
	state.Connections[0].UserID = "AIDAEXAMPLE"
	state.Connections[0].LastValidatedAt = "2026-03-12T01:02:03Z"
	state.Connections[0].LastValidationError = ""
	if _, err := saveAWSConnectionsState(context.Background(), encryptedStore, state); err != nil {
		t.Fatalf("seed validated state: %v", err)
	}

	response := performAWSJSONRequest(t, http.MethodPut, "/aws/connections/"+created.ID, awsConnectionUpsertRequest{
		AccountID:         accountID,
		Label:             "Platform Prod",
		ExpectedAccountID: "123456789012",
		PrimaryRegion:     "us-east-1",
		AccessKeyID:       "AKIAUPDATED4321",
		SecretAccessKey:   "new-secret",
	}, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnectionByID(w, r, encryptedStore)
	})

	if response.Code != http.StatusOK {
		t.Fatalf("expected update status %d, got %d body=%s", http.StatusOK, response.Code, response.Body.String())
	}

	nextState := readTestAWSState(t, encryptedStore, accountID)
	connection := nextState.Connections[0]
	if connection.Credentials.AccessKeyID != "AKIAUPDATED4321" || connection.Credentials.SecretAccessKey != "new-secret" {
		t.Fatalf("expected replaced credentials, got %+v", connection.Credentials)
	}
	if connection.ConnectionStatus != awsConnectionStatusUnknown {
		t.Fatalf("expected validation status reset to unknown, got %q", connection.ConnectionStatus)
	}
	if connection.ResolvedAccountID != "" || connection.CallerARN != "" || connection.UserID != "" || connection.LastValidatedAt != "" || connection.LastValidationError != "" {
		t.Fatalf("expected validation metadata to be cleared after credential rotation, got %+v", connection)
	}
}

func TestAWSConnectionsValidateMarksConnectionValid(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws004"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	originalResolver := awsResolveConnectionIdentity
	awsResolveConnectionIdentity = func(ctx context.Context, connection awsConnectionSecretState) (awsValidationIdentity, error) {
		return awsValidationIdentity{
			AccountID: "123456789012",
			ARN:       "arn:aws:iam::123456789012:user/platform-admin",
			UserID:    "AIDAEXAMPLEVALID",
		}, nil
	}
	defer func() {
		awsResolveConnectionIdentity = originalResolver
	}()

	response := performAWSJSONRequest(t, http.MethodPost, "/aws/connections/"+created.ID+"/validate?accountId="+accountID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnectionByID(w, r, encryptedStore)
	})

	if response.Code != http.StatusOK {
		t.Fatalf("expected validate status %d, got %d body=%s", http.StatusOK, response.Code, response.Body.String())
	}

	payload := decodeAWSJSONBody[struct {
		Connection awsConnectionSummary `json:"connection"`
	}](t, response)
	if payload.Connection.ConnectionStatus != awsConnectionStatusValid {
		t.Fatalf("expected response connection to be valid, got %q", payload.Connection.ConnectionStatus)
	}

	state := readTestAWSState(t, encryptedStore, accountID)
	connection := state.Connections[0]
	if connection.ConnectionStatus != awsConnectionStatusValid {
		t.Fatalf("expected stored connection to be valid, got %q", connection.ConnectionStatus)
	}
	if connection.ResolvedAccountID != "123456789012" || connection.CallerARN == "" || connection.UserID == "" || connection.LastValidatedAt == "" {
		t.Fatalf("expected validation metadata to be stored, got %+v", connection)
	}
	if connection.LastValidationError != "" {
		t.Fatalf("expected no validation error, got %q", connection.LastValidationError)
	}
}

func TestAWSConnectionsValidateMarksInvalidCredentials(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws005"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	originalResolver := awsResolveConnectionIdentity
	awsResolveConnectionIdentity = func(ctx context.Context, connection awsConnectionSecretState) (awsValidationIdentity, error) {
		return awsValidationIdentity{}, awsTestAPIError{code: "InvalidAccessKeyId"}
	}
	defer func() {
		awsResolveConnectionIdentity = originalResolver
	}()

	response := performAWSJSONRequest(t, http.MethodPost, "/aws/connections/"+created.ID+"/validate?accountId="+accountID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnectionByID(w, r, encryptedStore)
	})

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected validate status %d, got %d body=%s", http.StatusBadRequest, response.Code, response.Body.String())
	}
	if code := decodeAWSErrorCode(t, response); code != "aws-invalid-credentials" {
		t.Fatalf("expected invalid credentials error, got %q", code)
	}

	state := readTestAWSState(t, encryptedStore, accountID)
	connection := state.Connections[0]
	if connection.ConnectionStatus != awsConnectionStatusInvalid {
		t.Fatalf("expected stored connection to be invalid, got %q", connection.ConnectionStatus)
	}
	if connection.LastValidationError != "aws-invalid-credentials" || connection.LastValidatedAt == "" {
		t.Fatalf("expected invalid credential details to be stored, got %+v", connection)
	}
}

func TestAWSConnectionsValidateMarksAccountMismatch(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws006"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	originalResolver := awsResolveConnectionIdentity
	awsResolveConnectionIdentity = func(ctx context.Context, connection awsConnectionSecretState) (awsValidationIdentity, error) {
		return awsValidationIdentity{
			AccountID: "999999999999",
			ARN:       "arn:aws:iam::999999999999:user/unexpected",
			UserID:    "AIDAEXAMPLEMISMATCH",
		}, errAWSAccountMismatch
	}
	defer func() {
		awsResolveConnectionIdentity = originalResolver
	}()

	response := performAWSJSONRequest(t, http.MethodPost, "/aws/connections/"+created.ID+"/validate?accountId="+accountID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnectionByID(w, r, encryptedStore)
	})

	if response.Code != http.StatusConflict {
		t.Fatalf("expected validate status %d, got %d body=%s", http.StatusConflict, response.Code, response.Body.String())
	}
	if code := decodeAWSErrorCode(t, response); code != "aws-account-mismatch" {
		t.Fatalf("expected mismatch error, got %q", code)
	}

	state := readTestAWSState(t, encryptedStore, accountID)
	connection := state.Connections[0]
	if connection.ConnectionStatus != awsConnectionStatusInvalid {
		t.Fatalf("expected stored connection to be invalid, got %q", connection.ConnectionStatus)
	}
	if connection.ResolvedAccountID != "999999999999" || connection.CallerARN == "" || connection.UserID == "" {
		t.Fatalf("expected resolved mismatch identity to be stored, got %+v", connection)
	}
	if connection.LastValidationError != "aws-account-mismatch" {
		t.Fatalf("expected mismatch error code, got %q", connection.LastValidationError)
	}
}

func TestAWSConnectionsDeleteRemovesConnection(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws007"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	response := performAWSJSONRequest(t, http.MethodDelete, "/aws/connections/"+created.ID+"?accountId="+accountID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSConnectionByID(w, r, encryptedStore)
	})
	if response.Code != http.StatusOK {
		t.Fatalf("expected delete status %d, got %d body=%s", http.StatusOK, response.Code, response.Body.String())
	}

	state := readTestAWSState(t, encryptedStore, accountID)
	if len(state.Connections) != 0 {
		t.Fatalf("expected no remaining connections, got %d", len(state.Connections))
	}
}

func TestAWSConnectionsMigratesLegacyAccountsState(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctaws008"

	legacyState := legacyAWSAccountsState{
		SchemaVersion: 1,
		AccountID:     accountID,
		Accounts: []legacyAWSAccountSummary{
			{
				ID:            "legacy-1",
				Name:          "Sandbox",
				AccountNumber: "1234 5678 9012",
				PrimaryRegion: "Us-East-1",
			},
		},
		UpdatedAt: "2026-03-12T00:00:00Z",
	}
	raw, err := json.Marshal(legacyState)
	if err != nil {
		t.Fatalf("marshal legacy state: %v", err)
	}
	if _, err := encryptedStore.Put(context.Background(), legacyAWSAccountsKind(accountID), raw); err != nil {
		t.Fatalf("store legacy state: %v", err)
	}

	state, recordID, err := readAWSConnectionsState(context.Background(), encryptedStore, accountID)
	if err != nil {
		t.Fatalf("read migrated state: %v", err)
	}
	if recordID == "" {
		t.Fatalf("expected migrated record id")
	}
	if len(state.Connections) != 1 {
		t.Fatalf("expected 1 migrated connection, got %d", len(state.Connections))
	}

	connection := state.Connections[0]
	if connection.Label != "Sandbox" {
		t.Fatalf("expected migrated label, got %q", connection.Label)
	}
	if connection.ExpectedAccountID != "123456789012" {
		t.Fatalf("expected migrated account id, got %q", connection.ExpectedAccountID)
	}
	if connection.PrimaryRegion != "us-east-1" {
		t.Fatalf("expected migrated region, got %q", connection.PrimaryRegion)
	}
	if connection.ConnectionStatus != awsConnectionStatusUnknown {
		t.Fatalf("expected unknown status for migrated connection, got %q", connection.ConnectionStatus)
	}
	if connection.Credentials.AccessKeyID != "" || connection.Credentials.SecretAccessKey != "" {
		t.Fatalf("expected migrated connection without credentials, got %+v", connection.Credentials)
	}

	migratedRecord, err := encryptedStore.GetLatestByKind(context.Background(), awsConnectionsKind(accountID))
	if err != nil {
		t.Fatalf("expected migrated record under new kind: %v", err)
	}
	if migratedRecord.ID == "" {
		t.Fatalf("expected migrated record to be persisted")
	}
}
