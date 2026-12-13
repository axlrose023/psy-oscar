from fastapi import APIRouter


def register_routers(router: APIRouter) -> None:
    from app.api.modules.auth.routes import router as auth_router
    from app.api.modules.events.routes import router as events_router
    from app.api.modules.notifications.routes import router as notifications_router
    from app.api.modules.product_feedback.routes import router as feedback_router
    from app.api.modules.tasks.routes import (
        admin_router as tasks_admin_router,
    )
    from app.api.modules.tasks.routes import (
        common_router as tasks_common_router,
    )
    from app.api.modules.tasks.routes import (
        psychologist_router as tasks_psychologist_router,
    )
    from app.api.modules.testing.routes import (
        certificates_router as testing_certificates_router,
    )
    from app.api.modules.testing.routes import (
        interviews_router as testing_interviews_router,
    )
    from app.api.modules.testing.routes import (
        methodics_router as testing_methodics_router,
    )
    from app.api.modules.testing.routes import (
        protocols_router as testing_protocols_router,
    )
    from app.api.modules.testing.routes import (
        respondents_router as testing_respondents_router,
    )
    from app.api.modules.testing.routes import (
        results_router as testing_results_router,
    )
    from app.api.modules.users.routes import (
        admin_router as users_admin_router,
    )
    from app.api.modules.users.routes import (
        common_router as users_common_router,
    )
    from app.api.modules.users.routes.assignments import assignments_router
    from app.api.modules.workspace.routes import router as workspace_router
    router.include_router(workspace_router, prefix="/workspace", tags=["Робочий стіл"])
    router.include_router(auth_router, prefix="/auth", tags=["Auth"])
    router.include_router(feedback_router, prefix="/product-feedback", tags=["Відгук"])
    router.include_router(users_common_router, prefix="/users", tags=["Users"])
    router.include_router(users_admin_router, prefix="/users", tags=["Users - Admin"])
    router.include_router(assignments_router, prefix="/assignments", tags=["Assignments"])
    router.include_router(tasks_admin_router, prefix="/tasks", tags=["Tasks - Admin"])
    router.include_router(tasks_psychologist_router, prefix="/tasks", tags=["Tasks - Psychologist"])
    router.include_router(tasks_common_router, prefix="/tasks", tags=["Tasks - Common"])
    from app.api.modules.selection.routes import router as selection_router
    router.include_router(selection_router, prefix="/selection-cases", tags=["Справи ППВ"])
    from app.api.modules.adaptation.routes import router as adaptation_router
    router.include_router(adaptation_router, prefix="/adaptation", tags=["Адаптація"])
    from app.api.modules.care.routes import router as care_router
    router.include_router(care_router, prefix="/care", tags=["Психологічна допомога"])
    router.include_router(events_router, prefix="/events", tags=["Events"])
    router.include_router(notifications_router, prefix="/notifications", tags=["Notifications"])
    from app.api.modules.testing.interactive.handoff import router as handoff_router
    from app.api.modules.testing.interactive.routes import router as interactive_router
    router.include_router(handoff_router, prefix="/testing", tags=["Supervised testing"])
    router.include_router(interactive_router, prefix="/testing", tags=["Questionnaires"])
    from app.api.modules.testing.group_climate import public_router as climate_public
    from app.api.modules.testing.group_climate import router as climate_router
    from app.api.modules.testing.group_studies import router as group_router
    router.include_router(group_router, prefix="/testing/group-studies", tags=["Групові дослідження"])
    router.include_router(climate_router, prefix="/testing/group-studies", tags=["Групові дослідження"])
    router.include_router(climate_public, prefix="/group-wellbeing", tags=["Анонімне опитування"])
    from app.api.modules.testing.workflow.routes import router as workflow_router
    router.include_router(workflow_router, prefix="/testing/workflow", tags=["Psychologist workflow"])
    from app.api.modules.recovery.routes import router as recovery_router
    router.include_router(recovery_router,prefix="/recovery",tags=["Відновлення"])
    from app.api.modules.reports.routes import router as reporting_router
    router.include_router(reporting_router,prefix="/reports",tags=["Звіти"])
    from app.api.modules.testing.training.routes import router as training_router
    router.include_router(training_router, prefix="/testing/training", tags=["ППсП"])
    router.include_router(testing_methodics_router, prefix="/testing/methodics", tags=["Testing"])
    router.include_router(testing_results_router, prefix="/testing/results", tags=["Testing"])
    router.include_router(testing_interviews_router, prefix="/testing/interviews", tags=["Testing"])
    router.include_router(testing_certificates_router, prefix="/testing/certificates", tags=["Testing"])
    router.include_router(testing_protocols_router, prefix="/testing/protocols", tags=["Testing"])
    router.include_router(testing_respondents_router, prefix="/testing/respondents", tags=["Testing"])
