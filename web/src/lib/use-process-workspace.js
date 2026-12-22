import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { users } from "../api/index.js";
import { accountKey, useClinicalWorkflow } from "./clinical-workflow.jsx";

const pendingProfiles = new Map();
function readCurrentProfile(id) {
  if (!pendingProfiles.has(id)) {
    pendingProfiles.set(id,users.me().finally(()=>pendingProfiles.delete(id)));
  }
  return pendingProfiles.get(id);
}

export function preferProcessWorkspace(enabled) {
  localStorage.setItem(accountKey("processes"), enabled ? "on" : "off");
  window.dispatchEvent(new Event("oscar:process-preference"));
}

export function useProcessWorkspace(currentUser, options) {
  const { pathname } = useLocation();
  // Filters and tabs share the same workspace capability. Replacing search
  // parameters must not unmount the workspace while the profile is checked.
  return useProcessCapability(currentUser, pathname, options);
}

function processesEnabled(profile, ignorePreference) {
  if (!profile.workspace_processes) return false;
  if (ignorePreference) return true;
  try { return localStorage.getItem(accountKey("processes")) !== "off"; }
  catch { return false; }
}

export function useProcessCapability(currentUser, key, { ignorePreference = false, retainNavigation = false, withVerification = false } = {}) {
  const { enabled } = useClinicalWorkflow();
  const [verified, setVerified] = useState(null);
  const id = currentUser?.id;
  useEffect(() => {
    if (!enabled || !id) return;
    let active = true;
    let order = 0;
    async function check() {
      const current = ++order;
      try {
        const profile = await readCurrentProfile(id);
        if (active && current === order) setVerified({
          key, id, allowed: profile.id === id && processesEnabled(profile, ignorePreference),
        });
      } catch {
        if (active && current === order) setVerified({key, id, allowed:false});
      }
    }
    check();
    window.addEventListener("focus", check);
    window.addEventListener("oscar:process-preference", check);
    return () => { active = false; window.removeEventListener("focus", check); window.removeEventListener("oscar:process-preference", check); };
  }, [enabled, id, key, ignorePreference]);
  if (withVerification) {
    if (!enabled || !id) return { navigation: false, confirmed: false };
    const confirmed = verified?.id === id ? verified.allowed : null;
    return { navigation: confirmed ?? processesEnabled(currentUser, ignorePreference), confirmed };
  }
  if (!enabled || !id) return false;
  if (verified?.id === id && (verified.key === key || retainNavigation)) return verified.allowed;
  if (retainNavigation) return processesEnabled(currentUser, ignorePreference);
  return currentUser.workspace_processes ? null : false;
}
