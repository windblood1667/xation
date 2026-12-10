package kernel

import (
	"bytes"
	"strings"
	"testing"
)

func TestMessageRoundTrip(t *testing.T) {
	var buffer bytes.Buffer

	want := Message{Type: "hello", Protocol: 1, Name: "a", Version: "1.0.0", Provides: map[string]string{"x": "1.0.0"}}
	if err := WriteMessage(&buffer, want); err != nil {
		t.Fatalf("write: %v", err)
	}

	got, err := ReadMessage(&buffer)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if got.Type != want.Type || got.Name != want.Name || got.Provides["x"] != "1.0.0" {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestMessagesDoNotStickTogether(t *testing.T) {
	var buffer bytes.Buffer

	for index := 0; index < 3; index++ {
		if err := WriteMessage(&buffer, Message{Type: "tick", Name: string(rune('a' + index))}); err != nil {
			t.Fatalf("write: %v", err)
		}
	}

	for index := 0; index < 3; index++ {
		message, err := ReadMessage(&buffer)
		if err != nil {
			t.Fatalf("read %d: %v", index, err)
		}
		if message.Name != string(rune('a'+index)) {
			t.Fatalf("message %d = %q", index, message.Name)
		}
	}
}

func TestOversizedFrameIsRejected(t *testing.T) {
	header := []byte{0x7f, 0xff, 0xff, 0xff}

	if _, err := ReadMessage(bytes.NewReader(header)); err == nil {
		t.Fatal("expected an error for an oversized frame")
	}
}

func TestBadJSONIsRejectedWithGuidance(t *testing.T) {
	frame := append([]byte{0x00, 0x00, 0x00, 0x02}, 'n', 'o')

	_, err := ReadMessage(bytes.NewReader(frame))
	mustContain(t, err, "JSON")
	if !strings.Contains(err.Error(), "下一步") {
		t.Fatalf("error should tell the user what to do next: %v", err)
	}
}
