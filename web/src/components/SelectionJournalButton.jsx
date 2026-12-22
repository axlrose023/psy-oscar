import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

export default function SelectionJournalButton({ respondentId, section, onOpen, disabled = false }) {
  const button = useRef(null);
  const focused = useRef(false);
  const location = useLocation();
  const returnFocus = location.state?.focusSelectionFor === respondentId;
  useEffect(() => {
    if (!returnFocus) focused.current = false;
    else if (!focused.current && !disabled) {
      button.current?.focus();
      focused.current = true;
    }
  }, [returnFocus, disabled]);
  return (
    <button className="btn ghost small" ref={button} disabled={disabled} onClick={() => onOpen(respondentId, section)}>
      Справи ППВ
    </button>
  );
}
