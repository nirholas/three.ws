import { createStore } from "src/core/storage";

function blockedStorage(): Storage {
  const fail = () => {
    throw new Error("SecurityError");
  };
  return {
    getItem: fail,
    setItem: fail,
    removeItem: fail,
    clear: fail,
    key: fail,
    length: 0,
  } as unknown as Storage;
}

describe("createStore", () => {
  it("persists through the backing storage", () => {
    const backing = window.localStorage;
    const store = createStore(backing);
    store.set("k", "v");
    expect(backing.getItem("k")).toBe("v");
    expect(store.get("k")).toBe("v");
    store.remove("k");
    expect(backing.getItem("k")).toBeNull();
    expect(store.get("k")).toBeNull();
  });

  it("keeps working in memory when storage is blocked", () => {
    const store = createStore(blockedStorage());
    store.set("k", "v");
    expect(store.get("k")).toBe("v");
    store.remove("k");
    expect(store.get("k")).toBeNull();
  });

  it("works with no storage at all", () => {
    const store = createStore(null);
    store.set("k", "v");
    expect(store.get("k")).toBe("v");
  });
});
