/*
 * AeroTUI Windows VSPAERO Native Supervisor
 *
 * OpenVSP 3.46 discards the exit status of nested VSPAERO / vsploads / vspviewer
 * child processes. This small, zero-dependency Win32 supervisor sits in a private
 * per-run supervisor directory under the target tool name (vspaero.exe, vsploads.exe,
 * vspviewer.exe), reads its sibling <stem>.supervisor.json config, records a unique
 * .started.json evidence entry, launches the real solver inside a Win32 Job Object
 * configured with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE (ensuring guaranteed child &
 * grandchild cleanup on cancellation), captures the real Win32 exit code, atomically
 * writes .finished.json, and exits with that exact exit code.
 *
 * Pure UTF-16 Win32 APIs throughout so paths and arguments with spaces and arbitrary
 * Unicode characters round-trip losslessly.
 */

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <objbase.h>
#include <shellapi.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_CONFIG_BYTES (1024u * 1024u)

typedef struct {
	char *data;
	size_t len;
	size_t cap;
} StrBuf;

typedef struct {
	wchar_t *data;
	size_t len;
	size_t cap;
} WStrBuf;

static bool sb_reserve(StrBuf *sb, size_t extra) {
	if (extra > SIZE_MAX - sb->len - 1) return false;
	size_t need = sb->len + extra + 1;
	if (need <= sb->cap) return true;
	size_t next = sb->cap ? sb->cap * 2 : 256;
	while (next < need) {
		if (next > SIZE_MAX / 2) {
			next = need;
			break;
		}
		next *= 2;
	}
	char *p = (char *)realloc(sb->data, next);
	if (!p) return false;
	sb->data = p;
	sb->cap = next;
	return true;
}

static bool sb_append_n(StrBuf *sb, const char *s, size_t n) {
	if (!sb_reserve(sb, n)) return false;
	if (n > 0) memcpy(sb->data + sb->len, s, n);
	sb->len += n;
	sb->data[sb->len] = '\0';
	return true;
}

static bool sb_append(StrBuf *sb, const char *s) {
	return sb_append_n(sb, s, strlen(s));
}

static bool sb_append_ch(StrBuf *sb, char c) {
	return sb_append_n(sb, &c, 1);
}

static void sb_free(StrBuf *sb) {
	free(sb->data);
	sb->data = NULL;
	sb->len = 0;
	sb->cap = 0;
}

static bool wsb_reserve(WStrBuf *wsb, size_t extra) {
	if (extra > (SIZE_MAX / sizeof(wchar_t)) - wsb->len - 1) return false;
	size_t need = wsb->len + extra + 1;
	if (need <= wsb->cap) return true;
	size_t next = wsb->cap ? wsb->cap * 2 : 256;
	while (next < need) {
		if (next > (SIZE_MAX / sizeof(wchar_t)) / 2) {
			next = need;
			break;
		}
		next *= 2;
	}
	wchar_t *p = (wchar_t *)realloc(wsb->data, next * sizeof(wchar_t));
	if (!p) return false;
	wsb->data = p;
	wsb->cap = next;
	return true;
}

static bool wsb_append_n(WStrBuf *wsb, const wchar_t *s, size_t n) {
	if (!wsb_reserve(wsb, n)) return false;
	if (n > 0) memcpy(wsb->data + wsb->len, s, n * sizeof(wchar_t));
	wsb->len += n;
	wsb->data[wsb->len] = L'\0';
	return true;
}

static bool wsb_append(WStrBuf *wsb, const wchar_t *s) {
	return wsb_append_n(wsb, s, wcslen(s));
}

static bool wsb_append_ch(WStrBuf *wsb, wchar_t c) {
	return wsb_append_n(wsb, &c, 1);
}

static void wsb_free(WStrBuf *wsb) {
	free(wsb->data);
	wsb->data = NULL;
	wsb->len = 0;
	wsb->cap = 0;
}

static char *wide_to_utf8(const wchar_t *ws) {
	int needed = WideCharToMultiByte(CP_UTF8, 0, ws, -1, NULL, 0, NULL, NULL);
	if (needed <= 0) return NULL;
	char *out = (char *)malloc((size_t)needed);
	if (!out) return NULL;
	if (WideCharToMultiByte(CP_UTF8, 0, ws, -1, out, needed, NULL, NULL) <= 0) {
		free(out);
		return NULL;
	}
	return out;
}

