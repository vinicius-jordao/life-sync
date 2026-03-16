import type { DropdownOption } from "@/components/ui/Dropdown";

type AWSRegionDefinition = {
  code: string;
  label: string;
};

const AWS_REGIONS: AWSRegionDefinition[] = [
  { code: "af-south-1", label: "Africa (Cape Town)" },
  { code: "ap-east-1", label: "Asia Pacific (Hong Kong)" },
  { code: "ap-northeast-1", label: "Asia Pacific (Tokyo)" },
  { code: "ap-northeast-2", label: "Asia Pacific (Seoul)" },
  { code: "ap-northeast-3", label: "Asia Pacific (Osaka)" },
  { code: "ap-south-1", label: "Asia Pacific (Mumbai)" },
  { code: "ap-south-2", label: "Asia Pacific (Hyderabad)" },
  { code: "ap-southeast-1", label: "Asia Pacific (Singapore)" },
  { code: "ap-southeast-2", label: "Asia Pacific (Sydney)" },
  { code: "ap-southeast-3", label: "Asia Pacific (Jakarta)" },
  { code: "ap-southeast-4", label: "Asia Pacific (Melbourne)" },
  { code: "ap-southeast-5", label: "Asia Pacific (Malaysia)" },
  { code: "ca-central-1", label: "Canada (Central)" },
  { code: "ca-west-1", label: "Canada West (Calgary)" },
  { code: "eu-central-1", label: "Europe (Frankfurt)" },
  { code: "eu-central-2", label: "Europe (Zurich)" },
  { code: "eu-north-1", label: "Europe (Stockholm)" },
  { code: "eu-south-1", label: "Europe (Milan)" },
  { code: "eu-south-2", label: "Europe (Spain)" },
  { code: "eu-west-1", label: "Europe (Ireland)" },
  { code: "eu-west-2", label: "Europe (London)" },
  { code: "eu-west-3", label: "Europe (Paris)" },
  { code: "il-central-1", label: "Israel (Tel Aviv)" },
  { code: "me-central-1", label: "Middle East (UAE)" },
  { code: "me-south-1", label: "Middle East (Bahrain)" },
  { code: "mx-central-1", label: "Mexico (Central)" },
  { code: "sa-east-1", label: "South America (Sao Paulo)" },
  { code: "us-east-1", label: "US East (N. Virginia)" },
  { code: "us-east-2", label: "US East (Ohio)" },
  { code: "us-gov-east-1", label: "AWS GovCloud (US-East)" },
  { code: "us-gov-west-1", label: "AWS GovCloud (US-West)" },
  { code: "us-west-1", label: "US West (N. California)" },
  { code: "us-west-2", label: "US West (Oregon)" },
];

export const awsRegionOptions: DropdownOption[] = AWS_REGIONS.map((region) => ({
  value: region.code,
  label: `${region.label} · ${region.code}`,
  searchText: `${region.label} ${region.code}`,
}));

export function getAWSRegionLabel(code: string) {
  const normalized = String(code ?? "").trim().toLowerCase();
  if (!normalized) {
    return "Select a region";
  }

  const region = AWS_REGIONS.find((item) => item.code === normalized);
  if (!region) {
    return normalized;
  }

  return `${region.label} · ${region.code}`;
}
