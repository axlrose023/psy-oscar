import { useEffect, useState } from "react";
import { MantineProvider, createTheme } from "@mantine/core";
import { DatesProvider } from "@mantine/dates";
import "dayjs/locale/uk";
import {
  UiFeaturesContext,
  UI_STORAGE_KEY,
  resolveFeatures,
} from "../lib/ui-features.js";
import defaults from "../config/ui-improvements.json";

const theme = createTheme({
  primaryColor: "olive",
  colors: {
    olive: [
      "#f6f6ef",
      "#edeee2",
      "#d9dcc5",
      "#c3c7a6",
      "#a8ae82",
      "#8c936a",
      "#747b55",
      "#626947",
      "#505639",
      "#41462e",
    ],
  },
  fontFamily: 'Arial, "Helvetica Neue", sans-serif',
  defaultRadius: "md",
  focusRing: "auto",
  components: { Button: { defaultProps: { radius: "md" } } },
});
function readPreferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(UI_STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}
export default function UiImprovementsProvider({
  children,
  availability = defaults,
  initialPreferences,
}) {
  const [preferences, setPreferences] = useState(
    initialPreferences ?? readPreferences,
  );
  const [storageError, setStorageError] = useState("");
  const features = resolveFeatures(preferences, availability);
  function update(next) {
    setPreferences(next);
    try {
      localStorage.setItem(UI_STORAGE_KEY, JSON.stringify(next));
      setStorageError("");
    } catch {
      setStorageError(
        "Налаштування діють зараз, але браузер не дозволив зберегти їх. Після перезавантаження перевірте перемикачі.",
      );
    }
  }
  useEffect(() => {
    const changed = (event) => {
      if (event.key === UI_STORAGE_KEY || event.key === null)
        setPreferences(readPreferences());
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  return (
    <UiFeaturesContext.Provider
      value={{
        features,
        availability,
        storageError,
        setFeature: (id, enabled) => update({ ...preferences, [id]: enabled }),
        setAll: (enabled) =>
          update(
            Object.fromEntries(
              Object.keys(defaults).map((id) => [id, enabled]),
            ),
          ),
      }}
    >
      <MantineProvider theme={theme} forceColorScheme="light">
        <DatesProvider
          settings={{ locale: "uk", firstDayOfWeek: 1, weekendDays: [0, 6] }}
        >
          {children}
        </DatesProvider>
      </MantineProvider>
    </UiFeaturesContext.Provider>
  );
}
