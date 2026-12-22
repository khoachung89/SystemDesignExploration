package main

import "testing"

func TestPartitionIsStableAndSpread(t *testing.T) {
	partitions = 4
	seen := map[int]int{}
	for i := 0; i < 400; i++ {
		ad := "ad-" + string(rune('A'+i%26)) + string(rune('a'+i/26))
		p := partition(ad)
		if p != partition(ad) {
			t.Fatal("not stable")
		}
		seen[p]++
	}
	for p := 0; p < 4; p++ {
		if seen[p] < 50 {
			t.Fatalf("partition %d got only %d of 400", p, seen[p])
		}
	}
}

func TestValid(t *testing.T) {
	now := int64(1_000_000_000_000)
	ok := Click{ClickID: "c1", AdID: "a1", Country: "VN", TS: now - 60_000}
	if !valid(&ok, now) {
		t.Fatal("late but valid click rejected")
	}
	for _, c := range []Click{
		{AdID: "a1", TS: now},
		{ClickID: "c", AdID: "a", TS: now + 60_000},
		{ClickID: "c", AdID: "a", TS: now - 90_000_000},
		{ClickID: "c", AdID: "a", Country: "VNM", TS: now},
	} {
		if valid(&c, now) {
			t.Fatalf("accepted %+v", c)
		}
	}
}
