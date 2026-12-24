import { MantineProvider, createTheme } from "@mantine/core";
import { DatesProvider } from "@mantine/dates";
import "dayjs/locale/uk";
import { UiFeaturesContext } from "../lib/ui-features.js";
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
export default function UiImprovementsProvider({ children, availability = defaults }) {
  return (
    <UiFeaturesContext.Provider value={{ features: availability }}>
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
