// ============================================================================
// Labryo LIMS Smart Installer v2.0 — Native Win32 x86 Bootstrapper
// Zero .NET Framework, Zero Visual C++ Redistributable, Zero UCRT DLLs.
// Runs natively on Windows 7 SP0/SP1, 8, 8.1, 10, 11 (32-bit & 64-bit).
// ============================================================================

#include "win32_minimal.h"

#ifdef LABRYO_USE_GENERATED_FALLBACK_URLS
#include "fallback_urls.h"
#endif

#ifndef LABRYO_FALLBACK_URL_MODERN
#define LABRYO_FALLBACK_URL_MODERN  L"https://github.com/hasden1999/lab-releases/releases/latest"
#endif
#ifndef LABRYO_FALLBACK_URL_WIN7X64
#define LABRYO_FALLBACK_URL_WIN7X64 L"https://github.com/hasden1999/lab-releases/releases/download/v2.5.4/Labryo.LIMS.Win7x64.Setup.2.5.4.exe"
#endif
#ifndef LABRYO_FALLBACK_URL_LEGACY
#define LABRYO_FALLBACK_URL_LEGACY  L"https://github.com/hasden1999/lab-releases/releases/download/v2.4.6/Labryo.LIMS.Universal.Setup.2.4.6.exe"
#endif

// ============================================================================
// Section 1: Minimal CRT-Free Runtime, Memory, Strings, Vectors, Math
// ============================================================================

extern "C" {
void* __cdecl memset(void* dst, int val, size_t count);
void* __cdecl memcpy(void* dst, const void* src, size_t count);
void* __cdecl memmove(void* dst, const void* src, size_t count);
}
#pragma function(memset, memcpy, memmove)
extern "C" {

void* __cdecl memset(void* dst, int val, size_t count) {
    uint8_t* p = (uint8_t*)dst;
    uint8_t b = (uint8_t)val;
    while (count--) *p++ = b;
    return dst;
}

void* __cdecl memcpy(void* dst, const void* src, size_t count) {
    uint8_t* d = (uint8_t*)dst;
    const uint8_t* s = (const uint8_t*)src;
    while (count--) *d++ = *s++;
    return dst;
}

void* __cdecl memmove(void* dst, const void* src, size_t count) {
    uint8_t* d = (uint8_t*)dst;
    const uint8_t* s = (const uint8_t*)src;
    if (d < s) {
        while (count--) *d++ = *s++;
    } else if (d > s) {
        d += count;
        s += count;
        while (count--) *--d = *--s;
    }
    return dst;
}

} // extern "C"

static void* heap_alloc(size_t n) {
    return HeapAlloc(GetProcessHeap(), 0, n ? n : 1);
}
static void* heap_zalloc(size_t n) {
    return HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, n ? n : 1);
}
static void* heap_realloc(void* p, size_t n) {
    if (!p) return heap_alloc(n);
    return HeapReAlloc(GetProcessHeap(), 0, p, n ? n : 1);
}
static void heap_free(void* p) {
    if (p) HeapFree(GetProcessHeap(), 0, p);
}

void* __cdecl operator new(size_t n) { return heap_alloc(n); }
void  __cdecl operator delete(void* p) { heap_free(p); }
void  __cdecl operator delete(void* p, size_t) { heap_free(p); }
void* __cdecl operator new[](size_t n) { return heap_alloc(n); }
void  __cdecl operator delete[](void* p) { heap_free(p); }
void  __cdecl operator delete[](void* p, size_t) { heap_free(p); }

// Pure 64-bit unsigned mul & divmod (avoids MSVC x86 CRT _allmul/_aulldiv/_aullrem)
static uint64_t u64_mul(uint64_t a, uint64_t b) {
    uint32_t a_lo = (uint32_t)a;
    uint32_t a_hi = (uint32_t)(a >> 32);
    uint32_t b_lo = (uint32_t)b;
    uint32_t b_hi = (uint32_t)(b >> 32);
    // Split into 16-bit limbs to avoid 32x32->64 helper if emitted
    uint32_t a0 = a_lo & 0xFFFFu, a1 = a_lo >> 16;
    uint32_t b0 = b_lo & 0xFFFFu, b1 = b_lo >> 16;
    uint32_t p00 = a0 * b0;
    uint32_t p01 = a0 * b1;
    uint32_t p10 = a1 * b0;
    uint32_t p11 = a1 * b1;
    uint32_t mid = (p00 >> 16) + (p01 & 0xFFFFu) + (p10 & 0xFFFFu);
    uint32_t lo = (p00 & 0xFFFFu) | (mid << 16);
    uint32_t hi = p11 + (p01 >> 16) + (p10 >> 16) + (mid >> 16) + a_lo * b_hi + a_hi * b_lo;
    return ((uint64_t)hi << 32) | lo;
}

static uint64_t u64_divmod(uint64_t num, uint64_t den, uint64_t* out_rem) {
    if (den == 0) {
        if (out_rem) *out_rem = 0;
        return 0;
    }
    uint64_t q = 0;
    uint64_t r = 0;
    for (int i = 0; i < 64; ++i) {
        uint64_t msb = (num & 0x8000000000000000ULL) ? 1ULL : 0ULL;
        num <<= 1;
        r = (r << 1) | msb;
        q <<= 1;
        if (r >= den) {
            r -= den;
            q |= 1ULL;
        }
    }
    if (out_rem) *out_rem = r;
    return q;
}

static uint64_t u64_div(uint64_t num, uint64_t den) {
    return u64_divmod(num, den, NULL);
}

static size_t wlen(LPCWSTR s) {
    if (!s) return 0;
    size_t n = 0;
    while (s[n]) ++n;
    return n;
}

static size_t slen(LPCSTR s) {
    if (!s) return 0;
    size_t n = 0;
    while (s[n]) ++n;
    return n;
}

static WCHAR ascii_lower(WCHAR c) {
    return (c >= L'A' && c <= L'Z') ? (WCHAR)(c + 32) : c;
}

static char ascii_lower_a(char c) {
    return (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c;
}

static int wcmp(LPCWSTR a, LPCWSTR b) {
    if (!a) a = L"";
    if (!b) b = L"";
    while (*a && *a == *b) { ++a; ++b; }
    return (int)(uint16_t)*a - (int)(uint16_t)*b;
}

static int wicmp(LPCWSTR a, LPCWSTR b) {
    if (!a) a = L"";
    if (!b) b = L"";
    while (*a && ascii_lower(*a) == ascii_lower(*b)) { ++a; ++b; }
    return (int)(uint16_t)ascii_lower(*a) - (int)(uint16_t)ascii_lower(*b);
}

static bool wstarts_i(LPCWSTR s, LPCWSTR prefix) {
    if (!s || !prefix) return false;
    while (*prefix) {
        if (ascii_lower(*s) != ascii_lower(*prefix)) return false;
        ++s; ++prefix;
    }
    return true;
}

static bool wends_i(LPCWSTR s, LPCWSTR suffix) {
    size_t ls = wlen(s), lf = wlen(suffix);
    if (lf > ls) return false;
    return wicmp(s + ls - lf, suffix) == 0;
}

static bool wcontains_i(LPCWSTR hay, LPCWSTR needle) {
    size_t lh = wlen(hay), ln = wlen(needle);
    if (ln == 0) return true;
    if (ln > lh) return false;
    for (size_t i = 0; i <= lh - ln; ++i) {
        size_t j = 0;
        while (j < ln && ascii_lower(hay[i + j]) == ascii_lower(needle[j])) ++j;
        if (j == ln) return true;
    }
    return false;
}

// Dynamic UTF-16 string
class WStr {
    WCHAR* _buf;
    size_t _len;
    size_t _cap;

    void ensure(size_t need) {
        if (need + 1 <= _cap) return;
        size_t nc = _cap ? _cap * 2 : 32;
        while (nc < need + 1) nc *= 2;
        _buf = (WCHAR*)heap_realloc(_buf, nc * sizeof(WCHAR));
        _cap = nc;
    }
public:
    WStr() : _buf(NULL), _len(0), _cap(0) {}
    WStr(LPCWSTR s) : _buf(NULL), _len(0), _cap(0) { assign(s); }
    WStr(LPCWSTR s, size_t n) : _buf(NULL), _len(0), _cap(0) { assign(s, n); }
    WStr(const WStr& o) : _buf(NULL), _len(0), _cap(0) { assign(o.c_str(), o._len); }
    ~WStr() { heap_free(_buf); }

    WStr& operator=(const WStr& o) {
        if (this != &o) assign(o.c_str(), o._len);
        return *this;
    }
    WStr& operator=(LPCWSTR s) { assign(s); return *this; }

    void clear() {
        _len = 0;
        if (_buf) _buf[0] = 0;
    }
    void assign(LPCWSTR s) { assign(s, wlen(s)); }
    void assign(LPCWSTR s, size_t n) {
        if (!s || n == 0) { clear(); return; }
        ensure(n);
        memcpy(_buf, s, n * sizeof(WCHAR));
        _len = n;
        _buf[_len] = 0;
    }
    void append(LPCWSTR s, size_t n) {
        if (!s || n == 0) return;
        ensure(_len + n);
        memcpy(_buf + _len, s, n * sizeof(WCHAR));
        _len += n;
        _buf[_len] = 0;
    }
    void append(LPCWSTR s) { append(s, wlen(s)); }
    void append(const WStr& o) { append(o.c_str(), o._len); }
    void push(WCHAR c) {
        ensure(_len + 1);
        _buf[_len++] = c;
        _buf[_len] = 0;
    }
    void resize(size_t n) {
        ensure(n);
        _len = n;
        _buf[_len] = 0;
    }
    LPCWSTR c_str() const { return _buf ? _buf : L""; }
    WCHAR* data() { ensure(_len); return _buf; }
    size_t len() const { return _len; }
    bool empty() const { return _len == 0; }
    WCHAR operator[](size_t i) const { return _buf[i]; }

    WStr substr(size_t pos, size_t count = (size_t)-1) const {
        if (pos >= _len) return WStr();
        size_t avail = _len - pos;
        if (count > avail) count = avail;
        return WStr(_buf + pos, count);
    }
    int find(WCHAR ch, size_t start = 0) const {
        for (size_t i = start; i < _len; ++i) if (_buf[i] == ch) return (int)i;
        return -1;
    }
    int rfind(WCHAR ch) const {
        for (size_t i = _len; i > 0; --i) if (_buf[i - 1] == ch) return (int)(i - 1);
        return -1;
    }
    WStr trim() const {
        size_t a = 0, b = _len;
        while (a < b && (_buf[a] == L' ' || _buf[a] == L'\t' || _buf[a] == L'\r' || _buf[a] == L'\n')) ++a;
        while (b > a && (_buf[b - 1] == L' ' || _buf[b - 1] == L'\t' || _buf[b - 1] == L'\r' || _buf[b - 1] == L'\n')) --b;
        return substr(a, b - a);
    }
    WStr to_lower_ascii() const {
        WStr out;
        out.resize(_len);
        for (size_t i = 0; i < _len; ++i) out.data()[i] = ascii_lower(_buf[i]);
        return out;
    }
    WStr replace_all(LPCWSTR from, LPCWSTR to) const {
        size_t lf = wlen(from);
        if (lf == 0 || empty()) return *this;
        WStr out;
        size_t i = 0;
        while (i < _len) {
            if (i + lf <= _len && memcmp_w(_buf + i, from, lf) == 0) {
                out.append(to);
                i += lf;
            } else {
                out.push(_buf[i++]);
            }
        }
        return out;
    }
private:
    static int memcmp_w(LPCWSTR a, LPCWSTR b, size_t n) {
        for (size_t i = 0; i < n; ++i) if (a[i] != b[i]) return (int)a[i] - (int)b[i];
        return 0;
    }
};

static WStr operator+(const WStr& a, const WStr& b) { WStr r(a); r.append(b); return r; }
static WStr operator+(const WStr& a, LPCWSTR b) { WStr r(a); r.append(b); return r; }
static WStr operator+(LPCWSTR a, const WStr& b) { WStr r(a); r.append(b); return r; }

// Dynamic UTF-8 byte string
class Str {
    char*  _buf;
    size_t _len;
    size_t _cap;

    void ensure(size_t need) {
        if (need + 1 <= _cap) return;
        size_t nc = _cap ? _cap * 2 : 64;
        while (nc < need + 1) nc *= 2;
        _buf = (char*)heap_realloc(_buf, nc);
        _cap = nc;
    }
public:
    Str() : _buf(NULL), _len(0), _cap(0) {}
    Str(LPCSTR s) : _buf(NULL), _len(0), _cap(0) { assign(s, slen(s)); }
    Str(LPCSTR s, size_t n) : _buf(NULL), _len(0), _cap(0) { assign(s, n); }
    Str(const Str& o) : _buf(NULL), _len(0), _cap(0) { assign(o.c_str(), o._len); }
    ~Str() { heap_free(_buf); }

    Str& operator=(const Str& o) {
        if (this != &o) assign(o.c_str(), o._len);
        return *this;
    }
    void clear() { _len = 0; if (_buf) _buf[0] = 0; }
    void assign(LPCSTR s, size_t n) {
        if (!s || n == 0) { clear(); return; }
        ensure(n);
        memcpy(_buf, s, n);
        _len = n;
        _buf[_len] = 0;
    }
    void append(LPCSTR s, size_t n) {
        if (!s || n == 0) return;
        ensure(_len + n);
        memcpy(_buf + _len, s, n);
        _len += n;
        _buf[_len] = 0;
    }
    void append(LPCSTR s) { append(s, slen(s)); }
    void append(const Str& o) { append(o.c_str(), o._len); }
    void push(char c) {
        ensure(_len + 1);
        _buf[_len++] = c;
        _buf[_len] = 0;
    }
    void resize(size_t n) {
        ensure(n);
        _len = n;
        _buf[_len] = 0;
    }
    LPCSTR c_str() const { return _buf ? _buf : ""; }
    char* data() { ensure(_len); return _buf; }
    size_t len() const { return _len; }
    bool empty() const { return _len == 0; }
};

template<typename T>
class Vec {
    T*     _data;
    size_t _len;
    size_t _cap;

    void grow(size_t need) {
        if (need <= _cap) return;
        size_t nc = _cap ? _cap * 2 : 8;
        while (nc < need) nc *= 2;
        T* nd = new T[nc];
        for (size_t i = 0; i < _len; ++i) nd[i] = _data[i];
        delete[] _data;
        _data = nd;
        _cap = nc;
    }
public:
    Vec() : _data(NULL), _len(0), _cap(0) {}
    Vec(const Vec& o) : _data(NULL), _len(0), _cap(0) {
        for (size_t i = 0; i < o._len; ++i) push(o._data[i]);
    }
    ~Vec() { delete[] _data; }
    Vec& operator=(const Vec& o) {
        if (this != &o) {
            clear();
            for (size_t i = 0; i < o._len; ++i) push(o._data[i]);
        }
        return *this;
    }
    void clear() { _len = 0; }
    void push(const T& v) { grow(_len + 1); _data[_len++] = v; }
    size_t len() const { return _len; }
    bool empty() const { return _len == 0; }
    T& operator[](size_t i) { return _data[i]; }
    const T& operator[](size_t i) const { return _data[i]; }
};

static Str wstr_to_utf8(LPCWSTR ws, size_t n) {
    if (!ws || n == 0) return Str();
    int need = WideCharToMultiByte(CP_UTF8, 0, ws, (int)n, NULL, 0, NULL, NULL);
    if (need <= 0) return Str();
    Str out;
    out.resize((size_t)need);
    WideCharToMultiByte(CP_UTF8, 0, ws, (int)n, out.data(), need, NULL, NULL);
    return out;
}
static Str wstr_to_utf8(const WStr& ws) { return wstr_to_utf8(ws.c_str(), ws.len()); }

static WStr utf8_to_wstr(LPCSTR s, size_t n) {
    if (!s || n == 0) return WStr();
    // Skip UTF-8 BOM if present
    if (n >= 3 && (uint8_t)s[0] == 0xEF && (uint8_t)s[1] == 0xBB && (uint8_t)s[2] == 0xBF) {
        s += 3; n -= 3;
        if (n == 0) return WStr();
    }
    int need = MultiByteToWideChar(CP_UTF8, 0, s, (int)n, NULL, 0);
    if (need <= 0) return WStr();
    WStr out;
    out.resize((size_t)need);
    MultiByteToWideChar(CP_UTF8, 0, s, (int)n, out.data(), need);
    return out;
}
static WStr utf8_to_wstr(const Str& s) { return utf8_to_wstr(s.c_str(), s.len()); }

static WStr u64_to_wstr(uint64_t v) {
    if (v == 0) return WStr(L"0");
    WCHAR tmp[32];
    int p = 0;
    while (v > 0) {
        uint64_t rem = 0;
        v = u64_divmod(v, 10, &rem);
        tmp[p++] = (WCHAR)(L'0' + (int)rem);
    }
    WStr out;
    out.resize((size_t)p);
    for (int i = 0; i < p; ++i) out.data()[i] = tmp[p - 1 - i];
    return out;
}

static WStr i64_to_wstr(int64_t v) {
    if (v < 0) return WStr(L"-") + u64_to_wstr((uint64_t)(-(v + 1)) + 1ULL);
    return u64_to_wstr((uint64_t)v);
}

static WStr fmt_pad2(int v) {
    WCHAR b[3];
    b[0] = (WCHAR)(L'0' + ((v / 10) % 10));
    b[1] = (WCHAR)(L'0' + (v % 10));
    b[2] = 0;
    return WStr(b, 2);
}

static WStr fmt_pad3(int v) {
    WCHAR b[4];
    b[0] = (WCHAR)(L'0' + ((v / 100) % 10));
    b[1] = (WCHAR)(L'0' + ((v / 10) % 10));
    b[2] = (WCHAR)(L'0' + (v % 10));
    b[3] = 0;
    return WStr(b, 3);
}

static WStr fmt_pad4(int v) {
    WCHAR b[5];
    b[0] = (WCHAR)(L'0' + ((v / 1000) % 10));
    b[1] = (WCHAR)(L'0' + ((v / 100) % 10));
    b[2] = (WCHAR)(L'0' + ((v / 10) % 10));
    b[3] = (WCHAR)(L'0' + (v % 10));
    b[4] = 0;
    return WStr(b, 4);
}

// Formats (num / den) rounded to 1 decimal place as pure integer math, e.g. "15.9"
static WStr fmt_tenths(uint64_t num, uint64_t den) {
    if (den == 0) return WStr(L"0.0");
    uint64_t scaled = u64_div(u64_mul(num, 10ULL) + (den >> 1), den);
    uint64_t rem = 0;
    uint64_t whole = u64_divmod(scaled, 10ULL, &rem);
    return u64_to_wstr(whole) + L"." + u64_to_wstr(rem);
}

static bool parse_i64(const WStr& s, int64_t* out) {
    WStr t = s.trim();
    if (t.empty()) return false;
    size_t i = 0;
    bool neg = false;
    if (t[0] == L'-') { neg = true; i = 1; }
    else if (t[0] == L'+') { i = 1; }
    if (i >= t.len()) return false;
    uint64_t acc = 0;
    for (; i < t.len(); ++i) {
        WCHAR c = t[i];
        if (c < L'0' || c > L'9') return false;
        acc = u64_mul(acc, 10ULL) + (uint64_t)(c - L'0');
    }
    *out = neg ? -(int64_t)acc : (int64_t)acc;
    return true;
}

static uint32_t g_rand_state = 0;
static WStr random_hex8() {
    if (g_rand_state == 0) {
        g_rand_state = GetTickCount() ^ (GetCurrentProcessId() * 2654435761u) ^ 0xA5A55A5Au;
    }
    g_rand_state = g_rand_state * 1664525u + 1013904223u;
    uint32_t v = g_rand_state ^ GetTickCount();
    static const WCHAR hex[] = L"0123456789abcdef";
    WCHAR out[9];
    for (int i = 0; i < 8; ++i) out[i] = hex[(v >> ((7 - i) * 4)) & 0xFu];
    out[8] = 0;
    return WStr(out, 8);
}

// ============================================================================
// Constants (exact parity with v1.1 + bumped to v2.0 Native Win32)
// ============================================================================

static LPCWSTR CONST_DEFAULT_MANIFEST_URL = L"https://github.com/hasden1999/lab-releases/releases/latest/download/latest.json";
static LPCWSTR CONST_FALLBACK_URL_MODERN  = LABRYO_FALLBACK_URL_MODERN;
static LPCWSTR CONST_FALLBACK_URL_WIN7X64 = LABRYO_FALLBACK_URL_WIN7X64;
static LPCWSTR CONST_FALLBACK_URL_LEGACY  = LABRYO_FALLBACK_URL_LEGACY;
static LPCWSTR CONST_USER_AGENT           = L"Labryo-LIMS-Smart-Installer/2.1";
static LPCWSTR CONST_CH_MODERN            = L"modern";
static LPCWSTR CONST_CH_WIN7X64           = L"win7x64";
static LPCWSTR CONST_CH_LEGACY            = L"legacy";
static LPCWSTR CONST_ED_MODERN_AR         = L"النسخة الحديثة السريعة";
static LPCWSTR CONST_ED_WIN7X64_AR        = L"النسخة الحديثة لويندوز 7/8 (64-bit)";
static LPCWSTR CONST_ED_LEGACY_AR         = L"النسخة المتوافقة للأجهزة القديمة";
static LPCWSTR CONST_MODE_OFFLINE_AR      = L"أوفلاين USB";
static LPCWSTR CONST_MODE_ONLINE_AR       = L"أونلاين";
static LPCWSTR CONST_OFFLINE_FOUND_AR     = L"تم العثور على ملف التثبيت المحلي (وضع بدون إنترنت)";
static LPCWSTR CONST_TEMP_SUBFOLDER       = L"LabryoSmartInstaller";
static const uint64_t CONST_MIN_FREE_DISK_BYTES = 1024ULL * 1024ULL * 1024ULL;
static const uint64_t CONST_MIN_PRE_BACKUP_MARGIN = 50ULL * 1024ULL * 1024ULL;

// Path & Filesystem Helpers
static bool file_exists(LPCWSTR path) {
    DWORD a = GetFileAttributesW(path);
    return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY) == 0;
}

static bool dir_exists(LPCWSTR path) {
    DWORD a = GetFileAttributesW(path);
    return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY) != 0;
}

static bool path_exists(LPCWSTR path) {
    return GetFileAttributesW(path) != INVALID_FILE_ATTRIBUTES;
}

static bool is_reparse_point(LPCWSTR path) {
    if (!path || !*path) return false;
    DWORD a = GetFileAttributesW(path);
    return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
}

static WStr path_combine(const WStr& a, const WStr& b) {
    if (a.empty()) return b;
    if (b.empty()) return a;
    WCHAR last = a[a.len() - 1];
    if (last == L'\\' || last == L'/') return a + b;
    return a + L"\\" + b;
}

static WStr path_get_filename(const WStr& p) {
    int i1 = p.rfind(L'\\');
    int i2 = p.rfind(L'/');
    int idx = i1 > i2 ? i1 : i2;
    return idx >= 0 ? p.substr((size_t)(idx + 1)) : p;
}

