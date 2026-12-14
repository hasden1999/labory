#pragma once

// ============================================================================
// Self-contained Windows 7+ Universal Win32 x86 Declarations
// Zero Windows SDK dependency, Zero CRT DLLs, Zero .NET Framework.
// Every imported symbol is verified present in Windows 7 RTM (6.1) through
// Windows 11 (both 32-bit and 64-bit via WoW64).
// ============================================================================

typedef unsigned char      uint8_t;
typedef signed char        int8_t;
typedef unsigned short     uint16_t;
typedef short              int16_t;
typedef unsigned int       uint32_t;
typedef int                int32_t;
typedef unsigned long long uint64_t;
typedef long long          int64_t;
typedef unsigned int       size_t;
typedef int                ptrdiff_t;

typedef int                BOOL;
typedef unsigned char      BYTE;
typedef unsigned short     WORD;
typedef unsigned long      DWORD;
typedef unsigned long long ULONGLONG;
typedef long long          LONGLONG;
typedef long               LONG;
typedef unsigned long      ULONG;
typedef unsigned int       UINT;
typedef int                INT;
typedef wchar_t            WCHAR;
typedef const WCHAR*       LPCWSTR;
typedef WCHAR*             LPWSTR;
typedef const char*        LPCSTR;
typedef char*              LPSTR;
typedef void*              HANDLE;
typedef void*              LPVOID;
typedef const void*        LPCVOID;
typedef HANDLE             HINSTANCE;
typedef HANDLE             HMODULE;
typedef HANDLE             HWND;
typedef HANDLE             HDC;
typedef HANDLE             HFONT;
typedef HANDLE             HBRUSH;
typedef HANDLE             HPEN;
typedef HANDLE             HICON;
typedef HANDLE             HCURSOR;
typedef HANDLE             HMENU;
typedef HANDLE             HGDIOBJ;
typedef HANDLE             HINTERNET;
typedef HANDLE             PSID;
typedef unsigned int       WPARAM;
typedef long               LPARAM;
typedef long               LRESULT;
typedef DWORD              COLORREF;
typedef WORD               ATOM;
typedef DWORD              ACCESS_MASK;
typedef void*              PACL;
typedef void*              PSECURITY_DESCRIPTOR;

#ifndef TRUE
#define TRUE 1
#endif
#ifndef FALSE
#define FALSE 0
#endif
#ifndef NULL
#define NULL 0
#endif

#define INVALID_HANDLE_VALUE ((HANDLE)(int32_t)-1)
#define INVALID_FILE_ATTRIBUTES ((DWORD)0xFFFFFFFF)
#define MAX_PATH 260

#define RGB(r,g,b) ((COLORREF)(((BYTE)(r)|((WORD)((BYTE)(g))<<8))|(((DWORD)(BYTE)(b))<<16)))
#define LOWORD(l) ((WORD)(((DWORD)(l)) & 0xffff))
#define HIWORD(l) ((WORD)((((DWORD)(l)) >> 16) & 0xffff))

// Codepages
#define CP_UTF8 65001

// Std handles & console
#define STD_OUTPUT_HANDLE ((DWORD)-11)
#define STD_ERROR_HANDLE  ((DWORD)-12)
#define FILE_TYPE_UNKNOWN 0x0000
#define ATTACH_PARENT_PROCESS ((DWORD)-1)

// Heap
#define HEAP_ZERO_MEMORY 0x00000008

// File access / sharing / creation / attributes
#define GENERIC_READ  0x80000000u
#define GENERIC_WRITE 0x40000000u
#define FILE_SHARE_READ   0x00000001u
#define FILE_SHARE_WRITE  0x00000002u
#define FILE_SHARE_DELETE 0x00000004u
#define CREATE_ALWAYS 2
#define OPEN_EXISTING 3
#define FILE_ATTRIBUTE_DIRECTORY     0x00000010u
#define FILE_ATTRIBUTE_NORMAL        0x00000080u
#define FILE_ATTRIBUTE_REPARSE_POINT 0x00000400u
#define FILE_BEGIN   0
#define FILE_CURRENT 1
#define FILE_END     2
#define MOVEFILE_REPLACE_EXISTING 0x00000001u
#define MOVEFILE_WRITE_THROUGH    0x00000008u

