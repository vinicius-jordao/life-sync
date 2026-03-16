locals {
  policy_name = length(trimspace(var.iam_policy_name)) > 0 ? trimspace(var.iam_policy_name) : "${var.name_prefix}-runtime"

  relay_dlq_arn = var.create_relay_queue && var.create_dlq ? aws_sqs_queue.relay_dlq[0].arn : null
  relay_queue_arn = var.create_relay_queue ? aws_sqs_queue.relay[0].arn : trimspace(var.existing_sqs_queue_arn)
  relay_queue_url = var.create_relay_queue ? aws_sqs_queue.relay[0].url : trimspace(var.existing_sqs_queue_url)

  relay_sqs_resource_arns = compact([
    local.relay_queue_arn,
    local.relay_dlq_arn
  ])

  tags = merge({
    ManagedBy = "terraform"
    Project   = var.name_prefix
  }, var.tags)
}

resource "aws_sqs_queue" "relay_dlq" {
  count = var.create_relay_queue && var.create_dlq ? 1 : 0

  name                        = var.dlq_queue_name
  fifo_queue                  = true
  content_based_deduplication = false
  message_retention_seconds   = var.sqs_message_retention_seconds
  tags                        = local.tags
}

resource "aws_sqs_queue" "relay" {
  count = var.create_relay_queue ? 1 : 0

  name                        = var.relay_queue_name
  fifo_queue                  = true
  content_based_deduplication = false
  visibility_timeout_seconds  = var.sqs_visibility_timeout_seconds
  receive_wait_time_seconds   = var.sqs_receive_wait_time_seconds
  message_retention_seconds   = var.sqs_message_retention_seconds
  redrive_policy = var.create_dlq ? jsonencode({
    deadLetterTargetArn = aws_sqs_queue.relay_dlq[0].arn
    maxReceiveCount     = var.sqs_max_receive_count
  }) : null
  tags = local.tags
}

resource "aws_dynamodb_table" "relay_state" {
  name         = var.dynamodb_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = var.dynamodb_pk_attr
  range_key    = var.dynamodb_sk_attr

  attribute {
    name = var.dynamodb_pk_attr
    type = "S"
  }

  attribute {
    name = var.dynamodb_sk_attr
    type = "S"
  }

  ttl {
    attribute_name = var.dynamodb_ttl_attr
    enabled        = true
  }

  point_in_time_recovery {
    enabled = var.enable_pitr
  }

  tags = local.tags
}

data "aws_iam_policy_document" "relay_runtime" {
  statement {
    sid = "RelaySQS"

    actions = [
      "sqs:SendMessage",
      "sqs:ReceiveMessage",
      "sqs:DeleteMessage",
      "sqs:DeleteMessageBatch",
      "sqs:ChangeMessageVisibility",
      "sqs:GetQueueAttributes"
    ]

    resources = local.relay_sqs_resource_arns
  }

  statement {
    sid = "RelayDynamoDB"

    actions = [
      "dynamodb:PutItem",
      "dynamodb:GetItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query"
    ]

    resources = [aws_dynamodb_table.relay_state.arn]
  }
}

resource "aws_iam_policy" "relay_runtime" {
  name        = local.policy_name
  path        = "/"
  description = "Runtime permissions for LifeHub relay (SQS + DynamoDB)."
  policy      = data.aws_iam_policy_document.relay_runtime.json
}

resource "aws_iam_role_policy_attachment" "relay_runtime" {
  count = length(trimspace(var.ec2_role_name)) > 0 ? 1 : 0

  role       = trimspace(var.ec2_role_name)
  policy_arn = aws_iam_policy.relay_runtime.arn
}
