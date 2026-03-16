package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/ec2"
	ec2types "github.com/aws/aws-sdk-go-v2/service/ec2/types"
	smithy "github.com/aws/smithy-go"

	"lifehub/core/internal/store"
)

var (
	errAWSEC2ConnectionNotValidated = errors.New("aws-connection-not-validated")
	errAWSEC2NameRequired           = errors.New("aws-name-required")
	errAWSEC2AMIRequired            = errors.New("aws-ami-required")
	errAWSEC2ImagePresetUnavailable = errors.New("aws-image-preset-unavailable")
	errAWSEC2InstanceTypeRequired   = errors.New("aws-instance-type-required")
	errAWSEC2KeyPairRequired        = errors.New("aws-key-pair-required")
	errAWSEC2VPCRequired            = errors.New("aws-vpc-required")
	errAWSEC2SubnetRequired         = errors.New("aws-subnet-required")
	errAWSEC2SecurityGroupRequired  = errors.New("aws-security-group-required")
	errAWSEC2InvalidAMI             = errors.New("aws-invalid-ami")
	errAWSEC2InvalidInstanceType    = errors.New("aws-invalid-instance-type")
	errAWSEC2InvalidKeyPair         = errors.New("aws-invalid-key-pair")
	errAWSEC2InvalidVPC             = errors.New("aws-invalid-vpc")
	errAWSEC2InvalidSubnet          = errors.New("aws-invalid-subnet")
	errAWSEC2InvalidSecurityGroup   = errors.New("aws-invalid-security-group")
)

type awsEC2InstanceSummary struct {
	ConnectionID     string `json:"connectionId"`
	ConnectionLabel  string `json:"connectionLabel"`
	InstanceID       string `json:"instanceId"`
	Name             string `json:"name"`
	State            string `json:"state"`
	InstanceType     string `json:"instanceType"`
	AvailabilityZone string `json:"availabilityZone"`
	PrivateIPAddress string `json:"privateIpAddress"`
	PublicIPAddress  string `json:"publicIpAddress"`
	VpcID            string `json:"vpcId"`
	SubnetID         string `json:"subnetId"`
	Architecture     string `json:"architecture"`
	Platform         string `json:"platform"`
	LaunchTime       string `json:"launchTime"`
}

type awsEC2ImagePreset struct {
	ID                string `json:"id"`
	Label             string `json:"label"`
	Description       string `json:"description"`
	AmiID             string `json:"amiId"`
	Architecture      string `json:"architecture"`
	Platform          string `json:"platform"`
	RootDeviceName    string `json:"rootDeviceName"`
	RootVolumeSizeGiB int32  `json:"rootVolumeSizeGiB"`
	RootVolumeType    string `json:"rootVolumeType"`
}

type awsEC2InstanceTypeOption struct {
	Value        string  `json:"value"`
	Label        string  `json:"label"`
	Summary      string  `json:"summary"`
	Architecture string  `json:"architecture"`
	HourlyPrice  float64 `json:"hourlyPriceUSD,omitempty"`
}

type awsEC2KeyPairOption struct {
	KeyName     string `json:"keyName"`
	KeyType     string `json:"keyType"`
	Fingerprint string `json:"fingerprint"`
}

type awsEC2VpcOption struct {
	VpcID     string `json:"vpcId"`
	Name      string `json:"name"`
	CidrBlock string `json:"cidrBlock"`
	IsDefault bool   `json:"isDefault"`
}

type awsEC2SubnetOption struct {
	SubnetID            string `json:"subnetId"`
	VpcID               string `json:"vpcId"`
	Name                string `json:"name"`
	AvailabilityZone    string `json:"availabilityZone"`
	CidrBlock           string `json:"cidrBlock"`
	MapPublicIPOnLaunch bool   `json:"mapPublicIpOnLaunch"`
}

type awsEC2SecurityGroupOption struct {
	GroupID     string `json:"groupId"`
	VpcID       string `json:"vpcId"`
	GroupName   string `json:"groupName"`
	Description string `json:"description"`
}

type awsEC2LaunchOptions struct {
	Connection          awsConnectionSummary        `json:"connection"`
	Region              string                      `json:"region"`
	ImagePresets        []awsEC2ImagePreset         `json:"imagePresets"`
	InstanceTypes       []awsEC2InstanceTypeOption  `json:"instanceTypes"`
	KeyPairs            []awsEC2KeyPairOption       `json:"keyPairs"`
	Vpcs                []awsEC2VpcOption           `json:"vpcs"`
	Subnets             []awsEC2SubnetOption        `json:"subnets"`
	SecurityGroups      []awsEC2SecurityGroupOption `json:"securityGroups"`
	MissingRequirements []string                    `json:"missingRequirements"`
	Warnings            []string                    `json:"warnings"`
}

type awsEC2LaunchTag struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

type awsEC2LaunchRequest struct {
	AccountID           string            `json:"accountId"`
	ConnectionID        string            `json:"connectionId"`
	Name                string            `json:"name"`
	ImagePresetID       string            `json:"imagePresetId"`
	CustomAmiID         string            `json:"customAmiId"`
	InstanceType        string            `json:"instanceType"`
	KeyName             string            `json:"keyName"`
	VpcID               string            `json:"vpcId"`
	SubnetID            string            `json:"subnetId"`
	SecurityGroupIDs    []string          `json:"securityGroupIds"`
	AssignPublicIP      *bool             `json:"assignPublicIp"`
	RootVolumeSizeGiB   *int32            `json:"rootVolumeSizeGiB"`
	RootVolumeType      string            `json:"rootVolumeType"`
	DeleteOnTermination *bool             `json:"deleteOnTermination"`
	AdditionalTags      []awsEC2LaunchTag `json:"additionalTags"`
}

