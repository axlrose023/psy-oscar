export function hasAnswer(question, value) {
  if (!value?.trim()) return false;
  if (question?.kind !== "points") return true;
  const [first, second] = value.split("-");
  return !!first && !!second && first !== second;
}
