import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { users } from "../api/index.js";
import { useClinicalWorkflow } from "./clinical-workflow.jsx";

const pendingProfiles = new Map();
export const ProcessWorkspaceContext = createContext(null);
function readCurrentProfile(id) {
  if (!pendingProfiles.has(id)) {
    pendingProfiles.set(id,users.me().finally(()=>pendingProfiles.delete(id)));
  }
  return pendingProfiles.get(id);
}

export function useProcessWorkspace(currentUser, options) {
  const { pathname } = useLocation();
  const sharedProfile = useContext(ProcessWorkspaceContext);
  const shared = sharedProfile?.id === currentUser?.id ? sharedProfile : null;
  // Filters and tabs share the same workspace capability. Replacing search
  // parameters must not unmount the workspace while the profile is checked.
  const individual = useProcessCapability(shared ? null : currentUser, pathname, options);
  if (!shared) return individual;
  if (options?.withVerification) return shared;
  return options?.retainNavigation ? shared.navigation : shared.current;
}

function useProcessCapability(currentUser, key, { retainNavigation = false, withVerification = false, initialVerified = false } = {}) {
  const { enabled } = useClinicalWorkflow();
  const id = currentUser?.id;
  // App has just authenticated this exact route through /users/me.
  const [verified, setVerified] = useState(() => initialVerified && enabled && id ? {
    key, id, allowed: currentUser.workspace_processes === true,
  } : null);
  const skipFirstCheck = useRef(!!verified);
  useEffect(() => {
    const alreadyVerified = skipFirstCheck.current;
    skipFirstCheck.current = false;
    if (!enabled || !id) return;
    let active = true;
    let order = 0;
    async function check() {
      const current = ++order;
      try {
        const profile = await readCurrentProfile(id);
        if (active && current === order) setVerified({
          key, id, allowed: profile.id === id && profile.workspace_processes === true,
        });
      } catch {
        if (active && current === order) setVerified({key, id, allowed:false});
      }
    }
    if (!alreadyVerified) check();
    window.addEventListener("focus", check);
    return () => { active = false; window.removeEventListener("focus", check); };
  }, [enabled, id, key]);
  if (!enabled || !id) return withVerification ? { navigation: false, confirmed: false, current: false } : false;
  const confirmed = verified?.id === id ? verified.allowed : null;
  const current = confirmed !== null && verified.key === key ? confirmed : currentUser.workspace_processes ? null : false;
  const navigation = confirmed ?? (currentUser.workspace_processes === true);
  return withVerification ? { navigation, confirmed, current } : retainNavigation ? navigation : current;
}
