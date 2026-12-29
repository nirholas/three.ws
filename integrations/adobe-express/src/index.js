import addOnUISdk from "https://new.express.adobe.com/static/add-on-sdk/sdk.js";

import { API_KEY_STORAGE_KEY, KEY_PAGE_URL } from "./core/config.js";
import { createClient } from "./core/client.js";
import { ApiError, describeError } from "./core/errors.js";
import { generateModel, progressPercent } from "./core/forge.js";
import { insertStill, insertTurntable } from "./core/insert.js";
import { createStore } from "./core/storage.js";

const $ = (id) => document.getElementById(id);

function show(el, visible) {
  el.hidden = !visible;
}

function setText(el, text) {
  el.textContent = text ?? "";
  show(el, Boolean(text));
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light";
}

addOnUISdk.ready.then(async () => {
  applyTheme(addOnUISdk.app.ui.theme);
  addOnUISdk.app.on("themechange", (event) => applyTheme(event.theme));

  const store = createStore(addOnUISdk.instance.clientStorage);
  const state = { client: null, model: null, abort: null };

  function setView(name) {
    show($("view-create"), name === "create");
    show($("view-library"), name === "library");
    show($("view-model"), name === "model");
    $("tab-create").setAttribute("aria-selected", String(name === "create"));
    $("tab-library").setAttribute("aria-selected", String(name === "library"));
  }

  function showSignIn(message) {
    show($("main"), false);
    show($("signin"), true);
    setText($("signin-error"), message);
    $("key-input").value = "";
  }

  function showMain() {
    show($("signin"), false);
    show($("main"), true);
    setView("create");
  }

  /** Any 401 or 403 means the stored key is no longer good: send the user back to connect. */
  async function handleAuthFailure(error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      await store.remove(API_KEY_STORAGE_KEY);
      state.client = null;
      showSignIn(describeError(error));
      return true;
    }
    return false;
  }

  async function connect(apiKey) {
    const client = createClient({ apiKey });
    const me = await client.me();
    if (!me.canGenerate) {
      throw new ApiError(
        "missing_scope",
        "This key cannot generate models. Create a key with the generate scope.",
        403,
      );
    }
    await store.set(API_KEY_STORAGE_KEY, apiKey);
    state.client = client;
  }

  $("key-get").addEventListener("click", () => {
    window.open(KEY_PAGE_URL, "_blank", "noopener");
  });

  $("key-save").addEventListener("click", async () => {
    const apiKey = $("key-input").value.trim();
    if (!apiKey) {
      setText($("signin-error"), "Paste your API key first.");
      return;
    }
    $("key-save").disabled = true;
    setText($("signin-error"), "");
    try {
      await connect(apiKey);
      showMain();
    } catch (error) {
      setText($("signin-error"), describeError(error));
    } finally {
      $("key-save").disabled = false;
    }
  });

  $("disconnect").addEventListener("click", async () => {
    state.abort?.abort();
    await store.remove(API_KEY_STORAGE_KEY);
    state.client = null;
    showSignIn("");
  });

  $("tab-create").addEventListener("click", () => setView("create"));
  $("tab-library").addEventListener("click", () => {
    setView("library");
    loadLibrary();
  });
  $("back").addEventListener("click", () => setView("create"));

  function openModel(model) {
    state.model = model;
    setText($("model-title"), model.title);
    const img = $("model-preview");
    if (model.previewImageUrl) {
      img.src = model.previewImageUrl;
      img.alt = model.title;
    } else {
      img.removeAttribute("src");
      img.alt = "";
    }
    setText($("model-status"), "");
    setText($("model-error"), "");
    setView("model");
  }

  async function loadLibrary() {
    setText($("library-error"), "");
    show($("library-empty"), false);
    const grid = $("library-grid");
    grid.replaceChildren();
    try {
      const models = await state.client.mine();
      show($("library-empty"), models.length === 0);
      for (const model of models) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "card";
        if (model.previewImageUrl) {
          const img = document.createElement("img");
          img.src = model.previewImageUrl;
          img.alt = "";
          card.append(img);
        }
        const label = document.createElement("span");
        label.textContent = model.title;
        card.append(label);
        card.addEventListener("click", () => openModel(model));
        grid.append(card);
      }
    } catch (error) {
      if (await handleAuthFailure(error)) return;
      setText($("library-error"), describeError(error));
    }
  }

  function setBusy(busy) {
    $("generate").disabled = busy;
    show($("cancel"), busy);
    show($("progress"), busy);
  }

  $("cancel").addEventListener("click", () => state.abort?.abort());

  $("generate").addEventListener("click", async () => {
    const prompt = $("prompt").value.trim();
    if (!prompt) {
      setText($("create-error"), "Describe the object you want first.");
      return;
    }
    setText($("create-error"), "");
    state.abort = new AbortController();
    setBusy(true);
    $("bar-fill").style.width = "5%";
    setText($("progress-text"), "Starting");
    try {
      const model = await generateModel(state.client, {
        prompt,
        tier: $("tier").value,
        signal: state.abort.signal,
        onProgress: (progress) => {
          $("bar-fill").style.width = `${progressPercent(progress)}%`;
          const remaining = progress.etaRemainingSeconds;
          setText(
            $("progress-text"),
            remaining != null && remaining > 0
              ? `Generating, about ${Math.ceil(remaining)} seconds left`
              : "Generating",
          );
        },
      });
      openModel(model);
    } catch (error) {
      if (await handleAuthFailure(error)) return;
      if (!(error instanceof ApiError && error.code === "cancelled")) {
        setText($("create-error"), describeError(error));
      }
    } finally {
      setBusy(false);
    }
  });

  async function runInsert(doInsert, successText) {
    const buttons = [$("add-still"), $("add-turntable")];
    buttons.forEach((b) => (b.disabled = true));
    setText($("model-error"), "");
    setText($("model-status"), "Rendering, this can take a few seconds");
    try {
      await doInsert();
      setText($("model-status"), successText);
    } catch (error) {
      setText($("model-status"), "");
      if (await handleAuthFailure(error)) return;
      setText($("model-error"), describeError(error));
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  }

  $("add-still").addEventListener("click", () =>
    runInsert(() =>
      insertStill({
        client: state.client,
        document: addOnUISdk.app.document,
        model: state.model,
        angle: $("angle").value,
        background: $("background").value,
      }), "Added to your design."),
  );

  $("add-turntable").addEventListener("click", () =>
    runInsert(() =>
      insertTurntable({
        client: state.client,
        document: addOnUISdk.app.document,
        model: state.model,
        background: $("background").value,
      }), "Turntable added to your design."),
  );

  const saved = await store.get(API_KEY_STORAGE_KEY);
  if (saved) {
    try {
      await connect(saved);
      showMain();
      return;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        await store.remove(API_KEY_STORAGE_KEY);
      }
      showSignIn(describeError(error));
      return;
    }
  }
  showSignIn("");
});
