package system

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime/debug"
	"testing"
	"time"

	_ "github.com/cornworld/vanblog/pb_migrations"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

// currentGCPercent reads the GC target percent via a round-trip, restoring it
// immediately. This is the same trick newMetricsCollector uses; debug exposes
// no side-effect-free getter.
func currentGCPercent() int {
	prev := debug.SetGCPercent(-1)
	debug.SetGCPercent(prev)
	return prev
}

// Regression: readSample used to call debug.SetGCPercent(-1) per sample, which
// DISABLES the GC (GOGC=off) as a side effect. Polled every 30s, this kept the
// GC off for the process lifetime, so garbage piled up until the cgroup limit
// OOM-killed the container. Sampling must never change runtime GC knobs.
func TestReadSampleDoesNotDisableGC(t *testing.T) {
	before := currentGCPercent()
	if before < 0 {
		t.Skipf("GC already disabled outside this test (percent=%d)", before)
	}

	mc := &metricsCollector{goGC: before}
	for i := range 3 {
		s := mc.readSample("")
		if s.GoGC != before {
			t.Errorf("sample %d: gogc = %d, want %d (value captured at startup)", i, s.GoGC, before)
		}
	}

	if after := currentGCPercent(); after != before {
		t.Fatalf("readSample changed GC percent: before=%d after=%d (GC disabled: %v)", before, after, after < 0)
	}
}

// newMetricsCollector must leave the GC percent unchanged after its one-shot
// round-trip read, and report that value in samples.
func TestNewMetricsCollectorPreservesGCPercent(t *testing.T) {
	before := currentGCPercent()
	if before < 0 {
		t.Skipf("GC already disabled outside this test (percent=%d)", before)
	}

	mc := newMetricsCollector(nil)
	if mc.goGC != before {
		t.Errorf("collector goGC = %d, want %d", mc.goGC, before)
	}
	if after := currentGCPercent(); after != before {
		t.Fatalf("constructor changed GC percent: before=%d after=%d", before, after)
	}
}

// TestHandleMetricsCrossDayOrder guards CORN-17 #40: yesterday's samples must
// precede today's samples so slicing the trailing `limit` returns today's newest
// entries instead of yesterday's.
func TestHandleMetricsCrossDayOrder(t *testing.T) {
	tmpDir := t.TempDir()
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: tmpDir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("Bootstrap: %v", err)
	}
	if err := app.RunAppMigrations(); err != nil {
		t.Fatalf("Migrations: %v", err)
	}

	now := time.Now().UTC()
	yestFile := filepath.Join(app.DataDir(), metricsFilePrefix+now.AddDate(0, 0, -1).Format(metricsDateFormat)+metricsFileSuffix)
	todayFile := filepath.Join(app.DataDir(), metricsFilePrefix+now.Format(metricsDateFormat)+metricsFileSuffix)

	writeSamples := func(path string, events ...string) {
		var lines []byte
		for _, ev := range events {
			b, _ := json.Marshal(sample{Event: ev})
			lines = append(lines, b...)
			lines = append(lines, '\n')
		}
		if err := os.WriteFile(path, lines, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	writeSamples(yestFile, "yest-1", "yest-2", "yest-3")
	writeSamples(todayFile, "today-1", "today-2")

	usersCol, _ := app.FindCollectionByNameOrId("users")
	adminUser := core.NewRecord(usersCol)
	adminUser.Set("role", "admin")

	mgr := &Manager{app: app, collector: newMetricsCollector(app)}
	rec := httptest.NewRecorder()
	ev := &core.RequestEvent{
		App:      app,
		Auth:     adminUser,
		Request:  httptest.NewRequest(http.MethodGet, "/api/vanblog/system/metrics?limit=2", nil),
		Response: rec,
	}
	if err := mgr.handleMetrics(ev); err != nil {
		t.Fatalf("handleMetrics: %v", err)
	}
	var resp struct {
		Samples []sample `json:"samples"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(resp.Samples) != 2 || resp.Samples[0].Event != "today-1" || resp.Samples[1].Event != "today-2" {
		t.Fatalf("samples = %+v, want [today-1, today-2]", resp.Samples)
	}
}

// TestParseCgroupMemoryLimitLargeContainers guards CORN-17 #108: finite limits
// larger than 8 GiB must be preserved instead of zeroed out, while cgroup v2
// "max" and v1 ~2^63 sentinels map to 0 (unlimited).
func TestParseCgroupMemoryLimitLargeContainers(t *testing.T) {
	const gib12 uint64 = 12 * 1024 * 1024 * 1024
	const gib64 uint64 = 64 * 1024 * 1024 * 1024

	if got := parseCgroupMemoryLimit("max\n", true); got != 0 {
		t.Fatalf("v2 max = %d, want 0", got)
	}
	if got := parseCgroupMemoryLimit("12884901888\n", true); got != gib12 {
		t.Fatalf("v2 12 GiB = %d, want %d", got, gib12)
	}
	if got := parseCgroupMemoryLimit("68719476736\n", false); got != gib64 {
		t.Fatalf("v1 64 GiB = %d, want %d", got, gib64)
	}
	if got := parseCgroupMemoryLimit("9223372036854771712\n", false); got != 0 {
		t.Fatalf("v1 unlimited sentinel = %d, want 0", got)
	}
	if got := parseCgroupMemoryLimit("not-a-number", true); got != 0 {
		t.Fatalf("invalid = %d, want 0", got)
	}
}
