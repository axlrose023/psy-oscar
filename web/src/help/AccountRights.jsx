import Icon from "../components/Icon.jsx";

const descriptions = {
  admin: {
    title: "Адміністратор",
    text: "Створюйте облікові записи, керуйте доступом працівників і налаштовуйте каталог методик.",
    start: "Для нового облікового запису відкрийте «Психологи» → «Додати користувача».",
  },
  psychologist: {
    title: "Психолог",
    text: "Плануйте роботу, ведіть прийоми й призначайте тестування у межах доступних вам напрямів та закріплень.",
    start: "Почніть із «Робочого столу» або знайдіть КПС в «Особовому складі».",
  },
};

export default function AccountRights({ heading, capabilities, onBack }) {
  const role = capabilities.admin ? "admin" : "psychologist";
  const { title, text, start } = descriptions[role];
  const permissions = [
    capabilities.staffAuthority && "Переглядати роботу працівників у межах вашої службової області.",
    capabilities.selectionReview && "Розглядати повторні справи ППВ у межах вашої службової області.",
    capabilities.calendarRegistrar && "Вносити записи до службового календаря в межах наданих повноважень.",
  ].filter(Boolean);

  return (
    <article className="guide-rights">
      <button type="button" className="text-btn guide-all" onClick={onBack}>
        <Icon name="arrow" size={16} /> До інструкції
      </button>
      <h2 ref={heading} tabIndex={-1} data-dialog-initial-focus>Мої права</h2>
      <div className="guide-role-card">
        <Icon name="user" size={20} />
        <div>
          <span className="guide-role-label">Ваша роль</span>
          <h3>{title}</h3>
          <p>{text}</p>
          <p>{start}</p>
        </div>
      </div>
      {permissions.length > 0 && (
        <>
          <h3>Додаткові повноваження</h3>
          <ul className="guide-rights-list">
            {permissions.map((permission) => <li key={permission}>{permission}</li>)}
          </ul>
        </>
      )}
      <h3>Якщо дія недоступна</h3>
      <p>Права керівника й діловода надаються окремо. Для роботи з конкретною КПС звірте напрям і строк закріплення. За уточненням зверніться до уповноваженого керівника.</p>
      <details className="guide-other-roles">
        <summary>Інші ролі в Oscar</summary>
        <dl>
          {Object.entries(descriptions).filter(([id]) => id !== role).map(([id, other]) => (
            <div key={id}><dt>{other.title}</dt><dd>{other.text}</dd></div>
          ))}
          <div>
            <dt>Респондент</dt>
            <dd>Проходить призначену методику на екрані, який передає психолог. Службовий кабінет доступний працівникам.</dd>
          </div>
        </dl>
      </details>
    </article>
  );
}
