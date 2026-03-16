variable "aws_region" {
  description = "AWS region where relay resources will be created."
  type        = string
  default     = "us-east-1"
}

variable "name_prefix" {
  description = "Prefix used in IAM policy naming and default tags."
  type        = string
  default     = "lifehub-relay"
}

variable "create_relay_queue" {
  description = "If true, create a FIFO SQS queue for the relay."
  type        = bool
  default     = true
}

variable "existing_sqs_queue_arn" {
  description = "Existing SQS queue ARN. Required when create_relay_queue=false."
  type        = string
  default     = ""

  validation {
    condition     = var.create_relay_queue || length(trimspace(var.existing_sqs_queue_arn)) > 0
    error_message = "existing_sqs_queue_arn is required when create_relay_queue=false."
  }
}

variable "existing_sqs_queue_url" {
  description = "Existing SQS queue URL. Required when create_relay_queue=false."
  type        = string
  default     = ""

  validation {
    condition     = var.create_relay_queue || length(trimspace(var.existing_sqs_queue_url)) > 0
    error_message = "existing_sqs_queue_url is required when create_relay_queue=false."
  }
}

variable "relay_queue_name" {
  description = "FIFO queue name for relay traffic."
  type        = string
  default     = "lifehub-relay.fifo"

  validation {
    condition     = !var.create_relay_queue || endswith(var.relay_queue_name, ".fifo")
    error_message = "relay_queue_name must end with .fifo."
  }
}

variable "create_dlq" {
  description = "If true, create a FIFO DLQ and wire redrive policy."
  type        = bool
  default     = true
}

variable "dlq_queue_name" {
  description = "FIFO DLQ name used when create_dlq=true."
  type        = string
  default     = "lifehub-relay-dlq.fifo"

  validation {
    condition     = !var.create_dlq || endswith(var.dlq_queue_name, ".fifo")
    error_message = "dlq_queue_name must end with .fifo when create_dlq=true."
  }
}

variable "sqs_message_retention_seconds" {
  description = "SQS message retention period in seconds."
  type        = number
  default     = 345600
}

variable "sqs_visibility_timeout_seconds" {
  description = "SQS visibility timeout in seconds."
  type        = number
  default     = 60
}

variable "sqs_receive_wait_time_seconds" {
  description = "SQS long-poll wait time in seconds."
  type        = number
  default     = 10
}

variable "sqs_max_receive_count" {
  description = "Max receives before moving message to DLQ."
  type        = number
  default     = 5
}

variable "dynamodb_table_name" {
  description = "DynamoDB table name for relay state."
  type        = string
  default     = "lifehub-relay-state"
}

variable "dynamodb_pk_attr" {
  description = "DynamoDB partition key attribute."
  type        = string
  default     = "pk"
}

variable "dynamodb_sk_attr" {
  description = "DynamoDB sort key attribute."
  type        = string
  default     = "sk"
}

variable "dynamodb_ttl_attr" {
  description = "DynamoDB TTL attribute."
  type        = string
  default     = "expiresAt"
}

variable "enable_pitr" {
  description = "Enable point-in-time recovery on DynamoDB table."
  type        = bool
  default     = true
}

variable "iam_policy_name" {
  description = "Optional custom IAM policy name. If empty, uses <name_prefix>-runtime."
  type        = string
  default     = ""
}

variable "ec2_role_name" {
  description = "Existing EC2 IAM role name to attach relay runtime policy."
  type        = string
  default     = ""
}

variable "tags" {
  description = "Additional tags applied to created resources."
  type        = map(string)
  default     = {}
}
