import { createContext, useContext } from "react";

export const GuidanceContext = createContext(null);
export const GuidanceDrawer = createContext(undefined);
export const useGuidance = () => useContext(GuidanceContext);

const ignore = () => () => {};
export function useGuidanceAction() {
  return useGuidance()?.track || ignore;
}
