//go:build linux

package system

import (
	"syscall"
	"testing"
)

// restart.go spells the restart signal as a number so the windows build
// compiles; on Linux it has to stay the real SIGUSR1 the entrypoint traps.
func TestSigUSR1IsSIGUSR1(t *testing.T) {
	if sigUSR1 != syscall.SIGUSR1 {
		t.Fatalf("sigUSR1 = %d, want syscall.SIGUSR1 = %d", sigUSR1, syscall.SIGUSR1)
	}
}
