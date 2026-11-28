// Rubato-Setup.exe — one-file installer for Windows (per user, no admin rights):
// unpacks the app to %LOCALAPPDATA%\Programs\Rubato, creates Desktop/Start Menu shortcuts,
// registers it in "Apps & features" (with an uninstaller) and starts Rubato.
// Running it again updates the app (or just opens it when the same version is installed).
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

//go:embed app.zip
var appZip []byte

//go:embed uninstall.exe
var uninstallExe []byte

//go:embed version.txt
var version string

func msg(text string, flags uintptr) {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("Rubato")
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags)
}

func hidden(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return cmd.Run()
}

func fail(err error, what string) {
	msg(fmt.Sprintf("Не удалось установить Rubato (%s):\n%v\n\nЗакройте Rubato, если оно открыто, и запустите установщик ещё раз.", what, err), 0x10)
	os.Exit(1)
}

func unzip(dst string) error {
	r, err := zip.NewReader(bytes.NewReader(appZip), int64(len(appZip)))
	if err != nil {
		return err
	}
	for _, f := range r.File {
		p := filepath.Join(dst, filepath.FromSlash(f.Name))
		if !strings.HasPrefix(p, filepath.Clean(dst)+string(os.PathSeparator)) {
			continue // zip-slip guard
		}
		if f.FileInfo().IsDir() {
			os.MkdirAll(p, 0o755)
			continue
		}
		os.MkdirAll(filepath.Dir(p), 0o755)
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.Create(p)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(out, rc)
		rc.Close()
		out.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func shortcut(lnk, target, dir string) {
	ps := fmt.Sprintf(`$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%s');$s.TargetPath='%s';$s.WorkingDirectory='%s';$s.IconLocation='%s,0';$s.Description='Rubato';$s.Save()`,
		strings.ReplaceAll(lnk, "'", "''"), strings.ReplaceAll(target, "'", "''"), strings.ReplaceAll(dir, "'", "''"), strings.ReplaceAll(target, "'", "''"))
	hidden("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps)
}

func main() {
	version = strings.TrimSpace(version)
	base := filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs")
	dir := filepath.Join(base, "Rubato")
	app := filepath.Join(dir, "Rubato.exe")
	if b, err := os.ReadFile(filepath.Join(dir, "version.txt")); err == nil && strings.TrimSpace(string(b)) == version {
		if _, err := os.Stat(app); err == nil {
			exec.Command(app).Start()
			return
		}
	}
	hidden("taskkill", "/IM", "Rubato.exe", "/F")
	tmp := filepath.Join(base, fmt.Sprintf(".rubato-%d", os.Getpid()))
	os.RemoveAll(tmp)
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		fail(err, "папка")
	}
	if err := unzip(tmp); err != nil {
		os.RemoveAll(tmp)
		fail(err, "распаковка")
	}
	os.WriteFile(filepath.Join(tmp, "Uninstall Rubato.exe"), uninstallExe, 0o755)
	os.WriteFile(filepath.Join(tmp, "version.txt"), []byte(version), 0o644)
	old := dir + ".old"
	os.RemoveAll(old)
	if _, err := os.Stat(dir); err == nil {
		if err := os.Rename(dir, old); err != nil {
			os.RemoveAll(tmp)
			fail(err, "обновление")
		}
	}
	if err := os.Rename(tmp, dir); err != nil {
		os.Rename(old, dir)
		fail(err, "установка")
	}
	go os.RemoveAll(old)

	desktop := filepath.Join(os.Getenv("USERPROFILE"), "Desktop")
	if out, err := exec.Command("powershell", "-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')").Output(); err == nil && len(strings.TrimSpace(string(out))) > 0 {
		desktop = strings.TrimSpace(string(out)) // OneDrive-redirected desktops
	}
	shortcut(filepath.Join(desktop, "Rubato.lnk"), app, dir)
	shortcut(filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Rubato.lnk"), app, dir)

	key := `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Rubato`
	set := func(name, typ, val string) { hidden("reg", "add", key, "/v", name, "/t", typ, "/d", val, "/f") }
	set("DisplayName", "REG_SZ", "Rubato")
	set("DisplayVersion", "REG_SZ", version)
	set("Publisher", "REG_SZ", "Rubato")
	set("DisplayIcon", "REG_SZ", app)
	set("InstallLocation", "REG_SZ", dir)
	set("UninstallString", "REG_SZ", `"`+filepath.Join(dir, "Uninstall Rubato.exe")+`"`)
	set("NoModify", "REG_DWORD", "1")
	set("NoRepair", "REG_DWORD", "1")

	if err := exec.Command(app).Start(); err != nil {
		fail(err, "запуск")
	}
}
