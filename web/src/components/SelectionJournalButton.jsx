import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

export default function SelectionJournalButton({ respondentId, section, onOpen }) {
  const button = useRef(null);
  const location = useLocation();
  useEffect(() => {
    if (location.state?.focusSelectionFor === respondentId) button.current?.focus();
  }, [location.key, location.state, respondentId]);
  return (
    <button className="btn ghost small" ref={button} onClick={() => onOpen(respondentId, section)}>
      Справи ППВ
    </button>
  );
}
