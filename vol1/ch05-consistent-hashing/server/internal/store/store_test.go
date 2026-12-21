package store

import "testing"

func TestLastWriteWins(t *testing.T) {
	s := New()
	if !s.Put("k", Item{[]byte("new"), 20}) {
		t.Fatal("first write should apply")
	}
	if s.Put("k", Item{[]byte("old"), 10}) {
		t.Fatal("an older version must not overwrite a newer one")
	}
	if it, _ := s.Get("k"); string(it.Value) != "new" {
		t.Fatalf("got %q", it.Value)
	}
	if s.Delete("k", 10) {
		t.Fatal("a delete older than the value must be ignored")
	}
	if !s.Delete("k", 0) || s.Len() != 0 {
		t.Fatal("unconditional delete should remove the key")
	}
}
