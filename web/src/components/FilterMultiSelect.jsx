import { useRef } from "react";
import { MultiSelect } from "@mantine/core";
import Icon from "./Icon.jsx";

export default function FilterMultiSelect({ clearLabel, className = "", ...props }) {
  const field = useRef(null);
  return (
    <MultiSelect
      {...props}
      ref={field}
      className={`filter-multiselect ${className}`.trim()}
      clearable
      clearButtonProps={{
        "aria-label": clearLabel,
        "aria-hidden": false,
        tabIndex: 0,
        onClick: () => field.current?.focus(),
      }}
      rightSection={<Icon name="chevron" size={14} className="filter-select-chevron" />}
    />
  );
}
