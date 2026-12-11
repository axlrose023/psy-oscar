import { ACTIVITY_TYPES, PPV_VERDICTS } from "../data.js";
import { fmtDate, shortName } from "./people.js";

export function includeLinked(options, linked) {
  return linked?.id && !options.some(item => item.id === linked.id)
    ? [linked, ...options]
    : options;
}

export function certificateLabel(item) {
  const verdict = PPV_VERDICTS.find(option => option.value === item.verdict)?.label;
  return [fmtDate(item.certificate_date), verdict, item.recommended_activity, item.id.slice(-8)]
    .filter(Boolean).join(" · ");
}

export function interviewLabel(item) {
  const activity = ACTIVITY_TYPES.find(option => option.value === item.activity_type)?.label;
  return [fmtDate(item.interview_date), activity, item.psychologist && shortName(item.psychologist), item.id.slice(-8)]
    .filter(Boolean).join(" · ");
}

export function eventLabel(event) {
  const activity = ACTIVITY_TYPES.find((option) => option.value === event.activity_type);
  return [fmtDate(event.date), event.content || activity?.label || event.activity_type]
    .filter(Boolean).join(" · ");
}
