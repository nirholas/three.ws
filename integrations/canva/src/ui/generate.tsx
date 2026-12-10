import {
  Alert,
  Button,
  FormField,
  MultilineInput,
  ProgressBar,
  Rows,
  Select,
  Text,
} from "@canva/app-ui-kit";
import { useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import type { Client } from "src/core/client";
import { MAX_PROMPT_LENGTH } from "src/core/config";
import { describeError } from "src/core/errors";
import { generateModel } from "src/core/forge";
import type { JobProgress, ModelItem, Tier } from "src/core/types";

type Props = {
  client: Client;
  onModel: (model: ModelItem) => void;
};

export const Generate = ({ client, onModel }: Props) => {
  const intl = useIntl();
  const [prompt, setPrompt] = useState("");
  const [tier, setTier] = useState<Tier>("draft");
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    setError(null);
    setProgress(null);
    try {
      const model = await generateModel(client, {
        prompt,
        tier,
        signal: controller.signal,
        onProgress: setProgress,
      });
      onModel(model);
      setPrompt("");
    } catch (cause) {
      if (!controller.signal.aborted) setError(describeError(cause));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const percent = progress ? progressPercent(progress) : 0;

  return (
    <Rows spacing="2u">
      <FormField
        label={intl.formatMessage({
          defaultMessage: "Describe the object",
          description: "Label of the prompt field for generating a 3D model",
        })}
        control={(props) => (
          <MultilineInput
            {...props}
            value={prompt}
            onChange={setPrompt}
            minRows={3}
            maxLength={MAX_PROMPT_LENGTH}
            placeholder={intl.formatMessage({
              defaultMessage: "A small marble chair with red accents",
              description: "Example prompt shown in the empty prompt field",
            })}
            disabled={running}
          />
        )}
      />
      <FormField
        label={intl.formatMessage({
          defaultMessage: "Quality",
          description: "Label of the quality selector for 3D generation",
        })}
        control={(props) => (
          <Select<Tier>
            {...props}
            value={tier}
            onChange={setTier}
            disabled={running}
            stretch
            options={[
              {
                value: "draft",
                label: intl.formatMessage({
                  defaultMessage: "Draft (fastest)",
                  description: "Quality option: quickest, lowest detail",
                }),
              },
              {
                value: "standard",
                label: intl.formatMessage({
                  defaultMessage: "Standard",
                  description: "Quality option: balanced speed and detail",
                }),
              },
              {
                value: "high",
                label: intl.formatMessage({
                  defaultMessage: "High detail (slowest)",
                  description: "Quality option: highest detail, longest wait",
                }),
              },
            ]}
          />
        )}
      />
      {running ? (
        <Rows spacing="1u">
          <ProgressBar
            value={percent}
            ariaLabel={intl.formatMessage({
              defaultMessage: "Generating the 3D model",
              description: "Accessible label of the generation progress bar",
            })}
          />
          <Text size="small" tone="tertiary">
            {progress?.etaRemainingSeconds
              ? intl.formatMessage(
                  {
                    defaultMessage: "Generating. About {seconds} seconds left.",
                    description: "Progress text while a model generates",
                  },
                  { seconds: progress.etaRemainingSeconds },
                )
              : intl.formatMessage({
                  defaultMessage: "Generating. This can take a minute.",
                  description: "Progress text while a model generates",
                })}
          </Text>
          <Button
            variant="secondary"
            onClick={() => abort.current?.abort()}
            stretch
          >
            {intl.formatMessage({
              defaultMessage: "Stop waiting",
              description:
                "Button that stops waiting for a generation. The model still finishes and appears in the library.",
            })}
          </Button>
        </Rows>
      ) : (
        <Button
          variant="primary"
          onClick={start}
          disabled={prompt.trim().length < 3}
          stretch
        >
          {intl.formatMessage({
            defaultMessage: "Generate 3D model",
            description:
              "Button that starts generating a 3D model from the prompt",
          })}
        </Button>
      )}
      {error ? <Alert tone="critical">{error}</Alert> : null}
    </Rows>
  );
};

/** Elapsed against the estimated total, held below 95 so the bar never claims to be done early. */
export function progressPercent(progress: JobProgress): number {
  const remaining = progress.etaRemainingSeconds;
  if (remaining == null) return 10;
  const total = progress.elapsedSeconds + remaining;
  if (total <= 0) return 10;
  return Math.max(
    5,
    Math.min(95, Math.round((progress.elapsedSeconds / total) * 100)),
  );
}
