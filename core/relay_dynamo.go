package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	dynamodbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const (
	relayDDBDefaultPKAttr = "pk"
	relayDDBDefaultSKAttr = "sk"
	relayDDBTTLAttr       = "expiresAt"
	relayDDBUpdatedAtAttr = "updatedAt"
	relayDDBMessageAttr   = "message"
	relayDDBReceiptAttr   = "receiptHandle"
	relayDDBStaticSK      = "STATE"
	relayDDBDevicePrefix  = "DEVICE#"
	relayDDBChannelPrefix = "CHANNEL#"
	relayDDBIdempPrefix   = "IDEMP#"
	relayDDBInflightPrefx = "INFLIGHT#"
)

type relayDynamoStore struct {
	client *dynamodb.Client
	table  string
	pkAttr string
	skAttr string
}

func newRelayDynamoStoreFromEnv(awsCfg aws.Config) (*relayDynamoStore, error) {
	table := strings.TrimSpace(os.Getenv("LIFEHUB_RELAY_DDB_TABLE"))
	if table == "" {
		return nil, nil
	}

	pkAttr := strings.TrimSpace(os.Getenv("LIFEHUB_RELAY_DDB_PK_ATTR"))
	if pkAttr == "" {
		pkAttr = relayDDBDefaultPKAttr
	}
	skAttr := strings.TrimSpace(os.Getenv("LIFEHUB_RELAY_DDB_SK_ATTR"))
	if skAttr == "" {
		skAttr = relayDDBDefaultSKAttr
	}

	return &relayDynamoStore{
		client: dynamodb.NewFromConfig(awsCfg),
		table:  table,
		pkAttr: pkAttr,
		skAttr: skAttr,
	}, nil
}

func (d *relayDynamoStore) registerDevice(channelKey string, deviceID string) error {
	channel := strings.TrimSpace(channelKey)
	device := sanitizeIDToken(deviceID)
	if channel == "" || device == "" {
		return errors.New("invalid-relay-device")
	}

	updatedAt := time.Now().UTC().Format(time.RFC3339Nano)
	item := map[string]dynamodbtypes.AttributeValue{
		d.pkAttr:              &dynamodbtypes.AttributeValueMemberS{Value: relayDDBChannelPrefix + channel},
		d.skAttr:              &dynamodbtypes.AttributeValueMemberS{Value: relayDDBDevicePrefix + device},
		relayDDBUpdatedAtAttr: &dynamodbtypes.AttributeValueMemberS{Value: updatedAt},
	}
	_, err := d.client.PutItem(context.Background(), &dynamodb.PutItemInput{
		TableName: aws.String(d.table),
		Item:      item,
	})
	if err != nil {
		return fmt.Errorf("relay-ddb-register-device: %w", err)
	}
	return nil
}

func (d *relayDynamoStore) listChannelDevices(channelKey string) ([]string, error) {
	channel := strings.TrimSpace(channelKey)
	if channel == "" {
		return []string{}, nil
	}

	items := make([]string, 0)
	var startKey map[string]dynamodbtypes.AttributeValue
	for {
		output, err := d.client.Query(context.Background(), &dynamodb.QueryInput{
			TableName:              aws.String(d.table),
			KeyConditionExpression: aws.String("#pk = :pk AND begins_with(#sk, :skprefix)"),
			ExpressionAttributeNames: map[string]string{
				"#pk": d.pkAttr,
				"#sk": d.skAttr,
			},
			ExpressionAttributeValues: map[string]dynamodbtypes.AttributeValue{
				":pk":       &dynamodbtypes.AttributeValueMemberS{Value: relayDDBChannelPrefix + channel},
				":skprefix": &dynamodbtypes.AttributeValueMemberS{Value: relayDDBDevicePrefix},
			},
			ProjectionExpression: aws.String("#sk"),
			ExclusiveStartKey:    startKey,
		})
		if err != nil {
			return nil, fmt.Errorf("relay-ddb-list-devices: %w", err)
		}

		for _, item := range output.Items {
			rawSK, ok := item[d.skAttr]
			if !ok {
				continue
			}
			member, ok := rawSK.(*dynamodbtypes.AttributeValueMemberS)
			if !ok {
				continue
			}
			value := strings.TrimSpace(member.Value)
			if !strings.HasPrefix(value, relayDDBDevicePrefix) {
				continue
			}
			device := sanitizeIDToken(strings.TrimPrefix(value, relayDDBDevicePrefix))
			if device == "" {
				continue
			}
			items = append(items, device)
		}

		if len(output.LastEvaluatedKey) == 0 {
			break
		}
		startKey = output.LastEvaluatedKey
	}
	return items, nil
}

func (d *relayDynamoStore) getIdempotency(idempotencyKey string) (relaySyncMessage, bool, error) {
	key := strings.TrimSpace(idempotencyKey)
	if key == "" {
		return relaySyncMessage{}, false, nil
	}

	item, err := d.client.GetItem(context.Background(), &dynamodb.GetItemInput{
		TableName: aws.String(d.table),
		Key: map[string]dynamodbtypes.AttributeValue{
			d.pkAttr: &dynamodbtypes.AttributeValueMemberS{Value: relayDDBIdempPrefix + key},
			d.skAttr: &dynamodbtypes.AttributeValueMemberS{Value: relayDDBStaticSK},
		},
		ProjectionExpression: aws.String(relayDDBMessageAttr),
	})
	if err != nil {
		return relaySyncMessage{}, false, fmt.Errorf("relay-ddb-get-idempotency: %w", err)
	}
	if len(item.Item) == 0 {
		return relaySyncMessage{}, false, nil
	}

	rawMessage, ok := item.Item[relayDDBMessageAttr]
	if !ok {
		return relaySyncMessage{}, false, nil
	}
	member, ok := rawMessage.(*dynamodbtypes.AttributeValueMemberS)
	if !ok {
		return relaySyncMessage{}, false, nil
	}

	var message relaySyncMessage
	if err := json.Unmarshal([]byte(member.Value), &message); err != nil {
		return relaySyncMessage{}, false, fmt.Errorf("relay-ddb-unmarshal-idempotency: %w", err)
	}
	return message, true, nil
}

