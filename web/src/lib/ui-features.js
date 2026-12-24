import { createContext, useContext } from "react";

export const UiFeaturesContext = createContext({ features: {} });
export const useUiFeatures = () => useContext(UiFeaturesContext);
