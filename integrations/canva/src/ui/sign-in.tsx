import {
  Alert,
  Button,
  FormField,
  Rows,
  Text,
  TextInput,
  Title,
} from "@canva/app-ui-kit";
import { requestOpenExternalUrl } from "@canva/platform";
import { useState } from "react";
import { useIntl } from "react-intl";
import { createClient } from "src/core/client";
import { KEY_PAGE_URL } from "src/core/config";
import { describeError } from "src/core/errors";

const KEY_PLACEHOLDER = "sk_live_...";

type Props = {
  onSignedIn: (apiKey: string) => void;
};

export const SignIn = ({ onSignedIn }: Props) => {
  const intl = useIntl();
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const apiKey = key.trim();
    if (!apiKey) return;
    setChecking(true);
    setError(null);
    try {
      const account = await createClient({ apiKey }).me();
      if (!account.canGenerate) {
        setError(
          intl.formatMessage({
            defaultMessage:
              "This key cannot generate models. Create a key with the Connector preset and paste that one.",
            description:
              "Error shown when the pasted API key does not have permission to generate 3D models",
          }),
        );
        return;
      }
      onSignedIn(apiKey);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setChecking(false);
    }
  };

  return (
    <Rows spacing="2u">
      <Title size="small">
        {intl.formatMessage({
          defaultMessage: "Connect your three.ws account",
          description: "Heading of the sign-in screen",
        })}
      </Title>
      <Text>
        {intl.formatMessage({
          defaultMessage:
            "Create a free API key at three.ws, paste it here, and you can generate 3D models and add renders of them to your design.",
          description: "Explains how to connect the app to a three.ws account",
        })}
      </Text>
      <Button
        variant="secondary"
        onClick={() => requestOpenExternalUrl({ url: KEY_PAGE_URL })}
        stretch
      >
        {intl.formatMessage({
          defaultMessage: "Get an API key",
          description:
            "Button that opens the three.ws page where API keys are created",
        })}
      </Button>
      <FormField
        label={intl.formatMessage({
          defaultMessage: "API key",
          description:
            "Label of the field where the three.ws API key is pasted",
        })}
        control={(props) => (
          <TextInput
            {...props}
            value={key}
            onChange={setKey}
            placeholder={KEY_PLACEHOLDER}
            error={error != null}
            disabled={checking}
          />
        )}
      />
      {error ? <Alert tone="critical">{error}</Alert> : null}
      <Button
        variant="primary"
        onClick={submit}
        loading={checking}
        disabled={key.trim().length === 0}
        stretch
      >
        {intl.formatMessage({
          defaultMessage: "Connect",
          description: "Button that validates the pasted API key and signs in",
        })}
      </Button>
    </Rows>
  );
};