type awsEC2LaunchReviewSummary struct {
	Name                string            `json:"name"`
	Region              string            `json:"region"`
	ImageLabel          string            `json:"imageLabel"`
	ResolvedAmiID       string            `json:"resolvedAmiId"`
	InstanceType        string            `json:"instanceType"`
	KeyName             string            `json:"keyName"`
	VpcID               string            `json:"vpcId"`
	SubnetID            string            `json:"subnetId"`
	SecurityGroupIDs    []string          `json:"securityGroupIds"`
	AssignPublicIP      bool              `json:"assignPublicIp"`
	RootVolumeSizeGiB   int32             `json:"rootVolumeSizeGiB"`
	RootVolumeType      string            `json:"rootVolumeType"`
	DeleteOnTermination bool              `json:"deleteOnTermination"`
	Tags                []awsEC2LaunchTag `json:"tags"`
}

type awsEC2LaunchValidationResult struct {
	Connection awsConnectionSummary      `json:"connection"`
	Region     string                    `json:"region"`
	Warnings   []string                  `json:"warnings"`
	Summary    awsEC2LaunchReviewSummary `json:"summary"`
}

type awsEC2LaunchResult struct {
	ReservationID string                `json:"reservationId"`
	InstanceID    string                `json:"instanceId"`
	Instance      awsEC2InstanceSummary `json:"instance"`
}

type awsEC2ResolvedImage struct {
	Label               string
	AmiID               string
	RootDeviceName      string
	RootVolumeSizeGiB   int32
	RootVolumeType      string
	DeleteOnTermination bool
}

type awsEC2LaunchPrepared struct {
	client     *ec2.Client
	validation awsEC2LaunchValidationResult
	runInput   ec2.RunInstancesInput
}

type awsEC2ImagePresetSeed struct {
	ID             string
	Label          string
	Description    string
	Owners         []string
	NamePattern    string
	Platform       string
	Architecture   string
	RootVolumeType string
}

var awsEC2PresetSeeds = []awsEC2ImagePresetSeed{
	{
		ID:             "al2023-x86_64",
		Label:          "Amazon Linux 2023 (x86_64)",
		Description:    "Amazon Linux 2023, x86_64, latest public AMI.",
		Owners:         []string{"amazon"},
		NamePattern:    "al2023-ami-2023.*-x86_64",
		Platform:       "Linux/UNIX",
		Architecture:   "x86_64",
		RootVolumeType: "gp3",
	},
	{
		ID:             "al2023-arm64",
		Label:          "Amazon Linux 2023 (ARM64)",
		Description:    "Amazon Linux 2023, ARM64, latest public AMI.",
		Owners:         []string{"amazon"},
		NamePattern:    "al2023-ami-2023.*-arm64",
		Platform:       "Linux/UNIX",
		Architecture:   "arm64",
		RootVolumeType: "gp3",
	},
	{
		ID:             "ubuntu-24-04-x86_64",
		Label:          "Ubuntu 24.04 LTS (x86_64)",
		Description:    "Ubuntu 24.04 LTS, x86_64, latest public server AMI.",
		Owners:         []string{"099720109477"},
		NamePattern:    "ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*",
		Platform:       "Linux/UNIX",
		Architecture:   "x86_64",
		RootVolumeType: "gp3",
	},
	{
		ID:             "ubuntu-24-04-arm64",
		Label:          "Ubuntu 24.04 LTS (ARM64)",
		Description:    "Ubuntu 24.04 LTS, ARM64, latest public server AMI.",
		Owners:         []string{"099720109477"},
		NamePattern:    "ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-arm64-server-*",
		Platform:       "Linux/UNIX",
		Architecture:   "arm64",
		RootVolumeType: "gp3",
	},
}

var awsEC2RecommendedInstanceTypes = []awsEC2InstanceTypeOption{
	{Value: "t4g.nano", Label: "t4g.nano", Summary: "ARM / Graviton2, 2 vCPU, 0.5 GiB RAM", Architecture: "arm64", HourlyPrice: 0.0042},
	{Value: "t4g.micro", Label: "t4g.micro", Summary: "ARM / Graviton2, 2 vCPU, 1 GiB RAM", Architecture: "arm64", HourlyPrice: 0.0084},
	{Value: "t4g.small", Label: "t4g.small", Summary: "ARM / Graviton2, 2 vCPU, 2 GiB RAM", Architecture: "arm64", HourlyPrice: 0.0168},
	{Value: "t4g.medium", Label: "t4g.medium", Summary: "ARM / Graviton2, 2 vCPU, 4 GiB RAM", Architecture: "arm64", HourlyPrice: 0.0336},
	{Value: "t3.micro", Label: "t3.micro", Summary: "x86_64, 2 vCPU, 1 GiB RAM", Architecture: "x86_64", HourlyPrice: 0.0104},
	{Value: "t3.small", Label: "t3.small", Summary: "x86_64, 2 vCPU, 2 GiB RAM", Architecture: "x86_64", HourlyPrice: 0.0208},
	{Value: "t3.medium", Label: "t3.medium", Summary: "x86_64, 2 vCPU, 4 GiB RAM", Architecture: "x86_64", HourlyPrice: 0.0416},
	{Value: "t3.large", Label: "t3.large", Summary: "x86_64, 2 vCPU, 8 GiB RAM", Architecture: "x86_64", HourlyPrice: 0.0832},
}

var awsListEC2Instances = func(ctx context.Context, connection awsConnectionSecretState) ([]awsEC2InstanceSummary, error) {
	client, err := awsNewEC2Client(connection)
	if err != nil {
		return nil, err
	}

	paginator := ec2.NewDescribeInstancesPaginator(client, &ec2.DescribeInstancesInput{})
	instances := make([]awsEC2InstanceSummary, 0)
	for paginator.HasMorePages() {
		page, pageErr := paginator.NextPage(ctx)
		if pageErr != nil {
			return nil, pageErr
		}

		for _, reservation := range page.Reservations {
			for _, instance := range reservation.Instances {
				instances = append(instances, summarizeAWSEC2Instance(connection, instance))
			}
		}
	}

	return instances, nil
}

