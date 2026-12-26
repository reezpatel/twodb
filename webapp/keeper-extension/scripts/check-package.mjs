import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("dist/manifest.json", root), "utf8"));
const file = `${`keeper-extension-${manifest.version}`}.zip`;
const result = spawnSync("python3", ["-c", `
import zipfile,sys
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None, 'CRC failure'
 assert z.namelist() == sorted(z.namelist()), 'entries not sorted'
 assert all(i.date_time == (1980,1,1,0,0,0) for i in z.infolist()), 'timestamps not normalized'
 assert all(not n.endswith('.map') for n in z.namelist()), 'source map included'
 assert 'manifest.json' in z.namelist() and 'background.js' in z.namelist()
print('ZIP integrity/reproducibility metadata verified')
`, file], { cwd: new URL("../", import.meta.url), encoding: "utf8" });
if (result.status !== 0) { console.error(result.stderr); process.exit(result.status ?? 1); }
console.log(result.stdout.trim());
const bytes = await readFile(new URL(file, root));
const checksum = (await readFile(new URL(`${file}.sha256`, root), "utf8")).split(" ")[0];
if (createHash("sha256").update(bytes).digest("hex") !== checksum) throw new Error("ZIP checksum mismatch");
