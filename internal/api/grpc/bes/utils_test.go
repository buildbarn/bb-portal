package bes

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNormalizeBuildLog(t *testing.T) {
	const erase = "\r\x1b[1A\x1b[K"
	for _, tc := range []struct {
		name, input, expected string
	}{
		{"Empty", "", ""},
		{"NoErase", "a\nb\nc\n", "a\nb\nc\n"},
		{"NoTrailingNewline", "a\nb", "a\nb"},
		{"EraseOneLine", "a\nprogress\n" + erase + "b\n", "a\nb\n"},
		{"EraseTwoLines", "a\nb\nc\n" + erase + erase + "d\n", "a\nd\n"},
		{"EraseMoreLinesThanKept", "a\n" + erase + erase + erase + "b\n", "b\n"},
		{"EraseEmptyLine", "a\n\n" + erase + "b\n", "a\nb\n"},
		{"KeepTextAfterLastErase", "a\nb\nx" + erase + "y" + erase + "c\n", "c\n"},
		{"EraseOnLastLine", "a\nb\n" + erase, "a\n"},
		{"EraseOnlyLine", erase + "a\n", "a\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.expected, string(normalizeBuildLog([]byte(tc.input))))
		})
	}
}