var awsLoadEC2LaunchOptions = func(ctx context.Context, connection awsConnectionSecretState) (awsEC2LaunchOptions, error) {
	client, err := awsNewEC2Client(connection)
	if err != nil {
		return awsEC2LaunchOptions{}, err
	}

	presets, warnings, err := awsResolveEC2ImagePresets(ctx, client)
	if err != nil {
		return awsEC2LaunchOptions{}, err
	}

	keyPairsOutput, err := client.DescribeKeyPairs(ctx, &ec2.DescribeKeyPairsInput{})
	if err != nil {
		return awsEC2LaunchOptions{}, err
	}
	vpcsOutput, err := client.DescribeVpcs(ctx, &ec2.DescribeVpcsInput{})
	if err != nil {
		return awsEC2LaunchOptions{}, err
	}
	subnetsOutput, err := client.DescribeSubnets(ctx, &ec2.DescribeSubnetsInput{})
	if err != nil {
		return awsEC2LaunchOptions{}, err
	}
	securityGroupsOutput, err := client.DescribeSecurityGroups(ctx, &ec2.DescribeSecurityGroupsInput{})
	if err != nil {
		return awsEC2LaunchOptions{}, err
	}

	keyPairs := summarizeAWSEC2KeyPairs(keyPairsOutput.KeyPairs)
	vpcs := summarizeAWSEC2Vpcs(vpcsOutput.Vpcs)
	subnets := summarizeAWSEC2Subnets(subnetsOutput.Subnets)
	securityGroups := summarizeAWSEC2SecurityGroups(securityGroupsOutput.SecurityGroups)
	missingRequirements := buildAWSEC2MissingRequirements(strings.TrimSpace(connection.PrimaryRegion), presets, keyPairs, vpcs, subnets, securityGroups)

	return awsEC2LaunchOptions{
		Connection:          summarizeAWSConnection(connection),
		Region:              strings.TrimSpace(connection.PrimaryRegion),
		ImagePresets:        presets,
		InstanceTypes:       append([]awsEC2InstanceTypeOption(nil), awsEC2RecommendedInstanceTypes...),
		KeyPairs:            keyPairs,
		Vpcs:                vpcs,
		Subnets:             subnets,
		SecurityGroups:      securityGroups,
		MissingRequirements: missingRequirements,
		Warnings:            warnings,
	}, nil
}

var awsValidateEC2LaunchDraft = func(ctx context.Context, connection awsConnectionSecretState, req awsEC2LaunchRequest) (awsEC2LaunchValidationResult, error) {
	prepared, err := prepareAWSEC2Launch(ctx, connection, req)
	if err != nil {
		return awsEC2LaunchValidationResult{}, err
	}

	prepared.runInput.DryRun = aws.Bool(true)
	_, err = prepared.client.RunInstances(ctx, &prepared.runInput)
	if err != nil && !isAWSDryRunSuccess(err) {
		return awsEC2LaunchValidationResult{}, err
	}

	return prepared.validation, nil
}

var awsLaunchEC2Instance = func(ctx context.Context, connection awsConnectionSecretState, req awsEC2LaunchRequest) (awsEC2LaunchResult, error) {
	prepared, err := prepareAWSEC2Launch(ctx, connection, req)
	if err != nil {
		return awsEC2LaunchResult{}, err
	}

	output, err := prepared.client.RunInstances(ctx, &prepared.runInput)
	if err != nil {
		return awsEC2LaunchResult{}, err
	}

	if len(output.Instances) == 0 {
		return awsEC2LaunchResult{}, errors.New("aws-ec2-launch-failed")
	}

	instance := output.Instances[0]
	return awsEC2LaunchResult{
		ReservationID: strings.TrimSpace(aws.ToString(output.ReservationId)),
		InstanceID:    strings.TrimSpace(aws.ToString(instance.InstanceId)),
		Instance:      summarizeAWSEC2Instance(connection, instance),
	}, nil
}

func handleAWSEC2Instances(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	connectionID := sanitizeIDToken(r.URL.Query().Get("connectionId"))
	if connectionID == "" {
		writeError(w, http.StatusBadRequest, "aws-connection-id-invalid")
		return
	}

	connection, err := readAWSEC2Connection(r.Context(), encryptedStore, accountID, connectionID, false)
	if err != nil {
		writeAWSEC2Error(w, err)
		return
	}

	timeoutCtx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()

	instances, listErr := awsListEC2Instances(timeoutCtx, connection)
	if listErr != nil {
		writeAWSEC2Error(w, listErr)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"connection": summarizeAWSConnection(connection),
		"instances":  instances,
		"count":      len(instances),
	})
}

func handleAWSEC2LaunchOptions(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	accountID := sanitizeIDToken(r.URL.Query().Get("accountId"))
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	connectionID := sanitizeIDToken(r.URL.Query().Get("connectionId"))
	if connectionID == "" {
		writeError(w, http.StatusBadRequest, "aws-connection-id-invalid")
		return
	}

	connection, err := readAWSEC2Connection(r.Context(), encryptedStore, accountID, connectionID, true)
	if err != nil {
		writeAWSEC2Error(w, err)
		return
	}

	timeoutCtx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()

	options, optionsErr := awsLoadEC2LaunchOptions(timeoutCtx, connection)
	if optionsErr != nil {
		writeAWSEC2Error(w, optionsErr)
		return
	}

	writeJSON(w, http.StatusOK, options)
}

