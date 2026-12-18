/*
 * Test-only fake Windows solver used by scripts/ci/test-windows-vspaero-supervisor.ps1
 * to prove exit-code capture, fresh-file rejection, Unicode/space argument fidelity,
 * and Win32 Job Object grandchild termination on cancellation. Never packaged.
 */

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>

static void write_utf8_file(const wchar_t *path, const char *data, size_t len) {
	HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
	if (h == INVALID_HANDLE_VALUE) return;
	DWORD written = 0;
	WriteFile(h, data, (DWORD)len, &written, NULL);
	FlushFileBuffers(h);
	CloseHandle(h);
}

int wmain(void) {
	int argc = 0;
	wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
	if (!argv) return 1;

	/* Grandchild sleep mode for Win32 Job Object cancellation verification. */
	if (argc >= 2 && wcscmp(argv[1], L"--sleep-child") == 0) {
		LocalFree(argv);
		Sleep(60000);
		return 0;
	}

	/* Optional: write UTF-8 lines of received argv[1..] to prove space/Unicode preservation. */
	wchar_t args_out[4096];
	if (GetEnvironmentVariableW(L"FAKE_SOLVER_ARGS_OUT", args_out, 4096) > 0) {
		HANDLE h = CreateFileW(args_out, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
		if (h != INVALID_HANDLE_VALUE) {
			for (int i = 1; i < argc; i++) {
				int n = WideCharToMultiByte(CP_UTF8, 0, argv[i], -1, NULL, 0, NULL, NULL);
				if (n > 1) {
					char *buf = (char *)malloc((size_t)n);
					if (buf) {
						WideCharToMultiByte(CP_UTF8, 0, argv[i], -1, buf, n, NULL, NULL);
						DWORD written = 0;
						WriteFile(h, buf, (DWORD)(n - 1), &written, NULL);
						WriteFile(h, "\n", 1, &written, NULL);
						free(buf);
					}
				}
			}
			FlushFileBuffers(h);
			CloseHandle(h);
		}
	}

	/* Optional: write a fresh output file even before exiting non-zero. */
	wchar_t write_path[4096];
	if (GetEnvironmentVariableW(L"FAKE_SOLVER_WRITE_FILE", write_path, 4096) > 0) {
		const char *dummy = "fresh-output-must-not-mask-nonzero-exit\n";
		write_utf8_file(write_path, dummy, strlen(dummy));
	}

	/* Optional: spawn a sleeping grandchild, record both PIDs, and sleep until killed. */
	wchar_t pid_file[4096];
	if (GetEnvironmentVariableW(L"FAKE_SOLVER_GRANDCHILD_PID_FILE", pid_file, 4096) > 0) {
		wchar_t self_path[4096];
		DWORD len = GetModuleFileNameW(NULL, self_path, 4096);
		if (len > 0 && len < 4000) {
			wchar_t cmd[4200];
			_snwprintf(cmd, 4200, L"\"%ls\" --sleep-child", self_path);
			STARTUPINFOW si;
			ZeroMemory(&si, sizeof(si));
			si.cb = sizeof(si);
			PROCESS_INFORMATION pi;
			ZeroMemory(&pi, sizeof(pi));
			if (CreateProcessW(self_path, cmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) {
				char pids[128];
				int n = snprintf(
					pids,
					sizeof(pids),
					"%lu %lu\n",
					(unsigned long)GetCurrentProcessId(),
					(unsigned long)pi.dwProcessId
				);
				if (n > 0) write_utf8_file(pid_file, pids, (size_t)n);
				WaitForSingleObject(pi.hProcess, 60000);
				CloseHandle(pi.hThread);
				CloseHandle(pi.hProcess);
			}
		}
	}

	/* Read desired exit code (default 0). */
	wchar_t exit_env[64];
	DWORD code = 0;
	if (GetEnvironmentVariableW(L"FAKE_SOLVER_EXIT_CODE", exit_env, 64) > 0) {
		code = (DWORD)wcstoul(exit_env, NULL, 10);
	}

	LocalFree(argv);
	ExitProcess(code);
}