static wchar_t *utf8_to_wide(const char *s) {
	int needed = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, NULL, 0);
	if (needed <= 0) return NULL;
	wchar_t *out = (wchar_t *)malloc((size_t)needed * sizeof(wchar_t));
	if (!out) return NULL;
	if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, out, needed) <= 0) {
		free(out);
		return NULL;
	}
	return out;
}

static bool sb_append_json_str(StrBuf *sb, const char *utf8) {
	if (!sb_append_ch(sb, '"')) return false;
	for (const unsigned char *p = (const unsigned char *)utf8; *p; p++) {
		unsigned char c = *p;
		if (c == '"') {
			if (!sb_append(sb, "\\\"")) return false;
		} else if (c == '\\') {
			if (!sb_append(sb, "\\\\")) return false;
		} else if (c == '\b') {
			if (!sb_append(sb, "\\b")) return false;
		} else if (c == '\f') {
			if (!sb_append(sb, "\\f")) return false;
		} else if (c == '\n') {
			if (!sb_append(sb, "\\n")) return false;
		} else if (c == '\r') {
			if (!sb_append(sb, "\\r")) return false;
		} else if (c == '\t') {
			if (!sb_append(sb, "\\t")) return false;
		} else if (c < 0x20) {
			char esc[7];
			snprintf(esc, sizeof(esc), "\\u%04x", (unsigned int)c);
			if (!sb_append(sb, esc)) return false;
		} else {
			if (!sb_append_ch(sb, (char)c)) return false;
		}
	}
	return sb_append_ch(sb, '"');
}

static bool sb_append_utf8_cp(StrBuf *sb, uint32_t cp) {
	char buf[4];
	if (cp <= 0x7Fu) {
		buf[0] = (char)cp;
		return sb_append_n(sb, buf, 1);
	}
	if (cp <= 0x7FFu) {
		buf[0] = (char)(0xC0u | (cp >> 6));
		buf[1] = (char)(0x80u | (cp & 0x3Fu));
		return sb_append_n(sb, buf, 2);
	}
	if (cp <= 0xFFFFu) {
		buf[0] = (char)(0xE0u | (cp >> 12));
		buf[1] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
		buf[2] = (char)(0x80u | (cp & 0x3Fu));
		return sb_append_n(sb, buf, 3);
	}
	if (cp <= 0x10FFFFu) {
		buf[0] = (char)(0xF0u | (cp >> 18));
		buf[1] = (char)(0x80u | ((cp >> 12) & 0x3Fu));
		buf[2] = (char)(0x80u | ((cp >> 6) & 0x3Fu));
		buf[3] = (char)(0x80u | (cp & 0x3Fu));
		return sb_append_n(sb, buf, 4);
	}
	return false;
}

static int hex_digit(char c) {
	if (c >= '0' && c <= '9') return c - '0';
	if (c >= 'a' && c <= 'f') return c - 'a' + 10;
	if (c >= 'A' && c <= 'F') return c - 'A' + 10;
	return -1;
}

static bool parse_hex4(const char *p, uint16_t *out) {
	uint16_t v = 0;
	for (int i = 0; i < 4; i++) {
		int d = hex_digit(p[i]);
		if (d < 0) return false;
		v = (uint16_t)((v << 4) | (uint16_t)d);
	}
	*out = v;
	return true;
}

/* Parse a JSON string literal starting at *pos (which must point at '"'). */
static bool parse_json_string(const char **pos, StrBuf *out) {
	const char *p = *pos;
	if (*p != '"') return false;
	p++;
	while (*p) {
		if (*p == '"') {
			*pos = p + 1;
			return true;
		}
		if ((unsigned char)*p < 0x20) return false;
		if (*p == '\\') {
			p++;
			if (!*p) return false;
			switch (*p) {
			case '"':  if (!sb_append_ch(out, '"')) return false; p++; break;
			case '\\': if (!sb_append_ch(out, '\\')) return false; p++; break;
			case '/':  if (!sb_append_ch(out, '/')) return false; p++; break;
			case 'b':  if (!sb_append_ch(out, '\b')) return false; p++; break;
			case 'f':  if (!sb_append_ch(out, '\f')) return false; p++; break;
			case 'n':  if (!sb_append_ch(out, '\n')) return false; p++; break;
			case 'r':  if (!sb_append_ch(out, '\r')) return false; p++; break;
			case 't':  if (!sb_append_ch(out, '\t')) return false; p++; break;
			case 'u': {
				p++;
				uint16_t hi = 0;
				if (!parse_hex4(p, &hi)) return false;
				p += 4;
				uint32_t cp = hi;
				if (hi >= 0xD800u && hi <= 0xDBFFu) {
					if (p[0] != '\\' || p[1] != 'u') return false;
					uint16_t lo = 0;
					if (!parse_hex4(p + 2, &lo)) return false;
					if (lo < 0xDC00u || lo > 0xDFFFu) return false;
					p += 6;
					cp = 0x10000u + (((uint32_t)(hi - 0xD800u) << 10) | (uint32_t)(lo - 0xDC00u));
				} else if (hi >= 0xDC00u && hi <= 0xDFFFu) {
					return false;
				}
				if (!sb_append_utf8_cp(out, cp)) return false;
				break;
			}
			default:
				return false;
			}
		} else {
			if (!sb_append_ch(out, *p)) return false;
			p++;
		}
	}
	return false;
}

