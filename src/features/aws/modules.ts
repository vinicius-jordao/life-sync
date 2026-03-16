import {
  IconBook2,
  IconServer2,
  IconUsersGroup,
  type TablerIcon,
} from "@tabler/icons-react";

export type AWSModuleId = "connections" | "ec2" | "playbooks";

export interface AWSModuleDefinition {
  id: AWSModuleId;
  name: string;
  icon: TablerIcon;
  summary: string;
}

export const AWS_CONNECTIONS_MODULE: AWSModuleDefinition = {
  id: "connections",
  name: "Connections",
  icon: IconUsersGroup,
  summary: "Register real AWS connections, store encrypted access keys locally, and validate account identity through STS.",
};

export const AWS_EC2_MODULE: AWSModuleDefinition = {
  id: "ec2",
  name: "EC2",
  icon: IconServer2,
  summary: "List the EC2 instances that belong to one AWS connection at a time.",
};

export const AWS_PLAYBOOKS_MODULE: AWSModuleDefinition = {
  id: "playbooks",
  name: "Playbooks",
  icon: IconBook2,
  summary: "Operational blueprints for repeatable AWS tasks, starting with a production-style LifeSync relay on EC2.",
};

export const AWS_MODULES: AWSModuleDefinition[] = [
  AWS_CONNECTIONS_MODULE,
  AWS_EC2_MODULE,
  AWS_PLAYBOOKS_MODULE,
];
