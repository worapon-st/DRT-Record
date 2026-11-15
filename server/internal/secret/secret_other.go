//go:build !windows

package secret

// shortcut: no OS keystore off Windows (the app targets Windows); the blob is stored as-is
// and protected only by the app-data directory's file permissions.
func Protect(plain []byte) ([]byte, error) { return append([]byte(nil), plain...), nil }
func Unprotect(enc []byte) ([]byte, error) { return append([]byte(nil), enc...), nil }
