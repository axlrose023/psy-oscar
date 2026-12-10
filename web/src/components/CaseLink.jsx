import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { selection } from "../api/index.js";
import { fmtDate } from "../lib/people.js";

export default function CaseLink({ kind, id, onOpen }) {
  const [item, setItem] = useState(null);
  useEffect(() => {
    let live = true;
    if (id)
      selection
        .containing(kind, id)
        .then((value) => {
          if (live) setItem(value ? { ...value, source: id } : null);
        })
        .catch(() => {
          if (live) setItem(null);
        });
    return () => {
      live = false;
    };
  }, [kind, id]);
  if (!item || item.source !== id) return null;
  return (
    <Link
      className="btn ghost small"
      to={"/selection/" + item.id}
      onClick={onOpen}
    >
      Відкрити справу ППВ{" "}
      {item.number ? "№ " + item.number : "від " + fmtDate(item.opened)}
    </Link>
  );
}
