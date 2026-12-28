import pytest
from httpx import AsyncClient

from app.settings import get_config


@pytest.mark.asyncio
class TestTaskFilters:
    async def test_empty_worklist_needs_only_counts(
        self, client, authenticated_user, uow, monkeypatch
    ):
        headers = {"Authorization": f"Bearer {authenticated_user['access_token']}"}

        async def unexpected_rows(*args, **kwargs):
            pytest.fail("A group with no visible tasks needs no row query")

        monkeypatch.setattr(type(uow.tasks), "get_all", unexpected_rows)
        for view in ("list", "board"):
            result = await client.get(
                "/tasks/worklist",
                headers=headers,
                params={"search": "Порожній відбір для перевірки", "view": view},
            )
            assert result.status_code == 200
            data = result.json()
            assert data["total"] == 0 and data["items"] == []
            assert data["groups"] == {"all": 0, "active": 0, "mine": 0, "overdue": 0}
            assert data["page"] == 1

    async def test_filter_tasks_by_multiple_statuses(
        self,
        client: AsyncClient,
        authenticated_user: dict,
        psychologist_user,
    ):
        headers = {"Authorization": f"Bearer {authenticated_user['access_token']}"}

        created = await client.post(
            "/tasks",
            json={"title": "status-filter-created"},
            headers=headers,
        )
        assigned = await client.post(
            "/tasks",
            json={
                "title": "status-filter-assigned",
                "assigned_to_ids": [str(psychologist_user.id)],
            },
            headers=headers,
        )
        completed = await client.post(
            "/tasks",
            json={"title": "status-filter-completed"},
            headers=headers,
        )

        assert created.status_code == 201
        assert assigned.status_code == 201
        assert completed.status_code == 201

        completed_id = completed.json()["id"]
        done = await client.patch(
            f"/tasks/{completed_id}",
            json={"status": "completed"},
            headers=headers,
        )
        assert done.status_code == 200

        resp = await client.get(
            "/tasks",
            params=[
                ("title__search", "status-filter-"),
                ("status__in", "assigned"),
                ("status__in", "completed"),
                ("page_size", "20"),
            ],
            headers=headers,
        )

        assert resp.status_code == 200
        items = resp.json()["items"]
        titles = {item["title"] for item in items}
        statuses = {item["status"] for item in items}
        assert titles == {"status-filter-assigned", "status-filter-completed"}
        assert statuses == {"assigned", "completed"}

    async def test_independently_assigned_child_visible_without_parent(
        self,
        client,
        authenticated_user,
        authenticated_psychologist,
        psychologist_user,
        monkeypatch,
    ):
        head = {"Authorization": f"Bearer {authenticated_user['access_token']}"}
        worker = {
            "Authorization": f"Bearer {authenticated_psychologist['access_token']}"
        }
        monkeypatch.setattr(get_config(), "workspace_processes_enabled", True)
        monkeypatch.setattr(
            get_config(), "workspace_process_users", {psychologist_user.id}
        )
        parent = (
            await client.post("/tasks", headers=head, json={"title": "План відділу"})
        ).json()
        child = (
            await client.post(
                "/tasks",
                headers=head,
                json={
                    "title": "Узгодити час",
                    "parent_task_id": parent["id"],
                    "deadline": "2027-01-15T22:30:00Z",
                    "assigned_to_ids": [str(psychologist_user.id)],
                },
            )
        ).json()
        personal = (
            await client.get("/tasks?include_subtasks=true", headers=worker)
        ).json()
        queue = (await client.get("/workspace/day?view=tasks", headers=worker)).json()
        queued = {row["id"]: row["due_on"] for row in queue["items"]}
        assert queued[child["id"]] == "2027-01-16"
        assert parent["id"] not in queued
        visible = {task["id"] for task in personal["items"]}
        assert child["id"] in visible and parent["id"] not in visible
        assert (
            await client.get("/tasks/" + parent["id"], headers=worker)
        ).status_code == 403
        assert not next(t for t in personal["items"] if t["id"] == child["id"])[
            "can_review"
        ]

        promoted = (
            await client.get(
                "/tasks/worklist", headers=worker, params={"group": "mine"}
            )
        ).json()
        assert child["id"] in {row["id"] for row in promoted["items"]}
        assert parent["id"] not in {row["id"] for row in promoted["items"]}
        hidden = (
            await client.get(
                "/tasks/worklist", headers=worker, params={"search": parent["title"]}
            )
        ).json()
        assert hidden["groups"]["all"] == 0

        assigned = await client.post(
            "/tasks/" + parent["id"] + "/assign",
            headers=head,
            json={"assigned_to_ids": [str(psychologist_user.id)]},
        )
        assert assigned.is_success, assigned.text
        family = (await client.get("/workspace/day?view=tasks", headers=worker)).json()
        rows = {item["id"] for item in family["items"]}
        assert parent["id"] in rows and child["id"] not in rows

        grouped = (
            await client.get("/tasks/worklist?view=board", headers=worker)
        ).json()
        ids = {row["id"] for row in grouped["items"]}
        assert parent["id"] in ids and child["id"] not in ids
        matching = (
            await client.get(
                "/tasks/worklist", headers=worker, params={"search": child["title"]}
            )
        ).json()
        assert matching["total"] == 1 and matching["items"][0]["id"] == child["id"]

    async def test_clear_optional_fields_and_preserve_omitted_values(
        self, client, authenticated_psychologist
    ):
        auth = {"Authorization": f"Bearer {authenticated_psychologist['access_token']}"}
        task = (
            await client.post(
                "/tasks",
                headers=auth,
                json={
                    "title": "Підготувати запис",
                    "description": "Опис",
                    "deadline": "2027-01-15T15:30:00Z",
                },
            )
        ).json()
        url = "/tasks/" + task["id"]
        changed = await client.patch(url, headers=auth, json={"priority": "high"})
        assert changed.json()["description"] == "Опис" and changed.json()["deadline"]
        assert (
            await client.patch(
                url, headers=auth, json={"description": None, "deadline": None}
            )
        ).status_code == 200
        saved = (await client.get(url, headers=auth)).json()
        assert (
            saved["description"] is None
            and saved["deadline"] is None
            and saved["priority"] == "high"
        )