static WStr path_get_directory(const WStr& p) {
    int i1 = p.rfind(L'\\');
    int i2 = p.rfind(L'/');
    int idx = i1 > i2 ? i1 : i2;
    if (idx < 0) return WStr();
    if (idx == 2 && p[1] == L':') return p.substr(0, 3);
    return p.substr(0, (size_t)idx);
}

static WStr path_get_full(const WStr& p) {
    if (p.empty()) return WStr();
    DWORD need = GetFullPathNameW(p.c_str(), 0, NULL, NULL);
    if (need == 0) return p;
    WStr out;
    out.resize(need);
    DWORD written = GetFullPathNameW(p.c_str(), need + 1, out.data(), NULL);
    if (written == 0) return p;
    out.resize(written);
    return out;
}

static WStr get_exe_path() {
    WCHAR buf[1024];
    DWORD n = GetModuleFileNameW(NULL, buf, 1024);
    if (n == 0 || n >= 1024) return WStr();
    return WStr(buf, n);
}

static WStr get_env_wstr(LPCWSTR name) {
    DWORD need = GetEnvironmentVariableW(name, NULL, 0);
    if (need == 0) return WStr();
    WStr out;
    out.resize(need);
    DWORD written = GetEnvironmentVariableW(name, out.data(), need + 1);
    if (written == 0) return WStr();
    out.resize(written);
    return out;
}

static bool create_dir_recursive(const WStr& path) {
    if (path.empty()) return false;
    if (dir_exists(path.c_str())) return true;
    WStr parent = path_get_directory(path);
    if (!parent.empty() && wicmp(parent.c_str(), path.c_str()) != 0) {
        if (!dir_exists(parent.c_str())) {
            create_dir_recursive(parent);
        }
    }
    if (CreateDirectoryW(path.c_str(), NULL)) return true;
    return GetLastError() == ERROR_ALREADY_EXISTS && dir_exists(path.c_str());
}

static bool read_all_utf8(LPCWSTR path, WStr* out_text) {
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER sz;
    sz.QuadPart = 0;
    if (!GetFileSizeEx(h, &sz) || sz.QuadPart < 0 || sz.QuadPart > 16 * 1024 * 1024) {
        CloseHandle(h);
        return false;
    }
    Str raw;
    if (sz.QuadPart > 0) {
        raw.resize((size_t)sz.QuadPart);
        DWORD total = 0;
        while (total < (DWORD)sz.QuadPart) {
            DWORD rd = 0;
            if (!ReadFile(h, raw.data() + total, (DWORD)sz.QuadPart - total, &rd, NULL) || rd == 0) break;
            total += rd;
        }
        raw.resize(total);
    }
    CloseHandle(h);
    *out_text = utf8_to_wstr(raw);
    return true;
}

static void write_utf8_stdout(const WStr& text) {
    Str utf8 = wstr_to_utf8(text);
    HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
    if (h == NULL || h == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    size_t offset = 0;
    while (offset < utf8.len()) {
        DWORD chunk = (DWORD)(utf8.len() - offset);
        if (!WriteFile(h, utf8.c_str() + offset, chunk, &written, NULL) || written == 0) break;
        offset += written;
    }
}

static void ensure_console_attached_for_cli() {
    HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
    if (h == NULL || h == INVALID_HANDLE_VALUE || GetFileType(h) == FILE_TYPE_UNKNOWN) {
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

// ============================================================================
// Section 2: Pure-C FIPS 180-4 SHA-256 Streaming Hasher
// ============================================================================

struct Sha256Ctx {
    uint32_t state[8];
    uint64_t bitcount;
    uint8_t  buf[64];
    size_t   buflen;
};

static inline uint32_t rotr32(uint32_t x, uint32_t n) { return (x >> n) | (x << (32 - n)); }

static void sha256_init(Sha256Ctx* c) {
    c->state[0] = 0x6a09e667u; c->state[1] = 0xbb67ae85u;
    c->state[2] = 0x3c6ef372u; c->state[3] = 0xa54ff53au;
    c->state[4] = 0x510e527fu; c->state[5] = 0x9b05688cu;
    c->state[6] = 0x1f83d9abu; c->state[7] = 0x5be0cd19u;
    c->bitcount = 0;
    c->buflen = 0;
}

static void sha256_transform(Sha256Ctx* c, const uint8_t block[64]) {
    static const uint32_t K[64] = {
        0x428a2f98u,0x71374491u,0xb5c0fbcfu,0xe9b5dba5u,0x3956c25bu,0x59f111f1u,0x923f82a4u,0xab1c5ed5u,
        0xd807aa98u,0x12835b01u,0x243185beu,0x550c7dc3u,0x72be5d74u,0x80deb1feu,0x9bdc06a7u,0xc19bf174u,
        0xe49b69c1u,0xefbe4786u,0x0fc19dc6u,0x240ca1ccu,0x2de92c6fu,0x4a7484aau,0x5cb0a9dcu,0x76f988dau,
        0x983e5152u,0xa831c66du,0xb00327c8u,0xbf597fc7u,0xc6e00bf3u,0xd5a79147u,0x06ca6351u,0x14292967u,
        0x27b70a85u,0x2e1b2138u,0x4d2c6dfcu,0x53380d13u,0x650a7354u,0x766a0abbu,0x81c2c92eu,0x92722c85u,
        0xa2bfe8a1u,0xa81a664bu,0xc24b8b70u,0xc76c51a3u,0xd192e819u,0xd6990624u,0xf40e3585u,0x106aa070u,
        0x19a4c116u,0x1e376c08u,0x2748774cu,0x34b0bcb5u,0x391c0cb3u,0x4ed8aa4au,0x5b9cca4fu,0x682e6ff3u,
        0x748f82eeu,0x78a5636fu,0x84c87814u,0x8cc70208u,0x90befffau,0xa4506cebu,0xbef9a3f7u,0xc67178f2u
    };
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
        w[i] = ((uint32_t)block[i * 4] << 24) | ((uint32_t)block[i * 4 + 1] << 16) |
               ((uint32_t)block[i * 4 + 2] << 8) | ((uint32_t)block[i * 4 + 3]);
    }
    for (int i = 16; i < 64; ++i) {
        uint32_t s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >> 3);
        uint32_t s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = c->state[0], b = c->state[1], cc = c->state[2], d = c->state[3];
    uint32_t e = c->state[4], f = c->state[5], g = c->state[6], h = c->state[7];
    for (int i = 0; i < 64; ++i) {
        uint32_t S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t t1 = h + S1 + ch + K[i] + w[i];
        uint32_t S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        uint32_t maj = (a & b) ^ (a & cc) ^ (b & cc);
        uint32_t t2 = S0 + maj;
        h = g; g = f; f = e; e = d + t1;
        d = cc; cc = b; b = a; a = t1 + t2;
    }
    c->state[0] += a; c->state[1] += b; c->state[2] += cc; c->state[3] += d;
    c->state[4] += e; c->state[5] += f; c->state[6] += g; c->state[7] += h;
}

static void sha256_update(Sha256Ctx* c, const uint8_t* data, size_t len) {
    c->bitcount += ((uint64_t)len << 3);
    size_t i = 0;
    if (c->buflen > 0) {
        while (i < len && c->buflen < 64) c->buf[c->buflen++] = data[i++];
        if (c->buflen == 64) {
            sha256_transform(c, c->buf);
            c->buflen = 0;
        }
    }
    while (i + 64 <= len) {
        sha256_transform(c, data + i);
        i += 64;
    }
    while (i < len) c->buf[c->buflen++] = data[i++];
}

static WStr sha256_final_hex(Sha256Ctx* c) {
    uint64_t total_bits = c->bitcount;
    c->buf[c->buflen++] = 0x80;
    if (c->buflen > 56) {
        while (c->buflen < 64) c->buf[c->buflen++] = 0;
        sha256_transform(c, c->buf);
        c->buflen = 0;
    }
    while (c->buflen < 56) c->buf[c->buflen++] = 0;
    uint32_t bits_hi = (uint32_t)(total_bits >> 32);
    uint32_t bits_lo = (uint32_t)total_bits;
    c->buf[56] = (uint8_t)(bits_hi >> 24);
    c->buf[57] = (uint8_t)(bits_hi >> 16);
    c->buf[58] = (uint8_t)(bits_hi >> 8);
    c->buf[59] = (uint8_t)(bits_hi);
    c->buf[60] = (uint8_t)(bits_lo >> 24);
    c->buf[61] = (uint8_t)(bits_lo >> 16);
    c->buf[62] = (uint8_t)(bits_lo >> 8);
    c->buf[63] = (uint8_t)(bits_lo);
    sha256_transform(c, c->buf);

    static const WCHAR hex[] = L"0123456789abcdef";
    WCHAR out[65];
    for (int i = 0; i < 8; ++i) {
        uint32_t v = c->state[i];
        for (int j = 0; j < 8; ++j) {
            out[i * 8 + j] = hex[(v >> ((7 - j) * 4)) & 0xFu];
        }
    }
    out[64] = 0;
    return WStr(out, 64);
}

static bool is_hex_char(WCHAR c) {
    return (c >= L'0' && c <= L'9') || (c >= L'a' && c <= L'f') || (c >= L'A' && c <= L'F');
}

static WStr extract_sha256_hex(const WStr& raw) {
    WStr t = raw.trim();
    size_t n = t.len();
    for (size_t i = 0; i + 64 <= n; ++i) {
        bool prev_ok = (i == 0) || !is_hex_char(t[i - 1]);
        bool next_ok = (i + 64 == n) || !is_hex_char(t[i + 64]);
        if (!prev_ok || !next_ok) continue;
        bool all_hex = true;
        for (size_t j = 0; j < 64; ++j) {
            if (!is_hex_char(t[i + j])) { all_hex = false; break; }
        }
        if (all_hex) return t.substr(i, 64).to_lower_ascii();
    }
    return WStr();
}

// ============================================================================
// Section 3: Zero-Dependency RFC 8259 JSON Parser & Serializer
// ============================================================================

enum JsonType { J_NULL, J_BOOL, J_INT, J_RAWNUM, J_STR, J_ARR, J_OBJ };

struct JsonVal;
struct JsonKV {
    WStr key;
    JsonVal* val;
    JsonKV() : val(NULL) {}
};

struct JsonVal {
    JsonType type;
    bool     bval;
    int64_t  ival;
    WStr     sval; // string value OR raw number text for J_RAWNUM
    Vec<JsonVal*> arr;
    Vec<JsonKV>   obj;

    JsonVal(JsonType t = J_NULL) : type(t), bval(false), ival(0) {}
    ~JsonVal() {
        for (size_t i = 0; i < arr.len(); ++i) delete arr[i];
        for (size_t i = 0; i < obj.len(); ++i) delete obj[i].val;
    }

    static JsonVal* make_null() { return new JsonVal(J_NULL); }
    static JsonVal* make_bool(bool b) { JsonVal* v = new JsonVal(J_BOOL); v->bval = b; return v; }
    static JsonVal* make_int(int64_t n) { JsonVal* v = new JsonVal(J_INT); v->ival = n; return v; }
    static JsonVal* make_rawnum(const WStr& s) { JsonVal* v = new JsonVal(J_RAWNUM); v->sval = s; return v; }
    static JsonVal* make_str(const WStr& s) { JsonVal* v = new JsonVal(J_STR); v->sval = s; return v; }
    static JsonVal* make_str_or_null(const WStr& s, bool has_val) { return has_val ? make_str(s) : make_null(); }
    static JsonVal* make_arr() { return new JsonVal(J_ARR); }
    static JsonVal* make_obj() { return new JsonVal(J_OBJ); }

    void set(LPCWSTR key, JsonVal* v) {
        for (size_t i = 0; i < obj.len(); ++i) {
            if (wicmp(obj[i].key.c_str(), key) == 0) {
                delete obj[i].val;
                obj[i].val = v;
                return;
            }
        }
        JsonKV kv;
        kv.key = key;
        kv.val = v;
        obj.push(kv);
    }

    JsonVal* get(LPCWSTR key) const {
        if (type != J_OBJ) return NULL;
        for (size_t i = 0; i < obj.len(); ++i) {
            if (wicmp(obj[i].key.c_str(), key) == 0) return obj[i].val;
        }
        return NULL;
    }

    WStr get_str(LPCWSTR key) const {
        JsonVal* v = get(key);
        if (!v) return WStr();
        if (v->type == J_STR) return v->sval.trim();
        if (v->type == J_INT) return i64_to_wstr(v->ival);
        if (v->type == J_RAWNUM) return v->sval.trim();
        if (v->type == J_BOOL) return v->bval ? WStr(L"true") : WStr(L"false");
        return WStr();
    }

    bool get_bool(LPCWSTR key) const {
        JsonVal* v = get(key);
        if (!v) return false;
        if (v->type == J_BOOL) return v->bval;
        if (v->type == J_INT) return v->ival != 0;
        if (v->type == J_STR) {
            WStr t = v->sval.trim();
            return wicmp(t.c_str(), L"true") == 0 || wcmp(t.c_str(), L"1") == 0;
        }
        return false;
    }

    int64_t get_i64(LPCWSTR key) const {
        JsonVal* v = get(key);
        if (!v) return 0;
        if (v->type == J_INT) return v->ival;
        int64_t out = 0;
        if (v->type == J_STR || v->type == J_RAWNUM) {
            if (parse_i64(v->sval, &out)) return out;
        }
        return 0;
    }
};

struct JsonParser {
    LPCWSTR s;
    size_t len;
    size_t idx;

    void skip_ws() {
        while (idx < len && (s[idx] == L' ' || s[idx] == L'\t' || s[idx] == L'\r' || s[idx] == L'\n')) ++idx;
    }

    bool match_lit(LPCWSTR lit) {
        size_t n = wlen(lit);
        if (idx + n > len) return false;
        for (size_t i = 0; i < n; ++i) if (s[idx + i] != lit[i]) return false;
        idx += n;
        return true;
    }

    static int hex_val(WCHAR c) {
        if (c >= L'0' && c <= L'9') return c - L'0';
        if (c >= L'a' && c <= L'f') return 10 + (c - L'a');
        if (c >= L'A' && c <= L'F') return 10 + (c - L'A');
        return -1;
    }

    bool parse_string(WStr* out) {
        if (idx >= len || s[idx] != L'"') return false;
        ++idx;
        out->clear();
        while (idx < len) {
            WCHAR c = s[idx++];
            if (c == L'"') return true;
            if (c == L'\\') {
                if (idx >= len) return false;
                WCHAR e = s[idx++];
                switch (e) {
                    case L'"':  out->push(L'"'); break;
                    case L'\\': out->push(L'\\'); break;
                    case L'/':  out->push(L'/'); break;
                    case L'b':  out->push(L'\b'); break;
                    case L'f':  out->push(L'\f'); break;
                    case L'n':  out->push(L'\n'); break;
                    case L'r':  out->push(L'\r'); break;
                    case L't':  out->push(L'\t'); break;
                    case L'u': {
                        if (idx + 4 > len) return false;
                        int h0 = hex_val(s[idx]), h1 = hex_val(s[idx+1]), h2 = hex_val(s[idx+2]), h3 = hex_val(s[idx+3]);
                        if (h0 < 0 || h1 < 0 || h2 < 0 || h3 < 0) return false;
                        out->push((WCHAR)((h0 << 12) | (h1 << 8) | (h2 << 4) | h3));
                        idx += 4;
                        break;
                    }
                    default: out->push(e); break;
                }
            } else {
                out->push(c);
            }
        }
        return false;
    }

    JsonVal* parse_value(int depth) {
        if (depth > 32) return NULL;
        skip_ws();
        if (idx >= len) return NULL;
        WCHAR c = s[idx];
        if (c == L'{') {
            ++idx;
            JsonVal* obj = JsonVal::make_obj();
            skip_ws();
            if (idx < len && s[idx] == L'}') { ++idx; return obj; }
            while (idx < len) {
                skip_ws();
                WStr key;
                if (!parse_string(&key)) { delete obj; return NULL; }
                skip_ws();
                if (idx >= len || s[idx] != L':') { delete obj; return NULL; }
                ++idx;
                JsonVal* val = parse_value(depth + 1);
                if (!val) { delete obj; return NULL; }
                obj->set(key.c_str(), val);
                skip_ws();
                if (idx < len && s[idx] == L',') { ++idx; continue; }
                if (idx < len && s[idx] == L'}') { ++idx; return obj; }
                delete obj; return NULL;
            }
            delete obj; return NULL;
        }
        if (c == L'[') {
            ++idx;
            JsonVal* arr = JsonVal::make_arr();
            skip_ws();
            if (idx < len && s[idx] == L']') { ++idx; return arr; }
            while (idx < len) {
                JsonVal* item = parse_value(depth + 1);
                if (!item) { delete arr; return NULL; }
                arr->arr.push(item);
                skip_ws();
                if (idx < len && s[idx] == L',') { ++idx; continue; }
                if (idx < len && s[idx] == L']') { ++idx; return arr; }
                delete arr; return NULL;
            }
            delete arr; return NULL;
        }
        if (c == L'"') {
            WStr st;
            if (!parse_string(&st)) return NULL;
            return JsonVal::make_str(st);
        }
        if (c == L't' && match_lit(L"true")) return JsonVal::make_bool(true);
        if (c == L'f' && match_lit(L"false")) return JsonVal::make_bool(false);
        if (c == L'n' && match_lit(L"null")) return JsonVal::make_null();
        if (c == L'-' || (c >= L'0' && c <= L'9')) {
            size_t start = idx;
            bool is_float = false;
            if (s[idx] == L'-') ++idx;
            while (idx < len) {
                WCHAR d = s[idx];
                if (d >= L'0' && d <= L'9') { ++idx; continue; }
                if (d == L'.' || d == L'e' || d == L'E' || d == L'+' || d == L'-') { is_float = true; ++idx; continue; }
                break;
            }
            WStr tok(s + start, idx - start);
            if (!is_float) {
                int64_t iv = 0;
                if (parse_i64(tok, &iv)) return JsonVal::make_int(iv);
            }
            return JsonVal::make_rawnum(tok);
        }
        return NULL;
    }
};

static JsonVal* json_parse(const WStr& text) {
    if (text.empty()) return NULL;
    JsonParser p;
    p.s = text.c_str();
    p.len = text.len();
    p.idx = 0;
    return p.parse_value(0);
}

static void json_write_str(WStr& out, const WStr& s) {
    out.push(L'"');
    static const WCHAR hex[] = L"0123456789abcdef";
    for (size_t i = 0; i < s.len(); ++i) {
        WCHAR c = s[i];
        switch (c) {
            case L'"':  out.append(L"\\\""); break;
            case L'\\': out.append(L"\\\\"); break;
            case L'\b': out.append(L"\\b"); break;
            case L'\f': out.append(L"\\f"); break;
            case L'\n': out.append(L"\\n"); break;
            case L'\r': out.append(L"\\r"); break;
            case L'\t': out.append(L"\\t"); break;
            default:
                if (c < 0x20) {
                    out.append(L"\\u00");
                    out.push(hex[(c >> 4) & 0xF]);
                    out.push(hex[c & 0xF]);
                } else {
                    out.push(c);
                }
                break;
        }
    }
    out.push(L'"');
}

static void json_write_val(WStr& out, const JsonVal* v) {
    if (!v || v->type == J_NULL) { out.append(L"null"); return; }
    switch (v->type) {
        case J_BOOL: out.append(v->bval ? L"true" : L"false"); break;
        case J_INT:  out.append(i64_to_wstr(v->ival)); break;
        case J_RAWNUM: out.append(v->sval); break;
        case J_STR:  json_write_str(out, v->sval); break;
        case J_ARR:
            out.push(L'[');
            for (size_t i = 0; i < v->arr.len(); ++i) {
                if (i > 0) out.push(L',');
                json_write_val(out, v->arr[i]);
            }
            out.push(L']');
            break;
        case J_OBJ:
            out.push(L'{');
            for (size_t i = 0; i < v->obj.len(); ++i) {
                if (i > 0) out.push(L',');
                json_write_str(out, v->obj[i].key);
                out.push(L':');
                json_write_val(out, v->obj[i].val);
            }
            out.push(L'}');
            break;
        default: out.append(L"null"); break;
    }
}

static WStr json_stringify(const JsonVal* v) {
    WStr out;
    json_write_val(out, v);
    return out;
}

// ============================================================================
// Section 4: SemVer & Offline USB Installer Scanner
// ============================================================================

struct SemVer {
    int maj, min, pat, rev;
    SemVer() : maj(0), min(0), pat(0), rev(0) {}
    SemVer(int a, int b, int c, int d) : maj(a), min(b), pat(c), rev(d) {}
    bool is_zero() const { return maj == 0 && min == 0 && pat == 0 && rev == 0; }
    int compare(const SemVer& o) const {
        if (maj != o.maj) return maj < o.maj ? -1 : 1;
        if (min != o.min) return min < o.min ? -1 : 1;
        if (pat != o.pat) return pat < o.pat ? -1 : 1;
        if (rev != o.rev) return rev < o.rev ? -1 : 1;
        return 0;
    }
    WStr format() const {
        if (is_zero()) return WStr();
        WStr s = u64_to_wstr((uint64_t)maj) + L"." + u64_to_wstr((uint64_t)min) + L"." + u64_to_wstr((uint64_t)pat);
        if (rev > 0) s = s + L"." + u64_to_wstr((uint64_t)rev);
        return s;
    }
};

static bool is_digit(WCHAR c) { return c >= L'0' && c <= L'9'; }

static int parse_digits(LPCWSTR s, size_t len, size_t& i) {
    int v = 0;
    while (i < len && is_digit(s[i])) {
        v = v * 10 + (s[i] - L'0');
        ++i;
    }
    return v;
}

static SemVer extract_version(const WStr& text) {
    LPCWSTR s = text.c_str();
    size_t n = text.len();
    // 1. Try X.Y.Z(.W)
    for (size_t i = 0; i < n; ++i) {
        if (!is_digit(s[i])) continue;
        size_t p = i;
        int maj = parse_digits(s, n, p);
        if (p < n && s[p] == L'.' && p + 1 < n && is_digit(s[p + 1])) {
            ++p;
            int min = parse_digits(s, n, p);
            if (p < n && s[p] == L'.' && p + 1 < n && is_digit(s[p + 1])) {
                ++p;
                int pat = parse_digits(s, n, p);
                int rev = 0;
                if (p < n && s[p] == L'.' && p + 1 < n && is_digit(s[p + 1])) {
                    ++p;
                    rev = parse_digits(s, n, p);
                }
                return SemVer(maj, min, pat, rev);
            }
        }
    }
    // 2. Fallback vX(.Y)
    for (size_t i = 0; i + 1 < n; ++i) {
        if ((s[i] == L'v' || s[i] == L'V') && is_digit(s[i + 1])) {
            size_t p = i + 1;
            int maj = parse_digits(s, n, p);
            int min = 0;
            if (p < n && s[p] == L'.' && p + 1 < n && is_digit(s[p + 1])) {
                ++p;
                min = parse_digits(s, n, p);
            }
            return SemVer(maj, min, 0, 0);
        }
    }
    return SemVer();
}

static SemVer extract_best_file_version(const WStr& fullPath, const WStr& fileName) {
    SemVer fromName = extract_version(fileName);
    SemVer fromPe;
    DWORD dummy = 0;
    DWORD verSz = GetFileVersionInfoSizeW(fullPath.c_str(), &dummy);
    if (verSz > 0 && verSz < 1024 * 1024) {
        void* buf = heap_alloc(verSz);
        if (buf) {
            if (GetFileVersionInfoW(fullPath.c_str(), 0, verSz, buf)) {
                VS_FIXEDFILEINFO* ffi = NULL;
                UINT ffiLen = 0;
                if (VerQueryValueW(buf, L"\\", (LPVOID*)&ffi, &ffiLen) && ffi && ffiLen >= sizeof(VS_FIXEDFILEINFO)) {
                    SemVer pv(HIWORD(ffi->dwProductVersionMS), LOWORD(ffi->dwProductVersionMS),
                              HIWORD(ffi->dwProductVersionLS), LOWORD(ffi->dwProductVersionLS));
                    SemVer fv(HIWORD(ffi->dwFileVersionMS), LOWORD(ffi->dwFileVersionMS),
                              HIWORD(ffi->dwFileVersionLS), LOWORD(ffi->dwFileVersionLS));
                    fromPe = (pv.compare(fv) >= 0) ? pv : fv;
                }
            }
            heap_free(buf);
        }
    }
    return (fromPe.compare(fromName) > 0) ? fromPe : fromName;
}

struct OfflineScanResult {
    WStr filePath;
    WStr versionText;
    WStr sha256SidecarPath;
    int  candidateCount;
    OfflineScanResult() : candidateCount(0) {}
};

struct CandidateFile {
    WStr   fullPath;
    WStr   fileName;
    int    priority;
    SemVer ver;
    uint64_t lastWrite;
    CandidateFile() : priority(0), lastWrite(0) {}
};

static int match_offline_priority(const WStr& fileName, const WStr& channel) {
    LPCWSTR fn = fileName.c_str();
    if (wcontains_i(fn, L"Client")) return 0;

    if (wicmp(channel.c_str(), CONST_CH_MODERN) == 0) {
        if (wcontains_i(fn, L"Win7x64") || wcontains_i(fn, L"Win7-x64") || wcontains_i(fn, L"Win7_x64") ||
            wcontains_i(fn, L"Universal") || wcontains_i(fn, L"Legacy") ||
            wcontains_i(fn, L"32-64bit") || wcontains_i(fn, L"Portable")) {
            return 0;
        }
        if (wstarts_i(fn, L"Labryo.LIMS.Setup.") && wends_i(fn, L".exe")) return 2;
        if (wstarts_i(fn, L"Labryo") && wcontains_i(fn, L"Setup") && wends_i(fn, L".exe")) return 1;
        return 0;
    }
    if (wicmp(channel.c_str(), CONST_CH_WIN7X64) == 0) {
        if (wstarts_i(fn, L"Labryo.LIMS.Win7x64.Setup.") && wends_i(fn, L".exe")) return 2;
        if (wstarts_i(fn, L"Labryo") && wcontains_i(fn, L"Win7") && wcontains_i(fn, L"x64") &&
            wcontains_i(fn, L"Setup") && wends_i(fn, L".exe")) return 1;
        return 0;
    }
    // legacy
    if (wstarts_i(fn, L"Labryo.LIMS.Universal.Setup.") && wends_i(fn, L".exe")) return 2;
    if (wstarts_i(fn, L"Labryo") && wcontains_i(fn, L"Universal") &&
        wcontains_i(fn, L"Setup") && wends_i(fn, L".exe")) return 1;
    return 0;
}

static OfflineScanResult find_best_offline_installer(const WStr& directory, const WStr& channel) {
    OfflineScanResult res;
    if (directory.empty() || !dir_exists(directory.c_str())) return res;

    WStr selfName = path_get_filename(get_exe_path());
    WStr pattern = path_combine(directory, L"*.exe");
    WIN32_FIND_DATAW fd;
    HANDLE hf = FindFirstFileW(pattern.c_str(), &fd);
    if (hf == INVALID_HANDLE_VALUE) return res;

    Vec<CandidateFile> cands;
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        WStr fn(fd.cFileName);
        if (fn.empty()) continue;
        if (!selfName.empty() && wicmp(fn.c_str(), selfName.c_str()) == 0) continue;
        if (wcontains_i(fn.c_str(), L"Smart-Installer") || wcontains_i(fn.c_str(), L"SmartInstaller")) continue;

        int prio = match_offline_priority(fn, channel);
        if (prio <= 0) continue;

        CandidateFile c;
        c.fullPath = path_combine(directory, fn);
        c.fileName = fn;
        c.priority = prio;
        c.ver = extract_best_file_version(c.fullPath, fn);
        c.lastWrite = ((uint64_t)fd.ftLastWriteTime.dwHighDateTime << 32) | fd.ftLastWriteTime.dwLowDateTime;
        cands.push(c);
    } while (FindNextFileW(hf, &fd));
    FindClose(hf);

    res.candidateCount = (int)cands.len();
    if (cands.empty()) return res;

    size_t bestIdx = 0;
    for (size_t i = 1; i < cands.len(); ++i) {
        const CandidateFile& a = cands[i];
        const CandidateFile& b = cands[bestIdx];
        int vc = a.ver.compare(b.ver);
        bool better = (vc > 0) ||
                      (vc == 0 && a.priority > b.priority) ||
                      (vc == 0 && a.priority == b.priority && a.lastWrite > b.lastWrite);
        if (better) bestIdx = i;
    }

    const CandidateFile& best = cands[bestIdx];
    res.filePath = best.fullPath;
    res.versionText = best.ver.format();
    WStr sidecar = best.fullPath + L".sha256";
    if (file_exists(sidecar.c_str())) res.sha256SidecarPath = sidecar;
    return res;
}

// ============================================================================
// Section 5: System Inspector (RtlGetVersion, WoW64, RAM, Disk, 3 Channels)
// ============================================================================

struct SystemProfile {
    int      osMajor, osMinor, osBuild;
    WStr     servicePack;
    WStr     osName;
    bool     is64BitOS;
    WStr     arch;
    uint64_t totalRamBytes;
    WStr     totalRamGbText;
    uint64_t freeDiskBytes;
    WStr     freeDiskGbText;
    WStr     systemDrive;
    bool     simulated;

    WStr     channel;
    WStr     editionLabel;
    WStr     mode; // "offline" | "online"
    WStr     modeLabel;
    WStr     usbDir;
    WStr     offlineFile;
    WStr     offlineFileName;
    WStr     offlineVersion;
    WStr     offlineSha256File;
    int      offlineCandidateCount;

    WStr     onlineVersion;
    WStr     onlineFilename;
    WStr     onlineDownloadUrl;
    WStr     onlineSha256;
    bool     onlinePreferredOverOffline;
    bool     onlineRolloutBlocked;
    WStr     onlineRolloutErrorCode;
    WStr     onlineRolloutReason;
    bool     offlineBlockedByRollout;
    WStr     offlineRolloutReason;

    SystemProfile()
        : osMajor(0), osMinor(0), osBuild(0), is64BitOS(false),
          totalRamBytes(0), freeDiskBytes(0), simulated(false),
          offlineCandidateCount(0), onlinePreferredOverOffline(false),
          onlineRolloutBlocked(false), offlineBlockedByRollout(false) {}
};

static WStr select_channel(int osMajor, bool is64) {
    if (osMajor >= 10 && is64) return WStr(CONST_CH_MODERN);
    if (is64) return WStr(CONST_CH_WIN7X64);
    return WStr(CONST_CH_LEGACY);
}

static WStr format_windows_name(int major, int minor, int build, const WStr& sp) {
    WStr base;
    if (major >= 10) base = (build >= 22000) ? L"Windows 11" : L"Windows 10";
    else if (major == 6 && minor == 3) base = L"Windows 8.1";
    else if (major == 6 && minor == 2) base = L"Windows 8";
    else if (major == 6 && minor == 1) base = L"Windows 7";
    else if (major == 6 && minor == 0) base = L"Windows Vista";
    else base = WStr(L"Windows ") + u64_to_wstr((uint64_t)major) + L"." + u64_to_wstr((uint64_t)minor);

    if (!sp.empty()) {
        base = base + L" " + sp.replace_all(L"Service Pack ", L"SP");
    }
    if (build > 0) {
        base = base + L" (Build " + u64_to_wstr((uint64_t)build) + L")";
    }
    return base;
}

static bool detect_is_64bit_os() {
    BOOL isWow64 = FALSE;
    if (IsWow64Process(GetCurrentProcess(), &isWow64) && isWow64) return true;
    WStr pa = get_env_wstr(L"PROCESSOR_ARCHITEW6432");
    if (!pa.empty() && wcontains_i(pa.c_str(), L"64")) return true;
    return false;
}

static uint64_t detect_total_ram_bytes() {
    MEMORYSTATUSEX ms;
    memset(&ms, 0, sizeof(ms));
    ms.dwLength = sizeof(ms);
    if (GlobalMemoryStatusEx(&ms)) return ms.ullTotalPhys;
    return 0;
}

static uint64_t detect_free_disk_bytes(WStr* outDrive) {
    *outDrive = L"C:\\";
    WCHAR sysDir[MAX_PATH];
    UINT n = GetSystemDirectoryW(sysDir, MAX_PATH);
    if (n >= 2 && sysDir[1] == L':') {
        WCHAR drv[4] = { sysDir[0], L':', L'\\', 0 };
        *outDrive = WStr(drv, 3);
    }
    ULARGE_INTEGER avail, total, freeTotal;
    avail.QuadPart = 0;
    if (GetDiskFreeSpaceExW(outDrive->c_str(), &avail, &total, &freeTotal)) {
        return avail.QuadPart;
    }
    if (GetDiskFreeSpaceExW(L"C:\\", &avail, &total, &freeTotal)) {
        *outDrive = L"C:\\";
        return avail.QuadPart;
    }
    return 0;
}

static SystemProfile build_system_profile(
    int major, int minor, int build, const WStr& sp, bool is64,
    uint64_t totalRam, uint64_t freeDisk, const WStr& sysDrive,
    const WStr& usbDirOverride, bool simulated)
{
    SystemProfile p;
    p.osMajor = major;
    p.osMinor = minor;
    p.osBuild = build;
    p.servicePack = sp;
    p.osName = format_windows_name(major, minor, build, sp);
    p.is64BitOS = is64;
    p.arch = is64 ? L"64-bit" : L"32-bit";
    p.totalRamBytes = totalRam;
    p.totalRamGbText = fmt_tenths(totalRam, 1024ULL * 1024ULL * 1024ULL);
    p.freeDiskBytes = freeDisk;
    p.freeDiskGbText = fmt_tenths(freeDisk, 1024ULL * 1024ULL * 1024ULL);
    p.systemDrive = sysDrive;
    p.simulated = simulated;

    p.channel = select_channel(major, is64);
    if (wicmp(p.channel.c_str(), CONST_CH_MODERN) == 0) p.editionLabel = CONST_ED_MODERN_AR;
    else if (wicmp(p.channel.c_str(), CONST_CH_WIN7X64) == 0) p.editionLabel = CONST_ED_WIN7X64_AR;
    else p.editionLabel = CONST_ED_LEGACY_AR;

    p.usbDir = usbDirOverride.empty() ? path_get_directory(get_exe_path()) : path_get_full(usbDirOverride);
    OfflineScanResult off = find_best_offline_installer(p.usbDir, p.channel);
    p.offlineCandidateCount = off.candidateCount;
    if (!off.filePath.empty()) {
        p.mode = L"offline";
        p.modeLabel = CONST_MODE_OFFLINE_AR;
        p.offlineFile = off.filePath;
        p.offlineFileName = path_get_filename(off.filePath);
        p.offlineVersion = off.versionText;
        p.offlineSha256File = off.sha256SidecarPath;
    } else {
        p.mode = L"online";
        p.modeLabel = CONST_MODE_ONLINE_AR;
    }
    return p;
}

static SystemProfile detect_current_host(const WStr& usbDirOverride) {
    int major = 6, minor = 1, build = 7601;
    WStr sp;
    typedef LONG (__stdcall *RtlGetVersionFn)(RTL_OSVERSIONINFOEXW*);
    HMODULE hNt = GetModuleHandleW(L"ntdll.dll");
    if (hNt) {
        RtlGetVersionFn fn = (RtlGetVersionFn)GetProcAddress(hNt, "RtlGetVersion");
        if (fn) {
            RTL_OSVERSIONINFOEXW info;
            memset(&info, 0, sizeof(info));
            info.dwOSVersionInfoSize = sizeof(info);
            if (fn(&info) == 0 && info.dwMajorVersion > 0) {
                major = (int)info.dwMajorVersion;
                minor = (int)info.dwMinorVersion;
                build = (int)info.dwBuildNumber;
                sp = WStr(info.szCSDVersion).trim();
            }
        }
    }
    bool is64 = detect_is_64bit_os();
    uint64_t ram = detect_total_ram_bytes();
    WStr drv;
    uint64_t disk = detect_free_disk_bytes(&drv);
    return build_system_profile(major, minor, build, sp, is64, ram, disk, drv, usbDirOverride, false);
}

static SystemProfile build_simulated_profile(int major, int minor, int build, bool is64, const WStr& usbDirOverride) {
    uint64_t ram = detect_total_ram_bytes();
    WStr drv;
    uint64_t disk = detect_free_disk_bytes(&drv);
    WStr sp = (major == 6 && minor == 1) ? L"Service Pack 1" : L"";
    return build_system_profile(major, minor, build, sp, is64, ram, disk, drv, usbDirOverride, true);
}

// ============================================================================
// Section 6: Secure Storage Guard (NTFS ACL + TOCTOU FILE_SHARE_READ Lock)
// ============================================================================

typedef void (*ProgressPctCb)(int pct, void* ctx);
typedef bool (*CancelCheckFn)(void* ctx);
typedef void (*StatusCb)(LPCWSTR status, void* ctx);
typedef void (*DownloadProgCb)(uint64_t dl, uint64_t total, int pct, uint64_t bps, void* ctx);

static bool try_harden_directory_acl(const WStr& dirPath) {
    if (dirPath.empty() || !dir_exists(dirPath.c_str())) return false;

    PSID sidSystem = NULL;
    PSID sidAdmins = NULL;
    PSID sidUser   = NULL;
    void* tokBuf   = NULL;
    HANDLE hTok    = NULL;
    PACL pAcl      = NULL;
    bool ok        = false;

    if (!ConvertStringSidToSidW(L"S-1-5-18", &sidSystem)) goto cleanup;
    if (!ConvertStringSidToSidW(L"S-1-5-32-544", &sidAdmins)) goto cleanup;

    if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &hTok)) {
        DWORD needed = 0;
        GetTokenInformation(hTok, 1 /*TokenUser*/, NULL, 0, &needed);
        if (needed > 0) {
            tokBuf = heap_zalloc(needed);
            if (tokBuf && GetTokenInformation(hTok, 1, tokBuf, needed, &needed)) {
                sidUser = ((TOKEN_USER*)tokBuf)->User.Sid;
            }
        }
    }

    {
        DWORD aclSize = sizeof(ACL) + 3 * 12 +
                        GetLengthSid(sidSystem) +
                        GetLengthSid(sidAdmins) +
                        (sidUser ? GetLengthSid(sidUser) : 0) + 64;
        pAcl = (PACL)heap_zalloc(aclSize);
        if (!pAcl) goto cleanup;
        if (!InitializeAcl(pAcl, aclSize, ACL_REVISION)) goto cleanup;
        DWORD flags = OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE;
        if (!AddAccessAllowedAceEx(pAcl, ACL_REVISION, flags, FILE_ALL_ACCESS, sidSystem)) goto cleanup;
        if (!AddAccessAllowedAceEx(pAcl, ACL_REVISION, flags, FILE_ALL_ACCESS, sidAdmins)) goto cleanup;
        if (sidUser) {
            if (!AddAccessAllowedAceEx(pAcl, ACL_REVISION, flags, FILE_ALL_ACCESS, sidUser)) goto cleanup;
        }
        WStr mutablePath(dirPath);
        DWORD rc = SetNamedSecurityInfoW(
            mutablePath.data(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            NULL, NULL, pAcl, NULL);
        ok = (rc == ERROR_SUCCESS);
    }

cleanup:
    if (pAcl) heap_free(pAcl);
    if (tokBuf) heap_free(tokBuf);
    if (hTok) CloseHandle(hTok);
    if (sidSystem) LocalFree(sidSystem);
    if (sidAdmins) LocalFree(sidAdmins);
    return ok;
}