// Errors
#define ERROR_SUCCESS             0u
#define ERROR_FILE_NOT_FOUND      2u
#define ERROR_ACCESS_DENIED       5u
#define ERROR_INVALID_PARAMETER   87u
#define ERROR_INSUFFICIENT_BUFFER 122u
#define ERROR_ALREADY_EXISTS      183u

// Process / Thread / Sync
#define PROCESS_QUERY_LIMITED_INFORMATION 0x1000u
#define STILL_ACTIVE 259u
#define TH32CS_SNAPPROCESS 0x00000002u
#define WAIT_OBJECT_0 0x00000000u
#define WAIT_TIMEOUT  0x00000102u
#define INFINITE      0xFFFFFFFFu

// Security / ACL
#define TOKEN_QUERY 0x0008u
#define SE_FILE_OBJECT 1
#define DACL_SECURITY_INFORMATION           0x00000004u
#define PROTECTED_DACL_SECURITY_INFORMATION 0x80000000u
#define ACL_REVISION 2
#define OBJECT_INHERIT_ACE    0x01u
#define CONTAINER_INHERIT_ACE 0x02u
#define FILE_ALL_ACCESS       0x001F01FFu

// WinHTTP constants
#define WINHTTP_ACCESS_TYPE_DEFAULT_PROXY   0u
#define WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY 4u
#define WINHTTP_NO_PROXY_NAME               ((LPCWSTR)0)
#define WINHTTP_NO_PROXY_BYPASS             ((LPCWSTR)0)
#define WINHTTP_NO_REFERER                  ((LPCWSTR)0)
#define WINHTTP_DEFAULT_ACCEPT_TYPES        ((LPCWSTR*)0)
#define WINHTTP_NO_ADDITIONAL_HEADERS       ((LPCWSTR)0)
#define WINHTTP_NO_REQUEST_DATA             ((LPVOID)0)
#define WINHTTP_FLAG_REFRESH                0x00000100u
#define WINHTTP_FLAG_SECURE                 0x00800000u
#define WINHTTP_OPTION_REDIRECT_POLICY      88u
#define WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS 2u
#define WINHTTP_OPTION_SECURE_PROTOCOLS     84u
#define WINHTTP_FLAG_SECURE_PROTOCOL_TLS1   0x00000080u
#define WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_1 0x00000200u
#define WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 0x00000800u
#define WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3 0x00002000u
#define WINHTTP_QUERY_STATUS_CODE           19u
#define WINHTTP_QUERY_CONTENT_LENGTH        5u
#define WINHTTP_QUERY_FLAG_NUMBER           0x20000000u
#define WINHTTP_HEADER_NAME_BY_INDEX        ((LPCWSTR)0)
#define WINHTTP_NO_HEADER_INDEX             ((DWORD*)0)
#define INTERNET_SCHEME_HTTP                1
#define INTERNET_SCHEME_HTTPS               2
#define ERROR_WINHTTP_SECURE_CHANNEL_ERROR  12157u
#define ERROR_WINHTTP_SECURE_FAILURE        12175u

// GUI / Window styles & messages
#define CS_HREDRAW 0x0002u
#define CS_VREDRAW 0x0001u
#define WS_OVERLAPPED  0x00000000u
#define WS_CAPTION     0x00C00000u
#define WS_SYSMENU     0x00080000u
#define WS_MINIMIZEBOX 0x00020000u
#define WS_VISIBLE     0x10000000u
#define WS_CHILD       0x40000000u
#define WS_TABSTOP     0x00010000u
#define WS_CLIPSIBLINGS 0x04000000u
#define WS_EX_LAYOUTRTL 0x00400000u
#define WS_EX_RTLREADING 0x00002000u
#define WS_EX_RIGHT      0x00001000u
#define WS_EX_APPWINDOW  0x00040000u
#define WS_EX_DLGMODALFRAME 0x00000001u

#define BS_PUSHBUTTON  0x00000000u
#define BS_DEFPUSHBUTTON 0x00000001u
#define BS_OWNERDRAW   0x0000000Bu
#define SS_LEFT        0x00000000u
#define SS_NOPREFIX    0x00000080u
#define SS_ENDELLIPSIS 0x00004000u
#define PBS_SMOOTH     0x00000001u

