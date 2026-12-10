import { useFeatureSupport } from "@canva/app-hooks";
import {
  Alert,
  Button,
  FormField,
  ImageCard,
  Rows,
  SegmentedControl,
  Select,
  Text,
  Title,
} from "@canva/app-ui-kit";
import { addElementAtCursor, addElementAtPoint } from "@canva/design";
import { requestOpenExternalUrl } from "@canva/platform";
import { useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import type { Client } from "src/core/client";
import { describeError } from "src/core/errors";
import { insertStill, insertTurntable } from "src/core/insert";
import type { AnglePreset, Background } from "src/core/render";
import type { ModelItem } from "src/core/types";

type Props = {
  client: Client;
  model: ModelItem;
  onBack: () => void;
};

type Busy = "still" | "turntable" | null;

export const ModelPanel = ({ client, model, onBack }: Props) => {
  const intl = useIntl();
  const isSupported = useFeatureSupport();
  const addElement = [addElementAtPoint, addElementAtCursor].find((fn) =>
    isSupported(fn),
  );
  const [angle, setAngle] = useState<AnglePreset>("three-quarter");
  const [background, setBackground] = useState<Background>("transparent");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const run = async (kind: Exclude<Busy, null>) => {
    if (!addElement) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(kind);
    setError(null);
    setAdded(null);
    try {
      const common = {
        client,
        model,
        background,
        addElement,
        signal: controller.signal,
      };
      if (kind === "still") await insertStill({ ...common, angle });
      else await insertTurntable(common);
      setAdded(
        kind === "still"
          ? intl.formatMessage({
              defaultMessage: "Render added to your design.",
              description:
                "Confirmation after a still render was placed on the page",
            })
          : intl.formatMessage({
              defaultMessage:
                "Turntable added to your design. It may take a moment to finish processing.",
              description:
                "Confirmation after the turntable was placed on the page",
            }),
      );
    } catch (cause) {
      if (!controller.signal.aborted) setError(describeError(cause));
    } finally {
      setBusy(null);
    }
  };

  const unsupported = intl.formatMessage({
    defaultMessage: "This feature is not supported in the current page",
    description:
      "Tooltip label for when a feature is not supported in the current design",
  });

  return (
    <Rows spacing="2u">
      <Button variant="tertiary" onClick={onBack}>
        {intl.formatMessage({
          defaultMessage: "Back",
          description: "Button that returns from a model to the previous list",
        })}
      </Button>
      {model.previewImageUrl ? (
        <ImageCard
          alt={model.title}
          ariaLabel={model.title}
          thumbnailUrl={model.previewImageUrl}
          thumbnailAspectRatio={1}
        />
      ) : null}
      <Title size="xsmall">{model.title}</Title>

      <FormField
        label={intl.formatMessage({
          defaultMessage: "Angle",
          description: "Label of the camera angle selector for the render",
        })}
        control={(props) => (
          <Select<AnglePreset>
            {...props}
            value={angle}
            onChange={setAngle}
            stretch
            options={[
              {
                value: "three-quarter",
                label: intl.formatMessage({
                  defaultMessage: "Three-quarter",
                  description: "Camera angle option",
                }),
              },
              {
                value: "front",
                label: intl.formatMessage({
                  defaultMessage: "Front",
                  description: "Camera angle option",
                }),
              },
              {
                value: "side",
                label: intl.formatMessage({
                  defaultMessage: "Side",
                  description: "Camera angle option",
                }),
              },
              {
                value: "back",
                label: intl.formatMessage({
                  defaultMessage: "Back",
                  description: "Camera angle option",
                }),
              },
            ]}
          />
        )}
      />
      <FormField
        label={intl.formatMessage({
          defaultMessage: "Background",
          description: "Label of the background selector for the render",
        })}
        control={(props) => (
          <SegmentedControl<Background>
            {...props}
            value={background}
            onChange={setBackground}
            options={[
              {
                value: "transparent",
                label: intl.formatMessage({
                  defaultMessage: "None",
                  description: "Transparent background option",
                }),
              },
              {
                value: "white",
                label: intl.formatMessage({
                  defaultMessage: "White",
                  description: "White background option",
                }),
              },
              {
                value: "dark",
                label: intl.formatMessage({
                  defaultMessage: "Dark",
                  description: "Dark background option",
                }),
              },
            ]}
          />
        )}
      />

      <Button
        variant="primary"
        onClick={() => run("still")}
        loading={busy === "still"}
        disabled={!addElement || busy != null}
        tooltipLabel={!addElement ? unsupported : undefined}
        stretch
      >
        {intl.formatMessage({
          defaultMessage: "Add image to design",
          description:
            "Button that adds a still render of the model to the page",
        })}
      </Button>
      <Button
        variant="secondary"
        onClick={() => run("turntable")}
        loading={busy === "turntable"}
        disabled={!addElement || busy != null}
        tooltipLabel={!addElement ? unsupported : undefined}
        stretch
      >
        {intl.formatMessage({
          defaultMessage: "Add turntable to design",
          description:
            "Button that adds a looping 360 degree animation of the model to the page",
        })}
      </Button>
      <Button
        variant="tertiary"
        onClick={() =>
          requestOpenExternalUrl({ url: `https://three.ws/m/${model.id}` })
        }
      >
        {intl.formatMessage({
          defaultMessage: "Open in three.ws",
          description: "Button that opens the model's page on three.ws",
        })}
      </Button>

      {added ? <Alert tone="positive">{added}</Alert> : null}
      {error ? <Alert tone="critical">{error}</Alert> : null}
      <Text size="small" tone="tertiary">
        {intl.formatMessage({
          defaultMessage:
            "Renders are marked as AI generated in your Canva media library.",
          description:
            "Note explaining the AI disclosure applied to uploaded renders",
        })}
      </Text>
    </Rows>
  );
};
