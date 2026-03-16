import { useMemo, useState } from "react";
import {
  IconBook2,
  IconCheck,
  IconCopy,
} from "@tabler/icons-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dropdown } from "@/components/ui/Dropdown";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
import {
  AWS_PLAYBOOKS,
  buildPlaybookStateRegistry,
  normalizePlaybookValues,
} from "@/features/aws/playbooks/registry";
import type {
  AWSPlaybookDefinition,
  AWSPlaybookInputDefinition,
} from "@/features/aws/playbooks/types";
import styles from "./index.module.css";

type AWSPlaybooksSurfaceProps = {
  title: string;
  summary: string;
};

type CodeBlockCardProps = {
  title: string;
  summary: string;
  code: string;
  copyId: string;
  copiedId: string;
  onCopy: (id: string, code: string) => void;
};

function CodeBlockCard({
  title,
  summary,
  code,
  copyId,
  copiedId,
  onCopy,
}: CodeBlockCardProps) {
  return (
    <article className={styles.playbookCodeCard}>
      <div className={styles.playbookCodeHead}>
        <div className={styles.playbookCodeMeta}>
          <h3 className={styles.playbookCodeTitle}>{title}</h3>
          <p className={styles.playbookCodeSummary}>{summary}</p>
        </div>
        <Button
          type="button"
          variant={copiedId === copyId ? "secondary" : "outline"}
          size="sm"
          iconLeft={copiedId === copyId ? <IconCheck size={16} /> : <IconCopy size={16} />}
          onClick={() => onCopy(copyId, code)}
        >
          {copiedId === copyId ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className={styles.playbookCodeBlock}>
        <code>{code}</code>
      </pre>
    </article>
  );
}

function renderPlaybookInput(
  playbook: AWSPlaybookDefinition,
  input: AWSPlaybookInputDefinition,
  value: string,
  onChange: (playbookId: string, inputId: string, value: string) => void,
) {
  if (input.kind === "select") {
    return (
      <div key={input.id} className={styles.fieldBlock}>
        <label className={styles.fieldLabel}>{input.label}</label>
        <Dropdown
          value={value}
          onChange={(nextValue) => onChange(playbook.id, input.id, String(nextValue))}
          options={(input.options ?? []).map((option) => ({
            value: option.value,
            label: option.label,
            searchText: option.label,
          }))}
          searchable
          className={styles.accountSelect}
          buttonClassName={styles.accountSelectButton}
          menuClassName={styles.accountSelectMenu}
        />
        {input.helperText ? (
          <p className={styles.fieldHelpText}>{input.helperText}</p>
        ) : null}
      </div>
    );
  }

  return (
    <Input
      key={input.id}
      label={input.label}
      value={value}
      onChange={(event) => onChange(playbook.id, input.id, event.target.value)}
      placeholder={input.placeholder}
      helperText={input.helperText}
    />
  );
}

export function AWSPlaybooksSurface({ title, summary }: AWSPlaybooksSurfaceProps) {
  const [selectedPlaybookId, setSelectedPlaybookId] = useState(AWS_PLAYBOOKS[0]?.id ?? "");
  const [playbookStates, setPlaybookStates] = useState(buildPlaybookStateRegistry);
  const [copiedId, setCopiedId] = useState("");

  const selectedPlaybook = useMemo(
    () => AWS_PLAYBOOKS.find((playbook) => playbook.id === selectedPlaybookId) ?? AWS_PLAYBOOKS[0],
    [selectedPlaybookId],
  );

  const rawValues = useMemo(
    () => playbookStates[selectedPlaybook.id] ?? {},
    [playbookStates, selectedPlaybook.id],
  );
  const normalizedValues = useMemo(
    () => normalizePlaybookValues(selectedPlaybook, rawValues),
    [selectedPlaybook, rawValues],
  );
  const selectedProfile = useMemo(
    () => selectedPlaybook.buildProfile(normalizedValues),
    [selectedPlaybook, normalizedValues],
  );
  const selectedSnippets = useMemo(
    () =>
      selectedPlaybook.snippets.map((snippet) => ({
        ...snippet,
        code: snippet.buildCode(normalizedValues),
      })),
    [selectedPlaybook, normalizedValues],
  );
  const SelectedPlaybookIcon = selectedPlaybook.icon;

  async function handleCopy(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? "" : current));
      }, 1600);
    } catch {
      setCopiedId("");
    }
  }

  function handlePlaybookInputChange(playbookId: string, inputId: string, value: string) {
    setPlaybookStates((current) => ({
      ...current,
      [playbookId]: {
        ...(current[playbookId] ?? {}),
        [inputId]: value,
      },
    }));
  }

  return (
    <div className={styles.workspaceStack}>
      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroIconWrap}>
              <IconBook2 className={styles.moduleHeroIcon} />
            </div>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h2 className={styles.moduleHeroTitle}>{title}</h2>
              </div>
              <p className={styles.moduleHeroSummary}>{summary}</p>
            </div>
          </div>
          <div className={styles.moduleHeroBadges}>
            <Badge variant="secondary">{AWS_PLAYBOOKS.length} ready playbooks</Badge>
            <Badge variant="secondary">Catalog-backed</Badge>
            <Badge variant="secondary">{selectedPlaybook.category}</Badge>
          </div>
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h3 className={styles.panelTitle}>Available playbooks</h3>
          <p className={styles.panelSubtitle}>Keep this submodule as the curated catalog. Each new blueprint becomes one registered playbook, not one more AWS submodule.</p>
        </div>
        <div className={styles.playbookCatalogGrid}>
          {AWS_PLAYBOOKS.map((playbook) => {
            const PlaybookIcon = playbook.icon;
            const active = playbook.id === selectedPlaybook.id;

            return (
              <button
                key={playbook.id}
                type="button"
                className={cn(styles.moduleCard, active && styles.moduleCardActive)}
                onClick={() => setSelectedPlaybookId(playbook.id)}
              >
                <div className={styles.moduleCardHead}>
                  <div className={styles.moduleIconWrap}>
                    <PlaybookIcon className={styles.moduleIcon} />
                  </div>
                  <Badge variant={active ? "default" : "secondary"}>{playbook.category}</Badge>
                </div>
                <div className={styles.moduleCardBody}>
                  <p className={styles.moduleTitle}>{playbook.name}</p>
                  <p className={styles.moduleSummary}>{playbook.summary}</p>
                </div>
                <div className={styles.moduleBadges}>
                  {playbook.badges.map((badge) => (
                    <Badge key={badge} variant="secondary">
                      {badge}
                    </Badge>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.moduleHero}>
          <div className={styles.moduleHeroIdentity}>
            <div className={styles.moduleHeroIconWrap}>
              <SelectedPlaybookIcon className={styles.moduleHeroIcon} />
            </div>
            <div className={styles.moduleHeroCopy}>
              <div className={styles.moduleHeroTitleRow}>
                <h3 className={styles.moduleHeroTitle}>{selectedPlaybook.name}</h3>
              </div>
              <p className={styles.moduleHeroSummary}>{selectedPlaybook.summary}</p>
            </div>
          </div>
          <div className={styles.moduleHeroBadges}>
            {selectedPlaybook.badges.map((badge) => (
              <Badge key={badge} variant="secondary">
                {badge}
              </Badge>
            ))}
          </div>
        </div>

        <div className={styles.playbookIntroGrid}>
          {selectedPlaybook.inputs.map((input) =>
            renderPlaybookInput(
              selectedPlaybook,
              input,
              rawValues[input.id] ?? input.defaultValue,
              handlePlaybookInputChange,
            ),
          )}
        </div>

        <div className={styles.accountsAlert}>
          <p className={styles.accountsAlertTitle}>{selectedPlaybook.introTitle}</p>
          <p className={styles.accountsAlertText}>{selectedPlaybook.buildIntroText(normalizedValues)}</p>
        </div>
      </section>

      <div className={styles.workspaceGrid}>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Recommended launch profile</h3>
            <p className={styles.panelSubtitle}>Treat the profile as the safe starting point, then harden or scale only after the first successful rollout.</p>
          </div>
          <div className={styles.playbookProfileGrid}>
            {selectedProfile.map((item) => (
              <article key={item.label} className={styles.playbookProfileCard}>
                <span className={styles.accountMetaLabel}>{item.label}</span>
                <span className={styles.accountMetaValue}>{item.value}</span>
              </article>
            ))}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <h3 className={styles.panelTitle}>Operational checklist</h3>
            <p className={styles.panelSubtitle}>Use this order to avoid painting yourself into a corner during the first deployment.</p>
          </div>
          <div className={styles.sequenceList}>
            {selectedPlaybook.checklist.map((item, index) => (
              <div key={item.title} className={styles.sequenceRow}>
                <span className={styles.sequenceIndex}>{index + 1}</span>
                <div className={styles.sequenceBody}>
                  <p className={styles.sequenceTitle}>{item.title}</p>
                  <p className={styles.sequenceText}>{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h3 className={styles.panelTitle}>Generated snippets</h3>
          <p className={styles.panelSubtitle}>These blocks are generated from the current inputs, so you can tune the blueprint without manually rewriting every command.</p>
        </div>

        <div className={styles.playbookCodeGrid}>
          {selectedSnippets.map((snippet) => (
            <CodeBlockCard
              key={snippet.id}
              title={snippet.title}
              summary={snippet.summary}
              code={snippet.code}
              copyId={`${selectedPlaybook.id}:${snippet.id}`}
              copiedId={copiedId}
              onCopy={handleCopy}
            />
          ))}
        </div>
      </section>

      <section className={styles.panel}>
        <div className={styles.panelHead}>
          <h3 className={styles.panelTitle}>Playbook notes</h3>
          <p className={styles.panelSubtitle}>The catalog can stay curated and opinionated. These notes are the guardrails that keep each blueprint useful in real operations.</p>
        </div>

        <div className={styles.noteGrid}>
          {selectedPlaybook.notes.map((note) => {
            const NoteIcon = note.icon;

            return (
              <article key={note.title} className={styles.noteCard}>
                <div className={styles.playbookNoteHead}>
                  <NoteIcon className={styles.playbookNoteIcon} />
                  <p className={styles.noteTitle}>{note.title}</p>
                </div>
                <p className={styles.noteText}>{note.text}</p>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
