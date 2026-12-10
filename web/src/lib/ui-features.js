import { createContext, useContext } from "react";
import defaults from "../config/ui-improvements.json";

export const UI_FEATURES = [
  { id: "components", title: "1. Форми й компоненти", detail: "Mantine: поля дат і форма призначення. Вимкнення повертає попередні компоненти." },
  { id: "tables", title: "2. Таблиці та компоновка", detail: "Оновлені таблиці, вибір колонок і щільність рядків. Вимкнення повертає попередні таблиці." },
  { id: "calendar", title: "3. Календар планування", detail: "FullCalendar: місяць, тиждень і список. Вимкнення повертає попередній перелік заходів." },
  { id: "charts", title: "4. Інтерактивна динаміка", detail: "Recharts: графік із точними підказками. Вимкнення повертає попередній SVG-графік." },
];
export const UI_STORAGE_KEY = "psy_ui_improvements_v1";
export const UiFeaturesContext = createContext({
  features: Object.fromEntries(UI_FEATURES.map(({ id }) => [id, false])),
  availability: defaults,
  setFeature: () => {},
  setAll: () => {},
  storageError: "",
});
export function resolveFeatures(preferences = {}, availability = defaults) {
  return Object.fromEntries(UI_FEATURES.map(({ id }) => [id, availability[id] === true && preferences[id] !== false]));
}
export const useUiFeatures = () => useContext(UiFeaturesContext);
