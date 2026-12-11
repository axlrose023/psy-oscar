export const additionalKinds = {
  stress_group: "Група контролю стресу",
  children: "Підтримка дітей",
  family_notification: "Робота у групі сповіщення родини",
  supervision: "Супервізія / інтервізія",
  psychologist_training: "Навчання психологів",
  other: "Інше за підставою",
};

export function hasSpecialistRecipient(kind) {
  return kind === "supervision" || kind === "psychologist_training";
}

export function additionalDetails(extra) {
  if (!extra?.kind) return null;
  return {
    kind: extra.kind,
    source: (extra.source || "").trim(),
    minutes: extra.minutes == null || extra.minutes === "" ? null : Number(extra.minutes),
  };
}

export function additionalError(detail, count) {
  if (detail && !detail.source) return "Вкажіть підставу або документ обліку для обраного виду роботи.";
  if (detail?.minutes != null && (!Number.isInteger(detail.minutes) || detail.minutes < 0 || detail.minutes > 1440)) {
    return "Фактична тривалість має бути цілим числом від 0 до 1440 хвилин.";
  }
  if (count != null && count !== "" && (!Number.isInteger(Number(count)) || Number(count) < 0)) {
    return "Фактична кількість осіб має бути цілим невід’ємним числом.";
  }
  return "";
}

export function additionalLabel(event) {
  return event.activity_type === "other"
    ? additionalKinds[event.extra_work?.kind || event.received_subtype]
    : undefined;
}

export function additionalChanges({ before, after }) {
  const values = [
    ["Вид", additionalKinds[before.additional_work?.kind], additionalKinds[after.additional_work?.kind]],
    ["Підстава", before.additional_work?.source, after.additional_work?.source],
    ["Тривалість, хв", before.additional_work?.minutes, after.additional_work?.minutes],
    ["Фактично присутні", before.attendance, after.attendance],
  ];
  return values.filter(([, previous, current]) => (previous ?? null) !== (current ?? null))
    .map(([label, previous, current]) => `${label} · ${previous ?? "не вказано"} → ${current ?? "не вказано"}`);
}
