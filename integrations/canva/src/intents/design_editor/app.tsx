import { Button, Rows, SegmentedControl } from "@canva/app-ui-kit";
import { useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { createClient } from "src/core/client";
import { createStore, API_KEY_STORAGE_KEY } from "src/core/storage";
import type { ModelItem } from "src/core/types";
import { Generate } from "src/ui/generate";
import { Library } from "src/ui/library";
import { ModelPanel } from "src/ui/model-panel";
import { SignIn } from "src/ui/sign-in";
import * as styles from "styles/components.css";

type Tab = "create" | "library";

export const App = () => {
  const intl = useIntl();
  const store = useMemo(() => createStore(), []);
  const [apiKey, setApiKey] = useState<string | null>(() =>
    store.get(API_KEY_STORAGE_KEY),
  );
  const [tab, setTab] = useState<Tab>("create");
  const [model, setModel] = useState<ModelItem | null>(null);

  const client = useMemo(
    () => (apiKey ? createClient({ apiKey }) : null),
    [apiKey],
  );

  const signOut = () => {
    store.remove(API_KEY_STORAGE_KEY);
    setApiKey(null);
    setModel(null);
  };

  return (
    <div className={styles.scrollContainer}>
      {!client ? (
        <SignIn
          onSignedIn={(key) => {
            store.set(API_KEY_STORAGE_KEY, key);
            setApiKey(key);
          }}
        />
      ) : model ? (
        <ModelPanel
          client={client}
          model={model}
          onBack={() => setModel(null)}
        />
      ) : (
        <Rows spacing="2u">
          <SegmentedControl<Tab>
            value={tab}
            onChange={setTab}
            options={[
              {
                value: "create",
                label: intl.formatMessage({
                  defaultMessage: "Create",
                  description: "Tab for generating a new 3D model",
                }),
              },
              {
                value: "library",
                label: intl.formatMessage({
                  defaultMessage: "My models",
                  description: "Tab listing the user's existing 3D models",
                }),
              },
            ]}
          />
          {tab === "create" ? (
            <Generate client={client} onModel={setModel} />
          ) : (
            <Library client={client} onModel={setModel} />
          )}
          <Button variant="tertiary" onClick={signOut}>
            {intl.formatMessage({
              defaultMessage: "Disconnect account",
              description:
                "Button that removes the saved API key from this app",
            })}
          </Button>
        </Rows>
      )}
    </div>
  );
};
