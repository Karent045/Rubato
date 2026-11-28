// Uninstall Rubato.exe — removes shortcuts, the "Apps & features" entry and the program folder.
package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

func msg(text string, flags uintptr) int {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("Rubato")
	r, _, _ := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags)
	return int(r)
}

func hidden(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return cmd.Run()
}

func main() {
	const MB_YESNO, MB_ICONQUESTION, IDYES, MB_ICONINFO = 0x4, 0x20, 6, 0x40
	if msg("Удалить Rubato с этого компьютера?\n\nВаша музыка и плейлисты останутся в аккаунте Telegram.", MB_YESNO|MB_ICONQUESTION) != IDYES {
		return
	}
	exe, _ := os.Executable()
	dir := filepath.Dir(exe)
	hidden("taskkill", "/IM", "Rubato.exe", "/F")
	desktop := filepath.Join(os.Getenv("USERPROFILE"), "Desktop", "Rubato.lnk")
	start := filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Rubato.lnk")
	os.Remove(desktop)
	os.Remove(start)
	// OneDrive-redirected desktops
	hidden("powershell", "-NoProfile", "-Command", "Remove-Item -ErrorAction SilentlyContinue (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Rubato.lnk')")
	hidden("reg", "delete", `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Rubato`, "/f")
	// the folder holds this very file: delete it a moment after we exit
	cmd := exec.Command("cmd", "/c", "ping 127.0.0.1 -n 3 >nul & rd /s /q \""+dir+"\"")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	cmd.Start()
	msg("Rubato удалён.", MB_ICONINFO)
}