func handleAWSEC2LaunchValidate(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	req, err := decodeAWSEC2LaunchRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	accountID := sanitizeIDToken(req.AccountID)
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	connectionID := sanitizeIDToken(req.ConnectionID)
	if connectionID == "" {
		writeError(w, http.StatusBadRequest, "aws-connection-id-invalid")
		return
	}

	connection, connErr := readAWSEC2Connection(r.Context(), encryptedStore, accountID, connectionID, true)
	if connErr != nil {
		writeAWSEC2Error(w, connErr)
		return
	}

	timeoutCtx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()

	validation, validateErr := awsValidateEC2LaunchDraft(timeoutCtx, connection, req)
	if validateErr != nil {
		writeAWSEC2Error(w, validateErr)
		return
	}

	writeJSON(w, http.StatusOK, validation)
}

func handleAWSEC2Launch(w http.ResponseWriter, r *http.Request, encryptedStore *store.Store) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method-not-allowed")
		return
	}

	req, err := decodeAWSEC2LaunchRequest(r.Body)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid-json-body")
		return
	}

	accountID := sanitizeIDToken(req.AccountID)
	if accountID == "" {
		writeError(w, http.StatusBadRequest, "account-id-required")
		return
	}

	connectionID := sanitizeIDToken(req.ConnectionID)
	if connectionID == "" {
		writeError(w, http.StatusBadRequest, "aws-connection-id-invalid")
		return
	}

	connection, connErr := readAWSEC2Connection(r.Context(), encryptedStore, accountID, connectionID, true)
	if connErr != nil {
		writeAWSEC2Error(w, connErr)
		return
	}

	timeoutCtx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()

	result, launchErr := awsLaunchEC2Instance(timeoutCtx, connection, req)
	if launchErr != nil {
		writeAWSEC2Error(w, launchErr)
		return
	}

	writeJSON(w, http.StatusCreated, result)
}

func prepareAWSEC2Launch(ctx context.Context, connection awsConnectionSecretState, req awsEC2LaunchRequest) (awsEC2LaunchPrepared, error) {
	options, err := awsLoadEC2LaunchOptions(ctx, connection)
	if err != nil {
		return awsEC2LaunchPrepared{}, err
	}

	client, err := awsNewEC2Client(connection)
	if err != nil {
		return awsEC2LaunchPrepared{}, err
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		return awsEC2LaunchPrepared{}, errAWSEC2NameRequired
	}

	instanceType := strings.TrimSpace(req.InstanceType)
	if instanceType == "" {
		return awsEC2LaunchPrepared{}, errAWSEC2InstanceTypeRequired
	}

	keyName := strings.TrimSpace(req.KeyName)
	if keyName == "" {
		return awsEC2LaunchPrepared{}, errAWSEC2KeyPairRequired
	}
	if !awsEC2KeyPairExists(options.KeyPairs, keyName) {
		return awsEC2LaunchPrepared{}, errAWSEC2InvalidKeyPair
	}

	vpcID := strings.TrimSpace(req.VpcID)
	if vpcID == "" {
		return awsEC2LaunchPrepared{}, errAWSEC2VPCRequired
	}
	if !awsEC2VpcExists(options.Vpcs, vpcID) {
		return awsEC2LaunchPrepared{}, errAWSEC2InvalidVPC
	}

	subnetID := strings.TrimSpace(req.SubnetID)
	if subnetID == "" {
		return awsEC2LaunchPrepared{}, errAWSEC2SubnetRequired
	}
	subnet, ok := awsEC2FindSubnet(options.Subnets, subnetID)
	if !ok {
		return awsEC2LaunchPrepared{}, errAWSEC2InvalidSubnet
	}
	if subnet.VpcID != vpcID {
		return awsEC2LaunchPrepared{}, errAWSEC2InvalidSubnet
	}

	securityGroupIDs := normalizeAWSEC2SecurityGroupIDs(req.SecurityGroupIDs)
	if len(securityGroupIDs) == 0 {
		return awsEC2LaunchPrepared{}, errAWSEC2SecurityGroupRequired
	}
	for _, groupID := range securityGroupIDs {
		securityGroup, found := awsEC2FindSecurityGroup(options.SecurityGroups, groupID)
		if !found || securityGroup.VpcID != vpcID {
			return awsEC2LaunchPrepared{}, errAWSEC2InvalidSecurityGroup
		}
	}

	var resolvedImage awsEC2ResolvedImage
	customAmiID := strings.TrimSpace(req.CustomAmiID)
	if customAmiID != "" {
		resolvedImage, err = awsResolveCustomEC2Image(ctx, client, customAmiID)
		if err != nil {
			return awsEC2LaunchPrepared{}, err
		}
	} else {
		imagePresetID := strings.TrimSpace(req.ImagePresetID)
		if imagePresetID == "" {
			return awsEC2LaunchPrepared{}, errAWSEC2AMIRequired
		}

		preset, found := awsEC2FindImagePreset(options.ImagePresets, imagePresetID)
		if !found {
			return awsEC2LaunchPrepared{}, errAWSEC2ImagePresetUnavailable
		}
		resolvedImage = awsEC2ResolvedImage{
			Label:               preset.Label,
			AmiID:               preset.AmiID,
			RootDeviceName:      preset.RootDeviceName,
			RootVolumeSizeGiB:   preset.RootVolumeSizeGiB,
			RootVolumeType:      preset.RootVolumeType,
			DeleteOnTermination: true,
		}
	}

	rootVolumeSizeGiB := resolvedImage.RootVolumeSizeGiB
	if req.RootVolumeSizeGiB != nil && *req.RootVolumeSizeGiB > 0 {
		rootVolumeSizeGiB = *req.RootVolumeSizeGiB
	}

	rootVolumeType := strings.TrimSpace(req.RootVolumeType)
	if rootVolumeType == "" {
		rootVolumeType = resolvedImage.RootVolumeType
	}
	if rootVolumeType == "" {
		rootVolumeType = "gp3"
	}

	deleteOnTermination := resolvedImage.DeleteOnTermination
	if req.DeleteOnTermination != nil {
		deleteOnTermination = *req.DeleteOnTermination
	}

	assignPublicIP := req.AssignPublicIP != nil && *req.AssignPublicIP
	tags := normalizeAWSEC2Tags(name, req.AdditionalTags)

	runInput := ec2.RunInstancesInput{
		ImageId:      aws.String(resolvedImage.AmiID),
		InstanceType: ec2types.InstanceType(instanceType),
		KeyName:      aws.String(keyName),
		MinCount:     aws.Int32(1),
		MaxCount:     aws.Int32(1),
		NetworkInterfaces: []ec2types.InstanceNetworkInterfaceSpecification{
			{
				DeviceIndex:              aws.Int32(0),
				SubnetId:                 aws.String(subnetID),
				Groups:                   append([]string(nil), securityGroupIDs...),
				AssociatePublicIpAddress: aws.Bool(assignPublicIP),
				DeleteOnTermination:      aws.Bool(true),
			},
		},
		TagSpecifications: []ec2types.TagSpecification{
			{
				ResourceType: ec2types.ResourceTypeInstance,
				Tags:         toAWSEC2Tags(tags),
			},
		},
	}

	if strings.TrimSpace(resolvedImage.RootDeviceName) != "" {
		runInput.BlockDeviceMappings = []ec2types.BlockDeviceMapping{
			{
				DeviceName: aws.String(resolvedImage.RootDeviceName),
				Ebs: &ec2types.EbsBlockDevice{
					VolumeSize:          aws.Int32(rootVolumeSizeGiB),
					VolumeType:          ec2types.VolumeType(rootVolumeType),
					DeleteOnTermination: aws.Bool(deleteOnTermination),
				},
			},
		}
	}

	return awsEC2LaunchPrepared{
		client: client,
		validation: awsEC2LaunchValidationResult{
			Connection: summarizeAWSConnection(connection),
			Region:     strings.TrimSpace(connection.PrimaryRegion),
			Warnings:   append([]string(nil), options.Warnings...),
			Summary: awsEC2LaunchReviewSummary{
				Name:                name,
				Region:              strings.TrimSpace(connection.PrimaryRegion),
				ImageLabel:          resolvedImage.Label,
				ResolvedAmiID:       resolvedImage.AmiID,
				InstanceType:        instanceType,
				KeyName:             keyName,
				VpcID:               vpcID,
				SubnetID:            subnetID,
				SecurityGroupIDs:    append([]string(nil), securityGroupIDs...),
				AssignPublicIP:      assignPublicIP,
				RootVolumeSizeGiB:   rootVolumeSizeGiB,
				RootVolumeType:      rootVolumeType,
				DeleteOnTermination: deleteOnTermination,
				Tags:                append([]awsEC2LaunchTag(nil), tags...),
			},
		},
		runInput: runInput,
	}, nil
}

