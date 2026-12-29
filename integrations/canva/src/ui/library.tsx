import { Alert, Button, ImageCard, Grid, Rows, Text } from "@canva/app-ui-kit";
import { useCallback, useEffect, useState } from "react";
import { useIntl } from "react-intl";
import type { Client } from "src/core/client";
import { describeError } from "src/core/errors";
import type { ModelItem } from "src/core/types";

type Props = {
  client: Client;
  onModel: (model: ModelItem) => void;
};

type State =
  | { kind: "loading" }
  | { kind: "ready"; models: ModelItem[] }
  | { kind: "error"; message: string };

export const Library = ({ client, onModel }: Props) => {
  const intl = useIntl();
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setState({ kind: "loading" });
      try {
        const models = await client.mine(24, signal);
        setState({ kind: "ready", models });
      } catch (cause) {
        if (signal?.aborted) return;
        setState({ kind: "error", message: describeError(cause) });
      }
    },
    [client],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (state.kind === "loading") {
    return (
      <Text tone="tertiary">
        {intl.formatMessage({
          defaultMessage: "Loading your models...",
          description: "Shown while the user's model library loads",
        })}
      </Text>
    );
  }

  if (state.kind === "error") {
    return (
      <Rows spacing="2u">
        <Alert tone="critical">{state.message}</Alert>
        <Button variant="secondary" onClick={() => load()} stretch>
          {intl.formatMessage({
            defaultMessage: "Try again",
            description: "Button that reloads the model library after an error",
          })}
        </Button>
      </Rows>
    );
  }

  if (state.models.length === 0) {
    return (
      <Text tone="tertiary">
        {intl.formatMessage({
          defaultMessage:
            "No models yet. Generate one on the Create tab and it will appear here.",
          description: "Empty state of the model library",
        })}
      </Text>
    );
  }

  return (
    <Grid columns={2} spacing="1u">
      {state.models.map((model) =>
        model.previewImageUrl ? (
          <ImageCard
            key={model.id}
            ariaLabel={model.title}
            alt={model.title}
            thumbnailUrl={model.previewImageUrl}
            onClick={() => onModel(model)}
          />
        ) : (
          <Button
            key={model.id}
            variant="secondary"
            onClick={() => onModel(model)}
          >
            {model.title.slice(0, 40)}
          </Button>
        ),
      )}
    </Grid>
  );
};
