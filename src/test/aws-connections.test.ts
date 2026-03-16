import { describe, expect, it } from "vitest";
import {
  awsConnectionStatusLabel,
  formatAWSAccessKeyHint,
  formatAWSAccountId,
  humanizeAWSConnectionError,
  normalizeAWSAccessKeyId,
  normalizeAWSExpectedAccountId,
  summarizeAWSArn,
} from "@/features/aws/utils";

describe("aws connections utils", () => {
  it("normalizes expected account ids into 12 digits", () => {
    expect(normalizeAWSExpectedAccountId("1234 5678 9012")).toBe("123456789012");
    expect(normalizeAWSExpectedAccountId("abc")).toBe("");
  });

  it("formats account ids for display", () => {
    expect(formatAWSAccountId("123456789012")).toBe("1234 5678 9012");
    expect(formatAWSAccountId("")).toBe("Not set");
  });

  it("trims access key ids", () => {
    expect(normalizeAWSAccessKeyId("  AKIA1234  ")).toBe("AKIA1234");
  });

  it("summarizes arn and status labels", () => {
    expect(awsConnectionStatusLabel("valid")).toBe("Valid");
    expect(summarizeAWSArn("arn:aws:iam::123456789012:user/platform-admin")).toContain("arn:aws:iam::123456789012");
  });

  it("creates useful helper messages", () => {
    expect(formatAWSAccessKeyHint("7890")).toContain("7890");
    expect(humanizeAWSConnectionError("aws-account-mismatch")).toContain("expected account ID");
  });
});
