package bes

import (
	"math/rand/v2"
	"strings"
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

// TestLogNormalizerStreaming checks that writing a log in random pieces,
// and discarding output that later lines no longer erase, gives the same
// result as normalizing the whole log at once.
func TestLogNormalizerStreaming(t *testing.T) {
	const erase = "\r\x1b[1A\x1b[K"
	// Like Bazel, erase only a progress area right before the erase.
	const progress = "\np1\np2\n" + erase + erase
	pieces := []string{"a", "bc", "\n", "\n\n", progress}
	r := rand.New(rand.NewPCG(1, 2))
	discarded := 0
	for i := 0; i < 10000; i++ {
		var log strings.Builder
		for j := r.IntN(40); j > 0; j-- {
			log.WriteString(pieces[r.IntN(len(pieces))])
		}
		input := log.String()
		expected := string(normalizeBuildLog([]byte(input)))

		// Hold back the progress area.
		const window = len("p1\np2\n")
		var n LogNormalizer
		var output []byte
		for rest := input; len(rest) > 0; {
			k := 1 + r.IntN(len(rest))
			n.Write([]byte(rest[:k]))
			rest = rest[k:]
			if k := len(n.Normalized()) - window; k > 0 {
				output = append(output, n.Normalized()[:k]...)
				n.Discard(k)
				discarded++
			}
		}
		n.Close()
		output = append(output, n.Normalized()...)
		require.Equal(t, expected, string(output), "input %q", input)
	}
	require.Greater(t, discarded, 10000)
}
