package main

import "testing"

func TestDeterministicAndMirror(t *testing.T) {
	a := build("blog.test", "/post/5", "")
	b := build("blog.test", "/post/5", "")
	m := build("mirror.test", "/post/5", "")
	if a.body != b.body || a.title != b.title {
		t.Fatal("pages must not change between requests")
	}
	if a.body != m.body {
		t.Fatal("mirror.test must copy blog.test")
	}
}

func TestRedirectRobotsTrap(t *testing.T) {
	if p := build("news.test", "/old/3", ""); p.status != 301 || p.location != "/article/3" {
		t.Fatalf("redirect: %+v", p)
	}
	if p := build("shop.test", "/robots.txt", ""); p.status != 200 || p.ctype != "text/plain" {
		t.Fatalf("robots: %+v", p)
	}
	p := build("trap.test", "/calendar/2026/12", "")
	if len(p.links) != 1 || p.links[0] != "/calendar/2027/1" {
		t.Fatalf("trap: %+v", p.links)
	}
	if p := build("blog.test", "/post/999", ""); p.status != 404 {
		t.Fatal("out of range must be 404")
	}
}
