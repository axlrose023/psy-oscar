# Oscar · с чего начать

Указатель для проектной команды. Содержание живёт в канонических документах ниже, здесь только переходы. Хранилище Obsidian открыто на корне репозитория. Поэтому ссылки документов на `new/`, `src/`, `web/` и `AGENTS.md` открываются без копий. Word, HTML и код открываются во внешнем приложении.

## Действующие документы

| Что нужно | Документ |
|---|---|
| Как сейчас работает психолог в Oscar | [Інструкція психолога, PDF](user-guide/instruktsiia-psykholoha-oscar.pdf) · [HTML-версия](user-guide/index.html) |
| Согласованная концепция | [Как психолог ведёт работу](psychologist-process-concept.md) — итог после двух ревью |
| Карта процессов | [Восемь направлений и пересборка](process-map-and-rollout.md) · [КПС и работа с человеком](support-process.md) · [Решения после ревью и покрытие 16 модулей ТЗ](process-design-brief.md) · [Интерактивный макет](implementation-plans/process-mockups.html) |
| План реализации процессов | [Поставки 0–7, данные, права, контракт](implementation-plans/psychologist-processes.md) · [Уточнения по ППВ и возвратам, четыре поставки](implementation-plans/process-workflow-fixes-2026-12-12.md) |
| Восемь предметных задач | [Сверка, общие контракты, очередь](implementation-after-new-audit.md) · [Правила компоновки](plan-workflows-and-ux.md) |
| Журнал поставок | [Протокол поставок процессов](implementation-plans/process-delivery-log.md) · очередь задач 1–8 в [сверке](implementation-after-new-audit.md#Очередь%20реализации) |
| Как выполнять и принимать задачу | [AGENTS.md](../AGENTS.md) — цикл задачи, приёмка фронтенда, команды проверок |
| Локальный запуск и QA | [Стенды и учётные записи](local-demo.md) · [Сервер: uv, Docker, миграции](../README.md) · [Приёмка и откат](implementation-after-new-audit.md#Приёмка%20изменений%20и%20откат) · [Проверка интерфейса](implementation-after-new-audit.md#Как%20проверить%20интерфейс%20и%20привычный%20маршрут) |
| ТЗ и приложения | [Проект ТВ АРМ Оскар, Word](<../new/проєкт_Технічні вимоги_АРМ Оскар.docx>) · [Указатель всех исходников](analysis-new-materials-2026-11-27.md#Переходы%20к%20источникам) · [Інструкція АРМ УДО від 01.06](<../Інструкція_користувача_АРМ_УДО_01.06.2026.docx>) |
| Проект ТЗ 1.4 | [Проєкт технічного завдання](<spec-1.4/ОСКАР — проєкт технічного завдання.md>) · [Реєстр вимог](<spec-1.4/ОСКАР — реєстр вимог.md>) · [Програма попередніх випробувань](<spec-1.4/ОСКАР — додаток Е. Програма попередніх випробувань.md>) · [План ТЗ](<spec-1.4/ОСКАР — план ТЗ.md>). Все 16 заметок из папки «Оскар — Obsidian» архива `Оскар — повний комплект 1.4.zip` сохранены в `docs/spec-1.4/`. |

## Задачи 1–8: план и приёмка

| № | План | Приёмка |
|---|---|---|
| 1 | [Методики и тестирование](implementation-plans/01-testing.md) | [Состояние поставки](implementation-plans/01-testing-acceptance.md) |
| 2 | [Приём и сопровождение](implementation-plans/02-care.md) | [Приёмка](implementation-plans/02-care-acceptance.md) |
| 3 | [Адаптация](implementation-plans/03-adaptation.md) | [Приёмка](implementation-plans/03-adaptation-acceptance.md) |
| 4 | [Дело ППВ](implementation-plans/04-selection.md) | [Приёмка](implementation-plans/04-selection-acceptance.md) |
| 5 | [ППсП](implementation-plans/05-training.md) | [Приёмка](implementation-plans/05-training-acceptance.md) |
| 6 | [Сводная отчётность](implementation-plans/06-reporting.md) | [Приёмка](implementation-plans/06-reporting-acceptance.md) |
| 7 | [Восстановление](implementation-plans/07-recovery.md) | [Приёмка](implementation-plans/07-recovery-acceptance.md) |
| 8 | [Планирование](implementation-plans/08-planning.md) | [Приёмка](implementation-plans/08-planning-acceptance.md) |

## Аудиты и история решений

Эти материалы объясняют, почему приняты решения. Действующее правило ищите в документах выше.

- **Процессы глазами психолога, 12 декабря.** [Решение по восьми направлениям](reviews/oscar-process-workflow-review-2026-12-12.md) · [Промпт для ревью](reviews/oscar-workflow-review-prompt.md).
- **Повторная QA процессов, 13 декабря.** [Результаты четырёх поставок](reviews/oscar-process-deliveries-qa-2026-12-13.md): ППВ, отчёты, скрининг, ППсП и супровід.
- **Супровід, очный тест и отчёты, 12 декабря.** [Что исправили и что проверено](reviews/oscar-care-handoff-report-qa-2026-12-12.md). Последующая проверка открытых маршрутов описана в заметке от 13 декабря.
- **Ревью процессов, 10 декабря.** [Финальная проверка концепции](reviews/oscar-processes-astra-final.md) · [Сверка процессов, планов и макетов](reviews/oscar-process-cross-check.md) · [Сценарии, которые легко потерять](reviews/oscar-remaining-workflows.md) · [Контрольное заключение по плану](reviews/oscar-processes-implementation-opus.md)
- **Аудиты продукта и данных.** [Oscar глазами психолога, 9 декабря](respondent-journey-audit-2026-12-09.md) · [Сохранность данных и прежней логики](data-preservation-audit.md)
- **Ноябрьский этап интерфейса.** [Разбор Призмы](pryzma-ui-audit.md) · [Возможности Призмы](pryzma-review.md) · [Редизайн 16 ноября](ui-redesign.md) · [Референсы](reference-review.md) · [Готовые компоненты и откат](ready-components.md) · [Тестирование и МБДО](questionnaires.md)

Все отчёты в `docs/reviews`, включая новые:

```query
path:"docs/reviews"
```

## Записать результат

Решение или результат QA записываются в документ, к которому они относятся: в журнал поставок, протокол приёмки задачи или план рядом с затронутым пунктом. Заготовки вставляются в открытую заметку командой «Templates: Insert template»: [запись QA](templates/qa-entry.md), [решение по расхождению](templates/decision.md).
