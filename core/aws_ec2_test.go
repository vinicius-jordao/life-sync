package main

import (
	"context"
	"net/http"
	"testing"

	"lifehub/core/internal/store"
)

func markTestAWSConnectionValid(t *testing.T, encryptedStore *store.Store, accountID string, connectionID string) {
	t.Helper()

	state := readTestAWSState(t, encryptedStore, accountID)
	index := findAWSConnectionIndex(state.Connections, connectionID)
	if index < 0 {
		t.Fatalf("expected connection %q to exist", connectionID)
	}

	state.Connections[index].ConnectionStatus = awsConnectionStatusValid
	state.Connections[index].ResolvedAccountID = "123456789012"
	state.Connections[index].CallerARN = "arn:aws:iam::123456789012:user/platform-admin"
	state.Connections[index].UserID = "AIDAEXAMPLEVALID"
	state.Connections[index].LastValidatedAt = "2026-03-12T12:00:00Z"
	state.Connections[index].LastValidationError = ""

	if _, err := saveAWSConnectionsState(context.Background(), encryptedStore, state); err != nil {
		t.Fatalf("save valid test state: %v", err)
	}
}

func TestAWSEC2InstancesListsInstancesForConnection(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctawsec2001"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	originalLister := awsListEC2Instances
	awsListEC2Instances = func(ctx context.Context, connection awsConnectionSecretState) ([]awsEC2InstanceSummary, error) {
		if connection.ID != created.ID {
			t.Fatalf("expected connection id %q, got %q", created.ID, connection.ID)
		}
		return []awsEC2InstanceSummary{
			{
				ConnectionID:     connection.ID,
				ConnectionLabel:  connection.Label,
				InstanceID:       "i-0123456789abcdef0",
				Name:             "workle-web",
				State:            "running",
				InstanceType:     "t3.micro",
				AvailabilityZone: "us-east-1a",
				PrivateIPAddress: "10.0.1.12",
				PublicIPAddress:  "54.10.10.10",
				VpcID:            "vpc-12345678",
				SubnetID:         "subnet-12345678",
				Architecture:     "x86_64",
				Platform:         "Linux/UNIX",
				LaunchTime:       "2026-03-12T12:00:00Z",
			},
		}, nil
	}
	defer func() {
		awsListEC2Instances = originalLister
	}()

	response := performAWSJSONRequest(t, http.MethodGet, "/aws/ec2/instances?accountId="+accountID+"&connectionId="+created.ID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2Instances(w, r, encryptedStore)
	})

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d body=%s", http.StatusOK, response.Code, response.Body.String())
	}

	payload := decodeAWSJSONBody[struct {
		Connection awsConnectionSummary    `json:"connection"`
		Instances  []awsEC2InstanceSummary `json:"instances"`
		Count      int                     `json:"count"`
	}](t, response)
	if payload.Connection.ID != created.ID {
		t.Fatalf("expected connection %q, got %q", created.ID, payload.Connection.ID)
	}
	if payload.Count != 1 || len(payload.Instances) != 1 {
		t.Fatalf("expected exactly 1 instance, got count=%d instances=%d", payload.Count, len(payload.Instances))
	}
	if payload.Instances[0].InstanceID != "i-0123456789abcdef0" || payload.Instances[0].Name != "workle-web" {
		t.Fatalf("unexpected instance payload: %+v", payload.Instances[0])
	}
}

