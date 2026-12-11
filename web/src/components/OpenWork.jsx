import { Link } from "react-router-dom";
import { fmtDate } from "../lib/people.js";

export default function OpenWork({ work, error, onNavigate }) {
  if (error) return <p role="alert">{error}</p>;
  if (!work) return <p role="status">Перевіряємо відкриту роботу…</p>;
  return <>
    {work.items.length > 0 && <>
      <strong>Відкрита робота</strong>
      <ul>{work.items.map(row => <li key={row.title + row.id}><Link to={row.href} onClick={onNavigate}>
        {row.title}{row.date && " · " + fmtDate(row.date.slice(0, 10))}
      </Link></li>)}</ul>
    </>}
    {work.restricted && <p>Додаткові записи може перевірити відповідальний керівник.</p>}
    {!work.items.length && !work.restricted && <p>Відкритих справ, прийомів і доручень немає.</p>}
  </>;
}
