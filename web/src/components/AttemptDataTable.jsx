import ReadyDataTable from "./ReadyDataTable.jsx";
const labels = {
  assigned: "Призначено",
  in_progress: "Проходиться",
  scored: "Завершено",
  cancelled: "Скасовано",
};
export default function AttemptDataTable({
  data,
  respondentId,
  loading,
  onOpen,
  onPerson,
}) {
  const columns = [
    {
      id: "methodic",
      header: "Методика",
      enableHiding: false,
      meta: { className: "ready-primary-cell" },
      cell: ({ row: { original: a } }) => (
        <>
          <button className="table-link" onClick={() => onOpen(a)}>
            {a.title}
          </button>
          <small className="sub">Редакція {a.version}</small>
        </>
      ),
    },
    ...(!respondentId
      ? [
          {
            id: "person",
            header: "Респондент",
            enableHiding: false,
            cell: ({ row }) => (
              <button
                className="table-link"
                onClick={() => onPerson(row.original.respondent_id)}
              >
                {row.original.respondent_name}
              </button>
            ),
          },
        ]
      : []),
    {
      id: "date",
      header: "Дата призначення",
      cell: ({ row }) =>
        new Date(row.original.created_at).toLocaleString("uk-UA", {
          timeZone: "Europe/Kyiv",
        }),
    },
    {
      id: "status",
      header: "Статус",
      enableHiding: false,
      cell: ({ row }) => (
        <span className={`qt-status qt-status-${row.original.status}`}>
          {labels[row.original.status] || row.original.status}
        </span>
      ),
    },
    {
      id: "progress",
      header: "Відповіді",
      cell: ({ row }) => (
        <span className="ready-answer-count">
          {row.original.answered} / {row.original.total}
        </span>
      ),
    },
    {
      id: "action",
      header: "Дія",
      enableHiding: false,
      cell: ({ row: { original: a } }) => (
        <button
          className={`btn ${a.status === "assigned" || a.status === "in_progress" ? "primary" : "ghost"} small`}
          onClick={() => onOpen(a)}
        >
          {a.status === "scored"
            ? "Результат"
            : a.status === "cancelled"
              ? "Переглянути"
              : a.status === "in_progress"
                ? "Продовжити"
                : "Розпочати"}
        </button>
      ),
    },
  ];
  return (
    <ReadyDataTable
      id={respondentId ? "person-attempts" : "attempts"}
      caption="Призначені тестування"
      data={data}
      columns={columns}
      loading={loading}
      onRowOpen={onOpen}
      rowLabel={(a) =>
        `Відкрити тестування: ${a.title}. ${a.respondent_name || ""}`
      }
    />
  );
}
