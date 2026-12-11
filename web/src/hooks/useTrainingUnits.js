import { useEffect, useState } from "react";
import { training } from "../api/index.js";

export default function useTrainingUnits(enabled = true, revision = 0) {
  const [options, setOptions] = useState([]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    training.units()
      .then((items) => { if (active) setOptions(items); })
      .catch(() => { if (active) setOptions(null); });
    return () => { active = false; };
  }, [enabled, revision]);
  return options;
}