func (d *relayDynamoStore) putIdempotency(idempotencyKey string, message relaySyncMessage, expiresAt int64) (relaySyncMessage, bool, error) {
	key := strings.TrimSpace(idempotencyKey)
	if key == "" {
		return relaySyncMessage{}, false, errors.New("invalid-idempotency-key")
	}

	rawMessage, err := json.Marshal(message)
	if err != nil {
		return relaySyncMessage{}, false, err
	}

	item := map[string]dynamodbtypes.AttributeValue{
		d.pkAttr:              &dynamodbtypes.AttributeValueMemberS{Value: relayDDBIdempPrefix + key},
		d.skAttr:              &dynamodbtypes.AttributeValueMemberS{Value: relayDDBStaticSK},
		relayDDBMessageAttr:   &dynamodbtypes.AttributeValueMemberS{Value: string(rawMessage)},
		relayDDBTTLAttr:       &dynamodbtypes.AttributeValueMemberN{Value: fmt.Sprintf("%d", expiresAt)},
		relayDDBUpdatedAtAttr: &dynamodbtypes.AttributeValueMemberS{Value: time.Now().UTC().Format(time.RFC3339Nano)},
	}
	_, err = d.client.PutItem(context.Background(), &dynamodb.PutItemInput{
		TableName:           aws.String(d.table),
		Item:                item,
		ConditionExpression: aws.String("attribute_not_exists(#pk)"),
		ExpressionAttributeNames: map[string]string{
			"#pk": d.pkAttr,
		},
	})
	if err == nil {
		return message, true, nil
	}

	var condErr *dynamodbtypes.ConditionalCheckFailedException
	if errors.As(err, &condErr) {
		existing, ok, getErr := d.getIdempotency(key)
		if getErr != nil {
			return relaySyncMessage{}, false, getErr
		}
		if ok {
			return existing, false, nil
		}
		return message, false, nil
	}
	return relaySyncMessage{}, false, fmt.Errorf("relay-ddb-put-idempotency: %w", err)
}

func (d *relayDynamoStore) putInflight(inflightKey string, receiptHandle string, expiresAt int64) error {
	key := strings.TrimSpace(inflightKey)
	receipt := strings.TrimSpace(receiptHandle)
	if key == "" || receipt == "" {
		return errors.New("invalid-inflight")
	}

	item := map[string]dynamodbtypes.AttributeValue{
		d.pkAttr:              &dynamodbtypes.AttributeValueMemberS{Value: relayDDBInflightPrefx + key},
		d.skAttr:              &dynamodbtypes.AttributeValueMemberS{Value: relayDDBStaticSK},
		relayDDBReceiptAttr:   &dynamodbtypes.AttributeValueMemberS{Value: receipt},
		relayDDBTTLAttr:       &dynamodbtypes.AttributeValueMemberN{Value: fmt.Sprintf("%d", expiresAt)},
		relayDDBUpdatedAtAttr: &dynamodbtypes.AttributeValueMemberS{Value: time.Now().UTC().Format(time.RFC3339Nano)},
	}
	_, err := d.client.PutItem(context.Background(), &dynamodb.PutItemInput{
		TableName: aws.String(d.table),
		Item:      item,
	})
	if err != nil {
		return fmt.Errorf("relay-ddb-put-inflight: %w", err)
	}
	return nil
}

func (d *relayDynamoStore) getInflight(inflightKey string) (string, bool, error) {
	key := strings.TrimSpace(inflightKey)
	if key == "" {
		return "", false, nil
	}

	item, err := d.client.GetItem(context.Background(), &dynamodb.GetItemInput{
		TableName: aws.String(d.table),
		Key: map[string]dynamodbtypes.AttributeValue{
			d.pkAttr: &dynamodbtypes.AttributeValueMemberS{Value: relayDDBInflightPrefx + key},
			d.skAttr: &dynamodbtypes.AttributeValueMemberS{Value: relayDDBStaticSK},
		},
		ProjectionExpression: aws.String(relayDDBReceiptAttr),
	})
	if err != nil {
		return "", false, fmt.Errorf("relay-ddb-get-inflight: %w", err)
	}
	if len(item.Item) == 0 {
		return "", false, nil
	}

	rawReceipt, ok := item.Item[relayDDBReceiptAttr]
	if !ok {
		return "", false, nil
	}
	member, ok := rawReceipt.(*dynamodbtypes.AttributeValueMemberS)
	if !ok {
		return "", false, nil
	}
	receipt := strings.TrimSpace(member.Value)
	if receipt == "" {
		return "", false, nil
	}
	return receipt, true, nil
}

func (d *relayDynamoStore) deleteInflight(inflightKey string) error {
	key := strings.TrimSpace(inflightKey)
	if key == "" {
		return nil
	}

	_, err := d.client.DeleteItem(context.Background(), &dynamodb.DeleteItemInput{
		TableName: aws.String(d.table),
		Key: map[string]dynamodbtypes.AttributeValue{
			d.pkAttr: &dynamodbtypes.AttributeValueMemberS{Value: relayDDBInflightPrefx + key},
			d.skAttr: &dynamodbtypes.AttributeValueMemberS{Value: relayDDBStaticSK},
		},
	})
	if err != nil {
		return fmt.Errorf("relay-ddb-delete-inflight: %w", err)
	}
	return nil
}