#define WM_CREATE      0x0001u
#define WM_DESTROY     0x0002u
#define WM_CLOSE       0x0010u
#define WM_QUIT        0x0012u
#define WM_PAINT       0x000Fu
#define WM_ERASEBKGND  0x0014u
#define WM_SETFONT     0x0030u
#define WM_SETICON     0x0080u
#define WM_DRAWITEM    0x002Bu
#define WM_COMMAND     0x0111u
#define WM_CTLCOLORSTATIC 0x0138u
#define WM_APP         0x8000u

#define PBM_SETRANGE32 (0x0400u + 6u)
#define PBM_SETPOS     (0x0400u + 2u)

#define BN_CLICKED 0
#define ICON_SMALL 0
#define ICON_BIG   1
#define IMAGE_ICON 1
#define LR_DEFAULTCOLOR 0x0000u
#define LR_SHARED       0x8000u
#define IDC_ARROW       ((LPCWSTR)32512)
#define SM_CXSCREEN     0
#define SM_CYSCREEN     1
#define SW_HIDE         0
#define SW_SHOW         5
#define SW_SHOWNORMAL   1
#define LOGPIXELSY      90
#define TRANSPARENT     1
#define OPAQUE          2
#define FW_NORMAL       400
#define FW_SEMIBOLD     600
#define FW_BOLD         700
#define DEFAULT_CHARSET 1
#define OUT_DEFAULT_PRECIS 0
#define CLIP_DEFAULT_PRECIS 0
#define CLEARTYPE_QUALITY 5
#define DEFAULT_PITCH   0
#define FF_DONTCARE     0
#define PS_SOLID        0
#define DT_LEFT         0x00000000u
#define DT_CENTER       0x00000001u
#define DT_RIGHT        0x00000002u
#define DT_VCENTER      0x00000004u
#define DT_WORDBREAK    0x00000010u
#define DT_SINGLELINE   0x00000020u
#define DT_NOPREFIX     0x00000800u
#define DT_END_ELLIPSIS 0x00008000u
#define DT_RTLREADING   0x00020000u
#define DI_NORMAL       0x0003u
#define ODS_SELECTED    0x0001u
#define ODS_DISABLED    0x0004u
#define ODS_FOCUS       0x0010u
#define COLOR_BTNFACE   15
#define GWLP_USERDATA   (-21)
#define ICC_PROGRESS_CLASS 0x00000020u

// MessageBox flags
#define MB_OK          0x00000000u
#define MB_YESNO       0x00000004u
#define MB_RETRYCANCEL 0x00000005u
#define MB_ICONWARNING 0x00000030u
#define MB_ICONERROR   0x00000010u
#define MB_DEFBUTTON1  0x00000000u
#define MB_DEFBUTTON2  0x00000100u
#define MB_RIGHT       0x00080000u
#define MB_RTLREADING  0x00100000u
#define IDOK     1
#define IDCANCEL 2
#define IDRETRY  4
#define IDYES    6
#define IDNO     7

// ShellExecuteEx
#define SEE_MASK_NOASYNC 0x00000100u

// Structs
typedef struct _FILETIME {
    DWORD dwLowDateTime;
    DWORD dwHighDateTime;
} FILETIME;

typedef struct _SYSTEMTIME {
    WORD wYear;
    WORD wMonth;
    WORD wDayOfWeek;
    WORD wDay;
    WORD wHour;
    WORD wMinute;
    WORD wSecond;
    WORD wMilliseconds;
} SYSTEMTIME;

typedef union _LARGE_INTEGER {
    struct {
        DWORD LowPart;
        LONG HighPart;
    };
    LONGLONG QuadPart;
} LARGE_INTEGER;

typedef union _ULARGE_INTEGER {
    struct {
        DWORD LowPart;
        DWORD HighPart;
    };
    ULONGLONG QuadPart;
} ULARGE_INTEGER;

typedef struct _RTL_OSVERSIONINFOEXW {
    DWORD dwOSVersionInfoSize;
    DWORD dwMajorVersion;
    DWORD dwMinorVersion;
    DWORD dwBuildNumber;
    DWORD dwPlatformId;
    WCHAR szCSDVersion[128];
    WORD  wServicePackMajor;
    WORD  wServicePackMinor;
    WORD  wSuiteMask;
    BYTE  wProductType;
    BYTE  wReserved;
} RTL_OSVERSIONINFOEXW;