func TestAWSEC2LaunchOptionsReturnsCatalogForValidatedConnection(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctawsec2002"
	created := createTestAWSConnection(t, encryptedStore, accountID)
	markTestAWSConnectionValid(t, encryptedStore, accountID, created.ID)

	originalLoader := awsLoadEC2LaunchOptions
	awsLoadEC2LaunchOptions = func(ctx context.Context, connection awsConnectionSecretState) (awsEC2LaunchOptions, error) {
		return awsEC2LaunchOptions{
			Connection: summarizeAWSConnection(connection),
			Region:     "us-east-1",
			ImagePresets: []awsEC2ImagePreset{
				{
					ID:                "al2023-x86_64",
					Label:             "Amazon Linux 2023 (x86_64)",
					Description:       "Latest Amazon Linux 2023 image.",
					AmiID:             "ami-1234567890abcdef0",
					Architecture:      "x86_64",
					Platform:          "Linux/UNIX",
					RootDeviceName:    "/dev/xvda",
					RootVolumeSizeGiB: 8,
					RootVolumeType:    "gp3",
				},
			},
			InstanceTypes: []awsEC2InstanceTypeOption{
				{Value: "t3.micro", Label: "t3.micro", Summary: "x86_64, 2 vCPU, 1 GiB RAM", Architecture: "x86_64"},
			},
			KeyPairs: []awsEC2KeyPairOption{
				{KeyName: "workle-prod", KeyType: "rsa", Fingerprint: "aa:bb"},
			},
			Vpcs: []awsEC2VpcOption{
				{VpcID: "vpc-12345678", Name: "Default VPC", CidrBlock: "10.0.0.0/16", IsDefault: true},
			},
			Subnets: []awsEC2SubnetOption{
				{SubnetID: "subnet-12345678", VpcID: "vpc-12345678", Name: "Public A", AvailabilityZone: "us-east-1a", CidrBlock: "10.0.1.0/24", MapPublicIPOnLaunch: true},
			},
			SecurityGroups: []awsEC2SecurityGroupOption{
				{GroupID: "sg-12345678", VpcID: "vpc-12345678", GroupName: "default", Description: "default"},
			},
			MissingRequirements: []string{},
			Warnings:            []string{},
		}, nil
	}
	defer func() {
		awsLoadEC2LaunchOptions = originalLoader
	}()

	response := performAWSJSONRequest(t, http.MethodGet, "/aws/ec2/launch/options?accountId="+accountID+"&connectionId="+created.ID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2LaunchOptions(w, r, encryptedStore)
	})

	if response.Code != http.StatusOK {
		t.Fatalf("expected status %d, got %d body=%s", http.StatusOK, response.Code, response.Body.String())
	}

	payload := decodeAWSJSONBody[awsEC2LaunchOptions](t, response)
	if payload.Region != "us-east-1" || len(payload.ImagePresets) != 1 || len(payload.KeyPairs) != 1 {
		t.Fatalf("unexpected launch options payload: %+v", payload)
	}
}

func TestAWSEC2LaunchOptionsRequireValidatedConnection(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctawsec2003"
	created := createTestAWSConnection(t, encryptedStore, accountID)

	response := performAWSJSONRequest(t, http.MethodGet, "/aws/ec2/launch/options?accountId="+accountID+"&connectionId="+created.ID, nil, func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2LaunchOptions(w, r, encryptedStore)
	})

	if response.Code != http.StatusConflict {
		t.Fatalf("expected status %d, got %d body=%s", http.StatusConflict, response.Code, response.Body.String())
	}
	if code := decodeAWSErrorCode(t, response); code != "aws-connection-not-validated" {
		t.Fatalf("expected connection-not-validated error, got %q", code)
	}
}

func TestAWSEC2LaunchValidateReturnsInvalidAMI(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctawsec2004"
	created := createTestAWSConnection(t, encryptedStore, accountID)
	markTestAWSConnectionValid(t, encryptedStore, accountID, created.ID)

	originalValidator := awsValidateEC2LaunchDraft
	awsValidateEC2LaunchDraft = func(ctx context.Context, connection awsConnectionSecretState, req awsEC2LaunchRequest) (awsEC2LaunchValidationResult, error) {
		return awsEC2LaunchValidationResult{}, errAWSEC2InvalidAMI
	}
	defer func() {
		awsValidateEC2LaunchDraft = originalValidator
	}()

	response := performAWSJSONRequest(t, http.MethodPost, "/aws/ec2/launch/validate", awsEC2LaunchRequest{
		AccountID:        accountID,
		ConnectionID:     created.ID,
		Name:             "workle-web",
		ImagePresetID:    "al2023-x86_64",
		InstanceType:     "t3.micro",
		KeyName:          "workle-prod",
		VpcID:            "vpc-12345678",
		SubnetID:         "subnet-12345678",
		SecurityGroupIDs: []string{"sg-12345678"},
	}, func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2LaunchValidate(w, r, encryptedStore)
	})

	if response.Code != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d body=%s", http.StatusBadRequest, response.Code, response.Body.String())
	}
	if code := decodeAWSErrorCode(t, response); code != "aws-invalid-ami" {
		t.Fatalf("expected invalid ami error, got %q", code)
	}
}

