import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from build_pages import PRIMARY, build_pages


class PagesBuildTests(unittest.TestCase):
    def test_standalone_entry_and_assets_are_copied(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            outputs = root / "outputs"
            pages = root / "docs"
            outputs.mkdir()
            (outputs / PRIMARY).write_text("<html>offline report</html>", encoding="utf-8")
            (outputs / "data.csv").write_text("code,profit\n600036,1\n", encoding="utf-8")
            (outputs / "start.html").write_text(f'<a href="{PRIMARY}">report</a>', encoding="utf-8")
            (outputs / "private.env").write_text("not published", encoding="utf-8")
            manifest = build_pages(outputs, pages)
            self.assertEqual((pages / "index.html").read_bytes(), (outputs / PRIMARY).read_bytes())
            self.assertTrue((pages / ".nojekyll").is_file())
            self.assertTrue((pages / "site-manifest.json").is_file())
            self.assertFalse((pages / "private.env").exists())
            self.assertFalse((pages / PRIMARY).exists())
            self.assertEqual((pages / "start.html").read_text(encoding="utf-8"), '<a href="index.html">report</a>')
            self.assertEqual(len(manifest["files"]), 3)

    def test_missing_report_does_not_create_site(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            with self.assertRaises(FileNotFoundError):
                build_pages(root, root / "docs")
            self.assertFalse((root / "docs").exists())

    def test_conflicting_entry_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / PRIMARY).write_text("report", encoding="utf-8")
            (root / "index.html").write_text("other entry", encoding="utf-8")
            with self.assertRaises(ValueError):
                build_pages(root, root / "docs")

    def test_oversized_file_is_rejected_before_copying(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / PRIMARY).write_text("report", encoding="utf-8")
            with patch("build_pages.MAX_FILE_BYTES", 3):
                with self.assertRaises(ValueError):
                    build_pages(root, root / "docs")
            self.assertFalse((root / "docs").exists())


if __name__ == "__main__":
    unittest.main()