typedef struct _MEMORYSTATUSEX {
    DWORD     dwLength;
    DWORD     dwMemoryLoad;
    ULONGLONG ullTotalPhys;
    ULONGLONG ullAvailPhys;
    ULONGLONG ullTotalPageFile;
    ULONGLONG ullAvailPageFile;
    ULONGLONG ullTotalVirtual;
    ULONGLONG ullAvailVirtual;
    ULONGLONG ullAvailExtendedVirtual;
} MEMORYSTATUSEX;

typedef struct _WIN32_FIND_DATAW {
    DWORD    dwFileAttributes;
    FILETIME ftCreationTime;
    FILETIME ftLastAccessTime;
    FILETIME ftLastWriteTime;
    DWORD    nFileSizeHigh;
    DWORD    nFileSizeLow;
    DWORD    dwReserved0;
    DWORD    dwReserved1;
    WCHAR    cFileName[MAX_PATH];
    WCHAR    cAlternateFileName[14];
} WIN32_FIND_DATAW;

typedef struct _PROCESSENTRY32W {
    DWORD dwSize;
    DWORD cntUsage;
    DWORD th32ProcessID;
    ULONG th32DefaultHeapID;
    DWORD th32ModuleID;
    DWORD cntThreads;
    DWORD th32ParentProcessID;
    LONG  pcPriClassBase;
    DWORD dwFlags;
    WCHAR szExeFile[MAX_PATH];
} PROCESSENTRY32W;

typedef struct _VS_FIXEDFILEINFO {
    DWORD dwSignature;
    DWORD dwStrucVersion;
    DWORD dwFileVersionMS;
    DWORD dwFileVersionLS;
    DWORD dwProductVersionMS;
    DWORD dwProductVersionLS;
    DWORD dwFileFlagsMask;
    DWORD dwFileFlags;
    DWORD dwFileOS;
    DWORD dwFileType;
    DWORD dwFileSubtype;
    DWORD dwFileDateMS;
    DWORD dwFileDateLS;
} VS_FIXEDFILEINFO;

typedef struct _URL_COMPONENTSW {
    DWORD  dwStructSize;
    LPWSTR lpszScheme;
    DWORD  dwSchemeLength;
    int    nScheme;
    LPWSTR lpszHostName;
    DWORD  dwHostNameLength;
    WORD   nPort;
    LPWSTR lpszUserName;
    DWORD  dwUserNameLength;
    LPWSTR lpszPassword;
    DWORD  dwPasswordLength;
    LPWSTR lpszUrlPath;
    DWORD  dwUrlPathLength;
    LPWSTR lpszExtraInfo;
    DWORD  dwExtraInfoLength;
} URL_COMPONENTSW;

typedef struct _SID_AND_ATTRIBUTES {
    PSID  Sid;
    DWORD Attributes;
} SID_AND_ATTRIBUTES;

typedef struct _TOKEN_USER {
    SID_AND_ATTRIBUTES User;
} TOKEN_USER;

typedef struct _ACL {
    BYTE AclRevision;
    BYTE Sbz1;
    WORD AclSize;
    WORD AceCount;
    WORD Sbz2;
} ACL;

typedef struct _RECT {
    LONG left;
    LONG top;
    LONG right;
    LONG bottom;
} RECT;

typedef struct _POINT {
    LONG x;
    LONG y;
} POINT;

typedef struct _MSG {
    HWND   hwnd;
    UINT   message;
    WPARAM wParam;
    LPARAM lParam;
    DWORD  time;
    POINT  pt;
} MSG;

typedef LRESULT (__stdcall *WNDPROC)(HWND, UINT, WPARAM, LPARAM);
typedef BOOL (__stdcall *WNDENUMPROC)(HWND, LPARAM);
typedef DWORD (__stdcall *LPTHREAD_START_ROUTINE)(LPVOID);

typedef struct _WNDCLASSEXW {
    UINT      cbSize;
    UINT      style;
    WNDPROC   lpfnWndProc;
    int       cbClsExtra;
    int       cbWndExtra;
    HINSTANCE hInstance;
    HICON     hIcon;
    HCURSOR   hCursor;
    HBRUSH    hbrBackground;
    LPCWSTR   lpszMenuName;
    LPCWSTR   lpszClassName;
    HICON     hIconSm;
} WNDCLASSEXW;

