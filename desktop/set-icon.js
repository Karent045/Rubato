// electron-builder can't edit the .exe icon on Linux without Wine; resedit does it in pure JS.
const fs = require('fs'); const path = require('path');
let ResEdit;
exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  ResEdit = ResEdit || await import('resedit');
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  const data = fs.readFileSync(exe);
  const pe = ResEdit.NtExecutable.from(data, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(pe);
  const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'build', 'icon.ico')));
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, ico.icons.map((i) => i.data));
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (vi) {
    const v = ctx.packager.appInfo.version; const [a, b, c] = v.split('.').map(Number);
    vi.setFileVersion(a, b, c, 0, 1033); vi.setProductVersion(a, b, c, 0, 1033);
    vi.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: 'Rubato', FileDescription: 'Rubato', CompanyName: 'Rubato', OriginalFilename: 'Rubato.exe', InternalName: 'Rubato', LegalCopyright: 'Rubato', FileVersion: v, ProductVersion: v });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
  console.log('  • icon & version info set on', path.basename(exe));
};