static bool resolve_secure_download_dir(const WStr& overrideDir, WStr* outDir, bool* outAclHardened, WStr* outErr) {
    *outAclHardened = false;
    WStr target;
    if (!overrideDir.empty()) {
        target = path_get_full(overrideDir);
    } else {
        WStr localApp = get_env_wstr(L"LOCALAPPDATA");
        if (!localApp.empty()) {
            target = path_combine(path_combine(localApp, CONST_TEMP_SUBFOLDER), L"Verified");
        } else {
            WCHAR tmp[MAX_PATH];
            DWORD n = GetTempPathW(MAX_PATH, tmp);
            WStr tdir = (n > 0 && n < MAX_PATH) ? WStr(tmp, n) : WStr(L"C:\\Windows\\Temp\\");
            target = path_combine(tdir, CONST_TEMP_SUBFOLDER);
        }
    }

    if (dir_exists(target.c_str()) && is_reparse_point(target.c_str())) {
        *outErr = L"مجلد التحميل رابط رمزي غير موثوق (ReparsePoint). تم حظر التنزيل لحماية جهازك.";
        return false;
    }
    if (!dir_exists(target.c_str())) {
        if (!create_dir_recursive(target)) {
            *outErr = L"تعذر إنشاء مجلد التحميل الآمن.";
            return false;
        }
    }
    if (is_reparse_point(target.c_str())) {
        *outErr = L"مجلد التحميل رابط رمزي غير موثوق (ReparsePoint). تم حظر التنزيل لحماية جهازك.";
        return false;
    }

    *outAclHardened = try_harden_directory_acl(target);
    *outDir = target;
    return true;
}

static bool compute_handle_sha256(
    HANDLE hFile, ProgressPctCb progCb, CancelCheckFn cancelFn, void* cbCtx,
    WStr* outHex, bool* outCancelled)
{
    *outCancelled = false;
    LARGE_INTEGER zero; zero.QuadPart = 0;
    SetFilePointerEx(hFile, zero, NULL, FILE_BEGIN);
    LARGE_INTEGER fileSz; fileSz.QuadPart = 0;
    GetFileSizeEx(hFile, &fileSz);
    uint64_t total = fileSz.QuadPart > 0 ? (uint64_t)fileSz.QuadPart : 0;

    Sha256Ctx sha;
    sha256_init(&sha);
    uint8_t* buf = (uint8_t*)heap_alloc(65536);
    if (!buf) return false;

    uint64_t processed = 0;
    int lastPct = -1;
    DWORD rd = 0;
    bool ok = true;
    while (ReadFile(hFile, buf, 65536, &rd, NULL) && rd > 0) {
        if (cancelFn && cancelFn(cbCtx)) {
            *outCancelled = true;
            ok = false;
            break;
        }
        sha256_update(&sha, buf, rd);
        processed += rd;
        if (progCb && total > 0) {
            int pct = (int)u64_div(u64_mul(processed, 100ULL), total);
            if (pct > 100) pct = 100;
            if (pct != lastPct) { lastPct = pct; progCb(pct, cbCtx); }
        }
    }
    heap_free(buf);
    if (!ok) return false;

    *outHex = sha256_final_hex(&sha);
    SetFilePointerEx(hFile, zero, NULL, FILE_BEGIN);
    return true;
}

static HANDLE acquire_verified_read_lock(
    const WStr& filePath, const WStr& expectedSha,
    ProgressPctCb progCb, CancelCheckFn cancelFn, void* cbCtx,
    WStr* outActualSha, WStr* outErr, bool* outCancelled)
{
    *outCancelled = false;
    outActualSha->clear();
    outErr->clear();

    if (filePath.empty() || !file_exists(filePath.c_str())) {
        *outErr = L"ملف التثبيت غير موجود للتحقق منه.";
        return INVALID_HANDLE_VALUE;
    }
    if (is_reparse_point(filePath.c_str())) {
        *outErr = L"ملف التثبيت عبارة عن رابط رمزي غير موثوق (ReparsePoint). تم حظر التشغيل لحماية جهازك.";
        return INVALID_HANDLE_VALUE;
    }

    // FILE_SHARE_READ ONLY (denies FILE_SHARE_WRITE and FILE_SHARE_DELETE)
    HANDLE h = CreateFileW(filePath.c_str(), GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) {
        *outErr = L"تعذر قفل والتحقق من ملف التثبيت (الملف مستخدم من برنامج آخر).";
        return INVALID_HANDLE_VALUE;
    }

    WStr actual;
    if (!compute_handle_sha256(h, progCb, cancelFn, cbCtx, &actual, outCancelled)) {
        CloseHandle(h);
        if (*outCancelled) *outErr = L"تم إلغاء العملية بواسطة المستخدم.";
        else *outErr = L"تعذر قراءة ملف التثبيت لحساب بصمة SHA-256.";
        return INVALID_HANDLE_VALUE;
    }
    *outActualSha = actual;

    if (!expectedSha.empty() && wicmp(actual.c_str(), expectedSha.c_str()) != 0) {
        CloseHandle(h);
        *outErr = L"فشل التحقق الأمني (تضارب بصمة SHA-256)! تم حظر التشغيل لحماية جهازك.";
        return INVALID_HANDLE_VALUE;
    }
    return h;
}

static HANDLE acquire_read_lock_only(const WStr& filePath, WStr* outErr) {
    outErr->clear();
    if (filePath.empty() || !file_exists(filePath.c_str())) {
        *outErr = L"ملف التثبيت غير موجود.";
        return INVALID_HANDLE_VALUE;
    }
    if (is_reparse_point(filePath.c_str())) {
        *outErr = L"ملف التثبيت رابط رمزي غير موثوق (ReparsePoint). تم حظر التشغيل لحماية جهازك.";
        return INVALID_HANDLE_VALUE;
    }
    HANDLE h = CreateFileW(filePath.c_str(), GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) *outErr = L"تعذر قفل ملف التثبيت للقراءة.";
    return h;
}

struct HashVerifyResult {
    bool   verified;
    bool   missingSidecar;
    bool   cancelled;
    WStr   expectedSha256;
    WStr   actualSha256;
    WStr   errorMessage;
    HANDLE verifiedLock;
    HashVerifyResult() : verified(false), missingSidecar(false), cancelled(false), verifiedLock(INVALID_HANDLE_VALUE) {}
    void dispose_lock() {
        if (verifiedLock != INVALID_HANDLE_VALUE) { CloseHandle(verifiedLock); verifiedLock = INVALID_HANDLE_VALUE; }
    }
};