typedef struct _PAINTSTRUCT {
    HDC  hdc;
    BOOL fErase;
    RECT rcPaint;
    BOOL fRestore;
    BOOL fIncUpdate;
    BYTE rgbReserved[32];
} PAINTSTRUCT;

typedef struct _DRAWITEMSTRUCT {
    UINT   CtlType;
    UINT   CtlID;
    UINT   itemID;
    UINT   itemAction;
    UINT   itemState;
    HWND   hwndItem;
    HDC    hDC;
    RECT   rcItem;
    ULONG  itemData;
} DRAWITEMSTRUCT;

typedef struct _INITCOMMONCONTROLSEX {
    DWORD dwSize;
    DWORD dwICC;
} INITCOMMONCONTROLSEX;

typedef struct _SHELLEXECUTEINFOW {
    DWORD     cbSize;
    ULONG     fMask;
    HWND      hwnd;
    LPCWSTR   lpVerb;
    LPCWSTR   lpFile;
    LPCWSTR   lpParameters;
    LPCWSTR   lpDirectory;
    int       nShow;
    HINSTANCE hInstApp;
    LPVOID    lpIDList;
    LPCWSTR   lpClass;
    HANDLE    hkeyClass;
    DWORD     dwHotKey;
    HANDLE    hIconOrMonitor;
    HANDLE    hProcess;
} SHELLEXECUTEINFOW;