static void skip_ws(const char **pos) {
	const char *p = *pos;
	while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
	*pos = p;
}

/* Parse a flat JSON object config containing string fields: executable, recordsDir. */
static bool parse_config_json(const char *json, char **executable_out, char **records_out) {
	const char *p = json;
	*executable_out = NULL;
	*records_out = NULL;

	/* Skip optional UTF-8 BOM */
	if ((unsigned char)p[0] == 0xEF && (unsigned char)p[1] == 0xBB && (unsigned char)p[2] == 0xBF) {
		p += 3;
	}
	skip_ws(&p);
	if (*p != '{') return false;
	p++;
	skip_ws(&p);

	while (*p && *p != '}') {
		StrBuf key = {0};
		StrBuf val = {0};
		if (!parse_json_string(&p, &key)) {
			sb_free(&key);
			goto fail;
		}
		skip_ws(&p);
		if (*p != ':') {
			sb_free(&key);
			goto fail;
		}
		p++;
		skip_ws(&p);
		if (!parse_json_string(&p, &val)) {
			sb_free(&key);
			sb_free(&val);
			goto fail;
		}
		if (strcmp(key.data, "executable") == 0) {
			free(*executable_out);
			*executable_out = val.data;
			val.data = NULL;
		} else if (strcmp(key.data, "recordsDir") == 0) {
			free(*records_out);
			*records_out = val.data;
			val.data = NULL;
		}
		sb_free(&key);
		sb_free(&val);
		skip_ws(&p);
		if (*p == ',') {
			p++;
			skip_ws(&p);
			if (*p == '}') goto fail;
		} else if (*p != '}') {
			goto fail;
		}
	}
	if (*p != '}') goto fail;
	p++;
	skip_ws(&p);
	if (*p != '\0') goto fail;
	if (!*executable_out || !**executable_out || !*records_out || !**records_out) goto fail;
	return true;

fail:
	free(*executable_out);
	free(*records_out);
	*executable_out = NULL;
	*records_out = NULL;
	return false;
}

static char *read_utf8_file(const wchar_t *path) {
	HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
	if (h == INVALID_HANDLE_VALUE) return NULL;
	LARGE_INTEGER size;
	if (!GetFileSizeEx(h, &size) || size.QuadPart <= 0 || size.QuadPart > (LONGLONG)MAX_CONFIG_BYTES) {
		CloseHandle(h);
		return NULL;
	}
	size_t total = (size_t)size.QuadPart;
	char *buf = (char *)malloc(total + 1);
	if (!buf) {
		CloseHandle(h);
		return NULL;
	}
	size_t off = 0;
	while (off < total) {
		DWORD chunk = (DWORD)((total - off) > 65536u ? 65536u : (total - off));
		DWORD got = 0;
		if (!ReadFile(h, buf + off, chunk, &got, NULL) || got == 0) {
			free(buf);
			CloseHandle(h);
			return NULL;
		}
		off += got;
	}
	buf[total] = '\0';
	CloseHandle(h);
	return buf;
}

