import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearTokens,
  getRefresh,
  getToken,
  groupWellbeing,
  setTokens,
  supervised,
  users,
} from "../src/api/index.js";

const unauthorized = vi.fn();
const profile = { id: "demo-psychologist" };
const renewed = { access_token: "new-access", refresh_token: "new-refresh" };
const reply = (status, data) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => data,
});

beforeEach(() => {
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  });
  vi.stubGlobal("fetch", vi.fn());
  window.addEventListener("psy:unauthorized", unauthorized);
  setTokens("old-access", "old-refresh");
});

afterEach(() => {
  window.removeEventListener("psy:unauthorized", unauthorized);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  [true, "", "/api"],
  [true, "https://other.invalid", "/api"],
  [false, "/api/", "/api"],
  [false, "http://localhost:9090/", "http://localhost:9090"],
  [false, "", "http://localhost:8000"],
])("resolves the API base (production=%s, override=%s)", async (prod, override, base) => {
  vi.stubEnv("PROD", prod);
  vi.stubEnv("VITE_API_URL", override);
  vi.resetModules();
  const { groupWellbeing, supervised, users: client } = await import("../src/api/index.js");
  fetch.mockResolvedValueOnce(reply(401)).mockResolvedValueOnce(reply(200, renewed));
  fetch.mockResolvedValue(reply(200, profile));
  await client.list({ role: ["psychologist", "respondent"] });
  await groupWellbeing.form("synthetic");
  await supervised.current();
  const expected = new URL(base, window.location.origin).href.replace(/\/$/, "");
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    expected + "/users?role=psychologist&role=respondent",
    expected + "/auth/refresh",
    expected + "/users?role=psychologist&role=respondent",
    expected + "/group-wellbeing/form",
    expected + "/testing/handoff/current",
  ]);
  expect(fetch.mock.calls[3][1].credentials).toBe("omit");
  expect(fetch.mock.calls[4][1].credentials).toBe("include");
});

it("reports an oversized upload even when the proxy returns HTML", async () => {
  fetch.mockResolvedValueOnce({
    status: 413,
    ok: false,
    json: async () => { throw new SyntaxError("HTML"); },
  });
  await expect(users.me()).rejects.toMatchObject({
    message: "Запит завеликий. Перевірте розмір вкладень.",
    status: 413,
  });
});

it.each([
  [403, () => supervised.current(), "Не вдалося виконати дію. Запросіть психолога."],
  [404, () => groupWellbeing.form("synthetic"), "Не вдалося надіслати запит"],
])("preserves status %s when a testing request receives a proxy HTML error", async (status, load, message) => {
  fetch.mockResolvedValueOnce({
    status,
    ok: false,
    json: async () => { throw new SyntaxError("HTML"); },
  });
  await expect(load()).rejects.toMatchObject({ status, message });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each(["offline", 503])("retains the session after %s and retries successfully", async (failure) => {
  fetch.mockResolvedValueOnce(reply(401));
  if (failure === "offline") fetch.mockRejectedValueOnce(new TypeError("offline"));
  else fetch.mockResolvedValueOnce(reply(failure));

  await expect(users.me()).rejects.toThrow("Не вдалося перевірити сесію");
  expect([getToken(), getRefresh()]).toEqual(["old-access", "old-refresh"]);
  expect(unauthorized).not.toHaveBeenCalled();

  fetch
    .mockResolvedValueOnce(reply(401))
    .mockResolvedValueOnce(reply(200, renewed))
    .mockResolvedValueOnce(reply(200, profile));
  await expect(users.me()).resolves.toEqual(profile);
  expect(fetch.mock.lastCall[1].headers.Authorization).toBe("Bearer new-access");
  expect(getRefresh()).toBe(renewed.refresh_token);
});

it.each([401, 403])("signs out when refresh is rejected with %i", async (status) => {
  fetch.mockResolvedValueOnce(reply(401)).mockResolvedValueOnce(reply(status));
  await expect(users.me()).rejects.toThrow("Сесія закінчилась");
  expect([getToken(), getRefresh()]).toEqual([null, null]);
  expect(unauthorized).toHaveBeenCalledTimes(1);
});

it("shares an in-flight refresh between requests", async () => {
  let finishRefresh;
  const refresh = vi.fn(
    () => new Promise((resolve) => {
      finishRefresh = resolve;
    }),
  );
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/auth/refresh")) return refresh();
    return options.headers.Authorization === "Bearer new-access"
      ? reply(200, profile)
      : reply(401);
  });
  const requests = Promise.all([users.me(), users.me()]);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
  finishRefresh(reply(200, renewed));
  await expect(requests).resolves.toEqual([profile, profile]);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it.each([200, 401])("ignores a late refresh response (%i) after switching account", async (status) => {
  let finishRefresh;
  fetch.mockResolvedValueOnce(reply(401)).mockImplementationOnce(() =>
    new Promise((resolve) => {
      finishRefresh = resolve;
    }),
  );
  const pending = users.me();
  await vi.waitFor(() => expect(finishRefresh).toBeTypeOf("function"));
  clearTokens();
  setTokens("other-access", "other-refresh");
  finishRefresh(reply(status, renewed));
  await expect(pending).rejects.toThrow("Сесію змінено");
  expect([getToken(), getRefresh()]).toEqual(["other-access", "other-refresh"]);
  expect(unauthorized).not.toHaveBeenCalled();
});