func readAWSEC2Connection(ctx context.Context, encryptedStore *store.Store, accountID string, connectionID string, requireValidated bool) (awsConnectionSecretState, error) {
	state, _, err := readAWSConnectionsState(ctx, encryptedStore, accountID)
	if err != nil {
		return awsConnectionSecretState{}, errors.New("aws-connections-read-failed")
	}

	index := findAWSConnectionIndex(state.Connections, connectionID)
	if index < 0 {
		return awsConnectionSecretState{}, errors.New("aws-connection-not-found")
	}

	connection := state.Connections[index]
	if requireValidated && connection.ConnectionStatus != awsConnectionStatusValid {
		return awsConnectionSecretState{}, errAWSEC2ConnectionNotValidated
	}

	return connection, nil
}

func awsNewEC2Client(connection awsConnectionSecretState) (*ec2.Client, error) {
	cfg, err := awsEC2ConfigForConnection(connection)
	if err != nil {
		return nil, err
	}
	return ec2.NewFromConfig(cfg), nil
}

func awsEC2ConfigForConnection(connection awsConnectionSecretState) (aws.Config, error) {
	region := strings.ToLower(strings.TrimSpace(connection.PrimaryRegion))
	if region == "" {
		return aws.Config{}, errAWSRegionRequired
	}

	accessKeyID := strings.TrimSpace(connection.Credentials.AccessKeyID)
	secretAccessKey := strings.TrimSpace(connection.Credentials.SecretAccessKey)
	if accessKeyID == "" || secretAccessKey == "" {
		return aws.Config{}, errors.New("missing-static-credentials")
	}

	return aws.Config{
		Region: region,
		Credentials: aws.NewCredentialsCache(credentials.NewStaticCredentialsProvider(
			accessKeyID,
			secretAccessKey,
			"",
		)),
	}, nil
}

func awsResolveEC2ImagePresets(ctx context.Context, client *ec2.Client) ([]awsEC2ImagePreset, []string, error) {
	presets := make([]awsEC2ImagePreset, 0, len(awsEC2PresetSeeds))
	warnings := make([]string, 0)
	for _, seed := range awsEC2PresetSeeds {
		preset, err := awsResolveEC2ImagePreset(ctx, client, seed)
		if err != nil {
			if errors.Is(err, errAWSEC2InvalidAMI) {
				warnings = append(warnings, seed.Label+" preset is not available in this region right now.")
				continue
			}
			return nil, nil, err
		}
		presets = append(presets, preset)
	}
	return presets, warnings, nil
}

