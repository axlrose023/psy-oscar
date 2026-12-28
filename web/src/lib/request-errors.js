// A network or server failure says nothing about rights, so what the same person has already
// been shown may stay. Any other refusal must clear it.
export const accessUnchanged = (error) => !error.status || error.status >= 500;

// fetch rejects a failed connection with a browser-specific TypeError.
// Keep the server's own explanation for completed requests.
export function readErrorMessage(error) {
  return error instanceof TypeError && !error.status
    ? "Не вдалося отримати дані. Перевірте з’єднання та повторіть спробу."
    : error.message;
}