extern "C" {

// === kernel32.dll ===
void    __stdcall ExitProcess(UINT uExitCode);
DWORD   __stdcall GetLastError(void);
void    __stdcall SetLastError(DWORD dwErrCode);
HANDLE  __stdcall GetProcessHeap(void);
LPVOID  __stdcall HeapAlloc(HANDLE hHeap, DWORD dwFlags, size_t dwBytes);
LPVOID  __stdcall HeapReAlloc(HANDLE hHeap, DWORD dwFlags, LPVOID lpMem, size_t dwBytes);
BOOL    __stdcall HeapFree(HANDLE hHeap, DWORD dwFlags, LPVOID lpMem);
LPVOID  __stdcall LocalFree(LPVOID hMem);
HANDLE  __stdcall GetCurrentProcess(void);
DWORD   __stdcall GetCurrentProcessId(void);
HMODULE __stdcall GetModuleHandleW(LPCWSTR lpModuleName);
void*   __stdcall GetProcAddress(HMODULE hModule, LPCSTR lpProcName);
DWORD   __stdcall GetModuleFileNameW(HMODULE hModule, LPWSTR lpFilename, DWORD nSize);
LPWSTR  __stdcall GetCommandLineW(void);
DWORD   __stdcall GetEnvironmentVariableW(LPCWSTR lpName, LPWSTR lpBuffer, DWORD nSize);
UINT    __stdcall GetSystemDirectoryW(LPWSTR lpBuffer, UINT uSize);
DWORD   __stdcall GetTempPathW(DWORD nBufferLength, LPWSTR lpBuffer);
DWORD   __stdcall GetFullPathNameW(LPCWSTR lpFileName, DWORD nBufferLength, LPWSTR lpBuffer, LPWSTR* lpFilePart);
BOOL    __stdcall GlobalMemoryStatusEx(MEMORYSTATUSEX* lpBuffer);
BOOL    __stdcall GetDiskFreeSpaceExW(LPCWSTR lpDirectoryName, ULARGE_INTEGER* lpFreeBytesAvailableToCaller, ULARGE_INTEGER* lpTotalNumberOfBytes, ULARGE_INTEGER* lpTotalNumberOfFreeBytes);
BOOL    __stdcall IsWow64Process(HANDLE hProcess, BOOL* Wow64Process);
HANDLE  __stdcall GetStdHandle(DWORD nStdHandle);
DWORD   __stdcall GetFileType(HANDLE hFile);
BOOL    __stdcall AttachConsole(DWORD dwProcessId);
HANDLE  __stdcall CreateFileW(LPCWSTR lpFileName, DWORD dwDesiredAccess, DWORD dwShareMode, LPVOID lpSecurityAttributes, DWORD dwCreationDisposition, DWORD dwFlagsAndAttributes, HANDLE hTemplateFile);
BOOL    __stdcall ReadFile(HANDLE hFile, LPVOID lpBuffer, DWORD nNumberOfBytesToRead, DWORD* lpNumberOfBytesRead, LPVOID lpOverlapped);
BOOL    __stdcall WriteFile(HANDLE hFile, LPCVOID lpBuffer, DWORD nNumberOfBytesToWrite, DWORD* lpNumberOfBytesWritten, LPVOID lpOverlapped);
BOOL    __stdcall FlushFileBuffers(HANDLE hFile);
BOOL    __stdcall GetFileSizeEx(HANDLE hFile, LARGE_INTEGER* lpFileSize);
BOOL    __stdcall SetFilePointerEx(HANDLE hFile, LARGE_INTEGER liDistanceToMove, LARGE_INTEGER* lpNewFilePointer, DWORD dwMoveMethod);
BOOL    __stdcall CloseHandle(HANDLE hObject);
DWORD   __stdcall GetFileAttributesW(LPCWSTR lpFileName);
BOOL    __stdcall CreateDirectoryW(LPCWSTR lpPathName, LPVOID lpSecurityAttributes);
BOOL    __stdcall DeleteFileW(LPCWSTR lpFileName);
BOOL    __stdcall MoveFileExW(LPCWSTR lpExistingFileName, LPCWSTR lpNewFileName, DWORD dwFlags);
HANDLE  __stdcall FindFirstFileW(LPCWSTR lpFileName, WIN32_FIND_DATAW* lpFindFileData);
BOOL    __stdcall FindNextFileW(HANDLE hFindFile, WIN32_FIND_DATAW* lpFindFileData);
BOOL    __stdcall FindClose(HANDLE hFindFile);
int     __stdcall MultiByteToWideChar(UINT CodePage, DWORD dwFlags, LPCSTR lpMultiByteStr, int cbMultiByte, LPWSTR lpWideCharStr, int cchWideChar);
int     __stdcall WideCharToMultiByte(UINT CodePage, DWORD dwFlags, LPCWSTR lpWideCharStr, int cchWideChar, LPSTR lpMultiByteStr, int cbMultiByte, LPCSTR lpDefaultChar, BOOL* lpUsedDefaultChar);
void    __stdcall GetSystemTime(SYSTEMTIME* lpSystemTime);
DWORD   __stdcall GetTickCount(void);
void    __stdcall Sleep(DWORD dwMilliseconds);
HANDLE  __stdcall CreateEventW(LPVOID lpEventAttributes, BOOL bManualReset, BOOL bInitialState, LPCWSTR lpName);
BOOL    __stdcall SetEvent(HANDLE hEvent);
DWORD   __stdcall WaitForSingleObject(HANDLE hHandle, DWORD dwMilliseconds);
HANDLE  __stdcall CreateThread(LPVOID lpThreadAttributes, size_t dwStackSize, LPTHREAD_START_ROUTINE lpStartAddress, LPVOID lpParameter, DWORD dwCreationFlags, DWORD* lpThreadId);
HANDLE  __stdcall OpenProcess(DWORD dwDesiredAccess, BOOL bInheritHandle, DWORD dwProcessId);
BOOL    __stdcall GetExitCodeProcess(HANDLE hProcess, DWORD* lpExitCode);
HANDLE  __stdcall CreateToolhelp32Snapshot(DWORD dwFlags, DWORD th32ProcessID);
BOOL    __stdcall Process32FirstW(HANDLE hSnapshot, PROCESSENTRY32W* lppe);
BOOL    __stdcall Process32NextW(HANDLE hSnapshot, PROCESSENTRY32W* lppe);

// === advapi32.dll ===
BOOL    __stdcall OpenProcessToken(HANDLE ProcessHandle, DWORD DesiredAccess, HANDLE* TokenHandle);
BOOL    __stdcall GetTokenInformation(HANDLE TokenHandle, int TokenInformationClass, LPVOID TokenInformation, DWORD TokenInformationLength, DWORD* ReturnLength);
BOOL    __stdcall ConvertStringSidToSidW(LPCWSTR StringSid, PSID* Sid);
DWORD   __stdcall GetLengthSid(PSID pSid);
BOOL    __stdcall InitializeAcl(PACL pAcl, DWORD nAclLength, DWORD dwAclRevision);
BOOL    __stdcall AddAccessAllowedAceEx(PACL pAcl, DWORD dwAceRevision, DWORD AceFlags, DWORD AccessMask, PSID pSid);
DWORD   __stdcall SetNamedSecurityInfoW(LPWSTR pObjectName, int ObjectType, DWORD SecurityInfo, PSID psidOwner, PSID psidGroup, PACL pDacl, PACL pSacl);

// === shell32.dll ===
LPWSTR* __stdcall CommandLineToArgvW(LPCWSTR lpCmdLine, int* pNumArgs);
BOOL    __stdcall ShellExecuteExW(SHELLEXECUTEINFOW* pExecInfo);

// === version.dll ===
DWORD   __stdcall GetFileVersionInfoSizeW(LPCWSTR lptstrFilename, DWORD* lpdwHandle);
BOOL    __stdcall GetFileVersionInfoW(LPCWSTR lptstrFilename, DWORD dwHandle, DWORD dwLen, LPVOID lpData);
BOOL    __stdcall VerQueryValueW(LPCVOID pBlock, LPCWSTR lpSubBlock, LPVOID* lplpBuffer, UINT* puLen);

// === winhttp.dll ===
HINTERNET __stdcall WinHttpOpen(LPCWSTR pszAgentW, DWORD dwAccessType, LPCWSTR pszProxyW, LPCWSTR pszProxyBypassW, DWORD dwFlags);
HINTERNET __stdcall WinHttpConnect(HINTERNET hSession, LPCWSTR pswzServerName, WORD nServerPort, DWORD dwReserved);
HINTERNET __stdcall WinHttpOpenRequest(HINTERNET hConnect, LPCWSTR pwszVerb, LPCWSTR pwszObjectName, LPCWSTR pwszVersion, LPCWSTR pwszReferrer, LPCWSTR* ppwszAcceptTypes, DWORD dwFlags);
BOOL      __stdcall WinHttpSetOption(HINTERNET hInternet, DWORD dwOption, LPVOID lpBuffer, DWORD dwBufferLength);
BOOL      __stdcall WinHttpSetTimeouts(HINTERNET hInternet, int nResolveTimeout, int nConnectTimeout, int nSendTimeout, int nReceiveTimeout);
BOOL      __stdcall WinHttpSendRequest(HINTERNET hRequest, LPCWSTR lpszHeaders, DWORD dwHeadersLength, LPVOID lpOptional, DWORD dwOptionalLength, DWORD dwTotalLength, ULONG dwContext);
BOOL      __stdcall WinHttpReceiveResponse(HINTERNET hRequest, LPVOID lpReserved);
BOOL      __stdcall WinHttpQueryHeaders(HINTERNET hRequest, DWORD dwInfoLevel, LPCWSTR pwszName, LPVOID lpBuffer, DWORD* lpdwBufferLength, DWORD* lpdwIndex);
BOOL      __stdcall WinHttpQueryDataAvailable(HINTERNET hRequest, DWORD* lpdwNumberOfBytesAvailable);
BOOL      __stdcall WinHttpReadData(HINTERNET hRequest, LPVOID lpBuffer, DWORD dwNumberOfBytesToRead, DWORD* lpdwNumberOfBytesRead);
BOOL      __stdcall WinHttpCloseHandle(HINTERNET hInternet);
BOOL      __stdcall WinHttpCrackUrl(LPCWSTR pwszUrl, DWORD dwUrlLength, DWORD dwFlags, URL_COMPONENTSW* lpUrlComponents);

// === comctl32.dll ===
BOOL    __stdcall InitCommonControlsEx(const INITCOMMONCONTROLSEX* picce);

// === user32.dll ===
ATOM    __stdcall RegisterClassExW(const WNDCLASSEXW* lpwcx);
HWND    __stdcall CreateWindowExW(DWORD dwExStyle, LPCWSTR lpClassName, LPCWSTR lpWindowName, DWORD dwStyle, int X, int Y, int nWidth, int nHeight, HWND hWndParent, HMENU hMenu, HINSTANCE hInstance, LPVOID lpParam);
BOOL    __stdcall ShowWindow(HWND hWnd, int nCmdShow);
BOOL    __stdcall UpdateWindow(HWND hWnd);
BOOL    __stdcall DestroyWindow(HWND hWnd);
void    __stdcall PostQuitMessage(int nExitCode);
BOOL    __stdcall GetMessageW(MSG* lpMsg, HWND hWnd, UINT wMsgFilterMin, UINT wMsgFilterMax);
BOOL    __stdcall TranslateMessage(const MSG* lpMsg);
LRESULT __stdcall DispatchMessageW(const MSG* lpMsg);
LRESULT __stdcall DefWindowProcW(HWND hWnd, UINT Msg, WPARAM wParam, LPARAM lParam);
LRESULT __stdcall SendMessageW(HWND hWnd, UINT Msg, WPARAM wParam, LPARAM lParam);
BOOL    __stdcall PostMessageW(HWND hWnd, UINT Msg, WPARAM wParam, LPARAM lParam);
BOOL    __stdcall SetWindowTextW(HWND hWnd, LPCWSTR lpString);
BOOL    __stdcall EnableWindow(HWND hWnd, BOOL bEnable);
BOOL    __stdcall InvalidateRect(HWND hWnd, const RECT* lpRect, BOOL bErase);
HDC     __stdcall BeginPaint(HWND hWnd, PAINTSTRUCT* lpPaint);
BOOL    __stdcall EndPaint(HWND hWnd, const PAINTSTRUCT* lpPaint);
HDC     __stdcall GetDC(HWND hWnd);
int     __stdcall ReleaseDC(HWND hWnd, HDC hDC);
int     __stdcall GetSystemMetrics(int nIndex);
BOOL    __stdcall AdjustWindowRectEx(RECT* lpRect, DWORD dwStyle, BOOL bMenu, DWORD dwExStyle);
HANDLE  __stdcall LoadImageW(HINSTANCE hInst, LPCWSTR name, UINT type, int cx, int cy, UINT fuLoad);
HCURSOR __stdcall LoadCursorW(HINSTANCE hInstance, LPCWSTR lpCursorName);
BOOL    __stdcall DrawIconEx(HDC hdc, int xLeft, int yTop, HICON hIcon, int cxWidth, int cyWidth, UINT istepIfAniCur, HBRUSH hbrFlickerFreeDraw, UINT diFlags);
int     __stdcall FillRect(HDC hDC, const RECT* lprc, HBRUSH hbr);
int     __stdcall DrawTextW(HDC hdc, LPCWSTR lpchText, int cchText, RECT* lprc, UINT format);
int     __stdcall MessageBoxW(HWND hWnd, LPCWSTR lpText, LPCWSTR lpCaption, UINT uType);
BOOL    __stdcall EnumWindows(WNDENUMPROC lpEnumFunc, LPARAM lParam);
DWORD   __stdcall GetWindowThreadProcessId(HWND hWnd, DWORD* lpdwProcessId);
BOOL    __stdcall IsWindowVisible(HWND hWnd);
LONG    __stdcall SetWindowLongW(HWND hWnd, int nIndex, LONG dwNewLong);
LONG    __stdcall GetWindowLongW(HWND hWnd, int nIndex);

// === gdi32.dll ===
HFONT   __stdcall CreateFontW(int cHeight, int cWidth, int cEscapement, int cOrientation, int cWeight, DWORD bItalic, DWORD bUnderline, DWORD bStrikeOut, DWORD iCharSet, DWORD iOutPrecision, DWORD iClipPrecision, DWORD iQuality, DWORD iPitchAndFamily, LPCWSTR pszFaceName);
HBRUSH  __stdcall CreateSolidBrush(COLORREF color);
HPEN    __stdcall CreatePen(int iStyle, int cWidth, COLORREF color);
HGDIOBJ __stdcall SelectObject(HDC hdc, HGDIOBJ h);
BOOL    __stdcall DeleteObject(HGDIOBJ ho);
COLORREF __stdcall SetTextColor(HDC hdc, COLORREF color);
COLORREF __stdcall SetBkColor(HDC hdc, COLORREF color);
int     __stdcall SetBkMode(HDC hdc, int mode);
int     __stdcall GetDeviceCaps(HDC hdc, int index);
BOOL    __stdcall Rectangle(HDC hdc, int left, int top, int right, int bottom);
BOOL    __stdcall RoundRect(HDC hdc, int left, int top, int right, int bottom, int width, int height);

} // extern "C"
