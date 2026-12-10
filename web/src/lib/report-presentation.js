export function reportWarnings(data) {
  const messages = [
    ...(data.calculation?.warnings || []),
    ...(data.warnings || []),
  ];
  const k = data.report?.scales?.find((scale) => scale.id === "K")?.raw;
  const tableWarnings = new Set(
    (data.report?.scales || [])
      .filter((scale) => scale.issue)
      .map((scale) => `Шкала ${scale.id}: ${scale.issue}`),
  );
  return [
    ...new Set(
      messages.flatMap((message) => {
        if (tableWarnings.has(message)) return []; // These exact limitations are already shown in the scale table.
        if (
          message.includes(
            "Попередній розрахунок за неперевіреною редакцією",
          ) ||
          message.includes("Перенесено з наданого документа")
        )
          return [
            "Результат попередній. Перед використанням його має перевірити психолог-методист.",
          ];
        if (message.includes("двох варіантів ключа шкали 5"))
          return [
            "Шкала 5: T-бал недоступний, оскільки не підтверджено вибір ключа для обраних норм.",
          ];
        if (message.includes("У таблицях є порожні клітинки"))
          return ["Для частини значень у таблиці норм немає T-балів."];
        if (message.includes("У таблиці поправок немає K=0"))
          return k === 0
            ? [
                "За K=0 недоступна поправка для частини шкал. Скориговані й T-бали для них не визначено.",
              ]
            : [];
        return [message]; // Preserve methodic-specific warnings that have no presentation rule.
      }),
    ),
  ];
}
export function reportSourceLabel(source = "") {
  return (source || "")
    .replace(/\s*;?\s*SHA-?256\s*:?\s*[a-f0-9]{64}/gi, "")
    .replace(/[;\s]+$/, "");
}
