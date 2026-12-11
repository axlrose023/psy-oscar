export const passwordHint = "Від 6 до 20 символів, щонайменше одна велика й одна мала літера.";

export function validNewPassword(value) {
  const size = [...value].length;
  return size >= 6 && size <= 20 && /\p{Lu}/u.test(value) && /\p{Ll}/u.test(value);
}

// A respondent using the psychologist’s device does not enter these credentials.
export function respondentPassword() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return "Aa" + Array.from(bytes, (byte) => alphabet[byte % 64]).join("");
}
