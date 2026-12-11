export function isIndividualRecovery(event) {
  return Boolean(event?.respondent_id && !event.participants?.length);
}

export function validRecoveryAttendance(count, individual, confirmed = []) {
  return Number.isInteger(count) && count >= 0 &&
    (individual ? count <= 1 : confirmed.length <= count);
}

export function recoveryCorrectionChanged(data, profile) {
  const saved = profile.data;
  const fields = ["method", "minutes", "observation", "conclusion", "recommendation"];
  return data.actual_count !== profile.actual_count ||
    Boolean(data.decompression) !== Boolean(saved.decompression) ||
    fields.some(key => (data[key] ?? "") !== (saved[key] ?? "")) ||
    [...(data.confirmed || [])].sort().join() !== [...(saved.confirmed || [])].sort().join();
}
