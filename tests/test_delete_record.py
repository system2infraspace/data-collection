import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api import main


class DeleteRecordTests(unittest.TestCase):
    def test_document_cleanup_failure_retains_record(self) -> None:
        record = {
            "id": 42,
            "labour_name": "Test Staff",
            "mobile": "1234567890",
            "aadhaar_path": "locked.png",
            "induction_path": None,
        }
        with patch.dict(
            os.environ,
            {"ADMIN_EMAIL": "admin@fieldwork.in", "ADMIN_PASSWORD": "test-password"},
        ):
            client = TestClient(main.app)
            login = client.post(
                "/api/auth",
                json={"email": "admin@fieldwork.in", "password": "test-password"},
            )
            self.assertEqual(login.status_code, 200)

            with (
                patch.object(main, "record_by_id", return_value=record),
                patch.object(main, "remove_upload", side_effect=PermissionError("file is in use")),
                patch.object(main, "delete_staff_record") as delete_staff_record,
            ):
                response = client.delete("/api/records/42")

        self.assertEqual(response.status_code, 503)
        self.assertIn("record was retained", response.json()["detail"])
        delete_staff_record.assert_not_called()


if __name__ == "__main__":
    unittest.main()