func awsResolveEC2ImagePreset(ctx context.Context, client *ec2.Client, seed awsEC2ImagePresetSeed) (awsEC2ImagePreset, error) {
	output, err := client.DescribeImages(ctx, &ec2.DescribeImagesInput{
		Owners: seed.Owners,
		Filters: []ec2types.Filter{
			{Name: aws.String("name"), Values: []string{seed.NamePattern}},
			{Name: aws.String("architecture"), Values: []string{seed.Architecture}},
			{Name: aws.String("state"), Values: []string{"available"}},
			{Name: aws.String("root-device-type"), Values: []string{"ebs"}},
		},
	})
	if err != nil {
		return awsEC2ImagePreset{}, err
	}
	if len(output.Images) == 0 {
		return awsEC2ImagePreset{}, errAWSEC2InvalidAMI
	}

	sort.Slice(output.Images, func(left int, right int) bool {
		return strings.TrimSpace(aws.ToString(output.Images[left].CreationDate)) > strings.TrimSpace(aws.ToString(output.Images[right].CreationDate))
	})

	image := output.Images[0]
	rootDeviceName, rootVolumeSizeGiB, rootVolumeType, _ := awsResolveEC2RootVolumeDefaults(image)
	if rootVolumeType == "" {
		rootVolumeType = seed.RootVolumeType
	}
	if rootVolumeType == "" {
		rootVolumeType = "gp3"
	}

	return awsEC2ImagePreset{
		ID:                seed.ID,
		Label:             seed.Label,
		Description:       seed.Description,
		AmiID:             strings.TrimSpace(aws.ToString(image.ImageId)),
		Architecture:      strings.TrimSpace(string(image.Architecture)),
		Platform:          strings.TrimSpace(aws.ToString(image.PlatformDetails)),
		RootDeviceName:    rootDeviceName,
		RootVolumeSizeGiB: rootVolumeSizeGiB,
		RootVolumeType:    rootVolumeType,
	}, nil
}

func awsResolveCustomEC2Image(ctx context.Context, client *ec2.Client, imageID string) (awsEC2ResolvedImage, error) {
	trimmedImageID := strings.TrimSpace(strings.ToLower(imageID))
	if trimmedImageID == "" {
		return awsEC2ResolvedImage{}, errAWSEC2AMIRequired
	}

	output, err := client.DescribeImages(ctx, &ec2.DescribeImagesInput{
		ImageIds: []string{trimmedImageID},
	})
	if err != nil {
		return awsEC2ResolvedImage{}, err
	}
	if len(output.Images) == 0 {
		return awsEC2ResolvedImage{}, errAWSEC2InvalidAMI
	}

	image := output.Images[0]
	rootDeviceName, rootVolumeSizeGiB, rootVolumeType, deleteOnTermination := awsResolveEC2RootVolumeDefaults(image)
	if rootVolumeType == "" {
		rootVolumeType = "gp3"
	}

	label := strings.TrimSpace(aws.ToString(image.Name))
	if label == "" {
		label = trimmedImageID
	}

	return awsEC2ResolvedImage{
		Label:               label,
		AmiID:               strings.TrimSpace(aws.ToString(image.ImageId)),
		RootDeviceName:      rootDeviceName,
		RootVolumeSizeGiB:   rootVolumeSizeGiB,
		RootVolumeType:      rootVolumeType,
		DeleteOnTermination: deleteOnTermination,
	}, nil
}

func awsResolveEC2RootVolumeDefaults(image ec2types.Image) (string, int32, string, bool) {
	rootDeviceName := strings.TrimSpace(aws.ToString(image.RootDeviceName))
	for _, mapping := range image.BlockDeviceMappings {
		if rootDeviceName != "" && strings.TrimSpace(aws.ToString(mapping.DeviceName)) != rootDeviceName {
			continue
		}
		if mapping.Ebs == nil {
			continue
		}
		volumeSize := int32(8)
		if mapping.Ebs.VolumeSize != nil && *mapping.Ebs.VolumeSize > 0 {
			volumeSize = *mapping.Ebs.VolumeSize
		}
		volumeType := strings.TrimSpace(string(mapping.Ebs.VolumeType))
		deleteOnTermination := mapping.Ebs.DeleteOnTermination == nil || *mapping.Ebs.DeleteOnTermination
		return rootDeviceName, volumeSize, volumeType, deleteOnTermination
	}

	return rootDeviceName, 8, "gp3", true
}

func summarizeAWSEC2KeyPairs(items []ec2types.KeyPairInfo) []awsEC2KeyPairOption {
	rows := make([]awsEC2KeyPairOption, 0, len(items))
	for _, item := range items {
		keyName := strings.TrimSpace(aws.ToString(item.KeyName))
		if keyName == "" {
			continue
		}
		rows = append(rows, awsEC2KeyPairOption{
			KeyName:     keyName,
			KeyType:     strings.TrimSpace(string(item.KeyType)),
			Fingerprint: strings.TrimSpace(aws.ToString(item.KeyFingerprint)),
		})
	}
	sort.Slice(rows, func(left int, right int) bool {
		return rows[left].KeyName < rows[right].KeyName
	})
	return rows
}

func summarizeAWSEC2Vpcs(items []ec2types.Vpc) []awsEC2VpcOption {
	rows := make([]awsEC2VpcOption, 0, len(items))
	for _, item := range items {
		vpcID := strings.TrimSpace(aws.ToString(item.VpcId))
		if vpcID == "" {
			continue
		}
		rows = append(rows, awsEC2VpcOption{
			VpcID:     vpcID,
			Name:      formatAWSEC2OptionName(findAWSTagValue(item.Tags, "Name"), vpcID),
			CidrBlock: strings.TrimSpace(aws.ToString(item.CidrBlock)),
			IsDefault: item.IsDefault != nil && *item.IsDefault,
		})
	}
	sort.Slice(rows, func(left int, right int) bool {
		if rows[left].IsDefault != rows[right].IsDefault {
			return rows[left].IsDefault
		}
		return rows[left].VpcID < rows[right].VpcID
	})
	return rows
}

