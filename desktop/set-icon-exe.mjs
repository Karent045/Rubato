// node set-icon-exe.mjs <exe> <description> — adds the Rubato icon + version info to any Windows .exe (pure JS)
import fs from 'node:fs';
import * as R from 'resedit';
const [exe, desc = 'Rubato'] = process.argv.slice(2);
const pe = R.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true });
const res = R.NtExecutableResource.from(pe);
const ico = R.Data.IconFile.from(fs.readFileSync(new URL('./build/icon.ico', import.meta.url)));
R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map((i) => i.data));
const vi = R.Resource.VersionInfo.createEmpty();
vi.setFileVersion(1, 0, 0, 0, 1033); vi.setProductVersion(1, 0, 0, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: 'Rubato', FileDescription: desc, CompanyName: 'Rubato', LegalCopyright: 'Rubato', FileVersion: '1.0.0', ProductVersion: '1.0.0', OriginalFilename: exe.split('/').pop() });
vi.outputToResourceEntries(res.entries);
res.outputResource(pe);
fs.writeFileSync(exe, Buffer.from(pe.generate()));
console.log('ok', exe);
