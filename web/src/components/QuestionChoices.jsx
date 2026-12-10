export default function QuestionChoices({
  question,
  selected,
  onSelect,
  prefix = "question",
}) {
  return question.options.map((option) => (
    <label
      key={option.value}
      className={selected === option.value ? "is-selected" : ""}
    >
      <input
        type="radio"
        name={`${prefix}-${question.id}`}
        checked={selected === option.value}
        onChange={() => onSelect(option.value)}
      />
      <span className="test-option-indicator" aria-hidden="true" />
      <span>{option.label}</span>
    </label>
  ));
}