static bool write_all_bytes(const wchar_t *path, const char *data, size_t len, DWORD creation) {
	HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, NULL, creation, FILE_ATTRIBUTE_NORMAL, NULL);
	if (h == INVALID_HANDLE_VALUE) return false;
	size_t off = 0;
	while (off < len) {
		DWORD chunk = (DWORD)((len - off) > 65536u ? 65536u : (len - off));
		DWORD written = 0;
		if (!WriteFile(h, data + off, chunk, &written, NULL) || written == 0) {
			CloseHandle(h);
			return false;
		}
		off += written;
	}
	BOOL flushed = FlushFileBuffers(h);
	BOOL closed = CloseHandle(h);
	return flushed && closed;
}

static bool write_file_atomic(const wchar_t *tmp_path, const wchar_t *final_path, const char *data, size_t len) {
	if (!write_all_bytes(tmp_path, data, len, CREATE_ALWAYS)) return false;
	if (!MoveFileExW(tmp_path, final_path, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
		DeleteFileW(tmp_path);
		return false;
	}
	return true;
}

/* Canonical Microsoft CreateProcessW argument quoting (exact inverse of CommandLineToArgvW). */
static bool append_quoted_win_arg(WStrBuf *cmd, const wchar_t *arg) {
	bool needs_quote = (arg[0] == L'\0');
	for (const wchar_t *p = arg; *p && !needs_quote; p++) {
		if (*p == L' ' || *p == L'\t' || *p == L'\n' || *p == L'\v' || *p == L'"') {
			needs_quote = true;
		}
	}
	if (!needs_quote) return wsb_append(cmd, arg);

	if (!wsb_append_ch(cmd, L'"')) return false;
	for (const wchar_t *p = arg; ; p++) {
		size_t backslashes = 0;
		while (*p == L'\\') {
			backslashes++;
			p++;
		}
		if (*p == L'\0') {
			for (size_t i = 0; i < backslashes * 2; i++) {
				if (!wsb_append_ch(cmd, L'\\')) return false;
			}
			break;
		}
		if (*p == L'"') {
			for (size_t i = 0; i < backslashes * 2 + 1; i++) {
				if (!wsb_append_ch(cmd, L'\\')) return false;
			}
			if (!wsb_append_ch(cmd, L'"')) return false;
		} else {
			for (size_t i = 0; i < backslashes; i++) {
				if (!wsb_append_ch(cmd, L'\\')) return false;
			}
			if (!wsb_append_ch(cmd, *p)) return false;
		}
	}
	return wsb_append_ch(cmd, L'"');
}

static wchar_t *get_self_module_path(void) {
	DWORD cap = 512;
	while (cap <= 32768) {
		wchar_t *buf = (wchar_t *)malloc((size_t)cap * sizeof(wchar_t));
		if (!buf) return NULL;
		DWORD len = GetModuleFileNameW(NULL, buf, cap);
		if (len == 0) {
			free(buf);
			return NULL;
		}
		if (len < cap - 1) return buf;
		free(buf);
		cap *= 2;
	}
	return NULL;
}

static const wchar_t *wide_basename(const wchar_t *path) {
	const wchar_t *last = path;
	for (const wchar_t *p = path; *p; p++) {
		if (*p == L'\\' || *p == L'/') last = p + 1;
	}
	return last;
}

static bool build_evidence_json(
	StrBuf *out,
	const char *exec_basename_utf8,
	int argc,
	wchar_t **argv,
	bool has_exit_code,
	DWORD exit_code,
	const char *error_msg
) {
	if (!sb_append(out, "{\"executable\":")) return false;
	if (!sb_append_json_str(out, exec_basename_utf8)) return false;
	if (!sb_append(out, ",\"args\":[")) return false;
	for (int i = 1; i < argc; i++) {
		if (i > 1 && !sb_append_ch(out, ',')) return false;
		char *arg_utf8 = wide_to_utf8(argv[i]);
		if (!arg_utf8) return false;
		bool ok = sb_append_json_str(out, arg_utf8);
		free(arg_utf8);
		if (!ok) return false;
	}
	if (!sb_append_ch(out, ']')) return false;
	if (has_exit_code) {
		char code_buf[32];
		snprintf(code_buf, sizeof(code_buf), ",\"exitCode\":%lu", (unsigned long)exit_code);
		if (!sb_append(out, code_buf)) return false;
	} else if (error_msg != NULL) {
		if (!sb_append(out, ",\"exitCode\":null,\"error\":")) return false;
		if (!sb_append_json_str(out, error_msg)) return false;
	}
	return sb_append_ch(out, '}');
}

static wchar_t *join_record_path(const wchar_t *dir, const wchar_t *token, const wchar_t *suffix) {
	WStrBuf buf = {0};
	if (!wsb_append(&buf, dir)) { wsb_free(&buf); return NULL; }
	if (buf.len > 0 && buf.data[buf.len - 1] != L'\\' && buf.data[buf.len - 1] != L'/') {
		if (!wsb_append_ch(&buf, L'\\')) { wsb_free(&buf); return NULL; }
	}
	if (!wsb_append(&buf, token) || !wsb_append(&buf, suffix)) {
		wsb_free(&buf);
		return NULL;
	}
	return buf.data;
}

int wmain(void) {
	wchar_t *self_path = get_self_module_path();
	if (!self_path) return 1;

	/* Derive sibling <stem>.supervisor.json path. */
	size_t self_len = wcslen(self_path);
	size_t stem_len = self_len;
	if (self_len >= 4 && _wcsicmp(self_path + self_len - 4, L".exe") == 0) {
		stem_len = self_len - 4;
	}
	WStrBuf cfg_path = {0};
	if (!wsb_append_n(&cfg_path, self_path, stem_len) || !wsb_append(&cfg_path, L".supervisor.json")) {
		free(self_path);
		wsb_free(&cfg_path);
		return 1;
	}
	free(self_path);

	char *cfg_json = read_utf8_file(cfg_path.data);
	wsb_free(&cfg_path);
	if (!cfg_json) return 1;

	char *exec_utf8 = NULL;
	char *records_utf8 = NULL;
	bool parsed = parse_config_json(cfg_json, &exec_utf8, &records_utf8);
	free(cfg_json);
	if (!parsed) return 1;

	wchar_t *exec_w = utf8_to_wide(exec_utf8);
	wchar_t *records_w = utf8_to_wide(records_utf8);
	free(exec_utf8);
	free(records_utf8);
	if (!exec_w || !records_w) {
		free(exec_w);
		free(records_w);
		return 1;
	}

	char *exec_base_utf8 = wide_to_utf8(wide_basename(exec_w));
	if (!exec_base_utf8) {
		free(exec_w);
		free(records_w);
		return 1;
	}

	int argc = 0;
	wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
	if (!argv || argc < 1) {
		free(exec_base_utf8);
		free(exec_w);
		free(records_w);
		return 1;
	}

	GUID guid;
	wchar_t token[33];
	if (SUCCEEDED(CoCreateGuid(&guid))) {
		_snwprintf(
			token,
			33,
			L"%08lx%04x%04x%02x%02x%02x%02x%02x%02x%02x%02x",
			(unsigned long)guid.Data1,
			(unsigned int)guid.Data2,
			(unsigned int)guid.Data3,
			(unsigned int)guid.Data4[0],
			(unsigned int)guid.Data4[1],
			(unsigned int)guid.Data4[2],
			(unsigned int)guid.Data4[3],
			(unsigned int)guid.Data4[4],
			(unsigned int)guid.Data4[5],
			(unsigned int)guid.Data4[6],
			(unsigned int)guid.Data4[7]
		);
	} else {
		LARGE_INTEGER qpc;
		QueryPerformanceCounter(&qpc);
		_snwprintf(
			token,
			33,
			L"%08lx%016llx%08lx",
			(unsigned long)GetCurrentProcessId(),
			(unsigned long long)qpc.QuadPart,
			(unsigned long)GetTickCount()
		);
	}
	token[32] = L'\0';

	wchar_t *started_path = join_record_path(records_w, token, L".started.json");
	wchar_t *tmp_path = join_record_path(records_w, token, L".tmp");
	wchar_t *finished_path = join_record_path(records_w, token, L".finished.json");
	if (!started_path || !tmp_path || !finished_path) {
		LocalFree(argv);
		free(exec_base_utf8);
		free(exec_w);
		free(records_w);
		free(started_path);
		free(tmp_path);
		free(finished_path);
		return 1;
	}

	StrBuf started_json = {0};
	if (!build_evidence_json(&started_json, exec_base_utf8, argc, argv, false, 0, NULL) ||
	    !write_all_bytes(started_path, started_json.data, started_json.len, CREATE_NEW)) {
		sb_free(&started_json);
		LocalFree(argv);
		free(exec_base_utf8);
		free(exec_w);
		free(records_w);
		free(started_path);
		free(tmp_path);
		free(finished_path);
		return 1;
	}
	sb_free(&started_json);

	/* Build child command line preserving spaces, quotes, backslashes, and Unicode. */
	WStrBuf cmd_line = {0};
	bool cmd_ok = append_quoted_win_arg(&cmd_line, exec_w);
	for (int i = 1; i < argc && cmd_ok; i++) {
		cmd_ok = wsb_append_ch(&cmd_line, L' ') && append_quoted_win_arg(&cmd_line, argv[i]);
	}

	DWORD final_exit = 1;
	bool child_finished = false;
	char err_buf[128] = {0};

	if (!cmd_ok) {
		snprintf(err_buf, sizeof(err_buf), "Failed to format child command line");
	} else {
		HANDLE job = CreateJobObjectW(NULL, NULL);
		if (!job) {
			snprintf(err_buf, sizeof(err_buf), "CreateJobObjectW failed (%lu)", (unsigned long)GetLastError());
		} else {
			JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli;
			ZeroMemory(&jeli, sizeof(jeli));
			jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
			if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli))) {
				snprintf(err_buf, sizeof(err_buf), "SetInformationJobObject failed (%lu)", (unsigned long)GetLastError());
			} else {
				SECURITY_ATTRIBUTES sa;
				ZeroMemory(&sa, sizeof(sa));
				sa.nLength = sizeof(sa);
				sa.bInheritHandle = TRUE;

				HANDLE nul_in = CreateFileW(
					L"NUL",
					GENERIC_READ,
					FILE_SHARE_READ | FILE_SHARE_WRITE,
					&sa,
					OPEN_EXISTING,
					FILE_ATTRIBUTE_NORMAL,
					NULL
				);

				STARTUPINFOW si;
				ZeroMemory(&si, sizeof(si));
				si.cb = sizeof(si);
				si.dwFlags = STARTF_USESTDHANDLES;
				si.hStdInput = (nul_in != INVALID_HANDLE_VALUE) ? nul_in : GetStdHandle(STD_INPUT_HANDLE);
				si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
				si.hStdError = GetStdHandle(STD_ERROR_HANDLE);

				PROCESS_INFORMATION pi;
				ZeroMemory(&pi, sizeof(pi));

				/* Launch suspended so the child cannot spawn escaped grandchildren before Job assignment. */
				BOOL created = CreateProcessW(
					exec_w,
					cmd_line.data,
					NULL,
					NULL,
					TRUE,
					CREATE_SUSPENDED,
					NULL,
					NULL,
					&si,
					&pi
				);
				DWORD create_err = created ? 0 : GetLastError();
				if (nul_in != INVALID_HANDLE_VALUE) CloseHandle(nul_in);

				if (!created) {
					snprintf(err_buf, sizeof(err_buf), "CreateProcessW failed (%lu)", (unsigned long)create_err);
				} else if (!AssignProcessToJobObject(job, pi.hProcess)) {
					DWORD assign_err = GetLastError();
					TerminateProcess(pi.hProcess, 1);
					WaitForSingleObject(pi.hProcess, 5000);
					CloseHandle(pi.hThread);
					CloseHandle(pi.hProcess);
					snprintf(err_buf, sizeof(err_buf), "AssignProcessToJobObject failed (%lu)", (unsigned long)assign_err);
				} else {
					ResumeThread(pi.hThread);
					CloseHandle(pi.hThread);
					WaitForSingleObject(pi.hProcess, INFINITE);
					if (GetExitCodeProcess(pi.hProcess, &final_exit)) {
						child_finished = true;
					} else {
						snprintf(err_buf, sizeof(err_buf), "GetExitCodeProcess failed (%lu)", (unsigned long)GetLastError());
					}
					CloseHandle(pi.hProcess);
				}
			}
			/* Closing the Job Object guarantees all remaining descendants terminate cleanly. */
			CloseHandle(job);
		}
	}

	wsb_free(&cmd_line);

	StrBuf finished_json = {0};
	if (build_evidence_json(
		&finished_json,
		exec_base_utf8,
		argc,
		argv,
		child_finished,
		final_exit,
		child_finished ? NULL : err_buf
	)) {
		write_file_atomic(tmp_path, finished_path, finished_json.data, finished_json.len);
	}
	sb_free(&finished_json);

	LocalFree(argv);
	free(exec_base_utf8);
	free(exec_w);
	free(records_w);
	free(started_path);
	free(tmp_path);
	free(finished_path);

	ExitProcess(child_finished ? final_exit : 1u);
}
