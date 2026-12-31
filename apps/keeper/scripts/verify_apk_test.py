import importlib.util
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("verify_apk", Path(__file__).with_name("verify-apk.py"))
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ManifestTest(unittest.TestCase):
    def test_release_manifest_values(self):
        samples = {
            '    A: package="io.twodb.keeper" (Raw: "io.twodb.keeper")': ("package", "io.twodb.keeper"),
            '    A: android:minSdkVersion(0x0101020c)=(type 0x10)0x18': ("minSdkVersion", "24"),
            '    A: android:targetSdkVersion(0x01010270)=(type 0x10)0x25': ("targetSdkVersion", "37"),
            '    A: android:exported(0x01010010)=(type 0x12)0xffffffff': ("exported", "true"),
            '    A: android:exported(0x01010010)=(type 0x12)0x0': ("exported", "false"),
            '    A: android:foregroundServiceType(0x01010599)=(type 0x11)0x20': ("foregroundServiceType", "32"),
            '    A: android:scheme(0x01010027)="keeper" (Raw: "keeper")': ("scheme", "keeper"),
            '    A: android:host(0x01010028)="capture" (Raw: "capture")': ("host", "capture"),
        }
        for line, expected in samples.items():
            with self.subTest(expected=expected):
                match = MODULE.ATTRIBUTE.match(line)
                self.assertIsNotNone(match)
                value = match[3] if match[3] is not None else match[2]
                self.assertEqual(MODULE.decode(value.strip().strip('"')), expected[1])
                self.assertEqual(match[1], expected[0])


if __name__ == "__main__":
    unittest.main()