static HashVerifyResult verify_file_with_expected_hash(
    const WStr& exePath, const WStr& expectedRaw, ProgressPctCb progCb, CancelCheckFn cancelFn, void* cbCtx)
{
    HashVerifyResult res;
    WStr norm = extract_sha256_hex(expectedRaw);
    if (norm.empty()) {
        res.errorMessage = L"بصمة التحقق الأمني SHA-256 غير صالحة أو فارغة.";
        return res;
    }
    res.expectedSha256 = norm;
    WStr actual, err;
    bool cancelled = false;
    HANDLE h = acquire_verified_read_lock(exePath, norm, progCb, cancelFn, cbCtx, &actual, &err, &cancelled);
    res.actualSha256 = actual;
    res.cancelled = cancelled;
    if (h == INVALID_HANDLE_VALUE) {
        res.errorMessage = !err.empty() ? err : L"فشل التحقق من سلامة ملف التثبيت المحلي (تضارب بصمة SHA-256). تم حظر التشغيل لحماية جهازك.";
        return res;
    }
    res.verified = true;
    res.verifiedLock = h;
    return res;
}

static HashVerifyResult verify_file_with_sidecar(
    const WStr& exePath, const WStr& sidecarPath, ProgressPctCb progCb, CancelCheckFn cancelFn, void* cbCtx)
{
    HashVerifyResult res;
    if (sidecarPath.empty() || !file_exists(sidecarPath.c_str())) {
        res.missingSidecar = true;
        res.errorMessage = L"ملف التحقق الأمني (.sha256) غير موجود بجانب ملف التثبيت المحلي. تم إيقاف التشغيل التلقائي لحماية جهازك.";
        return res;
    }
    WStr raw;
    if (!read_all_utf8(sidecarPath.c_str(), &raw)) {
        res.errorMessage = L"تعذر قراءة ملف التحقق الأمني (.sha256).";
        return res;
    }
    WStr expected = extract_sha256_hex(raw);
    if (expected.empty()) {
        res.errorMessage = L"ملف التحقق الأمني (.sha256) غير صالح أو فارغ.";
        return res;
    }
    return verify_file_with_expected_hash(exePath, expected, progCb, cancelFn, cbCtx);
}

// ============================================================================
// Section 7: Pre-Upgrade Safety Manager (AUD-72 DB Lock & Atomic Backup)
// ============================================================================

struct DbLockStatus {
    bool held;
    int  pid;
    WStr lockFilePath;
    DbLockStatus() : held(false), pid(0) {}
};

struct PreBackupResult {
    bool     ok;
    bool     skippedFreshInstall;
    bool     cancelled;
    WStr     errorCode;
    WStr     errorMessage;
    int      lockedPid;
    WStr     snapshotId;
    WStr     backupsDir;
    WStr     manifestPath;
    int      copiedFiles;
    uint64_t totalBytes;
    PreBackupResult() : ok(false), skippedFreshInstall(false), cancelled(false), lockedPid(0), copiedFiles(0), totalBytes(0) {}
};

static WStr resolve_labryo_data_dir(const WStr& overrideDir) {
    if (!overrideDir.empty()) return path_get_full(overrideDir);
    WStr appData = get_env_wstr(L"APPDATA");
    if (appData.empty()) return WStr();
    return path_combine(path_combine(path_combine(appData, L"@lab-manager"), L"desktop"), L"data");
}

static bool is_process_alive(int pid) {
    if (pid <= 0) return false;
    HANDLE hp = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, (DWORD)pid);
    if (hp) {
        DWORD code = 0;
        BOOL got = GetExitCodeProcess(hp, &code);
        CloseHandle(hp);
        return got ? (code == STILL_ACTIVE) : true;
    }
    DWORD err = GetLastError();
    // ERROR_ACCESS_DENIED => alive elevated process (fail-safe true)
    return err == ERROR_ACCESS_DENIED;
}

static DbLockStatus check_live_db_lock(const WStr& dataDir) {
    DbLockStatus st;
    if (dataDir.empty()) return st;
    st.lockFilePath = path_combine(dataDir, L"lab.db.lock");
    if (!file_exists(st.lockFilePath.c_str())) return st;

    WStr raw;
    if (!read_all_utf8(st.lockFilePath.c_str(), &raw)) return st;
    JsonVal* root = json_parse(raw);
    if (!root) return st;
    if (root->type == J_OBJ) {
        int64_t pid = root->get_i64(L"pid");
        if (pid > 0) {
            st.pid = (int)pid;
            st.held = is_process_alive(st.pid);
        }
    }
    delete root;
    return st;
}