func summarizeAWSEC2Subnets(items []ec2types.Subnet) []awsEC2SubnetOption {
	rows := make([]awsEC2SubnetOption, 0, len(items))
	for _, item := range items {
		subnetID := strings.TrimSpace(aws.ToString(item.SubnetId))
		vpcID := strings.TrimSpace(aws.ToString(item.VpcId))
		if subnetID == "" || vpcID == "" {
			continue
		}
		rows = append(rows, awsEC2SubnetOption{
			SubnetID:            subnetID,
			VpcID:               vpcID,
			Name:                formatAWSEC2OptionName(findAWSTagValue(item.Tags, "Name"), subnetID),
			AvailabilityZone:    strings.TrimSpace(aws.ToString(item.AvailabilityZone)),
			CidrBlock:           strings.TrimSpace(aws.ToString(item.CidrBlock)),
			MapPublicIPOnLaunch: item.MapPublicIpOnLaunch != nil && *item.MapPublicIpOnLaunch,
		})
	}
	sort.Slice(rows, func(left int, right int) bool {
		if rows[left].VpcID != rows[right].VpcID {
			return rows[left].VpcID < rows[right].VpcID
		}
		if rows[left].AvailabilityZone != rows[right].AvailabilityZone {
			return rows[left].AvailabilityZone < rows[right].AvailabilityZone
		}
		return rows[left].SubnetID < rows[right].SubnetID
	})
	return rows
}

func summarizeAWSEC2SecurityGroups(items []ec2types.SecurityGroup) []awsEC2SecurityGroupOption {
	rows := make([]awsEC2SecurityGroupOption, 0, len(items))
	for _, item := range items {
		groupID := strings.TrimSpace(aws.ToString(item.GroupId))
		vpcID := strings.TrimSpace(aws.ToString(item.VpcId))
		if groupID == "" || vpcID == "" {
			continue
		}
		rows = append(rows, awsEC2SecurityGroupOption{
			GroupID:     groupID,
			VpcID:       vpcID,
			GroupName:   formatAWSEC2OptionName(strings.TrimSpace(aws.ToString(item.GroupName)), groupID),
			Description: strings.TrimSpace(aws.ToString(item.Description)),
		})
	}
	sort.Slice(rows, func(left int, right int) bool {
		if rows[left].VpcID != rows[right].VpcID {
			return rows[left].VpcID < rows[right].VpcID
		}
		return rows[left].GroupName < rows[right].GroupName
	})
	return rows
}

func buildAWSEC2MissingRequirements(region string, presets []awsEC2ImagePreset, keyPairs []awsEC2KeyPairOption, vpcs []awsEC2VpcOption, subnets []awsEC2SubnetOption, securityGroups []awsEC2SecurityGroupOption) []string {
	messages := make([]string, 0)
	if len(presets) == 0 {
		messages = append(messages, "No supported AMI presets are currently available in "+region+".")
	}
	if len(keyPairs) == 0 {
		messages = append(messages, "Create at least one EC2 key pair in "+region+" before launching an instance.")
	}
	if len(vpcs) == 0 {
		messages = append(messages, "Create a VPC in "+region+" before launching an instance.")
	}
	if len(subnets) == 0 {
		messages = append(messages, "Create at least one subnet in "+region+" before launching an instance.")
	}
	if len(securityGroups) == 0 {
		messages = append(messages, "Create at least one security group in "+region+" before launching an instance.")
	}
	return messages
}

func awsEC2FindImagePreset(items []awsEC2ImagePreset, id string) (awsEC2ImagePreset, bool) {
	for _, item := range items {
		if item.ID == id {
			return item, true
		}
	}
	return awsEC2ImagePreset{}, false
}

func awsEC2KeyPairExists(items []awsEC2KeyPairOption, keyName string) bool {
	for _, item := range items {
		if item.KeyName == keyName {
			return true
		}
	}
	return false
}

func awsEC2VpcExists(items []awsEC2VpcOption, vpcID string) bool {
	for _, item := range items {
		if item.VpcID == vpcID {
			return true
		}
	}
	return false
}

func awsEC2FindSubnet(items []awsEC2SubnetOption, subnetID string) (awsEC2SubnetOption, bool) {
	for _, item := range items {
		if item.SubnetID == subnetID {
			return item, true
		}
	}
	return awsEC2SubnetOption{}, false
}

func awsEC2FindSecurityGroup(items []awsEC2SecurityGroupOption, groupID string) (awsEC2SecurityGroupOption, bool) {
	for _, item := range items {
		if item.GroupID == groupID {
			return item, true
		}
	}
	return awsEC2SecurityGroupOption{}, false
}

func normalizeAWSEC2SecurityGroupIDs(values []string) []string {
	normalized := make([]string, 0, len(values))
	seen := make(map[string]struct{})
	for _, value := range values {
		trimmed := strings.TrimSpace(strings.ToLower(value))
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		normalized = append(normalized, trimmed)
	}
	return normalized
}

func normalizeAWSEC2Tags(name string, additionalTags []awsEC2LaunchTag) []awsEC2LaunchTag {
	tags := []awsEC2LaunchTag{
		{Key: "Name", Value: name},
	}
	indexByKey := map[string]int{
		"name": 0,
	}
	for _, tag := range additionalTags {
		key := strings.TrimSpace(tag.Key)
		if key == "" {
			continue
		}
		value := strings.TrimSpace(tag.Value)
		lowerKey := strings.ToLower(key)
		if lowerKey == "name" {
			continue
		}
		if existingIndex, exists := indexByKey[lowerKey]; exists {
			tags[existingIndex].Value = value
			continue
		}
		indexByKey[lowerKey] = len(tags)
		tags = append(tags, awsEC2LaunchTag{Key: key, Value: value})
	}
	return tags
}

func toAWSEC2Tags(tags []awsEC2LaunchTag) []ec2types.Tag {
	rows := make([]ec2types.Tag, 0, len(tags))
	for _, tag := range tags {
		key := strings.TrimSpace(tag.Key)
		if key == "" {
			continue
		}
		rows = append(rows, ec2types.Tag{
			Key:   aws.String(key),
			Value: aws.String(strings.TrimSpace(tag.Value)),
		})
	}
	return rows
}

func decodeAWSEC2LaunchRequest(body io.Reader) (awsEC2LaunchRequest, error) {
	var req awsEC2LaunchRequest
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		return awsEC2LaunchRequest{}, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return awsEC2LaunchRequest{}, errors.New("invalid trailing body")
	}
	return req, nil
}

