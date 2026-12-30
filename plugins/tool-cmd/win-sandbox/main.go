//go:build windows

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

const (
	jobObjectExtendedLimitInformation        = 9
	jobObjectLimitKillOnJobClose             = 0x00002000
	processSetQuota                          = 0x0100
	processTerminate                         = 0x0001
	extendedStartupInfoPresent               = 0x00080000
	createUnicodeEnvironment                 = 0x00000400
	procThreadAttributeSecurityCapabilities  = 0x00020009
	hresultAlreadyExists                     = 0x800700B7
)

type ioCounters struct {
	ReadOperationCount  uint64
	WriteOperationCount uint64
	OtherOperationCount uint64
	ReadTransferCount   uint64
	WriteTransferCount  uint64
	OtherTransferCount  uint64
}

type jobObjectBasicLimitInformation struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type jobObjectExtendedLimitInfo struct {
	BasicLimitInformation jobObjectBasicLimitInformation
	IoInfo                ioCounters
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

type securityCapabilities struct {
	AppContainerSid *syscall.SID
	Capabilities    uintptr
	CapabilityCount uint32
	Reserved        uint32
}

type startupInfoEx struct {
	StartupInfo   syscall.StartupInfo
	AttributeList uintptr
}

var (
	kernel32                              = syscall.NewLazyDLL("kernel32.dll")
	userenv                               = syscall.NewLazyDLL("userenv.dll")
	advapi32                              = syscall.NewLazyDLL("advapi32.dll")
	procCreateJobObjectW                  = kernel32.NewProc("CreateJobObjectW")
	procSetInfoJobObject                  = kernel32.NewProc("SetInformationJobObject")
	procAssignProcToJobObj                = kernel32.NewProc("AssignProcessToJobObject")
	procInitializeProcThreadAttributeList = kernel32.NewProc("InitializeProcThreadAttributeList")
	procUpdateProcThreadAttribute         = kernel32.NewProc("UpdateProcThreadAttribute")
	procDeleteProcThreadAttributeList     = kernel32.NewProc("DeleteProcThreadAttributeList")
	procCreateProcessW                    = kernel32.NewProc("CreateProcessW")
	procCreateAppContainerProfile         = userenv.NewProc("CreateAppContainerProfile")
	procDeriveAppContainerSid             = userenv.NewProc("DeriveAppContainerSidFromAppContainerName")
	procFreeSid                           = advapi32.NewProc("FreeSid")
)

func parseArgs(args []string) (string, string, []string, error) {
	workspace := ""
	i := 0
	for i < len(args) {
		if args[i] == "--" {
			i++
			break
		}
		if args[i] == "--workspace" && i+1 < len(args) {
			workspace = args[i+1]
			i += 2
			continue
		}
		return "", "", nil, fmt.Errorf("unknown flag: %s", args[i])
	}
	if workspace == "" {
		return "", "", nil, fmt.Errorf("missing --workspace")
	}
	if i >= len(args) {
		return "", "", nil, fmt.Errorf("missing target command after --")
	}
	abs, err := filepath.Abs(workspace)
	if err != nil {
		return "", "", nil, err
	}
	return abs, args[i], args[i+1:], nil
}

func appContainerName(workspace string) string {
	sum := sha256.Sum256([]byte(strings.ToLower(workspace)))
	return "xation.sandbox." + hex.EncodeToString(sum[:8])
}

func ensureAppContainerSid(name string) (*syscall.SID, error) {
	namePtr, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return nil, err
	}
	displayPtr, err := syscall.UTF16PtrFromString("Xation Sandbox")
	if err != nil {
		return nil, err
	}
	descPtr, err := syscall.UTF16PtrFromString("Isolated workspace with no network capability")
	if err != nil {
		return nil, err
	}

	var sid *syscall.SID
	hr, _, _ := procCreateAppContainerProfile.Call(
		uintptr(unsafe.Pointer(namePtr)),
		uintptr(unsafe.Pointer(displayPtr)),
		uintptr(unsafe.Pointer(descPtr)),
		0,
		0,
		uintptr(unsafe.Pointer(&sid)),
	)
	if uint32(hr) == hresultAlreadyExists {
		sid = nil
		hr, _, _ = procDeriveAppContainerSid.Call(
			uintptr(unsafe.Pointer(namePtr)),
			uintptr(unsafe.Pointer(&sid)),
		)
	}
	if hr != 0 || sid == nil {
		return nil, fmt.Errorf("AppContainer profile failed (HRESULT 0x%08x)", uint32(hr))
	}
	return sid, nil
}