static Vec<DWORD> find_running_labryo_host_pids() {
    Vec<DWORD> pids;
    DWORD myPid = GetCurrentProcessId();
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return pids;
    PROCESSENTRY32W pe;
    memset(&pe, 0, sizeof(pe));
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap, &pe)) {
        do {
            if (pe.th32ProcessID == myPid) continue;
            WStr name(pe.szExeFile);
            if (wends_i(name.c_str(), L".exe")) name = name.substr(0, name.len() - 4);
            name = name.trim();
            if (name.empty()) continue;
            if (wcontains_i(name.c_str(), L"Smart-Installer") ||
                wcontains_i(name.c_str(), L"SmartInstaller") ||
                wcontains_i(name.c_str(), L"Client")) continue;
            if (wstarts_i(name.c_str(), L"Labryo LIMS") ||
                wstarts_i(name.c_str(), L"مختبر الرضا") ||
                wicmp(name.c_str(), L"LabryoLIMS") == 0 ||
                wicmp(name.c_str(), L"Labryo") == 0) {
                pids.push(pe.th32ProcessID);
            }
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    return pids;
}

static BOOL __stdcall close_windows_for_pids_cb(HWND hwnd, LPARAM lp) {
    Vec<DWORD>* pids = (Vec<DWORD>*)lp;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    for (size_t i = 0; i < pids->len(); ++i) {
        if ((*pids)[i] == pid && IsWindowVisible(hwnd)) {
            PostMessageW(hwnd, WM_CLOSE, 0, 0);
        }
    }
    return TRUE;
}

static bool has_existing_database(const WStr& dataDir) {
    if (dataDir.empty() || !dir_exists(dataDir.c_str())) return false;
    return file_exists(path_combine(dataDir, L"lab.db").c_str()) ||
           file_exists(path_combine(dataDir, L"lab_store.json").c_str());
}

static bool try_request_graceful_close(
    const WStr& dataDir, int waitMs, StatusCb onStatus, CancelCheckFn cancelFn, void* cbCtx, bool* outCancelled)
{
    *outCancelled = false;
    Vec<DWORD> pids = find_running_labryo_host_pids();
    DbLockStatus lk = check_live_db_lock(dataDir);
    if (pids.empty() && !lk.held) return true;

    if (onStatus) onStatus(L"تم اكتشاف تشغيل Labryo LIMS — جاري طلب الإغلاق النظيف قبل النسخ الاحتياطي...", cbCtx);
    if (!pids.empty()) {
        EnumWindows(close_windows_for_pids_cb, (LPARAM)&pids);
    }

    DWORD start = GetTickCount();
    DWORD limit = waitMs > 0 ? (DWORD)waitMs : 4500u;
    while (GetTickCount() - start < limit) {
        if (cancelFn && cancelFn(cbCtx)) { *outCancelled = true; return false; }
        if (find_running_labryo_host_pids().empty() && !check_live_db_lock(dataDir).held) return true;
        Sleep(250);
    }
    return find_running_labryo_host_pids().empty() && !check_live_db_lock(dataDir).held;
}

static bool copy_file_atomically_with_sha256(
    const WStr& srcPath, const WStr& destPath, CancelCheckFn cancelFn, void* cbCtx,
    uint64_t* outSize, WStr* outSha, bool* outCancelled)
{
    *outSize = 0;
    *outCancelled = false;
    WStr tmpPath = destPath + L".tmp." + random_hex8();

    HANDLE hSrc = CreateFileW(srcPath.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hSrc == INVALID_HANDLE_VALUE) return false;
    HANDLE hDst = CreateFileW(tmpPath.c_str(), GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hDst == INVALID_HANDLE_VALUE) { CloseHandle(hSrc); return false; }

    uint8_t* buf = (uint8_t*)heap_alloc(65536);
    if (!buf) { CloseHandle(hDst); CloseHandle(hSrc); DeleteFileW(tmpPath.c_str()); return false; }

    Sha256Ctx sha;
    sha256_init(&sha);
    DWORD rd = 0;
    bool ok = true;
    while (ReadFile(hSrc, buf, 65536, &rd, NULL) && rd > 0) {
        if (cancelFn && cancelFn(cbCtx)) { *outCancelled = true; ok = false; break; }
        DWORD wr = 0;
        if (!WriteFile(hDst, buf, rd, &wr, NULL) || wr != rd) { ok = false; break; }
        sha256_update(&sha, buf, rd);
        *outSize += rd;
    }
    heap_free(buf);
    if (ok) {
        FlushFileBuffers(hDst);
        *outSha = sha256_final_hex(&sha);
    }
    CloseHandle(hDst);
    CloseHandle(hSrc);

    if (!ok) { DeleteFileW(tmpPath.c_str()); return false; }
    if (!MoveFileExW(tmpPath.c_str(), destPath.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(tmpPath.c_str());
        return false;
    }
    return true;
}

static bool write_utf8_file_atomically(const WStr& destPath, const WStr& content) {
    WStr tmpPath = destPath + L".tmp." + random_hex8();
    Str utf8 = wstr_to_utf8(content);
    HANDLE h = CreateFileW(tmpPath.c_str(), GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return false;
    DWORD wr = 0;
    bool ok = (utf8.len() == 0) || (WriteFile(h, utf8.c_str(), (DWORD)utf8.len(), &wr, NULL) && wr == (DWORD)utf8.len());
    if (ok) FlushFileBuffers(h);
    CloseHandle(h);
    if (!ok) { DeleteFileW(tmpPath.c_str()); return false; }
    if (!MoveFileExW(tmpPath.c_str(), destPath.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(tmpPath.c_str());
        return false;
    }
    return true;
}

struct SnapGroup {
    WStr snapId;
    Vec<WStr> files;
};

static bool extract_pre_update_snap_id(const WStr& fileName, WStr* outId) {
    // Pattern: pre_update_YYYY-MM-DDTHH-mm-ss(-fff)?Z_...
    if (!wstarts_i(fileName.c_str(), L"pre_update_")) return false;
    WStr rest = fileName.substr(11);
    int zPos = -1;
    for (size_t i = 0; i < rest.len(); ++i) {
        if ((rest[i] == L'Z' || rest[i] == L'z') && i + 1 < rest.len() && rest[i + 1] == L'_') {
            zPos = (int)i;
            break;
        }
    }
    if (zPos < 19 || zPos > 25) return false;
    *outId = rest.substr(0, (size_t)(zPos + 1));
    return true;
}

static void prune_old_pre_update_snapshots(const WStr& backupsDir, int maxKeep, const WStr& keepId) {
    WStr pat = path_combine(backupsDir, L"pre_update_*");
    WIN32_FIND_DATAW fd;
    HANDLE hf = FindFirstFileW(pat.c_str(), &fd);
    if (hf == INVALID_HANDLE_VALUE) return;

    Vec<SnapGroup> groups;
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        WStr fn(fd.cFileName), sid;
        if (!extract_pre_update_snap_id(fn, &sid)) continue;
        size_t found = (size_t)-1;
        for (size_t i = 0; i < groups.len(); ++i) {
            if (wicmp(groups[i].snapId.c_str(), sid.c_str()) == 0) { found = i; break; }
        }
        if (found == (size_t)-1) {
            SnapGroup g; g.snapId = sid; g.files.push(path_combine(backupsDir, fn));
            groups.push(g);
        } else {
            groups[found].files.push(path_combine(backupsDir, fn));
        }
    } while (FindNextFileW(hf, &fd));
    FindClose(hf);

    if ((int)groups.len() <= maxKeep) return;
    // Bubble sort descending by snapId (ISO timestamp)
    for (size_t i = 0; i < groups.len(); ++i) {
        for (size_t j = i + 1; j < groups.len(); ++j) {
            if (wicmp(groups[j].snapId.c_str(), groups[i].snapId.c_str()) > 0) {
                SnapGroup tmp = groups[i]; groups[i] = groups[j]; groups[j] = tmp;
            }
        }
    }
    int kept = 0;
    for (size_t i = 0; i < groups.len(); ++i) {
        if (wicmp(groups[i].snapId.c_str(), keepId.c_str()) == 0 || kept < maxKeep) {
            ++kept; continue;
        }
        for (size_t j = 0; j < groups[i].files.len(); ++j) DeleteFileW(groups[i].files[j].c_str());
    }
}

struct FilePair { WStr logical; WStr src; };

static PreBackupResult create_pre_upgrade_safety_backup(
    const WStr& dataDir, const WStr& channel, const WStr& targetVersion,
    StatusCb onStatus, CancelCheckFn cancelFn, void* cbCtx)
{
    PreBackupResult res;
    if (!has_existing_database(dataDir)) {
        res.ok = true;
        res.skippedFreshInstall = true;
        return res;
    }

    DbLockStatus liveLock = check_live_db_lock(dataDir);
    if (liveLock.held) {
        res.errorCode = L"DB_LOCK_HELD";
        res.lockedPid = liveLock.pid;
        res.errorMessage = WStr(L"قاعدة بيانات المختبر ما زالت قيد الاستخدام (PID ") +
                           u64_to_wstr((uint64_t)liveLock.pid) +
                           L"). يرجى إغلاق Labryo LIMS بشكل كامل من شريط المهام ثم إعادة المحاولة.";
        return res;
    }

    WStr backupsDir = path_combine(dataDir, L"backups");
    res.backupsDir = backupsDir;
    if (!create_dir_recursive(backupsDir)) {
        res.errorCode = L"BACKUP_ERROR";
        res.errorMessage = L"فشل إنشاء مجلد النسخ الاحتياطي قبل الترقية.";
        return res;
    }

    static LPCWSTR DATA_FILES[] = {
        L"lab.db", L"lab.db-wal", L"lab.db-shm", L"lab.db-journal",
        L"lab_store.json", L"lab_store.json.bak", L"config_lock_snapshot.json"
    };

    Vec<FilePair> files;
    uint64_t totalSize = 0;
    for (size_t i = 0; i < 7; ++i) {
        WStr src = path_combine(dataDir, DATA_FILES[i]);
        if (file_exists(src.c_str())) {
            WIN32_FIND_DATAW fd;
            HANDLE hf = FindFirstFileW(src.c_str(), &fd);
            if (hf != INVALID_HANDLE_VALUE) {
                totalSize += ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
                FindClose(hf);
            }
            FilePair fp; fp.logical = DATA_FILES[i]; fp.src = src;
            files.push(fp);
        }
    }
    WStr parentDir = path_get_directory(dataDir);
    if (!parentDir.empty()) {
        WStr zoom = path_combine(parentDir, L"display-zoom.json");
        if (file_exists(zoom.c_str())) {
            WIN32_FIND_DATAW fd;
            HANDLE hf = FindFirstFileW(zoom.c_str(), &fd);
            if (hf != INVALID_HANDLE_VALUE) {
                totalSize += ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
                FindClose(hf);
            }
            FilePair fp; fp.logical = L"display-zoom.json"; fp.src = zoom;
            files.push(fp);
        }
    }

    if (files.empty()) {
        res.ok = true;
        res.skippedFreshInstall = true;
        return res;
    }

    ULARGE_INTEGER avail, tot, freeTot;
    avail.QuadPart = 0;
    if (GetDiskFreeSpaceExW(backupsDir.c_str(), &avail, &tot, &freeTot)) {
        uint64_t required = (totalSize << 1) + CONST_MIN_PRE_BACKUP_MARGIN;
        if (avail.QuadPart < required) {
            res.errorCode = L"INSUFFICIENT_DISK_SPACE";
            res.errorMessage = WStr(L"المساحة الحرة على القرص غير كافية لأخذ نسخة أمان لقاعدة البيانات قبل الترقية (المطلوب ") +
                               fmt_tenths(required, 1024ULL * 1024ULL) + L" MB، المتاح " +
                               fmt_tenths(avail.QuadPart, 1024ULL * 1024ULL) + L" MB).";
            return res;
        }
    }

    if (onStatus) onStatus(L"جاري أخذ نسخة أمان تلقائية لقاعدة بيانات المختبر قبل الترقية...", cbCtx);

    SYSTEMTIME st;
    GetSystemTime(&st);
    WStr dateStr = fmt_pad4(st.wYear) + L"-" + fmt_pad2(st.wMonth) + L"-" + fmt_pad2(st.wDay) +
                   L"T" + fmt_pad2(st.wHour) + L"-" + fmt_pad2(st.wMinute) + L"-" + fmt_pad2(st.wSecond) +
                   L"-" + fmt_pad3(st.wMilliseconds) + L"Z";
    WStr createdAt = fmt_pad4(st.wYear) + L"-" + fmt_pad2(st.wMonth) + L"-" + fmt_pad2(st.wDay) +
                     L"T" + fmt_pad2(st.wHour) + L":" + fmt_pad2(st.wMinute) + L":" + fmt_pad2(st.wSecond) +
                     L"." + fmt_pad3(st.wMilliseconds) + L"Z";
    res.snapshotId = dateStr;

    JsonVal* manifestFiles = JsonVal::make_arr();
    uint64_t copiedTotal = 0;
    for (size_t i = 0; i < files.len(); ++i) {
        WStr destName = WStr(L"pre_update_") + dateStr + L"_" + files[i].logical;
        WStr destPath = path_combine(backupsDir, destName);
        uint64_t cSize = 0;
        WStr sha;
        bool cancelled = false;
        if (!copy_file_atomically_with_sha256(files[i].src, destPath, cancelFn, cbCtx, &cSize, &sha, &cancelled)) {
            delete manifestFiles;
            res.cancelled = cancelled;
            res.errorCode = cancelled ? L"CANCELLED" : L"BACKUP_ERROR";
            res.errorMessage = cancelled ? L"تم إلغاء العملية بواسطة المستخدم." : L"فشل نسخ ملفات قاعدة البيانات قبل الترقية.";
            return res;
        }
        copiedTotal += cSize;
        JsonVal* entry = JsonVal::make_obj();
        entry->set(L"logicalName", JsonVal::make_str(files[i].logical));
        entry->set(L"fileName", JsonVal::make_str(destName));
        entry->set(L"sizeBytes", JsonVal::make_int((int64_t)cSize));
        entry->set(L"sha256", JsonVal::make_str(sha));
        manifestFiles->arr.push(entry);
    }

    WStr effChannel = channel.empty() ? WStr(CONST_CH_MODERN) : channel;
    JsonVal* manifest = JsonVal::make_obj();
    manifest->set(L"schemaVersion", JsonVal::make_int(1));
    manifest->set(L"snapshotId", JsonVal::make_str(dateStr));
    manifest->set(L"createdAt", JsonVal::make_str(createdAt));
    manifest->set(L"fromVersion", JsonVal::make_str(L"smart-installer-pre-upgrade"));
    manifest->set(L"targetVersion", JsonVal::make_str_or_null(targetVersion, !targetVersion.empty()));
    manifest->set(L"channel", JsonVal::make_str(effChannel));
    manifest->set(L"arch", JsonVal::make_str(wicmp(effChannel.c_str(), CONST_CH_LEGACY) == 0 ? L"ia32" : L"x64"));
    manifest->set(L"source", JsonVal::make_str(L"smart-installer"));
    manifest->set(L"quiesced", JsonVal::make_bool(true));
    manifest->set(L"files", manifestFiles);

    WStr manifestPath = path_combine(backupsDir, WStr(L"pre_update_") + dateStr + L"_manifest.json");
    bool wroteManifest = write_utf8_file_atomically(manifestPath, json_stringify(manifest));
    delete manifest;
    if (!wroteManifest) {
        res.errorCode = L"BACKUP_ERROR";
        res.errorMessage = L"فشل كتابة ملف بيان النسخة الاحتياطية.";
        return res;
    }

    prune_old_pre_update_snapshots(backupsDir, 5, dateStr);
    res.ok = true;
    res.copiedFiles = (int)files.len();
    res.totalBytes = copiedTotal;
    res.manifestPath = manifestPath;
    return res;
}

// ============================================================================
// Section 8: WinHTTP Online Release Client (Win7-11 TLS 1.2 + Rollout + SHA)
// ============================================================================

struct RolloutDecision {
    bool blocked;
    WStr errorCode;
    WStr reason;
    RolloutDecision() : blocked(false) {}
};

struct ChannelReleaseInfo {
    bool     valid;
    WStr     channel;
    WStr     version;
    WStr     tag;
    WStr     filename;
    WStr     url;
    WStr     sha256;
    uint64_t sizeBytes;
    bool     rolloutBlocked;
    WStr     rolloutErrorCode;
    WStr     rolloutReason;
    WStr     rolloutRootJson; // Serialized rollout subtree for later offline checks
    ChannelReleaseInfo() : valid(false), sizeBytes(0), rolloutBlocked(false) {}
};

struct DownloadOutcome {
    bool     ok;
    bool     verified;
    bool     usedCache;
    bool     aclHardened;
    bool     toctouLockVerified;
    bool     tlsError;
    WStr     errorCode;
    WStr     errorMessage;
    WStr     channel;
    WStr     version;
    WStr     filename;
    WStr     downloadUrl;
    WStr     savedPath;
    WStr     expectedSha256;
    WStr     actualSha256;
    uint64_t sizeBytes;
    HANDLE   verifiedLock;
    DownloadOutcome()
        : ok(false), verified(false), usedCache(false), aclHardened(false),
          toctouLockVerified(false), tlsError(false), sizeBytes(0), verifiedLock(INVALID_HANDLE_VALUE) {}
    void dispose_lock() {
        if (verifiedLock != INVALID_HANDLE_VALUE) { CloseHandle(verifiedLock); verifiedLock = INVALID_HANDLE_VALUE; }
    }
};

struct ParsedUrl {
    bool valid;
    bool isHttps;
    WStr host;
    WORD port;
    WStr pathAndQuery;
    ParsedUrl() : valid(false), isHttps(false), port(0) {}
};

static ParsedUrl parse_and_validate_url(const WStr& url) {
    ParsedUrl pu;
    if (url.empty()) return pu;
    WCHAR hostBuf[512];
    WCHAR pathBuf[2048];
    WCHAR extraBuf[1024];
    URL_COMPONENTSW uc;
    memset(&uc, 0, sizeof(uc));
    uc.dwStructSize = sizeof(uc);
    uc.lpszHostName = hostBuf; uc.dwHostNameLength = 512;
    uc.lpszUrlPath = pathBuf;  uc.dwUrlPathLength = 2048;
    uc.lpszExtraInfo = extraBuf; uc.dwExtraInfoLength = 1024;

    if (!WinHttpCrackUrl(url.c_str(), (DWORD)url.len(), 0, &uc)) return pu;
    if (uc.dwHostNameLength == 0) return pu;
    WStr host(hostBuf, uc.dwHostNameLength);
    WStr hostLower = host.to_lower_ascii();

    if (uc.nScheme == INTERNET_SCHEME_HTTPS) {
        pu.isHttps = true;
    } else if (uc.nScheme == INTERNET_SCHEME_HTTP) {
        if (wcmp(hostLower.c_str(), L"127.0.0.1") != 0 &&
            wcmp(hostLower.c_str(), L"localhost") != 0 &&
            wcmp(hostLower.c_str(), L"::1") != 0 &&
            wcmp(hostLower.c_str(), L"[::1]") != 0) {
            return pu;
        }
        pu.isHttps = false;
    } else {
        return pu;
    }
    pu.host = host;
    pu.port = uc.nPort ? uc.nPort : (pu.isHttps ? 443 : 80);
    pu.pathAndQuery = WStr(pathBuf, uc.dwUrlPathLength) + WStr(extraBuf, uc.dwExtraInfoLength);
    if (pu.pathAndQuery.empty()) pu.pathAndQuery = L"/";
    pu.valid = true;
    return pu;
}

static HINTERNET open_winhttp_session(bool* outTls12Enabled) {
    // Try AUTOMATIC_PROXY on Win8.1+, gracefully fall back to DEFAULT_PROXY on Win7
    HINTERNET hSess = WinHttpOpen(CONST_USER_AGENT, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSess) {
        hSess = WinHttpOpen(CONST_USER_AGENT, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    }
    if (!hSess) {
        if (outTls12Enabled) *outTls12Enabled = false;
        return NULL;
    }
    DWORD redir = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
    WinHttpSetOption(hSess, WINHTTP_OPTION_REDIRECT_POLICY, &redir, sizeof(redir));

    // Negotiate strongest TLS supported by host OS (TLS 1.3|1.2|1.1 -> TLS 1.2|1.1 -> TLS 1.2)
    DWORD proto = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3 | WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 | WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_1;
    bool tls12 = WinHttpSetOption(hSess, WINHTTP_OPTION_SECURE_PROTOCOLS, &proto, sizeof(proto)) != 0;
    if (!tls12) {
        proto = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2 | WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_1;
        tls12 = WinHttpSetOption(hSess, WINHTTP_OPTION_SECURE_PROTOCOLS, &proto, sizeof(proto)) != 0;
    }
    if (!tls12) {
        proto = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
        tls12 = WinHttpSetOption(hSess, WINHTTP_OPTION_SECURE_PROTOCOLS, &proto, sizeof(proto)) != 0;
    }
    if (outTls12Enabled) *outTls12Enabled = tls12;
    return hSess;
}

static bool probe_tls12_support() {
    bool tls12 = false;
    HINTERNET h = open_winhttp_session(&tls12);
    if (h) WinHttpCloseHandle(h);
    return tls12;
}

static bool is_tls_winhttp_error(DWORD err, bool isHttps) {
    if (!isHttps) return false;
    return err == ERROR_WINHTTP_SECURE_FAILURE ||
           err == ERROR_WINHTTP_SECURE_CHANNEL_ERROR ||
           err == 12030u ||
           err == 12031u;
}

static WStr resolve_browser_fallback_url(const SystemProfile& profile) {
    if (!profile.onlineDownloadUrl.empty()) {
        ParsedUrl pu = parse_and_validate_url(profile.onlineDownloadUrl);
        if (pu.valid && pu.isHttps) return profile.onlineDownloadUrl;
    }
    if (wicmp(profile.channel.c_str(), CONST_CH_WIN7X64) == 0) return WStr(CONST_FALLBACK_URL_WIN7X64);
    if (wicmp(profile.channel.c_str(), CONST_CH_LEGACY) == 0)  return WStr(CONST_FALLBACK_URL_LEGACY);
    return WStr(CONST_FALLBACK_URL_MODERN);
}

static WStr format_winhttp_error_ar(DWORD err, bool isHttps) {
    if (is_tls_winhttp_error(err, isHttps)) {
        return L"تعذر إنشاء اتصال آمن (TLS 1.2) مع GitHub على هذا الجهاز. اضغط «التحميل عبر المتصفح» لتنزيل النسخة المناسبة مباشرة، أو استخدم فلاشة USB.";
    }
    return WStr(L"تعذر الاتصال بخادم التحديثات (تحقق من اتصال الإنترنت — رمز الخطأ ") + u64_to_wstr(err) + L").";
}

static bool winhttp_get_text(const WStr& url, int timeoutMs, WStr* outText, WStr* outErr, DWORD* outWinErr) {
    if (outWinErr) *outWinErr = 0;
    ParsedUrl pu = parse_and_validate_url(url);
    if (!pu.valid) {
        *outErr = WStr(L"رابط بيان الإصدار غير آمن أو غير صالح: ") + url;
        return false;
    }
    bool tls12 = false;
    HINTERNET hSess = open_winhttp_session(&tls12);
    if (!hSess) {
        DWORD e = GetLastError();
        if (outWinErr) *outWinErr = e;
        *outErr = format_winhttp_error_ar(e, pu.isHttps);
        return false;
    }
    int to = timeoutMs > 0 ? timeoutMs : 20000;
    WinHttpSetTimeouts(hSess, to, to, to, to);

    HINTERNET hConn = WinHttpConnect(hSess, pu.host.c_str(), pu.port, 0);
    if (!hConn) {
        DWORD e = GetLastError();
        WinHttpCloseHandle(hSess);
        if (outWinErr) *outWinErr = e;
        *outErr = format_winhttp_error_ar(e, pu.isHttps);
        return false;
    }

    DWORD flags = WINHTTP_FLAG_REFRESH | (pu.isHttps ? WINHTTP_FLAG_SECURE : 0u);
    HINTERNET hReq = WinHttpOpenRequest(hConn, L"GET", pu.pathAndQuery.c_str(), NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (!hReq) {
        DWORD e = GetLastError();
        WinHttpCloseHandle(hConn);
        WinHttpCloseHandle(hSess);
        if (outWinErr) *outWinErr = e;
        *outErr = format_winhttp_error_ar(e, pu.isHttps);
        return false;
    }

    LPCWSTR hdrs = L"Accept: application/json\r\n";
    BOOL sent = WinHttpSendRequest(hReq, hdrs, (DWORD)-1L, WINHTTP_NO_REQUEST_DATA, 0, 0, 0);
    if (sent) sent = WinHttpReceiveResponse(hReq, NULL);
    if (!sent) {
        DWORD e = GetLastError();
        WinHttpCloseHandle(hReq);
        WinHttpCloseHandle(hConn);
        WinHttpCloseHandle(hSess);
        if (outWinErr) *outWinErr = e;
        *outErr = format_winhttp_error_ar(e, pu.isHttps);
        return false;
    }

    DWORD status = 0, statusSz = sizeof(status);
    WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusSz, WINHTTP_NO_HEADER_INDEX);
    if (status < 200 || status >= 300) {
        WinHttpCloseHandle(hReq);
        WinHttpCloseHandle(hConn);
        WinHttpCloseHandle(hSess);
        *outErr = WStr(L"خادم التحديثات أعاد استجابة غير ناجحة (HTTP ") + u64_to_wstr(status) + L").";
        return false;
    }

    Str raw;
    char chunk[8192];
    for (;;) {
        DWORD avail = 0;
        if (!WinHttpQueryDataAvailable(hReq, &avail) || avail == 0) break;
        DWORD toRead = avail > sizeof(chunk) ? (DWORD)sizeof(chunk) : avail;
        DWORD rd = 0;
        if (!WinHttpReadData(hReq, chunk, toRead, &rd) || rd == 0) break;
        raw.append(chunk, rd);
        if (raw.len() > 4 * 1024 * 1024) break;
    }

    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    WinHttpCloseHandle(hSess);
    *outText = utf8_to_wstr(raw);
    return true;
}

static WStr normalize_version_token(const WStr& raw) {
    WStr t = raw.trim();
    if (!t.empty() && (t[0] == L'v' || t[0] == L'V')) t = t.substr(1).trim();
    return t;
}

static WStr sanitize_filename(const WStr& raw) {
    WStr name = path_get_filename(raw.trim());
    if (name.empty() || wcmp(name.c_str(), L".") == 0 || wcmp(name.c_str(), L"..") == 0) return WStr();
    for (size_t i = 0; i < name.len(); ++i) {
        WCHAR c = name[i];
        if (c < 32 || c == L'<' || c == L'>' || c == L':' || c == L'"' ||
            c == L'/' || c == L'\\' || c == L'|' || c == L'?' || c == L'*') {
            return WStr();
        }
    }
    if (!wends_i(name.c_str(), L".exe")) return WStr();
    return name;
}

static RolloutDecision evaluate_rollout_policy(const JsonVal* rolloutRoot, const WStr& effectiveChannel, const WStr& version, const WStr& tag) {
    RolloutDecision dec;
    if (!rolloutRoot || rolloutRoot->type != J_OBJ) return dec;

    if (rolloutRoot->get_bool(L"globalPaused")) {
        dec.blocked = true;
        dec.errorCode = L"ROLLOUT_PAUSED";
        dec.reason = L"تم إيقاف التثبيت والتحديثات مؤقتاً من قِبل الإدارة للصيانة أو المراجعة الأمنية. يرجى المحاولة لاحقاً.";
        return dec;
    }

    Vec<WStr> keys;
    if (wicmp(effectiveChannel.c_str(), CONST_CH_MODERN) == 0) {
        keys.push(L"stable");
        keys.push(L"modern");
    } else if (wicmp(effectiveChannel.c_str(), CONST_CH_WIN7X64) == 0) {
        keys.push(L"win7x64");
    } else if (wicmp(effectiveChannel.c_str(), CONST_CH_LEGACY) == 0) {
        keys.push(L"legacy");
    } else if (!effectiveChannel.empty()) {
        keys.push(effectiveChannel);
    }

    WStr normVer = normalize_version_token(version);
    WStr normTag = normalize_version_token(tag);

    for (size_t k = 0; k < keys.len(); ++k) {
        JsonVal* chPol = rolloutRoot->get(keys[k].c_str());
        if (!chPol || chPol->type != J_OBJ) continue;
        if (chPol->get_bool(L"paused")) {
            dec.blocked = true;
            dec.errorCode = L"ROLLOUT_PAUSED";
            dec.reason = WStr(L"تم إيقاف تثبيت قناة (") + effectiveChannel + L") مؤقتاً بقرار إداري. يرجى المحاولة لاحقاً.";
            return dec;
        }
        JsonVal* bl = chPol->get(L"blockedVersions");
        if (bl && bl->type == J_ARR) {
            for (size_t i = 0; i < bl->arr.len(); ++i) {
                JsonVal* item = bl->arr[i];
                if (!item) continue;
                WStr bItem = normalize_version_token(item->type == J_STR ? item->sval : WStr());
                if (bItem.empty()) continue;
                if ((!normVer.empty() && wicmp(bItem.c_str(), normVer.c_str()) == 0) ||
                    (!normTag.empty() && wicmp(bItem.c_str(), normTag.c_str()) == 0)) {
                    dec.blocked = true;
                    dec.errorCode = L"VERSION_BLOCKED";
                    dec.reason = WStr(L"الإصدار (v") + (!normVer.empty() ? normVer : bItem) +
                                 L") محجوب مؤقتاً من التثبيت بقرار إداري لحماية بيانات المختبر. يرجى انتظار الإصدار البديل.";
                    return dec;
                }
            }
        }
    }
    return dec;
}

static ChannelReleaseInfo fetch_channel_from_manifest(const WStr& manifestUrl, const WStr& channel, int timeoutMs, WStr* outErr, DWORD* outWinErr = NULL) {
    ChannelReleaseInfo info;
    WStr jsonText;
    DWORD winErr = 0;
    if (!winhttp_get_text(manifestUrl, timeoutMs, &jsonText, outErr, &winErr)) {
        if (outWinErr) *outWinErr = winErr;
        return info;
    }
    if (outWinErr) *outWinErr = 0;

    JsonVal* root = json_parse(jsonText);
    if (!root || root->type != J_OBJ) {
        delete root;
        *outErr = L"بيان الإصدار latest.json غير صالح.";
        return info;
    }

    JsonVal* chObj = root->get(channel.c_str());
    if (chObj && chObj->type != J_OBJ) chObj = NULL;
    WStr effChannel = channel;
    if (!chObj && wicmp(channel.c_str(), CONST_CH_MODERN) == 0) {
        chObj = root;
    } else if (!chObj && wicmp(channel.c_str(), CONST_CH_WIN7X64) == 0) {
        JsonVal* leg = root->get(CONST_CH_LEGACY);
        if (leg && leg->type == J_OBJ) {
            chObj = leg;
            effChannel = CONST_CH_LEGACY;
        }
    }

    if (!chObj) {
        delete root;
        *outErr = WStr(L"لم يتم العثور على بيانات القناة (") + channel + L") في بيان الإصدار latest.json.";
        return info;
    }

    WStr url = chObj->get_str(L"url");
    if (url.empty()) url = chObj->get_str(L"downloadUrl");
    WStr ver = chObj->get_str(L"version");
    WStr tag = chObj->get_str(L"tag");
    WStr sha = extract_sha256_hex(chObj->get_str(L"sha256"));
    WStr fn  = chObj->get_str(L"filename");
    int64_t sz = chObj->get_i64(L"sizeBytes");

    if (fn.empty() && !url.empty()) {
        ParsedUrl pu = parse_and_validate_url(url);
        if (pu.valid) {
            WStr pathOnly = pu.pathAndQuery;
            int q = pathOnly.find(L'?');
            if (q >= 0) pathOnly = pathOnly.substr(0, (size_t)q);
            fn = path_get_filename(pathOnly);
        }
    }
    fn = sanitize_filename(fn);

    if (url.empty() || !parse_and_validate_url(url).valid) {
        delete root;
        *outErr = L"رابط تحميل المثبّت في latest.json مفقود أو غير آمن.";
        return info;
    }
    if (fn.empty()) {
        delete root;
        *outErr = L"اسم ملف المثبّت في latest.json غير صالح.";
        return info;
    }
    if (sha.empty()) {
        delete root;
        *outErr = L"بصمة التحقق الأمني SHA-256 مفقودة في بيان الإصدار latest.json.";
        return info;
    }

    info.valid = true;
    info.channel = effChannel;
    info.version = ver.empty() ? WStr(L"unknown") : ver;
    info.tag = tag.empty() ? (WStr(L"v") + info.version) : tag;
    info.filename = fn;
    info.url = url;
    info.sha256 = sha;
    info.sizeBytes = sz > 0 ? (uint64_t)sz : 0;

    JsonVal* rolloutRoot = root->get(L"rollout");
    if (rolloutRoot && rolloutRoot->type == J_OBJ) {
        info.rolloutRootJson = json_stringify(rolloutRoot);
        RolloutDecision rd = evaluate_rollout_policy(rolloutRoot, effChannel, info.version, info.tag);
        info.rolloutBlocked = rd.blocked;
        info.rolloutErrorCode = rd.errorCode;
        info.rolloutReason = rd.reason;
    }
    delete root;
    return info;
}

static bool apply_online_manifest_comparison(SystemProfile& profile, const ChannelReleaseInfo& online) {
    if (!online.valid) return false;
    profile.onlineVersion = online.version;
    profile.onlineFilename = online.filename;
    profile.onlineDownloadUrl = online.url;
    profile.onlineSha256 = online.sha256;
    profile.onlinePreferredOverOffline = false;
    profile.onlineRolloutBlocked = online.rolloutBlocked;
    profile.onlineRolloutErrorCode = online.rolloutErrorCode;
    profile.onlineRolloutReason = online.rolloutReason;
    profile.offlineBlockedByRollout = false;
    profile.offlineRolloutReason.clear();

    if (wicmp(profile.mode.c_str(), L"offline") == 0 && !profile.offlineFileName.empty()) {
        if (!online.rolloutRootJson.empty()) {
            JsonVal* rRoot = json_parse(online.rolloutRootJson);
            if (rRoot) {
                RolloutDecision offDec = evaluate_rollout_policy(rRoot, profile.channel, profile.offlineVersion, profile.offlineVersion);
                if (offDec.blocked) {
                    profile.offlineBlockedByRollout = true;
                    profile.offlineRolloutReason = offDec.reason;
                }
                delete rRoot;
            }
        }
        if (online.rolloutBlocked) return false;

        SemVer onlineVer = extract_version(online.version);
        SemVer offlineVer = !profile.offlineVersion.empty()
            ? extract_version(profile.offlineVersion)
            : extract_version(profile.offlineFileName);
        if (!onlineVer.is_zero() && onlineVer.compare(offlineVer) > 0) {
            profile.mode = L"online";
            profile.modeLabel = CONST_MODE_ONLINE_AR;
            profile.onlinePreferredOverOffline = true;
            return true;
        }
    }
    return false;
}

static DownloadOutcome download_and_verify(
    const WStr& manifestUrl, const WStr& channel, const WStr& downloadDirOverride,
    bool allowCache, DownloadProgCb onProg, StatusCb onStatus, CancelCheckFn cancelFn, void* cbCtx)
{
    DownloadOutcome out;
    out.channel = channel;

    if (onStatus) onStatus(L"جاري الاتصال بـ GitHub Releases لجلب معلومات أحدث نسخة...", cbCtx);
    WStr manifestErr;
    DWORD manifestWinErr = 0;
    ChannelReleaseInfo rel = fetch_channel_from_manifest(manifestUrl, channel, 20000, &manifestErr, &manifestWinErr);
    if (!rel.valid) {
        out.errorCode = L"NETWORK_ERROR";
        out.tlsError = is_tls_winhttp_error(manifestWinErr, parse_and_validate_url(manifestUrl).isHttps);
        out.errorMessage = manifestErr.empty() ? L"تعذر جلب بيان الإصدار." : manifestErr;
        return out;
    }

    out.channel = rel.channel;
    out.version = rel.version;
    out.filename = rel.filename;
    out.downloadUrl = rel.url;
    out.expectedSha256 = rel.sha256;

    if (rel.rolloutBlocked) {
        out.errorCode = !rel.rolloutErrorCode.empty() ? rel.rolloutErrorCode : WStr(L"ROLLOUT_PAUSED");
        out.errorMessage = !rel.rolloutReason.empty() ? rel.rolloutReason : WStr(L"تم إيقاف تثبيت هذا الإصدار مؤقتاً من قِبل الإدارة.");
        return out;
    }

    WStr targetDir, dirErr;
    bool aclHardened = false;
    if (!resolve_secure_download_dir(downloadDirOverride, &targetDir, &aclHardened, &dirErr)) {
        out.errorCode = L"ERROR";
        out.errorMessage = dirErr;
        return out;
    }
    out.aclHardened = aclHardened;

    WStr finalPath = path_combine(targetDir, rel.filename);
    WStr partPath  = finalPath + L".part." + random_hex8();
    out.savedPath  = finalPath;

    if (allowCache && file_exists(finalPath.c_str())) {
        if (onStatus) onStatus(L"تم العثور على نسخة محمّلة مسبقاً، جاري التحقق من بصمة SHA-256...", cbCtx);
        WStr exHash, lkErr;
        bool cancelled = false;
        HANDLE hCache = acquire_verified_read_lock(finalPath, rel.sha256, NULL, cancelFn, cbCtx, &exHash, &lkErr, &cancelled);
        if (cancelled) {
            out.errorCode = L"CANCELLED";
            out.errorMessage = L"تم إلغاء العملية بواسطة المستخدم.";
            return out;
        }
        if (hCache != INVALID_HANDLE_VALUE) {
            LARGE_INTEGER fsz; fsz.QuadPart = 0;
            GetFileSizeEx(hCache, &fsz);
            uint64_t len = fsz.QuadPart > 0 ? (uint64_t)fsz.QuadPart : 0;
            out.ok = true;
            out.verified = true;
            out.usedCache = true;
            out.toctouLockVerified = true;
            out.actualSha256 = exHash;
            out.sizeBytes = len;
            out.verifiedLock = hCache;
            if (onProg) onProg(len, len, 100, 0, cbCtx);
            return out;
        } else {
            DeleteFileW(finalPath.c_str());
        }
    }

    if (onStatus) {
        WStr msg = WStr(L"جاري تحميل ") + rel.filename + L" (الإصدار v" + rel.version + L")...";
        onStatus(msg.c_str(), cbCtx);
    }

    ParsedUrl pu = parse_and_validate_url(rel.url);
    if (!pu.valid) {
        out.errorCode = L"ERROR";
        out.errorMessage = L"رابط التحميل غير آمن أو غير صالح.";
        return out;
    }

    bool tls12 = false;
    HINTERNET hSess = open_winhttp_session(&tls12);
    if (!hSess) {
        DWORD e = GetLastError();
        out.errorCode = L"NETWORK_ERROR";
        out.tlsError = is_tls_winhttp_error(e, pu.isHttps);
        out.errorMessage = format_winhttp_error_ar(e, pu.isHttps);
        return out;
    }
    WinHttpSetTimeouts(hSess, 30000, 30000, 30000, 30000);

    HINTERNET hConn = WinHttpConnect(hSess, pu.host.c_str(), pu.port, 0);
    if (!hConn) {
        DWORD e = GetLastError();
        WinHttpCloseHandle(hSess);
        out.errorCode = L"NETWORK_ERROR";
        out.tlsError = is_tls_winhttp_error(e, pu.isHttps);
        out.errorMessage = format_winhttp_error_ar(e, pu.isHttps);
        return out;
    }

    DWORD reqFlags = WINHTTP_FLAG_REFRESH | (pu.isHttps ? WINHTTP_FLAG_SECURE : 0u);
    HINTERNET hReq = WinHttpOpenRequest(hConn, L"GET", pu.pathAndQuery.c_str(), NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, reqFlags);
    if (!hReq) {
        DWORD e = GetLastError();
        WinHttpCloseHandle(hConn); WinHttpCloseHandle(hSess);
        out.errorCode = L"NETWORK_ERROR";
        out.tlsError = is_tls_winhttp_error(e, pu.isHttps);
        out.errorMessage = format_winhttp_error_ar(e, pu.isHttps);
        return out;
    }

    BOOL okReq = WinHttpSendRequest(hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0);
    if (okReq) okReq = WinHttpReceiveResponse(hReq, NULL);
    if (!okReq) {
        DWORD e = GetLastError();
        WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConn); WinHttpCloseHandle(hSess);
        out.errorCode = L"NETWORK_ERROR";
        out.tlsError = is_tls_winhttp_error(e, pu.isHttps);
        out.errorMessage = format_winhttp_error_ar(e, pu.isHttps);
        return out;
    }

    DWORD status = 0, stSz = sizeof(status);
    WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &stSz, WINHTTP_NO_HEADER_INDEX);
    if (status < 200 || status >= 300) {
        WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConn); WinHttpCloseHandle(hSess);
        out.errorCode = L"NETWORK_ERROR";
        out.errorMessage = WStr(L"فشل تنزيل ملف التثبيت (HTTP ") + u64_to_wstr(status) + L").";
        return out;
    }

    uint64_t totalBytes = rel.sizeBytes;
    WCHAR clBuf[64]; DWORD clSz = sizeof(clBuf);
    if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_HEADER_NAME_BY_INDEX, clBuf, &clSz, WINHTTP_NO_HEADER_INDEX)) {
        int64_t clVal = 0;
        if (parse_i64(WStr(clBuf, clSz / sizeof(WCHAR)), &clVal) && clVal > 0) totalBytes = (uint64_t)clVal;
    }

    HANDLE hPart = CreateFileW(partPath.c_str(), GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hPart == INVALID_HANDLE_VALUE) {
        WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConn); WinHttpCloseHandle(hSess);
        out.errorCode = L"ERROR";
        out.errorMessage = L"تعذر إنشاء الملف المؤقت للتحميل.";
        return out;
    }

    uint8_t* buf = (uint8_t*)heap_alloc(65536);
    Sha256Ctx sha;
    sha256_init(&sha);
    uint64_t downloaded = 0;
    DWORD startTick = GetTickCount();
    DWORD lastTick = 0;
    bool dlOk = true;
    bool cancelled = false;
    DWORD netErr = 0;

    if (!buf) {
        dlOk = false;
    } else {
        for (;;) {
            if (cancelFn && cancelFn(cbCtx)) { cancelled = true; dlOk = false; break; }
            DWORD rd = 0;
            if (!WinHttpReadData(hReq, buf, 65536, &rd)) {
                netErr = GetLastError();
                dlOk = false;
                break;
            }
            if (rd == 0) break;
            DWORD wr = 0;
            if (!WriteFile(hPart, buf, rd, &wr, NULL) || wr != rd) { dlOk = false; break; }
            sha256_update(&sha, buf, rd);
            downloaded += rd;

            DWORD elapsed = GetTickCount() - startTick;
            if (onProg && (elapsed - lastTick >= 100u || (totalBytes > 0 && downloaded >= totalBytes))) {
                lastTick = elapsed;
                int pct = 0;
                if (totalBytes > 0) {
                    uint64_t p = u64_div(u64_mul(downloaded, 100ULL), totalBytes);
                    pct = p > 100 ? 100 : (int)p;
                }
                uint64_t bps = elapsed > 0 ? u64_div(u64_mul(downloaded, 1000ULL), (uint64_t)elapsed) : 0;
                onProg(downloaded, totalBytes, pct, bps, cbCtx);
            }
        }
        heap_free(buf);
    }

    if (dlOk) FlushFileBuffers(hPart);
    CloseHandle(hPart);
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    WinHttpCloseHandle(hSess);

    if (!dlOk) {
        DeleteFileW(partPath.c_str());
        if (cancelled) {
            out.errorCode = L"CANCELLED";
            out.errorMessage = L"تم إلغاء التحميل بواسطة المستخدم.";
        } else {
            out.errorCode = L"NETWORK_ERROR";
            out.tlsError = is_tls_winhttp_error(netErr, pu.isHttps);
            out.errorMessage = netErr ? format_winhttp_error_ar(netErr, pu.isHttps) : L"انقطع التحميل قبل اكتماله.";
        }
        return out;
    }

    WStr computedHash = sha256_final_hex(&sha);
    out.actualSha256 = computedHash;
    out.sizeBytes = downloaded;

    if (onStatus) onStatus(L"جاري التحقق الأمني من تطابق بصمة SHA-256 وقفل الملف...", cbCtx);

    if (wicmp(computedHash.c_str(), rel.sha256.c_str()) != 0) {
        DeleteFileW(partPath.c_str());
        out.errorCode = L"SHA256_MISMATCH";
        out.errorMessage = L"فشل التحقق الأمني (تضارب بصمة SHA-256)! الملف المحمّل تالف أو غير مطابق للبصمة الرسمية. تم حظر التشغيل وحذف الملف لحماية جهازك.";
        return out;
    }

    if (!MoveFileExW(partPath.c_str(), finalPath.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(partPath.c_str());
        out.errorCode = L"ERROR";
        out.errorMessage = L"تعذر نقل ملف التثبيت بعد التحقق منه.";
        return out;
    }

    // AUD-114: Re-verify SHA-256 directly through a held FILE_SHARE_READ handle
    WStr lockedHash, lockErr;
    bool lockCancelled = false;
    HANDLE hVerified = acquire_verified_read_lock(finalPath, rel.sha256, NULL, cancelFn, cbCtx, &lockedHash, &lockErr, &lockCancelled);
    if (hVerified == INVALID_HANDLE_VALUE) {
        DeleteFileW(finalPath.c_str());
        out.actualSha256 = lockedHash;
        out.errorCode = lockCancelled ? L"CANCELLED" : L"SHA256_MISMATCH";
        out.errorMessage = !lockErr.empty() ? lockErr : WStr(L"فشل التحقق النهائي من سلامة الملف بعد القفل الأمني (TOCTOU). تم حظر التشغيل وحذف الملف.");
        return out;
    }

    out.ok = true;
    out.verified = true;
    out.toctouLockVerified = true;
    out.actualSha256 = lockedHash;
    out.verifiedLock = hVerified;
    return out;
}