func summarizeAWSEC2Instance(connection awsConnectionSecretState, instance ec2types.Instance) awsEC2InstanceSummary {
	launchTime := ""
	if instance.LaunchTime != nil {
		launchTime = instance.LaunchTime.UTC().Format(time.RFC3339Nano)
	}

	return awsEC2InstanceSummary{
		ConnectionID:     connection.ID,
		ConnectionLabel:  connection.Label,
		InstanceID:       strings.TrimSpace(aws.ToString(instance.InstanceId)),
		Name:             findAWSTagValue(instance.Tags, "Name"),
		State:            strings.TrimSpace(string(instanceStateName(instance.State))),
		InstanceType:     strings.TrimSpace(string(instance.InstanceType)),
		AvailabilityZone: strings.TrimSpace(instanceAvailabilityZone(instance.Placement)),
		PrivateIPAddress: strings.TrimSpace(aws.ToString(instance.PrivateIpAddress)),
		PublicIPAddress:  strings.TrimSpace(aws.ToString(instance.PublicIpAddress)),
		VpcID:            strings.TrimSpace(aws.ToString(instance.VpcId)),
		SubnetID:         strings.TrimSpace(aws.ToString(instance.SubnetId)),
		Architecture:     strings.TrimSpace(string(instance.Architecture)),
		Platform:         strings.TrimSpace(aws.ToString(instance.PlatformDetails)),
		LaunchTime:       launchTime,
	}
}

func instanceAvailabilityZone(placement *ec2types.Placement) string {
	if placement == nil {
		return ""
	}
	return aws.ToString(placement.AvailabilityZone)
}

func instanceStateName(state *ec2types.InstanceState) ec2types.InstanceStateName {
	if state == nil {
		return ""
	}
	return state.Name
}

func findAWSTagValue(tags []ec2types.Tag, key string) string {
	for _, tag := range tags {
		if strings.EqualFold(strings.TrimSpace(aws.ToString(tag.Key)), key) {
			return strings.TrimSpace(aws.ToString(tag.Value))
		}
	}
	return ""
}

func formatAWSEC2OptionName(primary string, fallback string) string {
	trimmedPrimary := strings.TrimSpace(primary)
	if trimmedPrimary != "" {
		return trimmedPrimary
	}
	return strings.TrimSpace(fallback)
}

func isAWSDryRunSuccess(err error) bool {
	var apiErr smithy.APIError
	return errors.As(err, &apiErr) && apiErr.ErrorCode() == "DryRunOperation"
}

func classifyAWSEC2Error(err error) string {
	if err == nil {
		return ""
	}

	switch {
	case errors.Is(err, errAWSEC2ConnectionNotValidated):
		return "aws-connection-not-validated"
	case errors.Is(err, errAWSEC2NameRequired):
		return "aws-name-required"
	case errors.Is(err, errAWSEC2AMIRequired):
		return "aws-ami-required"
	case errors.Is(err, errAWSEC2ImagePresetUnavailable):
		return "aws-image-preset-unavailable"
	case errors.Is(err, errAWSEC2InstanceTypeRequired):
		return "aws-instance-type-required"
	case errors.Is(err, errAWSEC2KeyPairRequired):
		return "aws-key-pair-required"
	case errors.Is(err, errAWSEC2VPCRequired):
		return "aws-vpc-required"
	case errors.Is(err, errAWSEC2SubnetRequired):
		return "aws-subnet-required"
	case errors.Is(err, errAWSEC2SecurityGroupRequired):
		return "aws-security-group-required"
	case errors.Is(err, errAWSEC2InvalidAMI):
		return "aws-invalid-ami"
	case errors.Is(err, errAWSEC2InvalidInstanceType):
		return "aws-invalid-instance-type"
	case errors.Is(err, errAWSEC2InvalidKeyPair):
		return "aws-invalid-key-pair"
	case errors.Is(err, errAWSEC2InvalidVPC):
		return "aws-invalid-vpc"
	case errors.Is(err, errAWSEC2InvalidSubnet):
		return "aws-invalid-subnet"
	case errors.Is(err, errAWSEC2InvalidSecurityGroup):
		return "aws-invalid-security-group"
	}

	message := strings.TrimSpace(err.Error())
	switch message {
	case "aws-connections-read-failed", "aws-connection-not-found", "aws-name-required":
		return message
	}

	var apiErr smithy.APIError
	if errors.As(err, &apiErr) {
		switch apiErr.ErrorCode() {
		case "InvalidAMIID.NotFound", "InvalidAMIId.NotFound", "InvalidAMIId.Malformed":
			return "aws-invalid-ami"
		case "InvalidKeyPair.NotFound":
			return "aws-invalid-key-pair"
		case "InvalidVpcID.NotFound":
			return "aws-invalid-vpc"
		case "InvalidSubnetID.NotFound", "InvalidSubnetID.Malformed":
			return "aws-invalid-subnet"
		case "InvalidGroup.NotFound", "InvalidGroupId.Malformed":
			return "aws-invalid-security-group"
		case "InvalidParameterValue", "InvalidInstanceAttributeValue":
			message := strings.ToLower(strings.TrimSpace(apiErr.ErrorMessage()))
			if strings.Contains(message, "instance type") {
				return "aws-invalid-instance-type"
			}
		}
	}

	return classifyAWSValidationError(err)
}

func writeAWSEC2Error(w http.ResponseWriter, err error) {
	code := classifyAWSEC2Error(err)
	status := http.StatusBadRequest
	switch code {
	case "aws-connections-read-failed":
		status = http.StatusInternalServerError
	case "aws-connection-not-found":
		status = http.StatusNotFound
	case "aws-connection-not-validated":
		status = http.StatusConflict
	case "aws-access-denied":
		status = http.StatusForbidden
	case "aws-validation-failed":
		status = http.StatusBadGateway
	}
	writeError(w, status, code)
}
