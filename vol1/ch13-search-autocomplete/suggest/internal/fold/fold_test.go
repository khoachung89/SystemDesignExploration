package fold

import "testing"

func TestKey(t *testing.T) {
	cases := map[string]string{
		"Hà Nội":             "ha noi",
		"  ĐÀ   Nẵng ":       "da nang",
		"Phở bò":             "pho bo",
		"Kubernetes Ingress": "kubernetes ingress",
		"":                   "",
	}
	for in, want := range cases {
		if got := Key(in); got != want {
			t.Errorf("Key(%q) = %q, want %q", in, got, want)
		}
	}
	if got := Prefix("học máy "); got != "hoc may " {
		t.Errorf("Prefix keeps trailing space: got %q", got)
	}
	if got := Prefix("   "); got != "" {
		t.Errorf("blank prefix: %q", got)
	}
}