// ============================================================================
// Section 9: Native Win32 Arabic RTL GUI (Zero .NET, High-DPI Aware)
// ============================================================================

#define IDC_BTN_START   1001
#define IDC_BTN_RETRY   1002
#define IDC_BTN_CANCEL  1003
#define IDC_PROGRESS    1004
#define IDC_LBL_MODE    1005
#define IDC_LBL_STATUS  1006
#define IDC_LBL_DETAIL  1007
#define IDC_BTN_BROWSER 1008

#define WM_APP_UI_UPDATE    (WM_APP + 1)
#define WM_APP_ONLINE_DONE  (WM_APP + 2)
#define WM_APP_FINISH       (WM_APP + 3)
#define WM_APP_PROMPT       (WM_APP + 4)

struct UiUpdateMsg {
    WStr     status;
    WStr     detail;
    int      progress;
    COLORREF statusColor;
    bool     hasStatus;
    bool     hasDetail;
};

struct PromptReq {
    WStr text;
    WStr caption;
    UINT flags;
    int  result;
};

struct GuiState {
    HWND          hwnd;
    HWND          hModeVal;
    HWND          hStatus;
    HWND          hDetail;
    HWND          hProgress;
    HWND          hBtnStart;
    HWND          hBtnBrowser;
    HWND          hBtnRetry;
    HWND          hBtnCancel;
    HFONT         fTitle;
    HFONT         fSub;
    HFONT         fCardHead;
    HFONT         fBold;
    HFONT         fReg;
    HFONT         fSmall;
    HBRUSH        brBg;
    HBRUSH        brHeader;
    HBRUSH        brWhite;
    HBRUSH        brDecBg;
    HICON         hIconLarge;
    HICON         hIconSmall;
    COLORREF      statusColor;
    COLORREF      decBgColor;
    int           dpi;
    SystemProfile profile;
    WStr          manifestUrl;
    HANDLE        hOnlineDone;
    HANDLE        hVerifiedLock;
    volatile LONG isBusy;
    volatile LONG cancelReq;
    volatile LONG startupTlsFailed;

    GuiState()
        : hwnd(NULL), hModeVal(NULL), hStatus(NULL), hDetail(NULL), hProgress(NULL),
          hBtnStart(NULL), hBtnBrowser(NULL), hBtnRetry(NULL), hBtnCancel(NULL),
          fTitle(NULL), fSub(NULL), fCardHead(NULL), fBold(NULL), fReg(NULL), fSmall(NULL),
          brBg(NULL), brHeader(NULL), brWhite(NULL), brDecBg(NULL),
          hIconLarge(NULL), hIconSmall(NULL),
          statusColor(RGB(15, 23, 42)), decBgColor(RGB(236, 250, 245)), dpi(96),
          hOnlineDone(NULL), hVerifiedLock(INVALID_HANDLE_VALUE), isBusy(0), cancelReq(0), startupTlsFailed(0) {}

    int sc(int px) const { return (px * dpi + 48) / 96; }

    void release_lock() {
        if (hVerifiedLock != INVALID_HANDLE_VALUE) {
            CloseHandle(hVerifiedLock);
            hVerifiedLock = INVALID_HANDLE_VALUE;
        }
    }
};

static HFONT make_ui_font(int dpi, int pt10, int weight) {
    // pt10 is point size * 10 (e.g., 95 = 9.5pt)
    int height = -((pt10 * dpi + 360) / 720);
    HFONT f = CreateFontW(height, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET,
                          OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                          DEFAULT_PITCH | FF_DONTCARE, L"Segoe UI");
    if (!f) {
        f = CreateFontW(height, 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET,
                        OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                        DEFAULT_PITCH | FF_DONTCARE, L"Tahoma");
    }
    return f;
}

static WStr format_mode_detail(const SystemProfile& p) {
    if (wicmp(p.mode.c_str(), L"offline") == 0) {
        return p.modeLabel + L" — " + p.offlineFileName;
    }
    if (!p.onlineVersion.empty()) {
        if (p.onlinePreferredOverOffline && !p.offlineVersion.empty()) {
            return p.modeLabel + L" — v" + p.onlineVersion + L" (أحدث من المحلي v" + p.offlineVersion + L")";
        }
        return p.modeLabel + L" — v" + p.onlineVersion + L" (GitHub Releases — SHA-256)";
    }
    return p.modeLabel + L" (GitHub Releases — TLS 1.2 + SHA-256)";
}

static void gui_post_update(GuiState* g, LPCWSTR status, LPCWSTR detail, int pct, COLORREF color) {
    if (!g || !g->hwnd) return;
    UiUpdateMsg* m = new UiUpdateMsg();
    m->hasStatus = (status != NULL && *status != 0);
    if (m->hasStatus) m->status = status;
    m->hasDetail = (detail != NULL);
    if (m->hasDetail) m->detail = detail;
    m->progress = pct;
    m->statusColor = color;
    if (!PostMessageW(g->hwnd, WM_APP_UI_UPDATE, 0, (LPARAM)m)) delete m;
}

static int gui_prompt_sync(GuiState* g, const WStr& text, const WStr& caption, UINT flags) {
    if (!g || !g->hwnd) return IDCANCEL;
    PromptReq req;
    req.text = text;
    req.caption = caption;
    req.flags = flags | MB_RIGHT | MB_RTLREADING;
    req.result = IDCANCEL;
    SendMessageW(g->hwnd, WM_APP_PROMPT, 0, (LPARAM)&req);
    return req.result;
}

static bool gui_cancel_check(void* ctx) {
    GuiState* g = (GuiState*)ctx;
    return g && g->cancelReq != 0;
}

static void gui_status_cb(LPCWSTR status, void* ctx) {
    GuiState* g = (GuiState*)ctx;
    gui_post_update(g, status, L"", -1, RGB(13, 76, 92));
}

static void gui_hash_pct_cb(int pct, void* ctx) {
    GuiState* g = (GuiState*)ctx;
    WStr d = u64_to_wstr((uint64_t)pct) + L"%";
    gui_post_update(g, L"جاري التحقق من بصمة SHA-256 للملف المحلي...", d.c_str(), pct, RGB(13, 76, 92));
}

static void gui_dl_prog_cb(uint64_t dl, uint64_t total, int pct, uint64_t bps, void* ctx) {
    GuiState* g = (GuiState*)ctx;
    WStr dlMb = fmt_tenths(dl, 1024ULL * 1024ULL);
    WStr spMb = fmt_tenths(bps, 1024ULL * 1024ULL);
    WStr detail;
    if (total > 0) {
        WStr totMb = fmt_tenths(total, 1024ULL * 1024ULL);
        detail = dlMb + L" / " + totMb + L" MB (" + u64_to_wstr((uint64_t)pct) + L"%) — " + spMb + L" MB/s";
    } else {
        detail = dlMb + L" MB — " + spMb + L" MB/s";
    }
    gui_post_update(g, L"جاري تحميل ملف التثبيت الرسمي...", detail.c_str(), pct, RGB(13, 76, 92));
}

static DWORD __stdcall online_check_thread(LPVOID lp) {
    GuiState* g = (GuiState*)lp;
    WStr err;
    DWORD winErr = 0;
    ChannelReleaseInfo online = fetch_channel_from_manifest(g->manifestUrl, g->profile.channel, 6000, &err, &winErr);
    HWND hTarget = g->hwnd;
    if (!hTarget) {
        if (g->hOnlineDone) SetEvent(g->hOnlineDone);
        return 0;
    }
    bool switched = false;
    bool reachable = online.valid;
    if (reachable) {
        g->startupTlsFailed = 0;
        switched = apply_online_manifest_comparison(g->profile, online);
    } else if (is_tls_winhttp_error(winErr, parse_and_validate_url(g->manifestUrl).isHttps)) {
        g->startupTlsFailed = 1;
    }
    if (g->hOnlineDone) SetEvent(g->hOnlineDone);
    if (g->hwnd) {
        PostMessageW(g->hwnd, WM_APP_ONLINE_DONE, switched ? 1u : 0u, reachable ? 1L : 0L);
    }
    return 0;
}

static bool gui_prepare_safe_upgrade(GuiState* g, const WStr& channel, const WStr& targetVersion) {
    WStr dataDir = resolve_labryo_data_dir(WStr());
    if (!has_existing_database(dataDir)) return true;

    for (;;) {
        if (g->cancelReq) {
            gui_post_update(g, L"تم إلغاء التثبيت بواسطة المستخدم.", L"", 0, RGB(185, 28, 28));
            return false;
        }
        bool cancelled = false;
        bool quiesced = try_request_graceful_close(
            dataDir, 4500,
            [](LPCWSTR s, void* ctx) {
                gui_post_update((GuiState*)ctx, s, L"يتم انتظار إغلاق قاعدة البيانات بأمان...", 90, RGB(13, 76, 92));
            },
            gui_cancel_check, g, &cancelled);
        if (cancelled) {
            gui_post_update(g, L"تم إلغاء التثبيت بواسطة المستخدم.", L"", 0, RGB(185, 28, 28));
            return false;
        }
        if (quiesced) break;

        int choice = gui_prompt_sync(
            g,
            L"نظام Labryo LIMS ما زال يعمل حالياً وقاعدة البيانات قيد الاستخدام.\n\n"
            L"لحماية بيانات المختبر من التلف، يرجى إغلاق Labryo LIMS بشكل كامل من أيقونة شريط المهام (بجانب الساعة ◄ إغلاق كامل) ثم الضغط على «إعادة المحاولة».",
            L"إغلاق Labryo LIMS مطلوب قبل الترقية",
            MB_RETRYCANCEL | MB_ICONWARNING | MB_DEFBUTTON1);
        if (choice != IDRETRY) {
            gui_post_update(
                g,
                L"تم إيقاف الترقية لأن نظام Labryo LIMS ما زال قيد التشغيل.",
                L"أغلق النظام بشكل كامل من شريط المهام ثم أعد المحاولة لحماية قاعدة البيانات.",
                0, RGB(185, 28, 28));
            return false;
        }
    }

    PreBackupResult bk = create_pre_upgrade_safety_backup(
        dataDir, channel, targetVersion,
        [](LPCWSTR s, void* ctx) {
            gui_post_update((GuiState*)ctx, s, L"يتم حفظ نسخة أمان في مجلد backups\\pre_update_*...", 95, RGB(13, 76, 92));
        },
        gui_cancel_check, g);
    if (!bk.ok) {
        gui_post_update(
            g,
            bk.errorMessage.empty() ? L"تعذر إنشاء نسخة أمان لقاعدة البيانات قبل الترقية." : bk.errorMessage.c_str(),
            L"تم إيقاف التثبيت لحماية بيانات المختبر. تحقق من إغلاق البرنامج وتوفر مساحة كافية ثم أعد المحاولة.",
            0, RGB(185, 28, 28));
        return false;
    }
    return true;
}

static void gui_launch_verified_installer(GuiState* g, const WStr& exePath, HANDLE hLock) {
    WStr fn = path_get_filename(exePath);
    gui_post_update(g, L"تم التحقق بنجاح! جاري تشغيل معالج التثبيت الرسمي...", fn.c_str(), 100, RGB(22, 101, 52));
    g->release_lock();
    g->hVerifiedLock = hLock;

    WStr workDir = path_get_directory(exePath);
    SHELLEXECUTEINFOW sei;
    memset(&sei, 0, sizeof(sei));
    sei.cbSize = sizeof(sei);
    sei.fMask = SEE_MASK_NOASYNC;
    sei.hwnd = g->hwnd;
    sei.lpVerb = L"open";
    sei.lpFile = exePath.c_str();
    sei.lpDirectory = workDir.empty() ? NULL : workDir.c_str();
    sei.nShow = SW_SHOWNORMAL;

    if (ShellExecuteExW(&sei)) {
        PostMessageW(g->hwnd, WM_APP_FINISH, 1, 0);
    } else {
        g->release_lock();
        gui_post_update(
            g,
            L"تعذر تشغيل ملف التثبيت.",
            L"تأكد من الموافقة على صلاحيات المسؤول (UAC) ثم أعد المحاولة.",
            0, RGB(185, 28, 28));
        PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
    }
}

static DWORD __stdcall install_worker_thread(LPVOID lp) {
    GuiState* g = (GuiState*)lp;
    HANDLE pendingLock = INVALID_HANDLE_VALUE;
    g->release_lock();

    if (WaitForSingleObject(g->hOnlineDone, 0) != WAIT_OBJECT_0) {
        gui_post_update(g, L"جاري التحقق من توفر إصدار أحدث على الإنترنت...", L"", 5, RGB(13, 76, 92));
        WaitForSingleObject(g->hOnlineDone, 6500);
    }

    if (wicmp(g->profile.mode.c_str(), L"offline") == 0 && !g->profile.offlineFile.empty() && file_exists(g->profile.offlineFile.c_str())) {
        if (g->profile.offlineBlockedByRollout) {
            gui_post_update(
                g,
                g->profile.offlineRolloutReason.empty() ? L"تم إيقاف تثبيت هذا الإصدار مؤقتاً من قِبل الإدارة." : g->profile.offlineRolloutReason.c_str(),
                L"الإيقاف صادر من إدارة النظام لحماية بيانات المختبر.",
                0, RGB(185, 28, 28));
            PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
            return 0;
        }

        gui_post_update(g, CONST_OFFLINE_FOUND_AR, g->profile.offlineFileName.c_str(), 15, RGB(13, 76, 92));

        if (!g->profile.offlineSha256File.empty() && file_exists(g->profile.offlineSha256File.c_str())) {
            gui_post_update(g, L"جاري التحقق من سلامة ملف التثبيت المحلي وقفل الملف (SHA-256)...", g->profile.offlineFileName.c_str(), 20, RGB(13, 76, 92));
            HashVerifyResult vr = verify_file_with_sidecar(g->profile.offlineFile, g->profile.offlineSha256File, gui_hash_pct_cb, gui_cancel_check, g);
            if (!vr.verified) {
                vr.dispose_lock();
                gui_post_update(g, vr.errorMessage.c_str(), L"تم حظر التشغيل بسبب عدم تطابق بصمة التحقق الرقمية.", 0, RGB(185, 28, 28));
                PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
                return 0;
            }
            pendingLock = vr.verifiedLock;
        } else if (!g->profile.onlineSha256.empty() && !g->profile.offlineVersion.empty() &&
                   wicmp(g->profile.offlineVersion.c_str(), g->profile.onlineVersion.c_str()) == 0) {
            gui_post_update(g, L"جاري التحقق من الملف المحلي عبر البصمة الرسمية SHA-256...", g->profile.offlineFileName.c_str(), 20, RGB(13, 76, 92));
            HashVerifyResult vr = verify_file_with_expected_hash(g->profile.offlineFile, g->profile.onlineSha256, gui_hash_pct_cb, gui_cancel_check, g);
            if (!vr.verified) {
                vr.dispose_lock();
                gui_post_update(g, vr.errorMessage.c_str(), L"تم حظر التشغيل بسبب عدم تطابق الملف المحلي مع البصمة الرسمية.", 0, RGB(185, 28, 28));
                PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
                return 0;
            }
            pendingLock = vr.verifiedLock;
        } else {
            WStr warnText = WStr(L"تحذير أمني مهم:\n\n"
                                 L"لم يتم العثور على ملف التحقق الرقمي (.sha256) بجانب ملف التثبيت المحلي:\n") +
                            g->profile.offlineFileName +
                            L"\n\nلا يُنصح بمتابعة التثبيت بدون التحقق من سلامة الملف.\n"
                            L"لتثبيت آمن بالكامل، انسخ ملف (.sha256) المرافق إلى نفس الفلاشة أو اتصل بالإنترنت.\n\n"
                            L"هل تثق بهذا المصدر وتريد المتابعة على مسؤوليتك؟";
            int choice = gui_prompt_sync(g, warnText, L"تحذير أمني — غياب ملف التحقق (.sha256)", MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2);
            if (choice != IDYES) {
                gui_post_update(g, L"تم إيقاف التشغيل لعدم توفر ملف التحقق الرقمي (.sha256).",
                                L"انسخ ملف (.sha256) المرافق مع المثبّت أو اتصل بالإنترنت للتحقق الآمن.", 0, RGB(185, 28, 28));
                PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
                return 0;
            }
            WStr lockErr;
            pendingLock = acquire_read_lock_only(g->profile.offlineFile, &lockErr);
            if (pendingLock == INVALID_HANDLE_VALUE) {
                gui_post_update(g, lockErr.empty() ? L"تعذر قفل ملف التثبيت المحلي." : lockErr.c_str(),
                                L"تأكد من عدم فتح الملف ببرنامج آخر ثم أعد المحاولة.", 0, RGB(185, 28, 28));
                PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
                return 0;
            }
        }

        if (!gui_prepare_safe_upgrade(g, g->profile.channel, g->profile.offlineVersion)) {
            if (pendingLock != INVALID_HANDLE_VALUE) CloseHandle(pendingLock);
            PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
            return 0;
        }
        gui_launch_verified_installer(g, g->profile.offlineFile, pendingLock);
        return 0;
    }

    // Online Mode
    DownloadOutcome dl = download_and_verify(
        g->manifestUrl, g->profile.channel, WStr(), true,
        gui_dl_prog_cb, gui_status_cb, gui_cancel_check, g);
    if (!dl.ok || !dl.verified) {
        dl.dispose_lock();
        bool isRolloutBlocked = (wicmp(dl.errorCode.c_str(), L"ROLLOUT_PAUSED") == 0 ||
                                 wicmp(dl.errorCode.c_str(), L"VERSION_BLOCKED") == 0);
        bool offerBrowser = (!isRolloutBlocked && wicmp(dl.errorCode.c_str(), L"NETWORK_ERROR") == 0);
        LPCWSTR hint = isRolloutBlocked
            ? L"الإيقاف صادر من إدارة النظام عبر latest.json. حاول لاحقاً عند إتاحة الإصدار."
            : (dl.tlsError
                ? L"اضغط «التحميل عبر المتصفح» لتنزيل النسخة المناسبة بمتصفح الجهاز، أو استخدم فلاشة USB / تحديث KB3140245."
                : L"يمكنك الضغط على «التحميل عبر المتصفح» أو «إعادة المحاولة» أو استخدام نسخة USB بدون إنترنت.");
        gui_post_update(g, dl.errorMessage.empty() ? L"فشل تحميل ملف التثبيت." : dl.errorMessage.c_str(), hint, 0, RGB(185, 28, 28));
        PostMessageW(g->hwnd, WM_APP_FINISH, 0, offerBrowser ? 1L : 0L);
        return 0;
    }

    pendingLock = dl.verifiedLock;
    dl.verifiedLock = INVALID_HANDLE_VALUE;
    if (!gui_prepare_safe_upgrade(g, dl.channel, dl.version)) {
        if (pendingLock != INVALID_HANDLE_VALUE) CloseHandle(pendingLock);
        PostMessageW(g->hwnd, WM_APP_FINISH, 0, 0);
        return 0;
    }
    gui_launch_verified_installer(g, dl.savedPath, pendingLock);
    return 0;
}

