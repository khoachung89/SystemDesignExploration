// Package fold turns text into the form the trie is indexed by: lower case,
// single spaces, and Vietnamese letters without their marks, so that typing
// "ha noi" finds "Hà Nội".
package fold

import (
	"strings"
	"unicode"
)

var plain = map[rune]rune{}

func init() {
	groups := map[rune]string{
		'a': "àáảãạăằắẳẵặâầấẩẫậ",
		'e': "èéẻẽẹêềếểễệ",
		'i': "ìíỉĩị",
		'o': "òóỏõọôồốổỗộơờớởỡợ",
		'u': "ùúủũụưừứửữự",
		'y': "ỳýỷỹỵ",
		'd': "đ",
	}
	for base, marked := range groups {
		for _, r := range marked {
			plain[r] = base
		}
	}
}

// Key folds s: lower case, marks removed, runs of space collapsed, trimmed.
func Key(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	space := false
	for _, r := range strings.ToLower(s) {
		if unicode.IsSpace(r) {
			space = b.Len() > 0
			continue
		}
		if space {
			b.WriteByte(' ')
			space = false
		}
		if p, ok := plain[r]; ok {
			r = p
		}
		b.WriteRune(r)
	}
	return b.String()
}

// Prefix folds a prefix the user is typing. Unlike Key it keeps one trailing
// space, because "java " (looking for the next word) differs from "java".
func Prefix(s string) string {
	k := Key(s)
	if k != "" && len(s) > 0 && unicode.IsSpace(rune(s[len(s)-1])) {
		k += " "
	}
	return k
}
