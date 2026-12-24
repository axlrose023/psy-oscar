import { useEffect, useRef, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import Icon from "./Icon.jsx";
import { recordActivation } from "../lib/record-activation.js";

function accountScope() {
  try {
    const token = localStorage.getItem("psy_token");
    return (
      JSON.parse(
        atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
      ).sub || "local"
    );
  } catch {
    return "local";
  }
}
function readView(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") || {};
  } catch {
    return {};
  }
}
// The columns are rebuilt on every render. As a component, a new cell function would replace the
// buttons in the row and take the focus from them, so call it as a plain function.
const renderCell = (cell) => cell.column.columnDef.cell(cell.getContext());
export default function ReadyDataTable(props) {
  const storageKey = `psy_table_view_v1:${accountScope()}:${props.id}`;
  return <TableView key={storageKey} {...props} storageKey={storageKey} />;
}
function TableView({
  data,
  columns,
  caption,
  loading,
  storageKey,
  onRowOpen,
  rowLabel,
}) {
  "use no memo"; // TanStack v8 returns mutable table methods; keep this boundary outside compiler memoization.
  const [visibility, setVisibility] = useState(() =>
    Object.fromEntries(
      Object.entries(readView(storageKey).visibility || {}).filter(([id]) =>
        columns.some(
          (column) => column.id === id && column.enableHiding !== false,
        ),
      ),
    ),
  );
  const [compact, setCompact] = useState(
    () => readView(storageKey).compact === true,
  );
  const [storageError, setStorageError] = useState("");
  const menu = useRef(null);
  useEffect(() => {
    const close = (event) => {
      if (menu.current && !menu.current.contains(event.target))
        menu.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  // React Compiler is not enabled here; v8's mutable methods stay in this un-memoized adapter.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.id,
    state: { columnVisibility: visibility },
    manualPagination: true,
    enableSorting: false,
  });
  function save(nextVisibility, nextCompact) {
    setVisibility(nextVisibility);
    setCompact(nextCompact);
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ visibility: nextVisibility, compact: nextCompact }),
      );
      setStorageError("");
    } catch {
      setStorageError(
        "Браузер не зберіг налаштування таблиці. Поточний вигляд залишається доступним.",
      );
    }
  }
  const rows = table.getRowModel().rows;
  return (
    <section
      className={`ready-data-table ${compact ? "is-compact" : ""}`}
      aria-label={caption}
      aria-busy={loading}
    >
      <div className="ready-table-tools">
        <span>{caption}</span>
        <div>
          <label className="ready-density">
            <input
              type="checkbox"
              checked={compact}
              onChange={(e) => save(visibility, e.target.checked)}
            />
            Компактні рядки
          </label>
          <details
            className="ready-columns"
            ref={menu}
            onKeyDown={(event) => {
              if (event.key === "Escape" && menu.current.open) {
                event.preventDefault();
                event.stopPropagation();
                menu.current.open = false;
                menu.current.querySelector("summary").focus();
              }
            }}
          >
            <summary>
              <span>Колонки</span>
              <Icon name="chevron" size={16} className="disclosure-chevron" />
            </summary>
            <div className="ready-column-menu">
              {table.getAllLeafColumns().map((column) => (
                <label key={column.id}>
                  <input
                    type="checkbox"
                    checked={column.getIsVisible()}
                    disabled={!column.getCanHide()}
                    onChange={(e) =>
                      save(
                        { ...visibility, [column.id]: e.target.checked },
                        compact,
                      )
                    }
                  />
                  {column.columnDef.meta?.label || column.columnDef.header}
                </label>
              ))}
              <button
                type="button"
                className="text-btn"
                onClick={() => save({}, false)}
              >
                Відновити колонки
              </button>
            </div>
          </details>
        </div>
      </div>
      {storageError && (
        <p className="hint" role="status">
          {storageError}
        </p>
      )}
      <div className="ready-table-scroll">
        <table className="tbl">
          <caption className="sr-only">{caption}</caption>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => (
                  <th key={header.id} scope="col">
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                {...recordActivation(
                  row.original,
                  onRowOpen,
                  rowLabel?.(row.original),
                )}
              >
                {row.getVisibleCells().map((cell) => (
                  <td
                    key={cell.id}
                    className={cell.column.columnDef.meta?.className}
                  >
                    {renderCell(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ready-mobile-cards">
        {rows.map((row) => (
          <article
            key={row.id}
            {...recordActivation(
              row.original,
              onRowOpen,
              rowLabel?.(row.original),
            )}
          >
            {row.getVisibleCells().map((cell) => (
              <div
                key={cell.id}
                className={cell.column.columnDef.meta?.className}
              >
                <small>
                  {cell.column.columnDef.meta?.label ||
                    cell.column.columnDef.header}
                </small>
                <div>
                  {renderCell(cell)}
                </div>
              </div>
            ))}
          </article>
        ))}
      </div>
    </section>
  );
}