static void draw_owner_button(const DRAWITEMSTRUCT* dis, GuiState* g) {
    HDC hdc = dis->hDC;
    RECT rc = dis->rcItem;
    bool disabled = (dis->itemState & ODS_DISABLED) != 0;
    bool pressed  = (dis->itemState & ODS_SELECTED) != 0;

    COLORREF bg = RGB(226, 232, 240);
    COLORREF fg = RGB(30, 41, 59);
    COLORREF bd = RGB(148, 163, 184);
    HFONT font  = g->fReg;

    if (dis->CtlID == IDC_BTN_START) {
        bg = disabled ? RGB(148, 163, 184) : (pressed ? RGB(10, 96, 82) : RGB(13, 122, 104));
        fg = RGB(255, 255, 255);
        bd = bg;
        font = g->fBold;
    } else if (dis->CtlID == IDC_BTN_BROWSER) {
        bg = disabled ? RGB(148, 163, 184) : (pressed ? RGB(30, 64, 175) : RGB(29, 78, 216));
        fg = RGB(255, 255, 255);
        bd = bg;
        font = g->fBold;
    } else if (dis->CtlID == IDC_BTN_RETRY) {
        bg = disabled ? RGB(241, 245, 249) : (pressed ? RGB(203, 213, 225) : RGB(226, 232, 240));
        fg = disabled ? RGB(148, 163, 184) : RGB(30, 41, 59);
        bd = RGB(148, 163, 184);
    } else if (dis->CtlID == IDC_BTN_CANCEL) {
        bg = pressed ? RGB(254, 226, 226) : RGB(255, 255, 255);
        fg = RGB(185, 28, 28);
        bd = RGB(248, 113, 113);
    }

    HBRUSH hbr = CreateSolidBrush(bg);
    HPEN hpen = CreatePen(PS_SOLID, 1, bd);
    HGDIOBJ oldB = SelectObject(hdc, hbr);
    HGDIOBJ oldP = SelectObject(hdc, hpen);
    RoundRect(hdc, rc.left, rc.top, rc.right, rc.bottom, g->sc(6), g->sc(6));
    SelectObject(hdc, oldB);
    SelectObject(hdc, oldP);
    DeleteObject(hbr);
    DeleteObject(hpen);

    WCHAR text[128];
    text[0] = 0;
    SendMessageW(dis->hwndItem, 0x000D /*WM_GETTEXT*/, 128, (LPARAM)text);
    HGDIOBJ oldF = SelectObject(hdc, font);
    SetBkMode(hdc, TRANSPARENT);
    SetTextColor(hdc, fg);
    DrawTextW(hdc, text, -1, &rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);
    SelectObject(hdc, oldF);
}

static void paint_main_window(HWND hwnd, GuiState* g) {
    PAINTSTRUCT ps;
    HDC hdc = BeginPaint(hwnd, &ps);

    // 1. Background
    RECT client = { 0, 0, g->sc(580), g->sc(512) };
    FillRect(hdc, &client, g->brBg);

    // 2. Top Teal Banner (RTL mirrored: x=0 is RIGHT edge!)
    RECT hdr = { 0, 0, g->sc(580), g->sc(86) };
    FillRect(hdc, &hdr, g->brHeader);
    if (g->hIconLarge) {
        DrawIconEx(hdc, g->sc(18), g->sc(19), g->hIconLarge, g->sc(48), g->sc(48), 0, NULL, DI_NORMAL);
    }
    SetBkMode(hdc, TRANSPARENT);
    HGDIOBJ oldF = SelectObject(hdc, g->fTitle);
    SetTextColor(hdc, RGB(255, 255, 255));
    RECT rTitle = { g->sc(78), g->sc(14), g->sc(564), g->sc(44) };
    DrawTextW(hdc, L"المثبّت الذكي لنظام \x200ELabryo LIMS\x200E", -1, &rTitle, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);

    SelectObject(hdc, g->fSub);
    SetTextColor(hdc, RGB(210, 236, 242));
    RECT rSub = { g->sc(78), g->sc(48), g->sc(564), g->sc(72) };
    DrawTextW(hdc, L"الكشف التلقائي لأفضل نسخة متوافقة مع جهازك (ويندوز 7 إلى 11)\x200F", -1, &rSub, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);

    // 3. System Diagnostics Card
    HPEN borderPen = CreatePen(PS_SOLID, 1, RGB(203, 213, 225));
    HGDIOBJ oldP = SelectObject(hdc, borderPen);
    HGDIOBJ oldB = SelectObject(hdc, g->brWhite);
    RoundRect(hdc, g->sc(20), g->sc(102), g->sc(560), g->sc(236), g->sc(8), g->sc(8));

    SelectObject(hdc, g->fCardHead);
    SetTextColor(hdc, RGB(15, 65, 80));
    RECT rSysH = { g->sc(34), g->sc(110), g->sc(546), g->sc(134) };
    DrawTextW(hdc, L"معلومات الجهاز المكتشفة تلقائياً", -1, &rSysH, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);

    WStr drvTrim = g->profile.systemDrive;
    if (!drvTrim.empty() && drvTrim[drvTrim.len() - 1] == L'\\') drvTrim = drvTrim.substr(0, drvTrim.len() - 1);
    WStr diskLabel = WStr(L"المساحة الحرة (") + drvTrim + L"):";
    WStr ramVal = g->profile.totalRamGbText + L" GB";
    WStr diskVal = g->profile.freeDiskGbText + L" GB";
    COLORREF diskCol = g->profile.freeDiskBytes < CONST_MIN_FREE_DISK_BYTES ? RGB(185, 28, 28) : RGB(22, 101, 52);

    LPCWSTR labels[4] = { L"نظام التشغيل:", L"المعمارية:", L"الذاكرة العشوائية (RAM):", diskLabel.c_str() };
    LPCWSTR values[4] = { g->profile.osName.c_str(), g->profile.arch.c_str(), ramVal.c_str(), diskVal.c_str() };
    COLORREF vcols[4] = { RGB(30, 41, 59), RGB(30, 41, 59), RGB(30, 41, 59), diskCol };
    for (int i = 0; i < 4; ++i) {
        int y = g->sc(140 + i * 24);
        SelectObject(hdc, g->fBold);
        SetTextColor(hdc, RGB(71, 85, 105));
        RECT rl = { g->sc(34), y, g->sc(214), y + g->sc(20) };
        DrawTextW(hdc, labels[i], -1, &rl, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);
        SelectObject(hdc, g->fReg);
        SetTextColor(hdc, vcols[i]);
        RECT rv = { g->sc(220), y, g->sc(546), y + g->sc(20) };
        DrawTextW(hdc, values[i], -1, &rv, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS | DT_RTLREADING);
    }

    // 4. Smart Decision Card
    SelectObject(hdc, g->brDecBg);
    RoundRect(hdc, g->sc(20), g->sc(248), g->sc(560), g->sc(340), g->sc(8), g->sc(8));

    SelectObject(hdc, g->fCardHead);
    SetTextColor(hdc, RGB(15, 65, 80));
    RECT rDecH = { g->sc(34), g->sc(256), g->sc(546), g->sc(280) };
    DrawTextW(hdc, L"قرار التثبيت الذكي", -1, &rDecH, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);

    WStr editionDetail;
    if (wicmp(g->profile.channel.c_str(), CONST_CH_MODERN) == 0) editionDetail = g->profile.editionLabel + L" — \x200EModern x64\x200E";
    else if (wicmp(g->profile.channel.c_str(), CONST_CH_WIN7X64) == 0) editionDetail = L"النسخة الحديثة لويندوز 7 و 8 — \x200EWin7/8 64-bit\x200E";
    else editionDetail = g->profile.editionLabel + L" — \x200EUniversal LTS 32-bit\x200E";

    SelectObject(hdc, g->fBold);
    SetTextColor(hdc, RGB(71, 85, 105));
    RECT rEdL = { g->sc(34), g->sc(286), g->sc(214), g->sc(306) };
    DrawTextW(hdc, L"النسخة المختارة:", -1, &rEdL, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);
    SelectObject(hdc, g->fReg);
    SetTextColor(hdc, RGB(13, 76, 92));
    RECT rEdV = { g->sc(220), g->sc(286), g->sc(546), g->sc(306) };
    DrawTextW(hdc, editionDetail.c_str(), -1, &rEdV, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS | DT_RTLREADING);

    SelectObject(hdc, g->fBold);
    SetTextColor(hdc, RGB(71, 85, 105));
    RECT rMdL = { g->sc(34), g->sc(312), g->sc(214), g->sc(332) };
    DrawTextW(hdc, L"وضع التثبيت:", -1, &rMdL, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_RTLREADING);

    SelectObject(hdc, oldB);
    SelectObject(hdc, oldP);
    SelectObject(hdc, oldF);
    DeleteObject(borderPen);

    EndPaint(hwnd, &ps);
}

