import { AWS_LIFESYNC_RELAY_PLAYBOOK } from "./lifesync-relay";
import { AWS_PHP_SERVER_PLAYBOOK } from "./php-server";
import type {
  AWSPlaybookDefinition,
  AWSPlaybookInputDefinition,
  AWSPlaybookInputState,
} from "./types";

export const AWS_PLAYBOOKS: AWSPlaybookDefinition[] = [
  AWS_LIFESYNC_RELAY_PLAYBOOK,
  AWS_PHP_SERVER_PLAYBOOK,
];

function normalizePlaybookInput(
  input: AWSPlaybookInputDefinition,
  value: string | undefined,
) {
  if (input.kind === "select" && Array.isArray(input.options) && input.options.length > 0) {
    const nextValue = typeof value === "string" ? value : input.defaultValue;
    const isValid = input.options.some((option) => option.value === nextValue);
    return isValid ? nextValue : input.defaultValue;
  }

  const rawValue = typeof value === "string" ? value : "";
  if (typeof input.normalize === "function") {
    return input.normalize(rawValue, input.defaultValue);
  }

  const trimmed = rawValue.trim();
  return trimmed || input.defaultValue;
}

export function buildPlaybookDefaultState(
  playbook: AWSPlaybookDefinition,
): AWSPlaybookInputState {
  return Object.fromEntries(
    playbook.inputs.map((input) => [input.id, input.defaultValue]),
  );
}

export function buildPlaybookStateRegistry() {
  return Object.fromEntries(
    AWS_PLAYBOOKS.map((playbook) => [playbook.id, buildPlaybookDefaultState(playbook)]),
  ) as Record<string, AWSPlaybookInputState>;
}

export function normalizePlaybookValues(
  playbook: AWSPlaybookDefinition,
  values: AWSPlaybookInputState | undefined,
): AWSPlaybookInputState {
  return Object.fromEntries(
    playbook.inputs.map((input) => [
      input.id,
      normalizePlaybookInput(input, values?.[input.id]),
    ]),
  );
}
