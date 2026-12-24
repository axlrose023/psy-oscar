// A network or server failure says nothing about rights, so what the same person has already
// been shown may stay. Any other refusal must clear it.
export const accessUnchanged = (error) => !error.status || error.status >= 500;