func grantWorkspaceAccess(workspace string, sid *syscall.SID) error {
	sidText, err := sid.String()
	if err != nil {
		return err
	}
	grant := "*" + sidText + ":(OI)(CI)M"
	icacls := exec.Command("icacls", workspace, "/grant", grant, "/Q")
	if out, err := icacls.CombinedOutput(); err != nil {
		return fmt.Errorf("icacls grant failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func blockedNetworkEnv() []uint16 {
	blocked := map[string]string{
		"HTTP_PROXY":  "http://127.0.0.1:0",
		"HTTPS_PROXY": "http://127.0.0.1:0",
		"ALL_PROXY":   "http://127.0.0.1:0",
		"http_proxy":  "http://127.0.0.1:0",
		"https_proxy": "http://127.0.0.1:0",
		"all_proxy":   "http://127.0.0.1:0",
		"NO_PROXY":    "",
		"no_proxy":    "",
	}
	entries := make([]string, 0, len(os.Environ())+len(blocked))
	seen := make(map[string]bool, len(blocked))
	for _, kv := range os.Environ() {
		eq := strings.IndexByte(kv, '=')
		if eq <= 0 {
			continue
		}
		key := kv[:eq]
		upper := strings.ToUpper(key)
		if _, override := blocked[key]; override || upper == "HTTP_PROXY" || upper == "HTTPS_PROXY" || upper == "ALL_PROXY" || upper == "NO_PROXY" {
			seen[upper] = true
			continue
		}
		entries = append(entries, kv)
	}
	for k, v := range blocked {
		entries = append(entries, k+"="+v)
	}
	_ = seen
	return utf16.Encode([]rune(strings.Join(entries, "\x00") + "\x00\x00"))
}

func buildCommandLine(program string, args []string) (*uint16, error) {
	resolved, err := exec.LookPath(program)
	if err == nil {
		program = resolved
	}
	parts := make([]string, 0, len(args)+1)
	parts = append(parts, syscall.EscapeArg(program))
	for _, arg := range args {
		parts = append(parts, syscall.EscapeArg(arg))
	}
	return syscall.UTF16PtrFromString(strings.Join(parts, " "))
}

func main() {
	workspace, program, progArgs, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: %v\n", err)
		os.Exit(2)
	}

	sid, err := ensureAppContainerSid(appContainerName(workspace))
	if err != nil {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: %v\n", err)
		os.Exit(1)
	}
	defer procFreeSid.Call(uintptr(unsafe.Pointer(sid)))

	if err := grantWorkspaceAccess(workspace, sid); err != nil {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: %v\n", err)
		os.Exit(1)
	}

	job, _, callErr := procCreateJobObjectW.Call(0, 0)
	if job == 0 {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: CreateJobObject failed: %v\n", callErr)
		os.Exit(1)
	}
	defer syscall.CloseHandle(syscall.Handle(job))

	var info jobObjectExtendedLimitInfo
	info.BasicLimitInformation.LimitFlags = jobObjectLimitKillOnJobClose
	ok, _, callErr := procSetInfoJobObject.Call(
		job,
		jobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&info)),
		unsafe.Sizeof(info),
	)
	if ok == 0 {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: SetInformationJobObject failed: %v\n", callErr)
		os.Exit(1)
	}

	var attrSize uintptr
	_, _, _ = procInitializeProcThreadAttributeList.Call(0, 1, 0, uintptr(unsafe.Pointer(&attrSize)))
	if attrSize == 0 {
		fmt.Fprintln(os.Stderr, "xation-win-sandbox: InitializeProcThreadAttributeList size failed")
		os.Exit(1)
	}
	attrBuf := make([]byte, attrSize)
	attrList := uintptr(unsafe.Pointer(&attrBuf[0]))
	ok, _, callErr = procInitializeProcThreadAttributeList.Call(attrList, 1, 0, uintptr(unsafe.Pointer(&attrSize)))
	if ok == 0 {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: InitializeProcThreadAttributeList failed: %v\n", callErr)
		os.Exit(1)
	}
	defer procDeleteProcThreadAttributeList.Call(attrList)

	// Zero capabilities = kernel-enforced block on internetClient / privateNetworkClientServer.
	secCaps := securityCapabilities{
		AppContainerSid: sid,
		Capabilities:    0,
		CapabilityCount: 0,
		Reserved:        0,
	}
	ok, _, callErr = procUpdateProcThreadAttribute.Call(
		attrList,
		0,
		procThreadAttributeSecurityCapabilities,
		uintptr(unsafe.Pointer(&secCaps)),
		unsafe.Sizeof(secCaps),
		0,
		0,
	)
	if ok == 0 {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: UpdateProcThreadAttribute failed: %v\n", callErr)
		os.Exit(1)
	}

	cmdLine, err := buildCommandLine(program, progArgs)
	if err != nil {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: command line error: %v\n", err)
		os.Exit(2)
	}
	dirPtr, err := syscall.UTF16PtrFromString(workspace)
	if err != nil {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: workspace path error: %v\n", err)
		os.Exit(2)
	}
	envBlock := blockedNetworkEnv()

	var si startupInfoEx
	si.StartupInfo.Cb = uint32(unsafe.Sizeof(si))
	si.StartupInfo.Flags = syscall.STARTF_USESTDHANDLES
	si.StartupInfo.StdInput = syscall.Stdin
	si.StartupInfo.StdOutput = syscall.Stdout
	si.StartupInfo.StdErr = syscall.Stderr
	si.AttributeList = attrList

	var pi syscall.ProcessInformation
	flags := uint32(extendedStartupInfoPresent | createUnicodeEnvironment | syscall.CREATE_NEW_PROCESS_GROUP)
	ok, _, callErr = procCreateProcessW.Call(
		0,
		uintptr(unsafe.Pointer(cmdLine)),
		0,
		0,
		1,
		uintptr(flags),
		uintptr(unsafe.Pointer(&envBlock[0])),
		uintptr(unsafe.Pointer(dirPtr)),
		uintptr(unsafe.Pointer(&si)),
		uintptr(unsafe.Pointer(&pi)),
	)
	if ok == 0 {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: CreateProcessW (AppContainer) failed: %v\n", callErr)
		os.Exit(1)
	}
	defer syscall.CloseHandle(pi.Thread)
	defer syscall.CloseHandle(pi.Process)

	_, _, _ = procAssignProcToJobObj.Call(job, uintptr(pi.Process))

	event, err := syscall.WaitForSingleObject(pi.Process, syscall.INFINITE)
	if err != nil || event != syscall.WAIT_OBJECT_0 {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: wait failed: %v\n", err)
		os.Exit(1)
	}
	var exitCode uint32
	if err := syscall.GetExitCodeProcess(pi.Process, &exitCode); err != nil {
		fmt.Fprintf(os.Stderr, "xation-win-sandbox: GetExitCodeProcess failed: %v\n", err)
		os.Exit(1)
	}
	os.Exit(int(exitCode))
}
