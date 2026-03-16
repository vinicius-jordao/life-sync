import type { AWSConnectionStatus } from "@/features/aws/types";

const ACCOUNT_ID_LENGTH = 12;

const statusLabels: Record<AWSConnectionStatus, string> = {
  unknown: "Unknown",
  valid: "Valid",
  invalid: "Invalid",
};

export function normalizeAWSExpectedAccountId(value: unknown) {
  return String(value ?? "").replace(/\D/g, "").slice(0, ACCOUNT_ID_LENGTH);
}

export function formatAWSAccountId(value: string) {
  const digits = normalizeAWSExpectedAccountId(value);
  if (digits.length !== ACCOUNT_ID_LENGTH) {
    return digits || "Not set";
  }
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)}`;
}

export function normalizeAWSAccessKeyId(value: unknown) {
  return String(value ?? "").trim();
}

export function awsConnectionStatusLabel(value: AWSConnectionStatus) {
  return statusLabels[value];
}

export function summarizeAWSArn(value: string) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 64) return trimmed;
  return `${trimmed.slice(0, 28)}...${trimmed.slice(-24)}`;
}

export function formatAWSAccessKeyHint(last4: string) {
  const trimmed = String(last4 ?? "").trim();
  if (!trimmed) {
    return "No access key stored yet.";
  }
  return `Stored access key ends with ${trimmed}. Leave credentials blank to keep them.`;
}

export function humanizeAWSConnectionError(value: string) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";
  if (normalized === "aws-access-denied") return "AWS denied access to this operation for the selected credentials.";
  if (normalized === "aws-ami-required") return "Choose an AMI preset or provide a custom AMI ID.";
  if (normalized === "aws-account-mismatch") return "Resolved account does not match the expected account ID.";
  if (normalized === "aws-ec2-core-upgrade-required") return "The running local core does not have EC2 inventory yet. Restart the dev core, or rebuild and relaunch the desktop app.";
  if (normalized === "aws-ec2-launch-core-upgrade-required") return "The running local core does not have EC2 launch yet. Restart the dev core, or rebuild and relaunch the desktop app.";
  if (normalized === "aws-ec2-list-failed") return "Could not load EC2 instances from AWS. Check credentials, region, and EC2 permissions.";
  if (normalized === "aws-ec2-launch-failed") return "AWS rejected the launch request. Validate the configuration and check your EC2 permissions.";
  if (normalized === "aws-ec2-launch-validate-failed") return "Could not validate the EC2 launch configuration. Check the selected resources and permissions.";
  if (normalized === "aws-connection-not-validated") return "Validate the AWS connection before launching an EC2 instance.";
  if (normalized === "aws-image-preset-unavailable") return "The selected image preset is not available in this region.";
  if (normalized === "aws-instance-type-required") return "Choose an EC2 instance type before continuing.";
  if (normalized === "aws-invalid-ami") return "The selected AMI is invalid or no longer available.";
  if (normalized === "aws-invalid-credentials") return "AWS rejected the provided credentials.";
  if (normalized === "aws-invalid-instance-type") return "The selected EC2 instance type is invalid for this launch.";
  if (normalized === "aws-invalid-key-pair") return "The selected EC2 key pair was not found.";
  if (normalized === "aws-name-required") return "Instance name is required.";
  if (normalized === "aws-invalid-security-group") return "One of the selected security groups is invalid or unavailable.";
  if (normalized === "aws-invalid-subnet") return "The selected subnet is invalid or unavailable.";
  if (normalized === "aws-invalid-vpc") return "The selected VPC is invalid or unavailable.";
  if (normalized === "aws-core-upgrade-required") return "AWS validation requires a newer local core build.";
  if (normalized === "aws-expired-session-token") return "AWS credentials expired. Save fresh credentials and validate again.";
  if (normalized === "aws-key-pair-required") return "Select an EC2 key pair before continuing.";
  if (normalized === "aws-region-required") return "Primary region is required before validating the connection.";
  if (normalized === "aws-security-group-required") return "Select at least one security group before continuing.";
  if (normalized === "aws-subnet-required") return "Select a subnet before continuing.";
  if (normalized === "aws-validation-failed") return "AWS validation failed. Check credentials, region, and network access.";
  if (normalized === "aws-vpc-required") return "Select a VPC before continuing.";
  if (normalized === "core-unreachable") return "Core is offline or unreachable from this client.";
  if (normalized === "aws-connection-not-found") return "AWS connection was not found in the local core store.";
  return normalized;
}

export function humanizeAWSRequestError(value: string) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "AWS core request failed.";
  if (normalized === "core-unreachable") {
    return "Core is offline or unreachable from this client.";
  }
  if (normalized.startsWith("core-request-failed:")) {
    return "Core rejected the AWS request.";
  }
  return humanizeAWSConnectionError(normalized);
}

export function formatAWSEC2InstanceName(instanceId: string, name: string) {
  const trimmed = String(name ?? "").trim();
  if (trimmed) return trimmed;
  return String(instanceId ?? "").trim() || "Unnamed instance";
}

export function formatAWSEC2State(value: string) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "Unknown";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function formatAWSEC2ResourceName(primary: string, fallback: string) {
  const normalizedPrimary = String(primary ?? "").trim();
  if (normalizedPrimary) return normalizedPrimary;
  return String(fallback ?? "").trim() || "Unknown";
}
