#!/usr/bin/env python3
import importlib.util, os, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location("collect", Path(__file__).with_name("collect.py"))
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)

class NasShare(unittest.TestCase):
    roots = ["/home/max/nas", "/mnt/nas"]
    def test_fuse_home(self):
        self.assertEqual(c.nas_share_name("/home/max/nas/archive", self.roots), "archive")
        self.assertEqual(c.nas_share_name("/home/max/nas/backup", self.roots), "backup")
    def test_mnt(self):
        self.assertEqual(c.nas_share_name("/mnt/nas/archive", self.roots), "archive")
    def test_rejects_other(self):
        self.assertIsNone(c.nas_share_name("/etc/passwd", self.roots))
        self.assertIsNone(c.nas_share_name("/home/max/nas", self.roots))
        self.assertIsNone(c.nas_share_name("/home/max/nas/archive/nested", self.roots))

class DeskUrl(unittest.TestCase):
    def test_default_is_loopback(self):
        self.assertRegex(c.DESK_HEALTH, r"^http://(127\.0\.0\.1|localhost):")

if __name__ == "__main__":
    unittest.main()