func TestAWSEC2LaunchValidateReturnsForbiddenForAccessDenied(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctawsec2005"
	created := createTestAWSConnection(t, encryptedStore, accountID)
	markTestAWSConnectionValid(t, encryptedStore, accountID, created.ID)

	originalValidator := awsValidateEC2LaunchDraft
	awsValidateEC2LaunchDraft = func(ctx context.Context, connection awsConnectionSecretState, req awsEC2LaunchRequest) (awsEC2LaunchValidationResult, error) {
		return awsEC2LaunchValidationResult{}, awsTestAPIError{code: "UnauthorizedOperation"}
	}
	defer func() {
		awsValidateEC2LaunchDraft = originalValidator
	}()

	response := performAWSJSONRequest(t, http.MethodPost, "/aws/ec2/launch/validate", awsEC2LaunchRequest{
		AccountID:        accountID,
		ConnectionID:     created.ID,
		Name:             "workle-web",
		ImagePresetID:    "al2023-x86_64",
		InstanceType:     "t3.micro",
		KeyName:          "workle-prod",
		VpcID:            "vpc-12345678",
		SubnetID:         "subnet-12345678",
		SecurityGroupIDs: []string{"sg-12345678"},
	}, func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2LaunchValidate(w, r, encryptedStore)
	})

	if response.Code != http.StatusForbidden {
		t.Fatalf("expected status %d, got %d body=%s", http.StatusForbidden, response.Code, response.Body.String())
	}
	if code := decodeAWSErrorCode(t, response); code != "aws-access-denied" {
		t.Fatalf("expected access denied error, got %q", code)
	}
}

func TestAWSEC2LaunchCreatesInstance(t *testing.T) {
	encryptedStore := newTestAWSStore(t)
	accountID := "acctawsec2006"
	created := createTestAWSConnection(t, encryptedStore, accountID)
	markTestAWSConnectionValid(t, encryptedStore, accountID, created.ID)

	originalLauncher := awsLaunchEC2Instance
	awsLaunchEC2Instance = func(ctx context.Context, connection awsConnectionSecretState, req awsEC2LaunchRequest) (awsEC2LaunchResult, error) {
		if req.Name != "workle-web" || req.KeyName != "workle-prod" {
			t.Fatalf("unexpected launch request: %+v", req)
		}
		return awsEC2LaunchResult{
			ReservationID: "r-1234567890",
			InstanceID:    "i-0fedcba9876543210",
			Instance: awsEC2InstanceSummary{
				ConnectionID:     connection.ID,
				ConnectionLabel:  connection.Label,
				InstanceID:       "i-0fedcba9876543210",
				Name:             "workle-web",
				State:            "pending",
				InstanceType:     "t3.micro",
				AvailabilityZone: "us-east-1a",
				PrivateIPAddress: "10.0.1.18",
				PublicIPAddress:  "",
				VpcID:            "vpc-12345678",
				SubnetID:         "subnet-12345678",
				Architecture:     "x86_64",
				Platform:         "Linux/UNIX",
				LaunchTime:       "2026-03-12T12:30:00Z",
			},
		}, nil
	}
	defer func() {
		awsLaunchEC2Instance = originalLauncher
	}()

	response := performAWSJSONRequest(t, http.MethodPost, "/aws/ec2/launch", awsEC2LaunchRequest{
		AccountID:        accountID,
		ConnectionID:     created.ID,
		Name:             "workle-web",
		ImagePresetID:    "al2023-x86_64",
		InstanceType:     "t3.micro",
		KeyName:          "workle-prod",
		VpcID:            "vpc-12345678",
		SubnetID:         "subnet-12345678",
		SecurityGroupIDs: []string{"sg-12345678"},
	}, func(w http.ResponseWriter, r *http.Request) {
		handleAWSEC2Launch(w, r, encryptedStore)
	})

	if response.Code != http.StatusCreated {
		t.Fatalf("expected status %d, got %d body=%s", http.StatusCreated, response.Code, response.Body.String())
	}

	payload := decodeAWSJSONBody[awsEC2LaunchResult](t, response)
	if payload.InstanceID != "i-0fedcba9876543210" || payload.ReservationID != "r-1234567890" {
		t.Fatalf("unexpected launch payload: %+v", payload)
	}
}
