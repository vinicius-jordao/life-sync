import type { TablerIcon } from "@tabler/icons-react";

export type AWSPlaybookInputState = Record<string, string>;

export type AWSPlaybookInputOption = {
  value: string;
  label: string;
};

export type AWSPlaybookInputDefinition = {
  id: string;
  label: string;
  kind: "text" | "select";
  defaultValue: string;
  placeholder?: string;
  helperText?: string;
  options?: AWSPlaybookInputOption[];
  normalize?: (value: string, defaultValue: string) => string;
};

export type AWSPlaybookProfileItem = {
  label: string;
  value: string;
};

export type AWSPlaybookChecklistItem = {
  title: string;
  text: string;
};

export type AWSPlaybookSnippetDefinition = {
  id: string;
  title: string;
  summary: string;
  buildCode: (values: AWSPlaybookInputState) => string;
};

export type AWSPlaybookNote = {
  title: string;
  text: string;
  icon: TablerIcon;
};

export type AWSPlaybookDefinition = {
  id: string;
  name: string;
  category: string;
  icon: TablerIcon;
  summary: string;
  badges: string[];
  introTitle: string;
  buildIntroText: (values: AWSPlaybookInputState) => string;
  inputs: AWSPlaybookInputDefinition[];
  buildProfile: (values: AWSPlaybookInputState) => AWSPlaybookProfileItem[];
  checklist: AWSPlaybookChecklistItem[];
  snippets: AWSPlaybookSnippetDefinition[];
  notes: AWSPlaybookNote[];
};
