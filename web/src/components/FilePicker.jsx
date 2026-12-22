import { useEffect, useId, useRef, useState } from "react";
import Icon from "./Icon.jsx";
import "./file-picker.css";

export default function FilePicker({
  action,
  filename,
  compact = false,
  disabled,
  onChange,
  ...props
}) {
  const inputRef = useRef(null);
  const statusId = useId();
  const [selected, setSelected] = useState("");
  const name = filename ?? selected;

  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const reset = (event) => queueMicrotask(() => {
      if (!event.defaultPrevented) setSelected("");
    });
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, []);

  return (
    <span className={`file-picker${compact ? " file-picker-compact" : ""}`}>
      <span className="file-picker-button btn ghost">
        <Icon name="upload" size={17} />
        <span aria-hidden="true">{action || (name ? "Змінити файл" : "Обрати файл")}</span>
        <input
          {...props}
          ref={inputRef}
          type="file"
          className="file-picker-input"
          disabled={disabled}
          aria-describedby={[props["aria-describedby"], !compact && statusId].filter(Boolean).join(" ") || undefined}
          onChange={(event) => {
            onChange?.(event);
            setSelected(event.target.files?.[0]?.name || "");
          }}
        />
      </span>
      {!compact && (
        <span className="file-picker-name" id={statusId} aria-live="polite" title={name || undefined}>
          {name || "Файл не обрано"}
        </span>
      )}
    </span>
  );
}
