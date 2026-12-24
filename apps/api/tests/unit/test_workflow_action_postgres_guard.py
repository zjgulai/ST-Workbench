from __future__ import annotations

import os
import subprocess
from pathlib import Path

SCRIPT = Path(__file__).parents[4] / "scripts" / "verify-workflow-action-migration.sh"
POSTGRES_TEST_ROOT = Path(__file__).parents[1] / "postgres_workflow_action"
EXPECTED_FILES = {
    "conftest.py",
    "test_action_service.py",
    "test_constraints.py",
    "test_migration.py",
}
SAFE_URL = (
    "postgresql+asyncpg://phase_e_test@127.0.0.1:55443/"
    "uix09_phase_e_20260728_workflow_execution_test"
)
SAFE_TARGET = "127.0.0.1:55443/uix09_phase_e_20260728_workflow_execution_test"


def _run_guard(
    *,
    authorized: str | None,
    database_url: str | None,
    authorized_target: str | None,
) -> subprocess.CompletedProcess[str]:
    environment = os.environ.copy()
    for key in (
        "DATABASE_URL",
        "WORKFLOW_ACTION_POSTGRES_TEST_AUTHORIZED",
        "WORKFLOW_ACTION_TEST_DATABASE_URL",
        "WORKFLOW_ACTION_AUTHORIZED_TARGET",
    ):
        environment.pop(key, None)
    if authorized is not None:
        environment["WORKFLOW_ACTION_POSTGRES_TEST_AUTHORIZED"] = authorized
    if database_url is not None:
        environment["WORKFLOW_ACTION_TEST_DATABASE_URL"] = database_url
    if authorized_target is not None:
        environment["WORKFLOW_ACTION_AUTHORIZED_TARGET"] = authorized_target
    return subprocess.run(
        ["bash", str(SCRIPT), "--check-only"],
        cwd=SCRIPT.parents[1],
        env=environment,
        check=False,
        capture_output=True,
        text=True,
    )


def _assert_secret_safe(result: subprocess.CompletedProcess[str]) -> None:
    assert SAFE_URL not in result.stdout
    assert SAFE_URL not in result.stderr


def test_guard_source_exists_and_requires_three_independent_inputs() -> None:
    assert SCRIPT.is_file()
    assert POSTGRES_TEST_ROOT.is_dir()
    assert {path.name for path in POSTGRES_TEST_ROOT.iterdir() if path.is_file()} == (
        EXPECTED_FILES
    )
    results = (
        _run_guard(authorized=None, database_url=SAFE_URL, authorized_target=SAFE_TARGET),
        _run_guard(authorized="true", database_url=None, authorized_target=SAFE_TARGET),
        _run_guard(authorized="true", database_url=SAFE_URL, authorized_target=None),
    )

    assert results[0].returncode == 2
    assert "WORKFLOW_ACTION_POSTGRES_TEST_AUTHORIZED=true is required" in results[0].stderr
    assert results[1].returncode == 2
    assert "WORKFLOW_ACTION_TEST_DATABASE_URL is required" in results[1].stderr
    assert results[2].returncode == 2
    assert "WORKFLOW_ACTION_AUTHORIZED_TARGET is required" in results[2].stderr
    for result in results:
        _assert_secret_safe(result)


def test_guard_rejects_every_target_drift_and_credential_injection() -> None:
    unsafe_urls = (
        SAFE_URL.replace("127.0.0.1", "localhost"),
        SAFE_URL.replace(":55443", ":55367"),
        SAFE_URL.replace("phase_e_test@", "phase_e_test:secret@"),
        SAFE_URL.replace("workflow_execution_test", "workflow_execution_test_other"),
        f"{SAFE_URL}?ssl=require",
        SAFE_URL.replace("phase_e_test", "phase%5fe_test"),
    )
    for database_url in unsafe_urls:
        result = _run_guard(
            authorized="true",
            database_url=database_url,
            authorized_target=SAFE_TARGET,
        )
        assert result.returncode == 2
        _assert_secret_safe(result)

    mismatch = _run_guard(
        authorized="true",
        database_url=SAFE_URL,
        authorized_target=SAFE_TARGET.replace(":55443", ":55444"),
    )
    assert mismatch.returncode == 2
    _assert_secret_safe(mismatch)


def test_guard_check_only_accepts_exact_authorized_target_without_connecting() -> None:
    result = _run_guard(
        authorized="true",
        database_url=SAFE_URL,
        authorized_target=SAFE_TARGET,
    )

    assert result.returncode == 0
    assert result.stdout.strip() == (
        "migration guard passed: exact UIX-09 Phase E Workflow Action PostgreSQL target"
    )
    assert result.stderr == ""
    _assert_secret_safe(result)


def test_guard_is_pinned_to_revision_043_and_dedicated_suite() -> None:
    source = SCRIPT.read_text(encoding="utf-8")

    assert "^202612240076 \\(head\\)$" in source
    assert "expected exactly one Alembic head at 202612240076" in source
    assert "pytest tests/postgres_workflow_action -q" in source
