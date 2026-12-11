import { useEffect, useState } from "react";
import { users } from "../api/index.js";

export default function useOpenWork(id) {
  const [state, setState] = useState({ id: null });
  useEffect(() => {
    if (!id) return;
    let active = true;
    users.openWork(id)
      .then(work => { if (active) setState({ id, work }); })
      .catch(error => { if (active) setState({ id, error: error.message }); });
    return () => { active = false; };
  }, [id]);
  return state.id === id ? state : {};
}
