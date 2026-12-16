import unittest

from api.main import map_record


class RecordMappingTests(unittest.TestCase):
    def test_created_at_is_included_in_admin_record(self) -> None:
        created_at = "2026-12-16T10:00:00+00:00"
        row = {
            "id": 42,
            "labour_name": "Test Staff",
            "mobile": "1234567890",
            "created_at": created_at,
        }

        self.assertEqual(map_record(row)["createdAt"], created_at)


if __name__ == "__main__":
    unittest.main()
