export function manualDefinition(definition) {
  const { content, scoring } = definition;
  if (
    !Array.isArray(content?.questions) ||
    !content.questions.length ||
    !Array.isArray(scoring?.scales) ||
    !scoring.scales.length ||
    content.questions.some((question) => !Array.isArray(question?.options)) ||
    scoring.scales.some((scale) => !scale?.weights)
  )
    throw new Error("У JSON потрібні запитання з варіантами й шкали з ключами.");
  if (
    !["weighted_sum_v1", "weighted_sum_v2"].includes(scoring.engine) ||
    Object.keys(scoring).some((key) => !["engine", "scales", "conclusions"].includes(key)) ||
    content.time_limit_seconds ||
    Object.keys(content.norm_groups || {}).length ||
    content.questions.some((question) => question.image || question.kind)
  )
    throw new Error("Ця редакція потребує окремого алгоритму або формату завдань.");
  const textContent = { ...content, requires_consent: true };
  delete textContent.norm_groups;
  return {
    ...definition,
    code: "",
    content: textContent,
    scoring: {
      ...scoring,
      scales: scoring.scales.map((scale) => ({
        ...scale,
        weights: Object.fromEntries(
          content.questions.map((question) => {
            const previous = scale.weights[question.id];
            return [
              question.id,
              previous
                ? Object.fromEntries(
                    question.options.map(({ value }) => [value, previous[value] ?? 0]),
                  )
                : null,
            ];
          }),
        ),
      })),
    },
  };
}

export function enteredNumber(value) {
  if (value == null || String(value).trim() === "") return null;
  const text = String(value).trim().replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text))
    return NaN;
  return Number(text);
}

export function manualPayload(form, checksum) {
  const { methodic_id, version, title, source, content, scoring, warnings } = form;
  return {
    methodic_id,
    version: version.trim(),
    title: title.trim(),
    source: source.trim(),
    content: { ...content, requires_consent: true },
    scoring: {
      scales: scoring.scales.map((scale) => ({
        ...scale,
        label: scale.label.trim(),
        weights: Object.fromEntries(
          content.questions.flatMap((question, index) => {
            if (!Object.hasOwn(scale.weights, question.id)) return [];
            const previous = scale.weights[question.id];
            if (previous === null) return [[question.id, null]];
            return [
              [
                question.id,
                Object.fromEntries(
                  question.options.map(({ value }) => {
                    const weight = enteredNumber(previous[value]);
                    if (weight !== null && (!Number.isFinite(weight) || Math.abs(weight) > 1e9))
                      throw new Error(`Перевірте вагу запитання ${index + 1} у шкалі «${scale.label}».`);
                    return [value, weight];
                  }),
                ),
              ],
            ];
          }),
        ),
      })),
      conclusions: scoring.conclusions || [],
    },
    warnings,
    expected_checksum: checksum || null,
  };
}
