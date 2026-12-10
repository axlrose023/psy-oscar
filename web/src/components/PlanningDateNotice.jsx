import { useEffect, useState } from "react";
import { events } from "../api/index.js";

export default function PlanningDateNotice({ day, person }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!day) return;
    let active = true;
    events
      .warnings(day, person)
      .then((items) => {
        if (active) setResult({ day, person, items });
      })
      .catch(() => {
        if (active) setResult(null);
      });
    return () => {
      active = false;
    };
  }, [day, person]);
  if (
    !day ||
    result?.day !== day ||
    result?.person !== person ||
    !result.items.length
  )
    return null;
  return (
    <div role="status" className="hint">
      {result.items.map((w) => (
        <p key={w.kind}>{w.text}</p>
      ))}
    </div>
  );
}
