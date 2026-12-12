import ReadyDataTable from "./ReadyDataTable.jsx";
import { PERSONNEL_CATEGORIES } from "../data.js";
import Icon from "./Icon.jsx";

const name = (u) =>
  [u.last_name, u.first_name, u.patronymic].filter(Boolean).join(" ") ||
  u.username;
export default function DirectoryDataTable({
  data,
  loading,
  onOpen,
  onEdit,
  onArchive,
}) {
  const columns = [
    {
      id: "name",
      header: "Респондент",
      enableHiding: false,
      meta: { className: "ready-primary-cell" },
      cell: ({ row: { original: u } }) => (
        <button className="table-link" data-respondent-dossier={u.id} onClick={() => onOpen(u.id)}>
          {name(u)}
        </button>
      ),
    },
    {
      id: "rank",
      header: "Звання",
      cell: ({ row }) => row.original.military_rank || "—",
    },
    {
      id: "birth",
      header: "Дата народження",
      cell: ({ row }) =>
        row.original.birth_date?.split("-").reverse().join(".") || "—",
    },
    {
      id: "category",
      header: "Категорія",
      cell: ({ row }) =>
        PERSONNEL_CATEGORIES.find(
          (c) => c.value === row.original.personnel_category,
        )?.label ||
        row.original.personnel_category ||
        "—",
    },
    {
      id: "department",
      header: "Підрозділ",
      cell: ({ row }) => row.original.department || "—",
    },
    {
      id: "status",
      header: "Статус",
      enableHiding: false,
      cell: ({ row: { original: u } }) => (
        <span
          className={`qt-status ${u.is_active && !u.is_archived ? "qt-status-scored" : ""}`}
        >
          {u.is_archived ? "Архів" : u.is_active ? "Активний" : "Неактивний"}
        </span>
      ),
    },
    {
      id: "actions",
      header: "Дії",
      enableHiding: false,
      cell: ({ row: { original: u } }) => (
        <div className="respondent-row-actions">
          <button className="btn ghost small" onClick={() => onOpen(u.id)}>
            Досьє
          </button>
          {u.can_edit_respondent && (
            <button
              className="row-icon-button"
              title="Редагувати"
              aria-label={`Редагувати: ${name(u)}`}
              onClick={() => onEdit(u)}
            >
              <Icon name="edit" size={17} />
            </button>
          )}
          {!u.is_archived && (
            <button
              className="row-icon-button"
              title="Архівувати"
              aria-label={`Архівувати: ${name(u)}`}
              onClick={() => onArchive(u)}
            >
              <Icon name="archive" size={17} />
            </button>
          )}
        </div>
      ),
    },
  ];
  return (
    <ReadyDataTable
      id="respondents"
      caption="Особовий склад"
      data={data}
      columns={columns}
      loading={loading}
      onRowOpen={(person) => onOpen(person.id)}
      rowLabel={(person) => `Відкрити досьє: ${name(person)}`}
    />
  );
}