static LRESULT __stdcall main_wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    GuiState* g = (GuiState*)GetWindowLongW(hwnd, GWLP_USERDATA);

    switch (msg) {
        case WM_PAINT:
            if (g) paint_main_window(hwnd, g);
            return 0;

        case WM_ERASEBKGND:
            return 1;

        case WM_CTLCOLORSTATIC: {
            if (!g) break;
            HDC hdc = (HDC)wp;
            HWND hCtrl = (HWND)lp;
            if (hCtrl == g->hModeVal) {
                SetTextColor(hdc, RGB(30, 64, 175));
                SetBkColor(hdc, g->decBgColor);
                return (LRESULT)g->brDecBg;
            }
            if (hCtrl == g->hStatus) {
                SetTextColor(hdc, g->statusColor);
                SetBkColor(hdc, RGB(245, 248, 250));
                return (LRESULT)g->brBg;
            }
            if (hCtrl == g->hDetail) {
                SetTextColor(hdc, RGB(71, 85, 105));
                SetBkColor(hdc, RGB(245, 248, 250));
                return (LRESULT)g->brBg;
            }
            break;
        }

        case WM_DRAWITEM:
            if (g && lp) {
                draw_owner_button((const DRAWITEMSTRUCT*)lp, g);
                return TRUE;
            }
            break;

        case WM_COMMAND: {
            if (!g) break;
            WORD id = LOWORD(wp);
            if ((id == IDC_BTN_START || id == IDC_BTN_RETRY) && HIWORD(wp) == BN_CLICKED) {
                if (g->isBusy) return 0;
                g->isBusy = 1;
                g->cancelReq = 0;
                EnableWindow(g->hBtnStart, FALSE);
                EnableWindow(g->hBtnBrowser, FALSE);
                EnableWindow(g->hBtnRetry, FALSE);
                SetWindowTextW(g->hBtnCancel, L"إلغاء التحميل");
                SendMessageW(g->hProgress, PBM_SETPOS, 0, 0);
                HANDLE ht = CreateThread(NULL, 0, install_worker_thread, g, 0, NULL);
                if (ht) CloseHandle(ht);
                return 0;
            }
            if (id == IDC_BTN_BROWSER && HIWORD(wp) == BN_CLICKED) {
                if (g->isBusy) return 0;
                if (g->profile.onlineRolloutBlocked) return 0;
                WStr url = resolve_browser_fallback_url(g->profile);
                ParsedUrl pu = parse_and_validate_url(url);
                if (!pu.valid || !pu.isHttps) {
                    MessageBoxW(hwnd, L"رابط التحميل الاحتياطي غير صالح.", L"تعذر فتح الرابط", MB_OK | MB_ICONERROR | MB_RIGHT | MB_RTLREADING);
                    return 0;
                }
                WStr fn = path_get_filename(pu.pathAndQuery);
                SHELLEXECUTEINFOW sei;
                memset(&sei, 0, sizeof(sei));
                sei.cbSize = sizeof(sei);
                sei.fMask = SEE_MASK_NOASYNC;
                sei.hwnd = hwnd;
                sei.lpVerb = L"open";
                sei.lpFile = url.c_str();
                sei.nShow = SW_SHOWNORMAL;
                if (ShellExecuteExW(&sei)) {
                    g->statusColor = RGB(22, 101, 52);
                    SetWindowTextW(g->hStatus, L"تم فتح رابط التحميل في المتصفح بنجاح — بعد اكتمال التنزيل شغّل الملف المحمّل لتثبيت Labryo LIMS.");
                    WStr det = fn.empty()
                        ? WStr(L"أكمل التنزيل من نافذة المتصفح ثم افتح ملف التثبيت.")
                        : (WStr(L"الملف المطلوب تشغيله بعد التحميل: \x200E") + fn + L"\x200E");
                    SetWindowTextW(g->hDetail, det.c_str());
                    InvalidateRect(g->hStatus, NULL, TRUE);
                    InvalidateRect(g->hDetail, NULL, TRUE);
                } else {
                    WStr msg = WStr(L"تعذر فتح المتصفح تلقائياً. يرجى نسخ الرابط التالي وفتحه في متصفح Chrome أو Edge:\n\n") + url;
                    MessageBoxW(hwnd, msg.c_str(), L"رابط التحميل المباشر — Labryo LIMS", MB_OK | MB_ICONWARNING | MB_RIGHT | MB_RTLREADING);
                }
                return 0;
            }
            if (id == IDC_BTN_CANCEL && HIWORD(wp) == BN_CLICKED) {
                if (g->isBusy) {
                    g->cancelReq = 1;
                    g->statusColor = RGB(180, 83, 9);
                    SetWindowTextW(g->hStatus, L"جاري إلغاء العملية...");
                    InvalidateRect(g->hStatus, NULL, TRUE);
                } else {
                    DestroyWindow(hwnd);
                }
                return 0;
            }
            break;
        }

        case WM_APP_UI_UPDATE: {
            UiUpdateMsg* m = (UiUpdateMsg*)lp;
            if (g && m) {
                if (m->hasStatus) {
                    g->statusColor = m->statusColor;
                    SetWindowTextW(g->hStatus, m->status.c_str());
                    InvalidateRect(g->hStatus, NULL, TRUE);
                }
                if (m->hasDetail) {
                    SetWindowTextW(g->hDetail, m->detail.c_str());
                    InvalidateRect(g->hDetail, NULL, TRUE);
                }
                if (m->progress >= 0) {
                    int cl = m->progress > 100 ? 100 : m->progress;
                    SendMessageW(g->hProgress, PBM_SETPOS, (WPARAM)cl, 0);
                }
            }
            delete m;
            return 0;
        }

        case WM_APP_ONLINE_DONE: {
            if (!g) return 0;
            bool switched = (wp != 0);
            bool reachable = (lp != 0);
            WStr md = format_mode_detail(g->profile);
            SetWindowTextW(g->hModeVal, md.c_str());
            if (!g->isBusy) {
                if (wicmp(g->profile.mode.c_str(), L"offline") == 0 && g->profile.offlineBlockedByRollout) {
                    g->statusColor = RGB(185, 28, 28);
                    SetWindowTextW(g->hStatus, g->profile.offlineRolloutReason.empty()
                        ? L"تم إيقاف تثبيت هذا الإصدار مؤقتاً من قِبل الإدارة." : g->profile.offlineRolloutReason.c_str());
                } else if (wicmp(g->profile.mode.c_str(), L"online") == 0 && g->profile.onlineRolloutBlocked) {
                    g->statusColor = RGB(185, 28, 28);
                    SetWindowTextW(g->hStatus, g->profile.onlineRolloutReason.empty()
                        ? L"تم إيقاف تثبيت هذا الإصدار مؤقتاً من قِبل الإدارة." : g->profile.onlineRolloutReason.c_str());
                } else if (switched) {
                    g->statusColor = RGB(22, 101, 52);
                    WStr s = WStr(L"تم اكتشاف إصدار أحدث (v") + g->profile.onlineVersion +
                             L") — سيتم تحميله بدل المحلي القديم (v" + g->profile.offlineVersion + L").";
                    SetWindowTextW(g->hStatus, s.c_str());
                } else if (wicmp(g->profile.mode.c_str(), L"offline") == 0) {
                    g->statusColor = RGB(15, 23, 42);
                    WStr s = (reachable && !g->profile.offlineVersion.empty())
                        ? (WStr(L"الملف المحلي مطابق لأحدث إصدار (v") + g->profile.offlineVersion + L") — وضع بدون إنترنت.")
                        : WStr(CONST_OFFLINE_FOUND_AR);
                    SetWindowTextW(g->hStatus, s.c_str());
                } else if (reachable && !g->profile.onlineVersion.empty()) {
                    g->statusColor = RGB(15, 23, 42);
                    WStr s = WStr(L"جاهز لتحميل أحدث إصدار (v") + g->profile.onlineVersion + L") والتحقق من سلامته عبر SHA-256.";
                    SetWindowTextW(g->hStatus, s.c_str());
                } else if (g->startupTlsFailed) {
                    g->statusColor = RGB(180, 83, 9);
                    SetWindowTextW(g->hStatus, L"هذا الجهاز (Windows 7) لا يدعم TLS 1.2 للتحميل المباشر — اضغط «التحميل عبر المتصفح» لتنزيل النسخة المناسبة فوراً.");
                    SetWindowTextW(g->hDetail, L"أو استخدم فلاشة USB أوفلاين / ثبّت تحديث ويندوز KB3140245 ثم أعد المحاولة.");
                    ShowWindow(g->hBtnBrowser, SW_SHOW);
                    EnableWindow(g->hBtnBrowser, TRUE);
                    InvalidateRect(g->hBtnBrowser, NULL, TRUE);
                    InvalidateRect(g->hDetail, NULL, TRUE);
                } else {
                    g->statusColor = RGB(15, 23, 42);
                    SetWindowTextW(g->hStatus, L"جاهز لتحميل النسخة المناسبة والتحقق من سلامتها عبر بصمة SHA-256.");
                }
                InvalidateRect(g->hStatus, NULL, TRUE);
            }
            return 0;
        }

        case WM_APP_FINISH: {
            if (!g) return 0;
            bool ok = (wp != 0);
            bool offerBrowser = (lp != 0);
            g->isBusy = 0;
            SetWindowTextW(g->hBtnCancel, L"إغلاق");
            if (ok) {
                EnableWindow(g->hBtnStart, FALSE);
                EnableWindow(g->hBtnBrowser, FALSE);
                EnableWindow(g->hBtnRetry, FALSE);
                SetWindowTextW(g->hDetail, L"تم تشغيل معالج التثبيت بنجاح. يمكنك إغلاق هذه النافذة.");
                InvalidateRect(g->hDetail, NULL, TRUE);
            } else {
                EnableWindow(g->hBtnStart, TRUE);
                EnableWindow(g->hBtnRetry, TRUE);
                if (offerBrowser && !g->profile.onlineRolloutBlocked) {
                    ShowWindow(g->hBtnBrowser, SW_SHOW);
                    EnableWindow(g->hBtnBrowser, TRUE);
                } else if (IsWindowVisible(g->hBtnBrowser)) {
                    EnableWindow(g->hBtnBrowser, !g->profile.onlineRolloutBlocked);
                }
            }
            InvalidateRect(g->hBtnStart, NULL, TRUE);
            InvalidateRect(g->hBtnBrowser, NULL, TRUE);
            InvalidateRect(g->hBtnRetry, NULL, TRUE);
            InvalidateRect(g->hBtnCancel, NULL, TRUE);
            return 0;
        }

        case WM_APP_PROMPT: {
            PromptReq* req = (PromptReq*)lp;
            if (req) {
                req->result = MessageBoxW(hwnd, req->text.c_str(), req->caption.c_str(), req->flags);
            }
            return 0;
        }

        case WM_CLOSE:
            if (g) {
                g->cancelReq = 1;
                g->release_lock();
            }
            DestroyWindow(hwnd);
            return 0;

        case WM_DESTROY:
            if (g) {
                g->hwnd = NULL;
                g->release_lock();
            }
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

static int run_gui(const SystemProfile& detected, const WStr& manifestUrl) {
    INITCOMMONCONTROLSEX icc;
    icc.dwSize = sizeof(icc);
    icc.dwICC = ICC_PROGRESS_CLASS;
    InitCommonControlsEx(&icc);

    HINSTANCE hInst = GetModuleHandleW(NULL);
    GuiState* g = new GuiState();
    g->profile = detected;
    g->manifestUrl = manifestUrl;
    g->hOnlineDone = CreateEventW(NULL, TRUE, FALSE, NULL);

    HDC screenDc = GetDC(NULL);
    if (screenDc) {
        g->dpi = GetDeviceCaps(screenDc, LOGPIXELSY);
        if (g->dpi < 96) g->dpi = 96;
        ReleaseDC(NULL, screenDc);
    }

    g->fTitle    = make_ui_font(g->dpi, 140, FW_BOLD);
    g->fSub      = make_ui_font(g->dpi, 92,  FW_NORMAL);
    g->fCardHead = make_ui_font(g->dpi, 98,  FW_BOLD);
    g->fBold     = make_ui_font(g->dpi, 92,  FW_BOLD);
    g->fReg      = make_ui_font(g->dpi, 92,  FW_NORMAL);
    g->fSmall    = make_ui_font(g->dpi, 88,  FW_NORMAL);

    g->brBg     = CreateSolidBrush(RGB(245, 248, 250));
    g->brHeader = CreateSolidBrush(RGB(13, 76, 92));
    g->brWhite  = CreateSolidBrush(RGB(255, 255, 255));
    g->decBgColor = (wicmp(detected.channel.c_str(), CONST_CH_MODERN) == 0)
        ? RGB(236, 250, 245)
        : (wicmp(detected.channel.c_str(), CONST_CH_WIN7X64) == 0 ? RGB(239, 246, 255) : RGB(254, 249, 235));
    g->brDecBg  = CreateSolidBrush(g->decBgColor);

    g->hIconLarge = (HICON)LoadImageW(hInst, (LPCWSTR)1, IMAGE_ICON, g->sc(48), g->sc(48), LR_DEFAULTCOLOR);
    g->hIconSmall = (HICON)LoadImageW(hInst, (LPCWSTR)1, IMAGE_ICON, g->sc(16), g->sc(16), LR_DEFAULTCOLOR);

    WNDCLASSEXW wc;
    memset(&wc, 0, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = main_wnd_proc;
    wc.hInstance = hInst;
    wc.hIcon = g->hIconLarge;
    wc.hIconSm = g->hIconSmall;
    wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
    wc.hbrBackground = g->brBg;
    wc.lpszClassName = L"LabryoSmartInstallerWndV2";
    RegisterClassExW(&wc);

    DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
    DWORD exStyle = WS_EX_LAYOUTRTL | WS_EX_APPWINDOW;
    RECT rc = { 0, 0, g->sc(580), g->sc(512) };
    AdjustWindowRectEx(&rc, style, FALSE, exStyle);
    int w = rc.right - rc.left;
    int h = rc.bottom - rc.top;
    int x = (GetSystemMetrics(SM_CXSCREEN) - w) / 2;
    int y = (GetSystemMetrics(SM_CYSCREEN) - h) / 2;

    HWND hwnd = CreateWindowExW(
        exStyle, wc.lpszClassName, L"المثبّت الذكي — Labryo LIMS",
        style, x, y, w, h, NULL, NULL, hInst, NULL);
    if (!hwnd) {
        delete g;
        return 1;
    }
    g->hwnd = hwnd;
    SetWindowLongW(hwnd, GWLP_USERDATA, (LONG)g);
    if (g->hIconLarge) SendMessageW(hwnd, WM_SETICON, ICON_BIG, (LPARAM)g->hIconLarge);
    if (g->hIconSmall) SendMessageW(hwnd, WM_SETICON, ICON_SMALL, (LPARAM)g->hIconSmall);

    WStr modeText = format_mode_detail(detected);
    g->hModeVal = CreateWindowExW(
        WS_EX_RTLREADING, L"STATIC", modeText.c_str(),
        WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX | SS_ENDELLIPSIS,
        g->sc(220), g->sc(312), g->sc(326), g->sc(20),
        hwnd, (HMENU)IDC_LBL_MODE, hInst, NULL);
    SendMessageW(g->hModeVal, WM_SETFONT, (WPARAM)g->fReg, TRUE);

    LPCWSTR initStatus = (wicmp(detected.mode.c_str(), L"offline") == 0)
        ? L"تم العثور على ملف محلي — جاري التحقق من توفر إصدار أحدث على الإنترنت..."
        : L"جاري التحقق من أحدث إصدار رسمي على GitHub Releases...";
    g->hStatus = CreateWindowExW(
        WS_EX_RTLREADING, L"STATIC", initStatus,
        WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
        g->sc(22), g->sc(350), g->sc(536), g->sc(44),
        hwnd, (HMENU)IDC_LBL_STATUS, hInst, NULL);
    SendMessageW(g->hStatus, WM_SETFONT, (WPARAM)g->fBold, TRUE);

    g->hProgress = CreateWindowExW(
        0, L"msctls_progress32", L"",
        WS_CHILD | WS_VISIBLE | PBS_SMOOTH,
        g->sc(20), g->sc(400), g->sc(540), g->sc(22),
        hwnd, (HMENU)IDC_PROGRESS, hInst, NULL);
    SendMessageW(g->hProgress, PBM_SETRANGE32, 0, 100);
    SendMessageW(g->hProgress, PBM_SETPOS, 0, 0);

    g->hDetail = CreateWindowExW(
        WS_EX_RTLREADING, L"STATIC", L"اضغط على «بدء التثبيت الآن» للمتابعة.",
        WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
        g->sc(22), g->sc(428), g->sc(536), g->sc(26),
        hwnd, (HMENU)IDC_LBL_DETAIL, hInst, NULL);
    SendMessageW(g->hDetail, WM_SETFONT, (WPARAM)g->fSmall, TRUE);

    // Owner-drawn modern flat buttons (in WS_EX_LAYOUTRTL, x=20 is right side!)
    g->hBtnStart = CreateWindowExW(
        0, L"BUTTON", L"بدء التثبيت الآن",
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_OWNERDRAW,
        g->sc(20), g->sc(462), g->sc(142), g->sc(34),
        hwnd, (HMENU)IDC_BTN_START, hInst, NULL);
    g->hBtnBrowser = CreateWindowExW(
        0, L"BUTTON", L"التحميل عبر المتصفح",
        WS_CHILD | WS_TABSTOP | BS_OWNERDRAW,
        g->sc(170), g->sc(462), g->sc(156), g->sc(34),
        hwnd, (HMENU)IDC_BTN_BROWSER, hInst, NULL);
    g->hBtnRetry = CreateWindowExW(
        0, L"BUTTON", L"إعادة المحاولة",
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_OWNERDRAW,
        g->sc(334), g->sc(462), g->sc(116), g->sc(34),
        hwnd, (HMENU)IDC_BTN_RETRY, hInst, NULL);
    EnableWindow(g->hBtnRetry, FALSE);
    g->hBtnCancel = CreateWindowExW(
        0, L"BUTTON", L"إلغاء",
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_OWNERDRAW,
        g->sc(458), g->sc(462), g->sc(102), g->sc(34),
        hwnd, (HMENU)IDC_BTN_CANCEL, hInst, NULL);

    ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);

    HANDLE hCheck = CreateThread(NULL, 0, online_check_thread, g, 0, NULL);
    if (hCheck) CloseHandle(hCheck);

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    g->release_lock();
    if (g->fTitle) DeleteObject(g->fTitle);
    if (g->fSub) DeleteObject(g->fSub);
    if (g->fCardHead) DeleteObject(g->fCardHead);
    if (g->fBold) DeleteObject(g->fBold);
    if (g->fReg) DeleteObject(g->fReg);
    if (g->fSmall) DeleteObject(g->fSmall);
    if (g->brBg) DeleteObject(g->brBg);
    if (g->brHeader) DeleteObject(g->brHeader);
    if (g->brWhite) DeleteObject(g->brWhite);
    if (g->brDecBg) DeleteObject(g->brDecBg);
    // Process exits immediately via ExitProcess; keep `g` alive until process termination
    // to eliminate any shutdown race with an in-flight background WinHTTP request.
    return 0;
}

// ============================================================================
// Section 10: CLI Argument Parser, JSON Serializers, and Entrypoint
// ============================================================================

struct FlagKV { WStr key; WStr val; };

static Vec<FlagKV> parse_cli_flags(int argc, LPWSTR* argv) {
    Vec<FlagKV> out;
    for (int i = 1; i < argc; ++i) {
        WStr raw(argv[i]);
        if (raw.empty() || raw[0] != L'-') continue;
        size_t s = 0;
        while (s < raw.len() && raw[s] == L'-') ++s;
        WStr trimmed = raw.substr(s);
        int eq = trimmed.find(L'=');
        FlagKV kv;
        if (eq > 0) {
            kv.key = trimmed.substr(0, (size_t)eq).trim();
            WStr v = trimmed.substr((size_t)(eq + 1)).trim();
            if (v.len() >= 2 && v[0] == L'"' && v[v.len() - 1] == L'"') v = v.substr(1, v.len() - 2);
            kv.val = v;
        } else {
            kv.key = trimmed.trim();
            if (i + 1 < argc && argv[i + 1][0] != L'-') {
                WStr v(argv[++i]);
                v = v.trim();
                if (v.len() >= 2 && v[0] == L'"' && v[v.len() - 1] == L'"') v = v.substr(1, v.len() - 2);
                kv.val = v;
            } else {
                kv.val = L"true";
            }
        }
        out.push(kv);
    }
    return out;
}

static bool has_flag(const Vec<FlagKV>& f, LPCWSTR key) {
    for (size_t i = 0; i < f.len(); ++i) if (wicmp(f[i].key.c_str(), key) == 0) return true;
    return false;
}

static WStr get_flag(const Vec<FlagKV>& f, LPCWSTR key, LPCWSTR defVal = L"") {
    for (size_t i = 0; i < f.len(); ++i) if (wicmp(f[i].key.c_str(), key) == 0) return f[i].val;
    return WStr(defVal);
}

static int get_int_flag(const Vec<FlagKV>& f, LPCWSTR key, int defVal) {
    if (!has_flag(f, key)) return defVal;
    int64_t v = 0;
    if (parse_i64(get_flag(f, key), &v)) return (int)v;
    return defVal;
}

static bool get_bool_flag(const Vec<FlagKV>& f, LPCWSTR key, bool defVal) {
    if (!has_flag(f, key)) return defVal;
    WStr v = get_flag(f, key).trim();
    if (wcmp(v.c_str(), L"1") == 0 || wicmp(v.c_str(), L"true") == 0 || wicmp(v.c_str(), L"yes") == 0) return true;
    if (wcmp(v.c_str(), L"0") == 0 || wicmp(v.c_str(), L"false") == 0 || wicmp(v.c_str(), L"no") == 0) return false;
    return defVal;
}

static JsonVal* profile_to_json(const SystemProfile& p, const WStr& manifestUrl, bool tls12Enabled) {
    JsonVal* d = JsonVal::make_obj();
    d->set(L"simulated", JsonVal::make_bool(p.simulated));
    d->set(L"osMajor", JsonVal::make_int(p.osMajor));
    d->set(L"osMinor", JsonVal::make_int(p.osMinor));
    d->set(L"osBuild", JsonVal::make_int(p.osBuild));
    d->set(L"servicePack", JsonVal::make_str(p.servicePack));
    d->set(L"osName", JsonVal::make_str(p.osName));
    d->set(L"is64BitOS", JsonVal::make_bool(p.is64BitOS));
    d->set(L"arch", JsonVal::make_str(p.arch));
    d->set(L"totalRamBytes", JsonVal::make_int((int64_t)p.totalRamBytes));
    d->set(L"totalRamGb", JsonVal::make_rawnum(p.totalRamGbText));
    d->set(L"freeDiskBytes", JsonVal::make_int((int64_t)p.freeDiskBytes));
    d->set(L"freeDiskGb", JsonVal::make_rawnum(p.freeDiskGbText));
    d->set(L"systemDrive", JsonVal::make_str(p.systemDrive));
    d->set(L"channel", JsonVal::make_str(p.channel));
    d->set(L"editionLabel", JsonVal::make_str(p.editionLabel));
    d->set(L"mode", JsonVal::make_str(p.mode));
    d->set(L"modeLabel", JsonVal::make_str(p.modeLabel));
    d->set(L"usbDir", JsonVal::make_str(p.usbDir));
    d->set(L"offlineFile", JsonVal::make_str_or_null(p.offlineFile, !p.offlineFile.empty()));
    d->set(L"offlineFileName", JsonVal::make_str_or_null(p.offlineFileName, !p.offlineFileName.empty()));
    d->set(L"offlineVersion", JsonVal::make_str_or_null(p.offlineVersion, !p.offlineVersion.empty()));
    d->set(L"offlineSha256File", JsonVal::make_str_or_null(p.offlineSha256File, !p.offlineSha256File.empty()));
    d->set(L"offlineCandidateCount", JsonVal::make_int(p.offlineCandidateCount));
    d->set(L"onlineVersion", JsonVal::make_str_or_null(p.onlineVersion, !p.onlineVersion.empty()));
    d->set(L"onlineFilename", JsonVal::make_str_or_null(p.onlineFilename, !p.onlineFilename.empty()));
    d->set(L"onlinePreferredOverOffline", JsonVal::make_bool(p.onlinePreferredOverOffline));
    d->set(L"onlineRolloutBlocked", JsonVal::make_bool(p.onlineRolloutBlocked));
    d->set(L"onlineRolloutErrorCode", JsonVal::make_str_or_null(p.onlineRolloutErrorCode, !p.onlineRolloutErrorCode.empty()));
    d->set(L"onlineRolloutReason", JsonVal::make_str_or_null(p.onlineRolloutReason, !p.onlineRolloutReason.empty()));
    d->set(L"offlineBlockedByRollout", JsonVal::make_bool(p.offlineBlockedByRollout));
    d->set(L"offlineRolloutReason", JsonVal::make_str_or_null(p.offlineRolloutReason, !p.offlineRolloutReason.empty()));
    d->set(L"manifestUrl", JsonVal::make_str(manifestUrl));
    d->set(L"browserFallbackUrl", JsonVal::make_str(resolve_browser_fallback_url(p)));
    d->set(L"tls12Enabled", JsonVal::make_bool(tls12Enabled));
    return d;
}

static int app_main() {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    Vec<FlagKV> flags = argv ? parse_cli_flags(argc, argv) : Vec<FlagKV>();
    if (argv) LocalFree(argv);

    bool tls12Enabled = probe_tls12_support();
    bool isInspect    = has_flag(flags, L"inspect-json");
    bool isTestDec    = has_flag(flags, L"test-decision");
    bool isTestDl     = has_flag(flags, L"test-verify-download");
    bool isTestLock   = has_flag(flags, L"test-toctou-lock");
    bool isTestBackup = has_flag(flags, L"test-pre-backup");
    bool isHelp       = has_flag(flags, L"help") || has_flag(flags, L"h");

    WStr manifestUrl  = get_flag(flags, L"manifest-url");
    if (manifestUrl.empty()) manifestUrl = CONST_DEFAULT_MANIFEST_URL;
    WStr usbDir       = get_flag(flags, L"usb-dir");
    WStr downloadDir  = get_flag(flags, L"download-dir");
    bool checkOnline  = has_flag(flags, L"check-online");

    if (isHelp || isInspect || isTestDec || isTestDl || isTestLock || isTestBackup) {
        ensure_console_attached_for_cli();
    }

    if (isHelp) {
        write_utf8_stdout(
            L"Labryo LIMS Smart Installer v2.0 (Native Win32 x86 — Zero .NET) CLI Options:\n"
            L"  --inspect-json [--usb-dir=<dir>] [--manifest-url=<url>] [--check-online]\n"
            L"  --test-decision --os-major=<N> --os-minor=<N> [--os-build=<N>] --is64=<true|false> [--usb-dir=<dir>] [--verify-offline] [--check-online --manifest-url=<url>]\n"
            L"  --test-verify-download --manifest-url=<url> [--os-major=<N> --os-minor=<N> --is64=<true|false>] [--download-dir=<dir>] [--no-cache]\n"
            L"  --test-toctou-lock --target-file=<path> --expected-sha256=<hex>\n"
            L"  --test-pre-backup --data-dir=<dir> [--channel=<modern|win7x64|legacy>] [--target-version=<ver>]\n");
        return 0;
    }

    if (isTestLock) {
        WStr targetFile = get_flag(flags, L"target-file");
        WStr expectedSha = get_flag(flags, L"expected-sha256");
        WStr actualSha, lockErr;
        bool cancelled = false;
        bool writeBlocked = false, deleteBlocked = false, readAllowed = false;

        HANDLE held = acquire_verified_read_lock(targetFile, expectedSha, NULL, NULL, NULL, &actualSha, &lockErr, &cancelled);
        if (held != INVALID_HANDLE_VALUE) {
            HANDLE hw = CreateFileW(targetFile.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
            if (hw == INVALID_HANDLE_VALUE) writeBlocked = true;
            else { writeBlocked = false; CloseHandle(hw); }

            deleteBlocked = (DeleteFileW(targetFile.c_str()) == 0);

            HANDLE hr = CreateFileW(targetFile.c_str(), GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
            if (hr != INVALID_HANDLE_VALUE) {
                LARGE_INTEGER sz; sz.QuadPart = -1;
                readAllowed = (GetFileSizeEx(hr, &sz) && sz.QuadPart >= 0);
                CloseHandle(hr);
            }
            CloseHandle(held);
        }

        bool allOk = (held != INVALID_HANDLE_VALUE) && writeBlocked && deleteBlocked && readAllowed;
        JsonVal* p = JsonVal::make_obj();
        p->set(L"ok", JsonVal::make_bool(allOk));
        p->set(L"verified", JsonVal::make_bool(held != INVALID_HANDLE_VALUE));
        p->set(L"actualSha256", JsonVal::make_str_or_null(actualSha, !actualSha.empty()));
        p->set(L"expectedSha256", JsonVal::make_str_or_null(expectedSha, !expectedSha.empty()));
        p->set(L"writeBlockedWhileLocked", JsonVal::make_bool(writeBlocked));
        p->set(L"deleteBlockedWhileLocked", JsonVal::make_bool(deleteBlocked));
        p->set(L"concurrentReadAllowed", JsonVal::make_bool(readAllowed));
        p->set(L"error", JsonVal::make_str_or_null(lockErr, !lockErr.empty()));
        write_utf8_stdout(json_stringify(p) + L"\n");
        delete p;
        return allOk ? 0 : 2;
    }

    if (isTestBackup) {
        WStr dataDir = resolve_labryo_data_dir(get_flag(flags, L"data-dir"));
        WStr ch = get_flag(flags, L"channel", CONST_CH_MODERN);
        if (ch.empty()) ch = CONST_CH_MODERN;
        WStr tver = get_flag(flags, L"target-version", L"2.5.5");

        PreBackupResult b = create_pre_upgrade_safety_backup(dataDir, ch, tver, NULL, NULL, NULL);
        JsonVal* p = JsonVal::make_obj();
        p->set(L"ok", JsonVal::make_bool(b.ok));
        p->set(L"skippedFreshInstall", JsonVal::make_bool(b.skippedFreshInstall));
        p->set(L"errorCode", JsonVal::make_str_or_null(b.errorCode, !b.errorCode.empty()));
        p->set(L"error", JsonVal::make_str_or_null(b.errorMessage, !b.errorMessage.empty()));
        p->set(L"lockedPid", JsonVal::make_int(b.lockedPid));
        p->set(L"snapshotId", JsonVal::make_str_or_null(b.snapshotId, !b.snapshotId.empty()));
        p->set(L"backupsDir", JsonVal::make_str_or_null(b.backupsDir, !b.backupsDir.empty()));
        p->set(L"manifestPath", JsonVal::make_str_or_null(b.manifestPath, !b.manifestPath.empty()));
        p->set(L"copiedFiles", JsonVal::make_int(b.copiedFiles));
        p->set(L"totalBytes", JsonVal::make_int((int64_t)b.totalBytes));
        write_utf8_stdout(json_stringify(p) + L"\n");
        delete p;
        if (b.ok) return 0;
        return wicmp(b.errorCode.c_str(), L"DB_LOCK_HELD") == 0 ? 4 : 1;
    }

    if (isInspect) {
        SystemProfile host = detect_current_host(usbDir);
        if (checkOnline) {
            WStr err;
            ChannelReleaseInfo online = fetch_channel_from_manifest(manifestUrl, host.channel, 6000, &err);
            apply_online_manifest_comparison(host, online);
        }
        JsonVal* p = profile_to_json(host, manifestUrl, tls12Enabled);
        write_utf8_stdout(json_stringify(p) + L"\n");
        delete p;
        return 0;
    }

    if (isTestDec) {
        int major = get_int_flag(flags, L"os-major", 10);
        int minor = get_int_flag(flags, L"os-minor", 0);
        int build = get_int_flag(flags, L"os-build", major >= 10 ? 19045 : 7601);
        bool is64 = get_bool_flag(flags, L"is64", true);

        SystemProfile sim = build_simulated_profile(major, minor, build, is64, usbDir);
        if (checkOnline) {
            WStr err;
            ChannelReleaseInfo online = fetch_channel_from_manifest(manifestUrl, sim.channel, 6000, &err);
            apply_online_manifest_comparison(sim, online);
        }
        JsonVal* p = profile_to_json(sim, manifestUrl, tls12Enabled);

        if (has_flag(flags, L"verify-offline") && !sim.offlineFile.empty()) {
            HashVerifyResult vr;
            if (!sim.offlineSha256File.empty() && file_exists(sim.offlineSha256File.c_str())) {
                vr = verify_file_with_sidecar(sim.offlineFile, sim.offlineSha256File, NULL, NULL, NULL);
            } else if (!sim.onlineSha256.empty() && !sim.offlineVersion.empty() &&
                       wicmp(sim.offlineVersion.c_str(), sim.onlineVersion.c_str()) == 0) {
                vr = verify_file_with_expected_hash(sim.offlineFile, sim.onlineSha256, NULL, NULL, NULL);
            } else {
                vr = verify_file_with_sidecar(sim.offlineFile, WStr(), NULL, NULL, NULL);
            }
            vr.dispose_lock();
            p->set(L"offlineHashVerified", JsonVal::make_bool(vr.verified));
            p->set(L"offlineSha256Missing", JsonVal::make_bool(vr.missingSidecar));
            p->set(L"expectedSha256", JsonVal::make_str_or_null(vr.expectedSha256, !vr.expectedSha256.empty()));
            p->set(L"actualSha256", JsonVal::make_str_or_null(vr.actualSha256, !vr.actualSha256.empty()));
            p->set(L"offlineHashError", JsonVal::make_str_or_null(vr.errorMessage, !vr.errorMessage.empty()));
            write_utf8_stdout(json_stringify(p) + L"\n");
            delete p;
            return vr.verified ? 0 : 2;
        }

        write_utf8_stdout(json_stringify(p) + L"\n");
        delete p;
        return 0;
    }

    if (isTestDl) {
        WStr channel;
        if (has_flag(flags, L"os-major") || has_flag(flags, L"is64")) {
            int major = get_int_flag(flags, L"os-major", 10);
            bool is64 = get_bool_flag(flags, L"is64", true);
            channel = select_channel(major, is64);
        } else if (has_flag(flags, L"channel") && !get_flag(flags, L"channel").empty()) {
            channel = get_flag(flags, L"channel").to_lower_ascii();
        } else {
            channel = detect_current_host(usbDir).channel;
        }

        bool allowCache = !has_flag(flags, L"no-cache");
        DownloadOutcome o = download_and_verify(manifestUrl, channel, downloadDir, allowCache, NULL, NULL, NULL, NULL);
        o.dispose_lock();

        JsonVal* r = JsonVal::make_obj();
        r->set(L"ok", JsonVal::make_bool(o.ok));
        r->set(L"verified", JsonVal::make_bool(o.verified));
        r->set(L"usedCache", JsonVal::make_bool(o.usedCache));
        r->set(L"aclHardened", JsonVal::make_bool(o.aclHardened));
        r->set(L"toctouLockVerified", JsonVal::make_bool(o.toctouLockVerified));
        r->set(L"errorCode", JsonVal::make_str_or_null(o.errorCode, !o.errorCode.empty()));
        r->set(L"error", JsonVal::make_str_or_null(o.errorMessage, !o.errorMessage.empty()));
        r->set(L"channel", JsonVal::make_str_or_null(o.channel, !o.channel.empty()));
        r->set(L"version", JsonVal::make_str_or_null(o.version, !o.version.empty()));
        r->set(L"filename", JsonVal::make_str_or_null(o.filename, !o.filename.empty()));
        r->set(L"downloadUrl", JsonVal::make_str_or_null(o.downloadUrl, !o.downloadUrl.empty()));
        r->set(L"savedPath", JsonVal::make_str_or_null(o.savedPath, !o.savedPath.empty()));
        r->set(L"expectedSha256", JsonVal::make_str_or_null(o.expectedSha256, !o.expectedSha256.empty()));
        r->set(L"actualSha256", JsonVal::make_str_or_null(o.actualSha256, !o.actualSha256.empty()));
        r->set(L"sizeBytes", JsonVal::make_int((int64_t)o.sizeBytes));
        r->set(L"tlsError", JsonVal::make_bool(o.tlsError));
        r->set(L"tls12Enabled", JsonVal::make_bool(tls12Enabled));
        write_utf8_stdout(json_stringify(r) + L"\n");
        delete r;

        if (o.ok && o.verified) return 0;
        if (wicmp(o.errorCode.c_str(), L"SHA256_MISMATCH") == 0) return 2;
        if (wicmp(o.errorCode.c_str(), L"ROLLOUT_PAUSED") == 0 || wicmp(o.errorCode.c_str(), L"VERSION_BLOCKED") == 0) return 3;
        return 1;
    }

    SystemProfile detected = detect_current_host(usbDir);
    return run_gui(detected, manifestUrl);
}

extern "C" void __stdcall wWinMainCRTStartup() {
    int code = app_main();
    ExitProcess((UINT)code);
}
