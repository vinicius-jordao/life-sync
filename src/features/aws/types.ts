export type AWSConnectionAuthMode = "access_keys";
export type AWSConnectionStatus = "unknown" | "valid" | "invalid";

export type AWSConnectionSummary = {
  id: string;
  label: string;
  expectedAccountId: string;
  resolvedAccountId: string;
  primaryRegion: string;
  authMode: AWSConnectionAuthMode;
  connectionStatus: AWSConnectionStatus;
  callerArn: string;
  userId: string;
  lastValidatedAt: string;
  lastValidationError: string;
  accessKeyIdLast4: string;
  createdAt: string;
  updatedAt: string;
};

export type AWSConnectionUpsertInput = {
  accountId: string;
  label: string;
  expectedAccountId?: string;
  primaryRegion: string;
  accessKeyId?: string;
  secretAccessKey?: string;
};

export type AWSConnectionValidationResult = {
  connection: AWSConnectionSummary;
};

export type AWSEC2InstanceSummary = {
  connectionId: string;
  connectionLabel: string;
  instanceId: string;
  name: string;
  state: string;
  instanceType: string;
  availabilityZone: string;
  privateIpAddress: string;
  publicIpAddress: string;
  vpcId: string;
  subnetId: string;
  architecture: string;
  platform: string;
  launchTime: string;
};

export type AWSEC2InstancesResult = {
  connection: AWSConnectionSummary;
  instances: AWSEC2InstanceSummary[];
  count: number;
};

export type AWSEC2ImagePreset = {
  id: string;
  label: string;
  description: string;
  amiId: string;
  architecture: string;
  platform: string;
  rootDeviceName: string;
  rootVolumeSizeGiB: number;
  rootVolumeType: string;
};

export type AWSEC2InstanceTypeOption = {
  value: string;
  label: string;
  summary: string;
  architecture: string;
  hourlyPriceUSD?: number;
};

export type AWSEC2KeyPairOption = {
  keyName: string;
  keyType: string;
  fingerprint: string;
};

export type AWSEC2VpcOption = {
  vpcId: string;
  name: string;
  cidrBlock: string;
  isDefault: boolean;
};

export type AWSEC2SubnetOption = {
  subnetId: string;
  vpcId: string;
  name: string;
  availabilityZone: string;
  cidrBlock: string;
  mapPublicIpOnLaunch: boolean;
};

export type AWSEC2SecurityGroupOption = {
  groupId: string;
  vpcId: string;
  groupName: string;
  description: string;
};

export type AWSEC2TagInput = {
  key: string;
  value: string;
};

export type AWSEC2LaunchOptions = {
  connection: AWSConnectionSummary;
  region: string;
  imagePresets: AWSEC2ImagePreset[];
  instanceTypes: AWSEC2InstanceTypeOption[];
  keyPairs: AWSEC2KeyPairOption[];
  vpcs: AWSEC2VpcOption[];
  subnets: AWSEC2SubnetOption[];
  securityGroups: AWSEC2SecurityGroupOption[];
  missingRequirements: string[];
  warnings: string[];
};

export type AWSEC2LaunchDraft = {
  accountId: string;
  connectionId: string;
  name: string;
  imagePresetId?: string;
  customAmiId?: string;
  instanceType: string;
  keyName: string;
  vpcId: string;
  subnetId: string;
  securityGroupIds: string[];
  assignPublicIp?: boolean;
  rootVolumeSizeGiB?: number;
  rootVolumeType?: string;
  deleteOnTermination?: boolean;
  additionalTags?: AWSEC2TagInput[];
};

export type AWSEC2LaunchReviewSummary = {
  name: string;
  region: string;
  imageLabel: string;
  resolvedAmiId: string;
  instanceType: string;
  keyName: string;
  vpcId: string;
  subnetId: string;
  securityGroupIds: string[];
  assignPublicIp: boolean;
  rootVolumeSizeGiB: number;
  rootVolumeType: string;
  deleteOnTermination: boolean;
  tags: AWSEC2TagInput[];
};

export type AWSEC2LaunchValidationResult = {
  connection: AWSConnectionSummary;
  region: string;
  warnings: string[];
  summary: AWSEC2LaunchReviewSummary;
};

export type AWSEC2LaunchResult = {
  reservationId: string;
  instanceId: string;
  instance: AWSEC2InstanceSummary;
};
