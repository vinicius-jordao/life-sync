output "relay_queue_arn" {
  description = "SQS queue ARN consumed by relay backend."
  value       = local.relay_queue_arn
}

output "relay_queue_url" {
  description = "SQS queue URL consumed by relay backend."
  value       = local.relay_queue_url
}

output "relay_dynamodb_table_name" {
  description = "DynamoDB table name used by relay backend."
  value       = aws_dynamodb_table.relay_state.name
}

output "relay_dynamodb_table_arn" {
  description = "DynamoDB table ARN used by relay backend."
  value       = aws_dynamodb_table.relay_state.arn
}

output "relay_runtime_policy_arn" {
  description = "IAM policy ARN for relay runtime."
  value       = aws_iam_policy.relay_runtime.arn
}

output "relay_runtime_env" {
  description = "Environment variables expected by lifehub-core relay backend."
  value = {
    LIFEHUB_RELAY_BACKEND          = "sqs-primary"
    AWS_REGION                     = var.aws_region
    LIFEHUB_RELAY_SQS_QUEUE_URL    = local.relay_queue_url
    LIFEHUB_RELAY_DDB_TABLE        = aws_dynamodb_table.relay_state.name
    LIFEHUB_RELAY_DDB_PK_ATTR      = var.dynamodb_pk_attr
    LIFEHUB_RELAY_DDB_SK_ATTR      = var.dynamodb_sk_attr
    LIFEHUB_RELAY_IDEMPOTENCY_TTL_SEC = tostring(172800)
    LIFEHUB_RELAY_INFLIGHT_TTL_SEC    = tostring(600)
  }
}
