package agent

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"testing"
	"time"

	"github.com/creack/pty"
	"github.com/gorilla/websocket"
)

type pipeListener struct {
	ch     chan net.Conn
	closed chan struct{}
}

func (l *pipeListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.ch:
		return c, nil
	case <-l.closed:
		return nil, net.ErrClosed
	}
}

func (l *pipeListener) Close() error {
	select {
	case <-l.closed:
	default:
		close(l.closed)
	}
	return nil
}

func (l *pipeListener) Addr() net.Addr {
	return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 0}
}

func newInMemoryWSPair(t *testing.T) (serverConn, clientConn *websocket.Conn) {
	t.Helper()
	sPipe, cPipe := net.Pipe()
	ln := &pipeListener{ch: make(chan net.Conn, 1), closed: make(chan struct{})}
	ln.ch <- sPipe

	srvConnCh := make(chan *websocket.Conn, 1)
	srv := &http.Server{
		ReadHeaderTimeout: 5 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			c, err := upgrader.Upgrade(w, r, nil)
			if err == nil {
				srvConnCh <- c
			}
		}),
	}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, net.ErrClosed) {
			t.Logf("pipe server: %v", err)
		}
	}()
	t.Cleanup(func() {
		_ = ln.Close()
		_ = srv.Close()
	})

	dialer := websocket.Dialer{
		NetDialContext: func(_ context.Context, _, _ string) (net.Conn, error) {
			return cPipe, nil
		},
	}
	client, resp, err := dialer.Dial("ws://pipe.local/ws", nil)
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		t.Fatalf("dial in-memory ws: %v", err)
	}
	server := <-srvConnCh
	return server, client
}

// TestBridgePTYSessionUnblocksOnBothExitDirections guards CORN-17 #20:
//  1. Client disconnect while PTY child is idle must terminate the child,
//     unblock ptmx.Read, reap the process, and return promptly.
//  2. Child exiting on its own must close the WebSocket so conn.ReadMessage
//     returns promptly instead of waiting indefinitely.
func TestBridgePTYSessionUnblocksOnBothExitDirections(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("PTY test requires unix")
	}

	t.Run("client disconnect kills idle child", func(t *testing.T) {
		srvConn, cliConn := newInMemoryWSPair(t)
		cmd := exec.Command("sh", "-c", "sleep 30")
		ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: 24, Cols: 80})
		if err != nil {
			t.Fatalf("pty.StartWithSize: %v", err)
		}

		exited := make(chan struct{})
		go func() {
			defer close(exited)
			bridgePTYSession(srvConn, ptmx, cmd)
		}()

		time.Sleep(50 * time.Millisecond)
		_ = cliConn.Close()

		select {
		case <-exited:
		case <-time.After(3 * time.Second):
			t.Fatal("bridgePTYSession hung after client disconnect with idle PTY")
		}
		if cmd.ProcessState == nil {
			t.Fatal("expected child process to be reaped via cmd.Wait()")
		}
	})

	t.Run("child early exit closes idle websocket", func(t *testing.T) {
		srvConn, cliConn := newInMemoryWSPair(t)
		defer cliConn.Close()

		cmd := exec.Command("sh", "-c", "exit 0")
		ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: 24, Cols: 80})
		if err != nil {
			t.Fatalf("pty.StartWithSize: %v", err)
		}

		exited := make(chan struct{})
		go func() {
			defer close(exited)
			bridgePTYSession(srvConn, ptmx, cmd)
		}()

		select {
		case <-exited:
		case <-time.After(3 * time.Second):
			t.Fatal("bridgePTYSession hung after child process exited early")
		}
		if cmd.ProcessState == nil {
			t.Fatal("expected child process to be reaped via cmd.Wait()")
		}
	})
}
