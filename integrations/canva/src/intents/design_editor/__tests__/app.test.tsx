import { useFeatureSupport } from "@canva/app-hooks";
import { requestOpenExternalUrl } from "@canva/platform";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { API_KEY_STORAGE_KEY } from "src/core/storage";
import { App } from "src/intents/design_editor/app";
import { renderInTestProvider } from "src/utils/test_render";

jest.mock("@canva/app-hooks");

const meResponse = {
  data: {
    userId: "u1",
    auth: { scopes: ["read", "generate"] },
    freeTier: { remaining: 98 },
  },
};

function mockFetch(status: number, body: unknown) {
  const impl = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  });
  (globalThis as { fetch: unknown }).fetch = impl;
  return impl;
}

beforeEach(() => {
  jest.resetAllMocks();
  window.localStorage.clear();
  jest.mocked(useFeatureSupport).mockReturnValue(() => true);
  jest
    .mocked(requestOpenExternalUrl)
    .mockResolvedValue({ status: "completed" });
});

describe("sign in", () => {
  it("opens the API key page", () => {
    renderInTestProvider(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Get an API key" }));
    expect(requestOpenExternalUrl).toHaveBeenCalledWith({
      url: "https://three.ws/dashboard/api-keys",
    });
  });

  it("validates the key against three.ws and then shows the generator", async () => {
    const fetchMock = mockFetch(200, meResponse);
    renderInTestProvider(<App />);
    fireEvent.change(screen.getByPlaceholderText("sk_live_..."), {
      target: { value: "sk_live_abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Generate 3D model" }),
      ).toBeTruthy(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://three.ws/api/v1/me",
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: "Bearer sk_live_abc",
        }),
      }),
    );
    expect(window.localStorage.getItem(API_KEY_STORAGE_KEY)).toBe(
      "sk_live_abc",
    );
  });

  it("explains a rejected key and stays on the sign-in screen", async () => {
    mockFetch(401, { error: "invalid_token", message: "bad key" });
    renderInTestProvider(<App />);
    fireEvent.change(screen.getByPlaceholderText("sk_live_..."), {
      target: { value: "nope" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(screen.getByText(/did not accept your API key/)).toBeTruthy(),
    );
    expect(window.localStorage.getItem(API_KEY_STORAGE_KEY)).toBeNull();
  });

  it("rejects a key that lacks the generate scope", async () => {
    mockFetch(200, {
      data: { userId: "u1", auth: { scopes: ["read"] } },
    });
    renderInTestProvider(<App />);
    fireEvent.change(screen.getByPlaceholderText("sk_live_..."), {
      target: { value: "sk_live_ro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(screen.getByText(/cannot generate models/)).toBeTruthy(),
    );
  });
});

describe("signed in", () => {
  it("skips sign-in when a key is saved and disconnect clears it", () => {
    window.localStorage.setItem(API_KEY_STORAGE_KEY, "sk_live_saved");
    renderInTestProvider(<App />);
    expect(
      screen.getByRole("button", { name: "Generate 3D model" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect account" }));
    expect(screen.getByRole("button", { name: "Connect" })).toBeTruthy();
    expect(window.localStorage.getItem(API_KEY_STORAGE_KEY)).toBeNull();
  });

  it("lists the user's models and opens one", async () => {
    window.localStorage.setItem(API_KEY_STORAGE_KEY, "sk_live_saved");
    mockFetch(200, {
      models: [
        {
          id: "m1",
          title: "Marble chair",
          prompt: "chair",
          previewImageUrl: null,
          glbUrl: "https://three.ws/cdn/forge/x/m1.glb",
        },
      ],
    });
    renderInTestProvider(<App />);
    fireEvent.click(screen.getByRole("radio", { name: "My models" }));
    const item = await screen.findByRole("button", { name: "Marble chair" });
    fireEvent.click(item);
    expect(
      screen.getByRole("button", { name: "Add image to design" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Add turntable to design" }),
    ).toBeTruthy();
  });

  it("shows a designed empty state for an empty library", async () => {
    window.localStorage.setItem(API_KEY_STORAGE_KEY, "sk_live_saved");
    mockFetch(200, { models: [] });
    renderInTestProvider(<App />);
    fireEvent.click(screen.getByRole("radio", { name: "My models" }));
    expect(await screen.findByText(/No models yet/)).toBeTruthy();
  });
});
